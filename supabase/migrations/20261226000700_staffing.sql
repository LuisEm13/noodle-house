-- Both former operational roles become all-around staff. Enum renames retain
-- existing object dependencies, including the private proof bucket policies.
alter type nh.role rename value 'Cashier' to 'Staff';
alter type nh.role rename value 'Kitchen' to 'Trainee';
update nh.staff set role='Staff' where role='Trainee';
alter table nh.staff add column employment text not null default 'Active'
  check (employment in ('Active','Inactive','Resigned'));
update nh.staff set employment='Inactive' where not active;
alter table nh.staff add constraint staff_active_status check (active=(employment='Active'));

create table nh.rosters (
  id uuid primary key default gen_random_uuid(),
  work_day date unique not null,
  kind text not null check(kind in ('Regular','Exception','Closed')),
  revision int not null, plan jsonb not null, reason text,
  changed_by uuid not null references nh.staff, changed_at timestamptz default now()
);
alter table nh.schedule
  add column work_day date generated always as ((starts at time zone 'Asia/Manila')::date) stored,
  add column roster uuid references nh.rosters,
  add column counted boolean not null default true,
  add column training boolean not null default false,
  add column trainer uuid references nh.staff,
  add column retired boolean not null default false,
  add column absence text check (absence in ('Absent','Excused')),
  add column absence_reason text;
-- Keep pre-migration shifts intact, including multiple historic shifts in a day.
create unique index one_assignment on nh.schedule(work_day,actor) where not retired and roster is not null;
alter table nh.attendance add column assignment uuid references nh.schedule,
  add column grace numeric, add column regular_hours numeric;
update nh.attendance set grace=(data->>'late')::numeric,regular_hours=(data->>'hours')::numeric from nh.settings;
update nh.attendance a set assignment=(select s.id from nh.schedule s where s.actor=a.actor
  and s.work_day=nh.day(a.created_at) order by abs(extract(epoch from s.starts-a.created_at)) limit 1);
create index attendance_shift on nh.attendance(assignment);
create table nh.unavailable (
  id uuid primary key default gen_random_uuid(), actor uuid not null references nh.staff,
  work_day date not null, reason text not null, unique(actor,work_day)
);
create table nh.training (
  id uuid primary key default gen_random_uuid(), actor uuid not null references nh.staff,
  trainer uuid not null references nh.staff, progress int not null check(progress between 0 and 100),
  evaluation text not null, author uuid not null references nh.staff, created_at timestamptz default now()
);
create table nh.duties (
  id uuid primary key default gen_random_uuid(), work_day date not null, task text not null,
  actor uuid not null references nh.staff, done boolean not null, touched timestamptz default now(),
  unique(work_day,task)
);
do $$declare t text;begin
 foreach t in array array['rosters','unavailable','training','duties'] loop
   execute format('alter table nh.%I enable row level security',t);
   execute format('revoke all on nh.%I from public,anon,authenticated',t);
   execute format('create trigger changes after insert or update or delete on nh.%I for each row execute function nh.track()',t);
 end loop;
end$$;

create function nh.on_duty() returns boolean stable security definer language sql set search_path='' as $$
  select exists(select from nh.schedule s join nh.staff e on e.id=s.actor
    where s.actor=auth.uid() and e.active and e.role='Staff' and s.work_day=nh.day()
      and not s.retired and not s.training and s.absence is null)
$$;
revoke all on function nh.on_duty() from public,anon;
grant execute on function nh.on_duty() to authenticated;
alter policy nh_proof_upload on storage.objects with check (
  bucket_id='nh-gcash-proofs' and ((select nh.my_role()) in ('Owner','Manager') or (select nh.on_duty()))
  and owner_id=(select auth.uid())::text and name ~ '^[0-9a-f-]{36}[.]jpg$'
);

-- A complete day's plan is validated and saved under the same transaction lock as sales.
-- Staff slots and additional trainees are distinct. A counted trainee is still restricted.
create function nh.set_roster(p jsonb) returns uuid language plpgsql set search_path=nh,pg_temp as $$
declare
  d date:=required(p->>'date')::date; mode_ text:=required(p->>'kind');
  a timestamptz; b timestamptz; why text:=nullif(trim(p->>'reason'),'');
  slots jsonb:=p->'staff'; trainees jsonb:=coalesce(p->'training','[]');
  existing rosters%rowtype; row_ schedule%rowtype; e staff%rowtype; rid uuid;
  ids uuid[]; helpers uuid[]; all_ids uuid[]; regulars uuid[]:='{}'; t uuid; trainer_id uuid;
  n int; snapshot_ jsonb; keep_ids uuid[]:='{}';
