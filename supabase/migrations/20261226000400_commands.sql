create function public.nh_write(request_id uuid,p jsonb) returns uuid language plpgsql security definer set search_path=nh,pg_temp as $$
declare
 u uuid:=auth.uid(); r role; manage boolean; op text:=required(p->>'op'); x uuid:=nullif(p->>'id','')::uuid; k uuid:=coalesce(x,gen_random_uuid());
 s uuid; cfg jsonb; j jsonb; rec record; i ingredients%rowtype; q numeric; v numeric; why text:=p->>'reason'; d date; previous text; result uuid;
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
 if op not in ('clock_in','clock_out','attendance','schedule','shift_correct','closing','employee','settings','customer','supplier','category','product') and exists(select from closings where day=day() and status='Closed') then raise exception 'Today is closed';end if;
 if not manage and op not in ('clock_in','clock_out','status') and not (r='Cashier' and op in ('sale','hold','pay','customer','open','close')) then raise exception 'Permission denied';end if;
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
 when op='clock_in' then insert into attendance(id,actor) values(k,u);
 when op='clock_out' then update attendance set finished=clock_timestamp(),breaks=coalesce((p->>'breaks')::int,0) where actor=u and finished is null returning id into strict k;
 when op='attendance' then
 perform required(why);update attendance set created_at=(p->>'start')::timestamptz,finished=nullif(p->>'end','')::timestamptz,breaks=(p->>'breaks')::int where id=x;
 when op='schedule' then
 if exists(select from schedule where id<>k and actor=(p->>'actor')::uuid and starts<(p->>'ends')::timestamptz and ends>(p->>'starts')::timestamptz) then raise exception 'Overlapping work schedule';end if;
 insert into schedule(id,actor,starts,ends,note) values(k,(p->>'actor')::uuid,(p->>'starts')::timestamptz,(p->>'ends')::timestamptz,p->>'note')
 on conflict(id) do update set actor=excluded.actor,starts=excluded.starts,ends=excluded.ends,note=excluded.note;
 when op='employee' then
 if exists(select from shifts where actor=x and closed is null) and ((p->>'active')::boolean is false or p->>'role'='Kitchen') then raise exception 'Close the employee shift before changing access';end if;
 if x=u and (p->>'role'<>'Owner' or (p->>'active')::boolean is false) then raise exception 'Cannot remove your owner access';end if;
 if x is null then select id into strict k from auth.users where lower(email)=lower(required(p->>'email'));end if;
 if not exists(select from auth.users where id=k and lower(email)=lower(required(p->>'email'))) then raise exception 'Use the verified employee email';end if;
 insert into staff(id,name,email,role,active,data) values(k,required(p->>'name'),lower(p->>'email'),(p->>'role')::role,coalesce((p->>'active')::boolean,true),p-array['op','id','email','role','active','name'])
 on conflict(id) do update set name=excluded.name,role=excluded.role,active=excluded.active,data=excluded.data;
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
revoke all on all functions in schema nh from public,anon,authenticated;
grant execute on function nh.my_role(),nh.day(timestamptz) to authenticated;