begin
 if my_role() not in ('Owner','Manager') or my_role() is null then raise exception 'Manager access required';end if;
 if d<day() then raise exception 'Past schedules are read-only';end if;
 select * into existing from rosters where work_day=d;
 if coalesce((p->>'revision')::int,0)<>coalesce(existing.revision,0) then raise exception 'Schedule changed. Refresh and try again';end if;
 if mode_ not in ('Regular','Exception','Closed') then raise exception 'Invalid operating day';end if;
 if (mode_<>'Regular' or existing.id is not null or exists(select from schedule where work_day=d and not retired)) and why is null
   then raise exception 'Give a reason for changes and exceptions';end if;
 if jsonb_typeof(slots) is distinct from 'array' or jsonb_typeof(trainees) is distinct from 'array'
   then raise exception 'Choose employees for this day';end if;
 n:=jsonb_array_length(slots);
 if mode_='Regular' and n<>2 then raise exception 'Select exactly two regular staff';end if;
 if mode_='Exception' and n not between 1 and 3 then raise exception 'An exception needs one to three staff';end if;
 if mode_='Closed' and (n>0 or jsonb_array_length(trainees)>0) then raise exception 'Closed days cannot have assignments';end if;
 if mode_<>'Closed' then
   a:=(d+required(p->>'start')::time) at time zone 'Asia/Manila';
   b:=(d+required(p->>'end')::time) at time zone 'Asia/Manila';
   if a>=b or day(a)<>d or day(b)>d+1 then raise exception 'Use a valid same-day shift';end if;
 end if;
 ids:=array(select required(value)::uuid from jsonb_array_elements_text(slots));
 helpers:=array(select required(value->>'actor')::uuid from jsonb_array_elements(trainees));
 all_ids:=ids||helpers;
 if cardinality(all_ids)<>(select count(distinct x) from unnest(all_ids) x)
   then raise exception 'An employee can only be assigned once per day';end if;
 foreach t in array all_ids loop
   select * into e from staff where id=t and active and role in ('Staff','Trainee');
   if not found or nullif(e.data->>'date','')::date>d then raise exception 'Choose active employees hired by this date';end if;
   if exists(select from unavailable where actor=t and work_day=d)
     or exists(select from schedule where actor=t and work_day<>d and not retired and starts<b and ends>a)
     then raise exception '% is unavailable or has an overlapping shift',e.name;end if;
   if e.role='Staff' then
     if t=any(helpers) then raise exception 'Only trainees can join a training shift';end if;
     regulars:=array_append(regulars,t);
   elsif t=any(ids) and (mode_<>'Exception' or (p->>'authorizeTrainee')::bool is not true)
     then raise exception 'Counting a trainee needs explicit management approval';end if;
 end loop;
 if n>0 and cardinality(regulars)=0 then raise exception 'At least one regular trainer must be present';end if;
 rid:=coalesce(existing.id,gen_random_uuid());
 snapshot_:=jsonb_build_object('date',d,'start',p->>'start','end',p->>'end','staff',ids,'training',trainees,
   'kind',mode_,'authorizeTrainee',coalesce((p->>'authorizeTrainee')::bool,false),'trainer',p->>'trainer',
   'names',array(select name from unnest(ids) with ordinality x(id,ord) join staff using(id) order by ord));
 insert into rosters(id,work_day,kind,revision,plan,reason,changed_by)
   values(rid,d,mode_,1,snapshot_,why,auth.uid())
   on conflict(work_day) do update set kind=excluded.kind,revision=rosters.revision+1,plan=excluded.plan,
     reason=excluded.reason,changed_by=auth.uid(),changed_at=now();
 foreach t in array all_ids loop
   trainer_id:=null;
   if not t=any(regulars) then
     if t=any(ids) then trainer_id:=nullif(p->>'trainer','')::uuid;
     else select (value->>'trainer')::uuid into trainer_id from jsonb_array_elements(trainees) where (value->>'actor')::uuid=t;end if;
     if trainer_id is null or not trainer_id=any(regulars) or exists(select from schedule where work_day=d and actor=trainer_id and not retired and absence is not null)
       then raise exception 'Choose an available regular employee on this shift as trainer';end if;
   end if;
   select * into row_ from schedule where work_day=d and actor=t and not retired order by starts limit 1;
   if row_.id is not null and row_.starts=a and row_.ends=b and row_.trainer is not distinct from trainer_id
     and row_.counted=(t=any(ids)) and row_.roster=rid then keep_ids:=array_append(keep_ids,row_.id);end if;
 end loop;
 for row_ in select * from schedule where work_day=d and not retired and not id=any(keep_ids) loop
   if exists(select from attendance where assignment=row_.id)
     or (d=day() and not row_.actor=any(all_ids) and exists(select from shifts where actor=row_.actor and closed is null))
     then raise exception 'Preserve attended shifts and close open drawers before replacing staff';end if;
   if row_.absence is not null and row_.actor=any(all_ids) then raise exception 'Clear the absence before rescheduling this employee';end if;
   update schedule set retired=true where id=row_.id;
 end loop;
 foreach t in array all_ids loop
   if exists(select from schedule where actor=t and work_day=d and not retired) then continue;end if;
   if exists(select from schedule where actor=t and work_day=d and absence is not null) then raise exception 'Employee marked absent for this day';end if;
   trainer_id:=null;
   if not t=any(regulars) then
     if t=any(ids) then trainer_id:=(p->>'trainer')::uuid;
     else select (value->>'trainer')::uuid into trainer_id from jsonb_array_elements(trainees) where (value->>'actor')::uuid=t;end if;
   end if;
   insert into schedule(roster,actor,starts,ends,counted,training,trainer)
     values(rid,t,a,b,t=any(ids),not t=any(regulars),trainer_id);
 end loop;
 return rid;
end $$;

create function nh.swap_shifts(p jsonb) returns uuid language plpgsql set search_path=nh,pg_temp as $$
declare a rosters%rowtype; b rosters%rowtype; x text:=required(p->>'first'); y text:=required(p->>'second');
  reason_ text:=required(p->>'reason'); rid uuid;
begin
 select * into strict a from rosters where work_day=(p->>'date')::date;
 select * into strict b from rosters where work_day=(p->>'other')::date;
 if a.id=b.id or x=y or not (a.plan->'staff' ? x) or not (b.plan->'staff' ? y)
    or (select count(*) from staff where id in (x::uuid,y::uuid) and role='Staff')<>2 then raise exception 'Select two different regular shifts';end if;
 -- Replace both the slot and any references to that slot as a trainer.
 rid:=set_roster(replace(a.plan::text,x,y)::jsonb||jsonb_build_object('reason',reason_,'revision',required(p->>'revision')));
 perform set_roster(replace(b.plan::text,y,x)::jsonb||jsonb_build_object('reason',reason_,'revision',required(p->>'otherRevision')));
 return rid;
end $$;

create or replace function nh.make_order(p jsonb,cfg jsonb,holding boolean) returns uuid language plpgsql set search_path=nh,pg_temp as $$
declare
 t uuid; j jsonb; prod menu%rowtype; l uuid; q integer; d numeric; r record; gross_sum numeric:=0; discounts numeric:=0;
 customer_id uuid:=nullif(p->>'customer','')::uuid; kind_ text:=p->>'kind'; details_ jsonb:=coalesce(p->'details','{}');
 fee_ numeric:=0; status_ text:=case when holding then 'Held' else 'Confirmed' end;
begin
 if kind_='Delivery' then
 perform required(details_->>'address');perform required(details_->>'contact');perform required(details_->>'name');
 fee_:=round(coalesce((details_->>'fee')::numeric,0),2);
 else
 details_:=jsonb_strip_nulls(jsonb_build_object('name',nullif(trim(details_->>'name'),''),'note',details_->>'note'));
 end if;
 if customer_id is not null and not exists(select from customers where id=customer_id and active) then raise exception 'Unknown customer';end if;
 if p->>'resume' is not null then
 update orders set status='Voided' where id=(p->>'resume')::uuid and status='Held' and actor=auth.uid();
 if not found then raise exception 'Held order already resumed';end if;
 insert into history(ticket,status,reason,actor) values((p->>'resume')::uuid,'Voided','Resumed',auth.uid());
 end if;
 insert into orders(draft,number,actor,customer,kind,details,status) values((p->>'token')::uuid,(cfg->>'prefix')||'-'||nextval('ticket'),auth.uid(),customer_id,kind_,details_,status_) returning id into t;
 for j in select value from jsonb_array_elements(p->'lines') loop
 select * into strict prod from menu where id=(j->>'product')::uuid and active and enabled and available;
 q:=positive(j->>'qty')::text::integer;
 if prod.servings<q and not holding then raise exception 'Insufficient stock for %',prod.name;end if;
 if (j->>'price')::numeric is distinct from prod.price then raise exception 'Price changed. Refresh the order'; end if;
 d:=round(coalesce((j->>'discount')::numeric,0),2);
 if nh.my_role()='Staff' and d>prod.price*q*(cfg->>'max_discount')::numeric/100 then raise exception 'Discount exceeds cashier limit'; end if;
 insert into lines(ticket,product,name,category,qty,price,discount,note,extras) values(t,prod.id,prod.name,prod.category_name,q,prod.price,d,j->>'note',coalesce(j->'extras','[]')) returning id into l;
 gross_sum:=gross_sum+prod.price*q; discounts:=discounts+d;
 if holding then continue;end if;
 for r in select i.*,a.qty needed from recipe a join ingredients i on i.id=a.ingredient where a.product=prod.id and (not a.optional or (j->'extras') ? i.name) loop
 update ingredients set reserved=reserved+r.needed*q where id=r.id and active and stock-reserved>=r.needed*q;
 if not found then raise exception 'Insufficient stock for %',r.name;end if;
 insert into usage(line,ingredient,qty,cost) values(l,r.id,r.needed*q,r.cost);
 end loop;
 update lines set cost=(select sum(qty*cost) from usage where line=l) where id=l;
 end loop;
 if gross_sum<=discounts then raise exception 'Order must have a positive balance'; end if;
 update orders set gross=gross_sum,discount=discounts,fee=fee_,tax=round((gross_sum-discounts)*(cfg->>'tax')::numeric/100,2) where id=t;
 insert into history(ticket,status,actor) values(t,status_,auth.uid());
 if not holding and cfg->>'stage'='Confirmed' then perform consume(t);end if;
 return t;
end $$;

create or replace function nh.transition(t uuid,new_status text,why text,s uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
declare o orders%rowtype; u record; a record;
begin
 select * into strict o from orders where id=t;
 if exists(select from closings where day=day(o.created_at) and status='Closed') then raise exception 'Business day already closed';end if;
 if new_status in ('Cancelled','Voided') then
 perform required(why);
 if o.status in ('Completed','Cancelled','Voided') or nh.my_role() not in ('Owner','Manager') and not(o.status='Held' and o.actor=auth.uid()) then raise exception 'Cancellation unavailable';end if;
 for a in select x.id,x.amount-coalesce(sum(r.amount),0) balance from allocations x left join refunds r on r.allocation=x.id where x.ticket=t group by x.id loop
 if a.balance>0 then perform reverse_payment(a.id,a.balance,why,s);end if;end loop;
 for u in select v.* from usage v join lines l on l.id=v.line where l.ticket=t loop
 if o.status in ('Preparing','Ready') then
 insert into waste(ingredient,qty,cost,reason,actor,approved_by,approved,ticket) values(u.ingredient,u.qty,u.cost,why,auth.uid(),auth.uid(),now(),t);
 elsif o.consumed then
 update ingredients set stock=stock+u.qty,cost=(stock*cost+u.qty*u.cost)/(stock+u.qty),updated_at=now() where id=u.ingredient;
 insert into movements(ingredient,qty,cost,usage_id,reason,actor) values(u.ingredient,u.qty,u.cost,u.id,'Reversal',auth.uid());
 else update ingredients set reserved=reserved-u.qty where id=u.ingredient;end if;
 end loop;
 elsif (o.status,new_status) in (('Pending','Confirmed'),('Confirmed','Preparing'),('Preparing','Ready'),('Ready','Completed')) then
 if not o.consumed and new_status='Preparing' then perform consume(t);end if;
 else raise exception 'Invalid order transition';end if;
 update orders set status=new_status where id=t;
 insert into history(ticket,status,reason,actor) values(t,new_status,why,auth.uid());
end $$;
create or replace function nh.pay(ids uuid[],payments_ jsonb,cfg jsonb,s uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
declare m method; a numeric; left_ numeric; part numeric; j jsonb; b record; payment_id uuid; cash numeric; proof_path text;
begin
 if cardinality(ids)>1 and (select count(distinct customer)<>1 or bool_or(customer is null) from orders where id=any(ids)) then raise exception 'Select orders for a single customer';end if;
 if coalesce(jsonb_array_length(payments_),0)=0 then raise exception 'Enter payment amount'; end if;
 for j in select value from jsonb_array_elements(payments_) loop
 m:=required(j->>'method')::method;
 if m='Bank' or not (cfg->'methods' ? m::text) then raise exception 'Payment method unavailable';end if;
 a:=round(positive(j->>'amount'),2);
 cash:=case when m='Cash' then round(coalesce((j->>'tendered')::numeric,a),2) else a end;
 if m='Cash' and s is null then raise exception 'Open your cashier shift before taking cash';end if;
 if m<>'Cash' and ((j->>'verified')::boolean is not true or nullif(trim(j->>'reference'),'') is null) then raise exception 'Verify the wallet payment and enter its reference';end if;
 proof_path:=null;
 if m='GCash' then
   proof_path:=nullif(trim(j->>'proof'),'');
   if proof_path is null or not exists(
     select from storage.objects o
     where o.bucket_id='nh-gcash-proofs' and o.name=proof_path
       and o.owner_id=auth.uid()::text
       and o.metadata->>'mimetype'='image/jpeg'
       and (o.metadata->>'size')::bigint between 1 and 3000000
   ) then raise exception 'Attach a valid GCash proof photo before confirming payment'; end if;
 end if;
 insert into payments(proof,number,method,amount,tendered,reference,actor,shift) values(proof_path,(cfg->>'payment_prefix')||'-'||nextval('transaction_no'),m,a,cash,case when m<>'Cash' then trim(j->>'reference') end,auth.uid(),s) returning id into payment_id;
 left_:=a;
 -- Both scheduled staff may collect an outstanding balance for the stall.
 for b in select * from bills where id=any(ids) and due>0 order by created_at,id loop
 part:=least(left_,b.due);
 insert into allocations(payment,ticket,amount) values(payment_id,b.id,part);
 left_:=left_-part;exit when left_=0;
 end loop;
 if left_>0 then raise exception 'Payment exceeds the outstanding balance';end if;
 end loop;
end $$;

revoke all on function nh.pay(uuid[],jsonb,jsonb,uuid) from public,anon,authenticated;
create or replace function public.nh_read(lo date default nh.day(),hi date default nh.day(),screen text default 'Full') returns jsonb language plpgsql stable security definer set search_path=nh,pg_temp as $$
declare u uuid:=auth.uid(); r role:=my_role(); lead_ boolean:=r in ('Owner','Manager'); clerk boolean:=r='Staff'; kitchen boolean:=screen='Kitchen Display' and not lead_; restricted boolean:=not lead_ and not on_duty(); a jsonb; since_ date:=least(lo-14,lo-(hi-lo+1));
begin
 if r is null then raise exception 'Employee account inactive or missing';end if;
 if lo is null or hi is null or hi<lo or hi-lo>730 then raise exception 'Invalid date range';end if;
 a:=jsonb_build_object(
 'me',(select to_jsonb(e)||jsonb_build_object('onDuty',on_duty(),'drawerOpen',exists(select from shifts where actor=u and closed is null)) from staff e where id=u),
 'settings',(select case when kitchen or restricted then jsonb_build_object('name',data->'name','logo',data->'logo','hours',data->'hours','late',data->'late') else data end from settings),
 'staff',(select jsonb_agg(case when r='Owner' then to_jsonb(e) else jsonb_build_object('id',id,'name',name,'role',role,'active',active,'employment',employment,
     'data',case when lead_ then jsonb_build_object('contact',data->'contact','position',data->'position','date',data->'date') else '{}'::jsonb end) end order by name)
     from staff e where lead_ or id=u or e.active),
 'attendance',(select jsonb_agg(e order by created_at desc) from attendance e where (lead_ or actor=u)
    and (finished is null or day(created_at) between lo and hi or (screen='Work Schedules' and day(created_at) between lo-31 and hi+62)
    or (screen in ('Dashboard','Daily Operations','') and day(created_at)=day()))),
 'schedule',(select jsonb_agg(case when lead_ then to_jsonb(e) else to_jsonb(e)-array['absence_reason','note'] end order by starts)
   from schedule e where (lead_ or actor=u or (work_day=day() and not retired))
   and (work_day between lo-31 and hi+62 or work_day=day() or id in (select assignment from attendance where finished is null))),
 'rosters',(select jsonb_agg(case when lead_ then to_jsonb(h) else to_jsonb(h)-array['reason','plan'] end order by work_day)
   from rosters h where (work_day between lo-31 and hi+62 or work_day=day()) and (lead_ or work_day=day() or exists(select from schedule where roster=h.id and actor=u))),
 'unavailable',(select jsonb_agg(e order by work_day) from unavailable e where (lead_ or actor=u) and work_day between lo-31 and hi+62),
 'duties',(select jsonb_agg(e order by touched) from duties e where work_day=day() and (lead_ or not restricted)),
 'training',(select jsonb_agg(e order by created_at desc) from training e where lead_ or actor=u),
 'rosterHistory',(select jsonb_agg(jsonb_build_object('day',after_value->>'work_day','plan',after_value->'plan','by',employee,
     'revision',after_value->'revision','reason',after_value->>'reason','at',created_at) order by created_at desc)
    from audit where lead_ and screen in ('Full','Work Schedules') and entity='rosters'
    and (after_value->>'work_day')::date between lo-31 and hi+62)
 );
 if restricted then
   if r='Staff' then
     return a||jsonb_build_object('shifts',(select jsonb_agg(s) from drawers s where actor=u and closed is null));
   end if;
   return a;
 end if;
 a:=a||jsonb_build_object(
 'orders',(select jsonb_agg(
 (case when kitchen then jsonb_build_object('id',o.id,'number',o.number,'kind',o.kind,'created_at',o.created_at,'status',o.status,'details',jsonb_build_object('note',o.details->'note'))
 when lead_ then to_jsonb(o) else to_jsonb(o)-'cogs' end)||
 jsonb_build_object('lines',(select jsonb_agg(case when kitchen then to_jsonb(l)-array['cost','price','discount'] when clerk then to_jsonb(l)-'cost' else to_jsonb(l) end order by l.id) from lines l where l.ticket=o.id),
 'history',(select jsonb_agg(case when kitchen then to_jsonb(h)-'reason' else to_jsonb(h) end order by created_at) from history h where h.ticket=o.id),
 'payments',case when not kitchen then (select jsonb_agg(to_jsonb(p)||jsonb_build_object('allocation',x.id,'portion',x.amount,'refunds',(select jsonb_agg(z) from refunds z where z.allocation=x.id))) from allocations x join payments p on p.id=x.payment where x.ticket=o.id) end)
 order by o.created_at desc) from bills o where
 (lead_ or (clerk and not kitchen and (o.actor=u or o.due>0 or (day(o.created_at)=day() and o.status<>'Held'))) or (kitchen and o.status not in ('Held','Cancelled','Voided'))) and
 (day(o.created_at) between (case when lead_ then lo-1 else lo end) and hi or o.status not in ('Completed','Cancelled','Voided') or (not kitchen and o.due>0) or exists(select from allocations x join payments p on p.id=x.payment where x.ticket=o.id and day(p.created_at) between lo and hi)))
 );
 if kitchen then return a;end if;
 a:=a||jsonb_build_object(
 'categories',(select jsonb_agg(c order by name) from categories c where lead_ or active),
 'products',(select jsonb_agg((case when lead_ then to_jsonb(m) else to_jsonb(m)-array['cost','packaging'] end)||jsonb_build_object('options',(select jsonb_agg(i.name) from recipe z join ingredients i on z.ingredient=i.id where z.product=m.id and z.optional and i.active and i.stock-i.reserved>=z.qty)) order by code) from menu m where lead_ or (active and enabled)),
 'customers',(select jsonb_agg(to_jsonb(c)||case when lead_ and screen='Customers' then jsonb_build_object('stats',(select jsonb_build_object('orders',count(*),'purchases',coalesce(sum(total-refunded),0),'outstanding',coalesce(sum(due),0),'last',max(created_at)) from bills where customer=c.id and status not in ('Held','Voided','Cancelled'))) else '{}'::jsonb end order by name) from customers c where lead_ or active),
 'shifts',(select jsonb_agg(s order by created_at desc) from drawers s where (lead_ or actor=u) and (closed is null or day(created_at) between lo and hi)),
 'funds',(select jsonb_agg(f order by created_at desc) from funds f where day(created_at) between lo and hi and (r='Owner' or (lead_ and kind in ('Drawer in','Drawer out','Supplier','Expense')) or (actor=u and shift is not null))));
 if not lead_ then return a||jsonb_build_object('ingredients',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'unit',unit,'category',category,'stock',stock,'reserved',reserved,'minimum',minimum,'expiry',expiry,'active',active) order by name) from ingredients where active));end if;
 return a||jsonb_build_object(
 'daily',(select jsonb_agg(i order by d) from daily i where d between since_ and hi),
 'summary',summary(lo,hi),'previous',summary(lo-(hi-lo+1),lo-1),
 'closing',snapshot(hi),'closings',(select jsonb_agg(c order by day desc) from closings c where c.day between lo and hi),
 'ingredients',(select jsonb_agg(i order by name) from ingredients i),
 'recipe',(select jsonb_agg(i) from recipe i),
 'suppliers',(select jsonb_agg(i order by name) from suppliers i),
 'movements',(select jsonb_agg(i order by created_at desc) from movements i where screen in ('Full','Settings','Stock Movements','Inventory Reports') and day(created_at) between lo and hi),
 'purchases',(select jsonb_agg(to_jsonb(i)||jsonb_build_object('items',(select jsonb_agg(l) from purchase_items l where purchase=i.id),'paid',-(select coalesce(sum(amount),0) from funds f where f.purchase=i.id)) order by created_at desc) from purchases i),
 'expenses',(select jsonb_agg(i order by created_at desc) from expenses i where day(created_at) between since_ and hi or status='Pending' or recurrence<>'Once' or day(approved) between since_ and hi),
 'waste',(select jsonb_agg(i order by created_at desc) from waste i where day(created_at) between lo and hi or approved is null or day(approved) between lo and hi),
 'audit',(select jsonb_agg(i order by created_at desc) from audit i where screen in ('Full','Settings','Business History','Employee Activity','Employee Reports','Products','Recipes & Costing','Employees') and (screen not in ('Products','Recipes & Costing') or entity in ('products','recipe')) and day(created_at) between lo and hi and (r='Owner' or entity not in ('settings','staff','funds','closings'))));
end $$;
revoke all on function public.nh_read(date,date,text) from public,anon;
grant execute on function public.nh_read(date,date,text) to authenticated;
create or replace function public.nh_write(request_id uuid,p jsonb) returns uuid language plpgsql security definer set search_path=nh,pg_temp as $$
declare
 u uuid:=auth.uid(); r role; manage boolean; op text:=required(p->>'op'); x uuid:=nullif(p->>'id','')::uuid; k uuid:=coalesce(x,gen_random_uuid());
 s uuid; cfg jsonb; j jsonb; rec record; i ingredients%rowtype; q numeric; v numeric; why text:=p->>'reason'; d date; previous text; result uuid; assignment_ uuid; employment_ text;
begin
 -- Serialize short mutations per shop, including closing and retry checks.
 perform pg_advisory_xact_lock(67744573);
 r:=my_role();manage:=r in ('Owner','Manager');
 if r is null then raise exception 'Inactive account';end if;
 if exists(select from requests where id=request_id) then
 select a.result into strict result from requests a where a.id=request_id and a.actor=u and a.command=p;
 return result;end if;
 select id into s from shifts where actor=u and closed is null;
 select data into cfg from settings;
 if op not in ('clock_in','clock_out','attendance','roster','swap','absence','availability','training','duty','shift_correct','closing','employee','settings','customer','supplier','category','product') and exists(select from closings where day=day() and status='Closed') then raise exception 'Today is closed';end if;
 if not manage and op not in ('clock_in','clock_out') and not (
    (r='Staff' and op='close') or (on_duty() and op in ('status','sale','hold','pay','customer','open','duty'))
   ) then raise exception 'Permission denied. Check role and daily assignment';end if;
 if r<>'Owner' and op in ('employee','capital','settings','shift_correct') then raise exception 'Owner access required';end if;
 perform set_config('nh.action',op,true);perform set_config('nh.reason',coalesce(why,''),true);
 case
 when op in ('sale','hold') then
 k:=make_order(p,cfg,op='hold');
 if op='sale' and jsonb_array_length(p->'payments')>0 then perform pay(array[k],p->'payments',cfg,s);end if;
 when op='pay' then perform pay(array(select value::uuid from jsonb_array_elements_text(p->'orders')),p->'payments',cfg,s);
 when op='status' then perform transition(x,required(p->>'status'),why,s);
 when op='refund' then
 if not exists(select from allocations a join orders o on a.ticket=o.id where a.id=x and o.status='Completed') then raise exception 'Refunds require a completed sale';end if;
 perform reverse_payment(x,positive(p->>'amount'),why,s);
 when op='category' then
 insert into categories(id,name,active) values(k,required(p->>'name'),coalesce((p->>'active')::bool,true)) on conflict(id) do update set name=excluded.name,active=excluded.active;
 when op in ('supplier','customer') then
 if not manage and (x is not null or coalesce(p->>'active','true')<>'true') then raise exception 'Manager access required';end if;
 execute format('insert into %I(id,name,data,active) values($1,$2,$3,$4) on conflict(id) do update set name=excluded.name,data=excluded.data,active=excluded.active',op||'s') using k,required(p->>'name'),p-'op'-'id'-'name'-'active',coalesce((p->>'active')::bool,true);
 when op='ingredient' then
 if x is not null and (select unit from ingredients where id=x)<>p->>'unit' then raise exception 'Stock unit cannot be changed';end if;
 insert into ingredients(id,name,unit,category,cost,minimum,expiry,supplier,active) values(k,required(p->>'name'),p->>'unit',required(p->>'category'),(p->>'cost')::numeric,(p->>'minimum')::numeric,nullif(p->>'expiry','')::date,nullif(p->>'supplier','')::uuid,coalesce((p->>'active')::boolean,true))
 on conflict(id) do update set name=excluded.name,category=excluded.category,cost=excluded.cost,minimum=excluded.minimum,expiry=excluded.expiry,supplier=excluded.supplier,active=excluded.active,updated_at=now();
 when op='product' then
 insert into products(id,name,code,category,price,image,description,active,available,addon) values(k,required(p->>'name'),required(p->>'code'),(p->>'category')::uuid,positive(p->>'price'),p->>'image',p->>'description',coalesce((p->>'active')::bool,true),coalesce((p->>'available')::bool,true),coalesce((p->>'addon')::bool,false))
 on conflict(id) do update set name=excluded.name,code=excluded.code,category=excluded.category,price=excluded.price,image=excluded.image,description=excluded.description,active=excluded.active,available=excluded.available,addon=excluded.addon;
 if p?'recipe' then
 delete from recipe where product=k;
 for j in select value from jsonb_array_elements(p->'recipe') loop
 select * into strict i from ingredients where id=(j->>'ingredient')::uuid;
 insert into recipe(product,ingredient,qty,optional) values(k,i.id,units(positive(j->>'qty'),j->>'unit',i.unit),coalesce((j->>'optional')::bool,false));
 end loop;
 end if;
 if not exists(select from recipe where product=k and not optional) then raise exception 'Add required ingredients';end if;
 when op in ('stock','waste') then
 select * into strict i from ingredients where id=(p->>'ingredient')::uuid;
 q:=units((p->>'qty')::numeric,p->>'unit',i.unit);
 if q<0 or q>1000000000 or q::text='NaN' then raise exception 'Invalid quantity';end if;
 if op='stock' then
 q:=case p->>'kind' when 'Count' then q-i.stock when 'Out' then -q when 'In' then q end;
 if q=0 or q is null then raise exception 'No stock change';end if;
 update ingredients set stock=stock+q,updated_at=now() where id=i.id;
 insert into movements(id,ingredient,qty,cost,reason,actor) values(k,i.id,q,i.cost,required(why),u);
 else insert into waste(id,ingredient,qty,cost,reason,actor) values(k,i.id,q,i.cost,required(why),u);end if;
 when op='approve_waste' then
 update waste set approved=now(),approved_by=u where id=x and approved is null returning * into strict rec;
 update ingredients set stock=stock-rec.qty,updated_at=now() where id=rec.ingredient;
 insert into movements(ingredient,qty,cost,reason,actor,waste) values(rec.ingredient,-rec.qty,rec.cost,rec.reason,u,x);
 when op='purchase' then
 insert into purchases(id,number,supplier,attachment,actor) values(k,required(p->>'number'),(p->>'supplier')::uuid,p->>'attachment',u);
 for j in select value from jsonb_array_elements(p->'items') loop
 select * into strict i from ingredients where id=(j->>'ingredient')::uuid and active;
 q:=units(positive(j->>'qty'),j->>'unit',i.unit);
 insert into purchase_items(purchase,ingredient,qty,cost,expiry) values(k,i.id,q,positive(j->>'cost')*(j->>'qty')::numeric/q,nullif(j->>'expiry','')::date);
 end loop;
 if not exists(select from purchase_items where purchase=k) then raise exception 'Purchase is empty';end if;
 when op='receive' then
 update purchases set status='Received',received=now() where id=x and status='Pending';
 if not found then raise exception 'Purchase already processed';end if;
 for rec in select * from purchase_items where purchase=x loop
 update ingredients set cost=(cost*stock+rec.qty*rec.cost)/(stock+rec.qty),stock=stock+rec.qty,expiry=case when stock=0 then rec.expiry else least(expiry,rec.expiry) end,updated_at=now() where id=rec.ingredient;
 insert into movements(ingredient,qty,cost,reason,actor,purchase_item) values(rec.ingredient,rec.qty,rec.cost,'Purchase',u,rec.id);
 end loop;
 when op='cancel_purchase' then
 perform required(why);
 update purchases set status='Cancelled' where id=x and status='Pending' and not exists(select from funds where purchase=x);
 if not found then raise exception 'Cannot cancel paid or received purchase';end if;
 when op='pay_supplier' then
 v:=round(positive(p->>'amount'),2);
 if not exists(select from purchases where id=x and status<>'Cancelled') or v>(select round(sum(qty*cost),2) from purchase_items where purchase=x)+(select coalesce(sum(amount),0) from funds where purchase=x) then raise exception 'Invalid supplier payment';end if;
 insert into funds(kind,amount,method,reason,purchase,actor) values('Supplier',-v,(p->>'method')::method,'Supplier payment',x,u);
 when op='expense' then
 insert into expenses(id,category,description,amount,method,drawer,recurrence,attachment,actor) values(k,required(p->>'category'),required(p->>'description'),positive(p->>'amount'),(p->>'method')::method,coalesce((p->>'drawer')::bool,false),p->>'recurrence',p->>'attachment',u)
 on conflict(id) do update set category=excluded.category,description=excluded.description,amount=excluded.amount,method=excluded.method,drawer=excluded.drawer,recurrence=excluded.recurrence,attachment=excluded.attachment where expenses.status='Pending';
 if not found then raise exception 'Only pending expenses may be edited';end if;
 when op='approve_expense' then
 update expenses set status='Approved',approved=now() where id=x and status='Pending' returning * into strict rec;
 if rec.drawer and (rec.method<>'Cash' or s is null) then raise exception 'Drawer expenses require an open cash shift and cash payment';end if;
 insert into funds(kind,amount,method,reason,expense,shift,actor) values('Expense',-rec.amount,rec.method,rec.description,x,case when rec.drawer then s end,u);
 when op='archive_expense' then
 perform required(why);update expenses set status='Archived' where id=x and status='Pending';
 if not found then raise exception 'Expense already processed';end if;
 when op='capital' then
 if required(p->>'kind') not in ('Initial capital','Additional capital','Personal contribution','Partner contribution','Withdrawal','Reimbursement','Loan') then raise exception 'Unknown movement';end if;
 insert into funds(id,kind,amount,method,reason,contributor,share,actor) values(k,p->>'kind',positive(p->>'amount')*case when p->>'kind' in ('Withdrawal','Reimbursement') then -1 else 1 end,(p->>'method')::method,required(why),required(p->>'contributor'),nullif(p->>'share','')::numeric,u);
 when op='drawer' then
 if not exists(select from shifts where id=x and closed is null) or required(p->>'kind') not in ('Drawer in','Drawer out') then raise exception 'Select an open shift';end if;
 insert into funds(kind,amount,method,reason,shift,actor) values(p->>'kind',positive(p->>'amount')*case when p->>'kind'='Drawer out' then -1 else 1 end,'Cash',required(why),x,u);
 when op='open' then
 insert into shifts(id,actor,terminal,opening) values(k,u,required(p->>'terminal'),(p->>'opening')::numeric);
 when op='close' then
 update shifts set closed=now(),actual=required(p->>'actual')::numeric,remarks=p->>'remarks' where id=x and actor=u and closed is null;
 if not found then raise exception 'Open your own shift first';end if;
 when op='shift_correct' then
 perform required(why);
 update shifts set actual=required(p->>'actual')::numeric where id=x and closed is not null and not exists(select from closings where day=day(shifts.created_at) and status='Closed');
 if not found then raise exception 'Locked shift';end if;
 when op='closing' then
 d:=required(p->>'day')::date;
 if d>day() then raise exception 'Future closing unavailable';end if;
 select status,id into previous,k from closings where day=d;
 if previous='Closed' then
 if r<>'Owner' or required(p->>'status')<>'Pending review' then raise exception 'Closed day';end if;perform required(why);
 elsif (p->>'status') is distinct from (case coalesce(previous,'Open') when 'Open' then 'Pending review' when 'Pending review' then 'Reconciled' else 'Closed' end) and not(coalesce(previous,'')='Reconciled' and p->>'status'='Reconciled') then raise exception 'Invalid closing stage';end if;
 if p->>'status' in ('Reconciled','Closed') and (exists(select from shifts where day(created_at)<=d and closed is null) or exists(select from orders where day(created_at)=d and status in ('Pending','Confirmed','Preparing','Ready'))) then raise exception 'Finish kitchen orders and close shifts first';end if;
 if p->>'status'='Closed' and (select snapshot from closings where day=d) is distinct from snapshot(d) then raise exception 'Reconcile changes first';end if;
 insert into closings(day,status,snapshot,actor) values(d,p->>'status',snapshot(d),u) on conflict(day) do update set status=excluded.status,snapshot=excluded.snapshot,actor=u,created_at=now() returning id into k;
 when op='roster' then k:=set_roster(p);
 when op='swap' then k:=swap_shifts(p);
 when op='availability' then
   d:=required(p->>'date')::date;
   if d<day() then raise exception 'Past availability is read-only';end if;
   if coalesce((p->>'available')::bool,false) then
     delete from unavailable where actor=(p->>'actor')::uuid and work_day=d returning id into strict k;
   else
     if exists(select from schedule where actor=(p->>'actor')::uuid and not retired and work_day=d)
       then raise exception 'Substitute or mark the assigned employee absent first';end if;
     insert into unavailable(actor,work_day,reason) values((p->>'actor')::uuid,d,required(why)) returning id into k;
   end if;
 when op='training' then
   if not exists(select from staff where id=(p->>'actor')::uuid and role='Trainee' and active)
     or not exists(select from staff where id=(p->>'trainer')::uuid and role='Staff' and active)
     then raise exception 'Select a trainee and a regular trainer';end if;
   insert into training(actor,trainer,progress,evaluation,author) values((p->>'actor')::uuid,(p->>'trainer')::uuid,
     (p->>'progress')::int,required(p->>'evaluation'),u) returning id into k;
 when op='duty' then
   if required(p->>'task') not in ('Opening','Ingredient prep','Cooking','Packing and serving','Customer service','Cleaning and sanitation','Inventory check','Closing')
     then raise exception 'Unknown task';end if;
   insert into duties(work_day,actor,task,done) values(day(),u,p->>'task',(p->>'done')::bool)
   on conflict(work_day,task) do update set done=excluded.done,actor=u,touched=now() returning id into k;
 when op='absence' then
   perform required(why);
   select * into strict rec from schedule where id=x and not retired;
   if exists(select from attendance where assignment=x) or (rec.work_day=day() and exists(select from shifts where actor=rec.actor and closed is null))
     then raise exception 'Check attendance and open drawers first';end if;
   if p->>'status'='Absent' and rec.work_day>day() then raise exception 'Use excused absence for approved leave';end if;
   if required(p->>'status')<>'Clear' and exists(select from schedule where work_day=rec.work_day and trainer=rec.actor and not retired and absence is null)
     then raise exception 'Reassign the trainee to a present trainer first';end if;
   update schedule set absence=nullif(p->>'status','Clear'),absence_reason=why where id=x;
 when op='clock_in' then
   select id into assignment_ from schedule where actor=u and work_day=day() and not retired and absence is null order by starts limit 1;
   if not manage and assignment_ is null then raise exception 'No assigned shift today';end if;
   if exists(select from attendance where assignment=assignment_) then raise exception 'Attendance already recorded';end if;
   insert into attendance(id,actor,assignment,grace,regular_hours)
     values(k,u,assignment_,(cfg->>'late')::numeric,(cfg->>'hours')::numeric);
 when op='clock_out' then
   update attendance set finished=clock_timestamp(),breaks=coalesce((p->>'breaks')::int,0)
   where actor=u and finished is null returning id into strict k;
 when op='attendance' then
   perform required(why);
   if x is null then
     select * into strict rec from schedule where id=(p->>'assignment')::uuid and not retired and absence is null;
     if exists(select from attendance where assignment=rec.id) then raise exception 'Attendance already recorded';end if;
     insert into attendance(id,assignment,actor,created_at,finished,breaks,grace,regular_hours) values(k,rec.id,rec.actor,
       required(p->>'start')::timestamptz,nullif(p->>'end','')::timestamptz,coalesce((p->>'breaks')::int,0),
       (cfg->>'late')::numeric,(cfg->>'hours')::numeric);
   else
     update attendance set created_at=required(p->>'start')::timestamptz,finished=nullif(p->>'end','')::timestamptz,
       breaks=coalesce((p->>'breaks')::int,0) where id=x returning id into strict k;
   end if;
   select * into strict rec from attendance where id=k;
   if rec.assignment is not null and not exists(select from schedule where id=rec.assignment and actor=rec.actor and work_day=day(rec.created_at) and absence is null)
     then raise exception 'Time in must match the assigned day';end if;
   if rec.created_at>clock_timestamp() or rec.finished>clock_timestamp() or exists(select from attendance where actor=rec.actor and id<>k
       and created_at<coalesce(rec.finished,'infinity') and coalesce(finished,'infinity')>rec.created_at)
     then raise exception 'Check future or overlapping attendance times';end if;
 when op='employee' then
   perform nullif(p->>'date','')::date;
   employment_:=coalesce(p->>'employment',case when (p->>'active')::bool is false then 'Inactive' else 'Active' end);
   if x is null then
     select id into strict k from auth.users where lower(email)=lower(required(p->>'email'));
     if exists(select from staff where id=k) then raise exception 'Employee already exists';end if;
   end if;
   if not exists(select from auth.users where id=k and lower(email)=lower(required(p->>'email'))) then raise exception 'Use the verified employee email';end if;
   if k=u and (p->>'role'<>'Owner' or employment_<>'Active') then raise exception 'Cannot remove your owner access';end if;
   if exists(select from staff where id=k and role='Trainee') and p->>'role'<>'Trainee' then
     if p->>'role'<>'Staff' or (p->>'promote')::bool is not true then raise exception 'Use official promotion to Staff';end if;
     perform required(why);
   end if;
   if exists(select from staff where id=k and (role::text<>p->>'role' or employment_<>'Active'))
     and (exists(select from shifts where actor=k and closed is null) or exists(select from attendance where actor=k and finished is null))
     then raise exception 'Close employee attendance and drawer before changing access';end if;
   if exists(select from schedule where actor=k and work_day>=day() and not retired and absence is null
      and (employment_<>'Active' or nullif(p->>'date','')::date>work_day or
           (case when training then 'Trainee' else 'Staff' end)<>p->>'role')
      and not exists(select from attendance where assignment=schedule.id and finished is not null))
     then raise exception 'Reassign upcoming shifts before changing employee access';end if;
   insert into staff(id,name,email,role,active,employment,data)
   values(k,required(p->>'name'),lower(p->>'email'),(p->>'role')::role,employment_='Active',employment_,
     p-array['op','id','email','role','employment','active','name','promote','reason'])
   on conflict(id) do update set name=excluded.name,role=excluded.role,active=excluded.active,employment=excluded.employment,data=excluded.data;
 when op='settings' then
 cfg:=cfg||(p-array['op','id','currency','timezone','valuation']);
 if required(cfg->>'tax')::numeric not between 0 and 100 or required(cfg->>'max_discount')::numeric not between 0 and 100 or required(cfg->>'stage') not in ('Confirmed','Preparing') or jsonb_array_length(cfg->'methods')=0 then raise exception 'Invalid settings';end if;
 perform required(cfg->>'name');perform required(cfg->>'prefix');perform required(cfg->>'payment_prefix');
 update settings set data=cfg;
 else raise exception 'Unknown operation';end case;
 insert into requests(id,actor,command,result) values(request_id,u,p,k);
 update public.nh_updates set version=version+1;
 return k;
end $$;
revoke all on function public.nh_write(uuid,jsonb) from public,anon;
grant execute on function public.nh_write(uuid,jsonb) to authenticated;
revoke all on function nh.set_roster(jsonb),nh.swap_shifts(jsonb) from public,anon,authenticated;
