-- Requests are proposals. Only the review transaction can apply one to a roster.
create table nh.shift_changes (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('Shift Swap','Shift Replacement','Schedule Change','Emergency reassignment')),
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected','Cancelled')),
  requester uuid not null references nh.staff,
  assignment uuid not null references nh.schedule,
  employee uuid not null references nh.staff,
  work_day date not null, revision int not null, starts timestamptz not null, ends timestamptz not null,
  proposed_day date not null, proposed_revision int not null, proposed_start timestamptz not null, proposed_end timestamptz not null,
  cover uuid references nh.staff, relieved uuid references nh.staff,
  reason text not null check (reason ~ '[^[:space:]]'), created_at timestamptz not null default clock_timestamp(),
  decided_by uuid references nh.staff, decided_at timestamptz, decision_note text,
  check ((status='Pending' and decided_by is null and decided_at is null)
      or (status<>'Pending' and decided_by is not null and decided_at is not null))
);
create unique index pending_assignment on nh.shift_changes(assignment) where status='Pending';
create index change_time on nh.shift_changes(created_at desc);
create trigger changes after insert or update or delete on nh.shift_changes for each row execute function nh.track();
create table nh.shift_notices (
  id uuid primary key default gen_random_uuid(), recipient uuid not null references nh.staff,
  change_id uuid not null references nh.shift_changes, created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz, unique(recipient,change_id)
);
create index notice_inbox on nh.shift_notices(recipient) where read_at is null;
alter table nh.shift_changes enable row level security;
alter table nh.shift_notices enable row level security;
revoke all on nh.shift_changes,nh.shift_notices from public,anon,authenticated;

-- A source can only be released before attendance or drawer activity.
-- Each replacement inherits training supervision, so attended training is protected too.
create view nh.change_slots as
select s.*,h.revision,
  (not exists(select from nh.attendance a join nh.schedule t on t.id=a.assignment
     where t.id=s.id or (t.roster=s.roster and not t.retired and t.trainer=s.actor))
   and not exists(select from nh.shifts x where x.actor=s.actor and x.closed is null and s.work_day=nh.day())
   and not exists(select from nh.schedule t where t.roster=s.roster and not t.retired
     and (t.counted and t.actor<>s.actor or t.trainer=s.actor) and t.absence is not null)) as releasable
from nh.schedule s join nh.rosters h on h.id=s.roster join nh.staff e on e.id=s.actor
where h.kind='Regular' and s.counted and not s.training and not s.retired
  and s.work_day>=nh.day() and s.ends>now() and e.role='Staff' and e.active
  and not exists(select from nh.closings c where c.day=s.work_day and c.status='Closed');

-- Publish only shift choices, never another employee's leave reasons or punches.
-- This projection also drives the transaction checks when a request is submitted or reviewed.
create view nh.change_days as
with days as (
  select work_day,revision,starts,ends,
    coalesce(array_agg(actor) filter(where releasable and absence is null),'{}') as outgoing,
    coalesce(array_agg(actor) filter(where releasable),'{}') as emergency
  from nh.change_slots group by work_day,revision,starts,ends having count(*)=2
)
select d.*,array(
  select e.id from nh.staff e where e.active and e.role='Staff'
    and coalesce(nullif(e.data->>'date','')::date,d.work_day)<=d.work_day
    and not exists(select from nh.unavailable b where b.actor=e.id and b.work_day=d.work_day)
    and not exists(select from nh.schedule s where s.actor=e.id and
      ((s.work_day=d.work_day and (not s.retired or s.absence is not null))
      or (not s.retired and s.starts<d.ends and s.ends>d.starts)))
    order by e.name
) as available from days d;
revoke all on nh.change_slots,nh.change_days from public,anon,authenticated;

create function nh.check_change(c nh.shift_changes, applying boolean)
returns void language plpgsql set search_path=nh,pg_temp as $$
declare a change_days%rowtype; b change_days%rowtype;
begin
  select * into a from change_days where work_day=c.work_day;
  select * into b from change_days where work_day=c.proposed_day;
  if a.revision is distinct from c.revision or b.revision is distinct from c.proposed_revision
    or not exists(select from change_slots where id=c.assignment and work_day=c.work_day and actor=c.employee)
    then raise exception 'Shift changed, ended or closed. Review the current schedule';end if;
  if c.kind='Emergency reassignment' then
    if not c.employee=any(a.emergency) then raise exception 'Check attendance, absences and open drawers before reassignment';end if;
  elsif not c.employee=any(a.outgoing) then
    raise exception 'Current shift unavailable. Check absences, attendance and open drawers';
  end if;
  if c.kind in ('Shift Replacement','Emergency reassignment') then
    if c.proposed_day<>c.work_day or c.relieved is not null then raise exception 'Replacement must cover the original shift';end if;
  else
    if c.proposed_day=c.work_day or not c.employee=any(b.available) then
      raise exception 'Employee is unavailable or already assigned on the proposed day';end if;
    if c.kind='Schedule Change' and not applying then
      if c.cover is not null or c.relieved is not null then raise exception 'Management assigns coverage for a schedule change';end if;
      if cardinality(a.available)=0 or cardinality(b.outgoing)=0 then raise exception 'No valid coverage for both shifts';end if;
      return;
    end if;
    if c.relieved is null or not c.relieved=any(b.outgoing)
      or (c.kind='Shift Swap' and c.relieved is distinct from c.cover)
      then raise exception 'Select an eligible employee on the proposed shift';end if;
  end if;
  if c.cover is null or not c.cover=any(a.available) then
    raise exception 'Choose a cover who is available and has no overlapping assignment';end if;
end $$;

-- Only the selected slot and references to its trainer change. set_roster rechecks
-- the entire plan and preserves the existing schedule and attendance history.
create function nh.replace_slot(d date,rev int,leaving uuid,joining uuid,why text)
returns void language plpgsql set search_path=nh,pg_temp as $$
declare plan_ jsonb;
begin
  select plan into strict plan_ from rosters where work_day=d and revision=rev and kind='Regular';
  if not (plan_->'staff' ? leaving::text) then raise exception 'Employee is no longer assigned';end if;
  perform set_roster(plan_||jsonb_build_object('revision',rev,'reason',why,
    'staff',(select jsonb_agg(case when value=leaving::text then joining::text else value end order by ord)
      from jsonb_array_elements_text(plan_->'staff') with ordinality v(value,ord)),
    'training',coalesce((select jsonb_agg(case when value->>'trainer'=leaving::text
      then value||jsonb_build_object('trainer',joining) else value end order by ord)
      from jsonb_array_elements(plan_->'training') with ordinality v(value,ord)),'[]'::jsonb)));
  if (select count(*) from schedule where work_day=d and not retired and counted and not training and absence is null)<>2
    then raise exception 'Two available regular employees must remain on duty';end if;
end $$;

create function nh.change_command(p jsonb) returns uuid language plpgsql set search_path=nh,pg_temp as $$
declare
  op text:=p->>'op'; u uuid:=auth.uid(); lead_ boolean:=my_role() in ('Owner','Manager');
  c shift_changes%rowtype; why text:=nullif(trim(p->>'reason'),''); target text;
  emergency boolean:=op='emergency_reassign'; audit_reason text;
begin
  if op='read_shift_notice' then
    update shift_notices set read_at=coalesce(read_at,clock_timestamp())
      where id=required(p->>'id')::uuid and recipient=u returning id into strict c.id;
    return c.id;
  end if;
  if op='request_change' or emergency then
    if (emergency and not lead_) or (not emergency and my_role()<>'Staff') then raise exception 'Permission denied';end if;
    c.kind:=case when emergency then 'Emergency reassignment' else required(p->>'kind') end;
    if not emergency and c.kind not in ('Shift Swap','Shift Replacement','Schedule Change') then raise exception 'Invalid request type';end if;
    c.requester:=u; c.reason:=required(why);
    c.assignment:=required(p->>'assignment')::uuid;
    c.work_day:=required(p->>'date')::date;
    c.revision:=required(p->>'revision')::int;
    select actor,starts,ends into c.employee,c.starts,c.ends from change_slots
      where id=c.assignment and work_day=c.work_day and (emergency or actor=u);
    if not found then raise exception 'Select your own upcoming regular shift';end if;
    if not emergency and exists(select from shift_changes where assignment=c.assignment and status='Pending')
      then raise exception 'You already have a pending request for this shift';end if;
    c.proposed_day:=required(p->>'proposed')::date;
    c.proposed_revision:=required(p->>'proposedRevision')::int;
    select starts,ends into c.proposed_start,c.proposed_end from change_days where work_day=c.proposed_day;
    c.cover:=nullif(p->>'cover','')::uuid;
    if c.kind='Shift Swap' then c.relieved:=c.cover;end if;
    perform check_change(c,emergency);
    insert into shift_changes(kind,requester,employee,assignment,work_day,revision,starts,ends,
      proposed_day,proposed_revision,proposed_start,proposed_end,cover,relieved,reason,status,decided_by,decided_at)
    values(c.kind,u,c.employee,c.assignment,c.work_day,c.revision,c.starts,c.ends,
      c.proposed_day,c.proposed_revision,c.proposed_start,c.proposed_end,c.cover,c.relieved,c.reason,
      case when emergency then 'Approved' else 'Pending' end,case when emergency then u end,
      case when emergency then clock_timestamp() end)
      returning * into c;
    if not emergency then return c.id;end if;
    target:='Approved';
  else
    select * into c from shift_changes where id=required(p->>'id')::uuid for update;
    if not found or c.status<>'Pending' then raise exception 'Request no longer pending';end if;
    if op='cancel_change' then
      if c.requester<>u then raise exception 'Only the requester can cancel';end if;
      target:='Cancelled';
    else
      if not lead_ or u=c.requester then raise exception 'Manager approval required';end if;
      target:=required(p->>'status');
      if target not in ('Approved','Rejected') then raise exception 'Choose approve or reject';end if;
      if target='Rejected' then perform required(why);end if;
      if target='Approved' and c.kind='Schedule Change' then
        c.cover:=required(p->>'cover')::uuid;
        c.relieved:=required(p->>'relieved')::uuid;
      end if;
    end if;
  end if;
  audit_reason:=c.kind||' #'||c.id::text||' · '||coalesce(why,c.reason);
  perform set_config('nh.reason',audit_reason,true);
  if target='Approved' then
    perform check_change(c,true);
    perform replace_slot(c.work_day,c.revision,c.employee,c.cover,audit_reason);
    if c.work_day<>c.proposed_day then
      perform replace_slot(c.proposed_day,c.proposed_revision,c.relieved,c.employee,audit_reason);
    end if;
  end if;
  if not emergency then
    update shift_changes set status=target,decided_at=clock_timestamp(),decided_by=u,
      decision_note=why,cover=c.cover,relieved=c.relieved where id=c.id;
  end if;
  if target in ('Approved','Rejected') then
    insert into shift_notices(recipient,change_id)
      select distinct person,c.id from unnest(array[c.employee,c.cover,c.relieved]) person where person is not null;
  end if;
  return c.id;
end $$;

-- Keep the original RPC contracts. The old implementations are private and
-- execution is limited to the outer entry points, including for existing users.
alter function public.nh_write(uuid,jsonb) set schema nh;
alter function public.nh_read(date,date,text) set schema nh;
revoke all on function nh.nh_write(uuid,jsonb),nh.nh_read(date,date,text),
  nh.check_change(nh.shift_changes,boolean),nh.replace_slot(date,int,uuid,uuid,text),
  nh.change_command(jsonb) from public,anon,authenticated;

create function public.nh_write(request_id uuid,p jsonb) returns uuid language plpgsql security definer set search_path=nh,pg_temp as $$
declare op text:=required(p->>'op'); u uuid:=auth.uid(); result_ uuid;
begin
  if op not in ('request_change','review_change','cancel_change','emergency_reassign','read_shift_notice','swap')
    then return nh.nh_write(request_id,p);end if;
  perform pg_advisory_xact_lock(67744573);
  if my_role() is null then raise exception 'Inactive account';end if;
  if exists(select from requests where id=request_id) then
    select result into strict result_ from requests where id=request_id and actor=u and command=p;
    return result_;
  end if;
  if op='swap' then
    if my_role() not in ('Owner','Manager') then raise exception 'Permission denied';end if;
    if (select count(*) from change_days d where
      (d.work_day=(p->>'date')::date and (p->>'first')::uuid=any(d.outgoing))
      or (d.work_day=(p->>'other')::date and (p->>'second')::uuid=any(d.outgoing)))<>2
      then raise exception 'Choose two available shifts with two regular staff';end if;
    return nh.nh_write(request_id,p);
  end if;
  perform set_config('nh.action',op,true);
  perform set_config('nh.reason',coalesce(p->>'reason',''),true);
  result_:=change_command(p);
  insert into requests(id,actor,command,result) values(request_id,u,p,result_);
  update public.nh_updates set version=version+1;
  return result_;
end $$;

create function public.nh_read(lo date default nh.day(),hi date default nh.day(),screen text default 'Full')
returns jsonb language plpgsql stable security definer set search_path=nh,pg_temp as $$
declare
  u uuid:=auth.uid(); r role:=my_role(); lead_ boolean:=r in ('Owner','Manager');
  data_ jsonb:=nh.nh_read(lo,hi,screen);
begin
  if r='Trainee' then return data_;end if;
  data_:=data_||jsonb_build_object(
    'shiftNotices',(select jsonb_agg(jsonb_build_object('id',n.id,'kind',c.kind,'status',c.status,
      'day',c.work_day,'proposed',c.proposed_day,'created_at',n.created_at) order by n.created_at desc)
      from shift_notices n join shift_changes c on c.id=n.change_id where n.recipient=u and n.read_at is null),
    'pendingChanges',(select count(*) from shift_changes where lead_ and status='Pending'));
  if screen in ('Full','Dashboard','','Shift Requests','Work Schedules') then
    data_:=data_||jsonb_build_object(
      'shiftChanges',(select jsonb_agg(case when lead_ or c.requester=u then to_jsonb(c)
          else to_jsonb(c)-array['reason','decision_note'] end order by c.created_at desc)
        from shift_changes c where (lead_ or c.requester=u
          or (c.status in ('Approved','Rejected') and u in (c.employee,c.cover,c.relieved)))
          and (screen not in ('Dashboard','') or c.status='Pending')),
      'changeDays',(select jsonb_agg(jsonb_build_object(
          'work_day',d.work_day,'starts',d.starts,'ends',d.ends,'revision',d.revision,
          'outgoing',d.outgoing,'emergency',case when lead_ then d.emergency end,
          'available',case when lead_ or u=any(d.outgoing) then d.available else array[u] end,
          'assignment',(select id from change_slots where work_day=d.work_day and actor=u))
          order by d.work_day)
        from change_days d where lead_ or u=any(d.outgoing) or (u=any(d.available) and cardinality(d.outgoing)>0)));
  end if;
  return data_;
end $$;
revoke all on function public.nh_write(uuid,jsonb),public.nh_read(date,date,text) from public,anon;
grant execute on function public.nh_write(uuid,jsonb),public.nh_read(date,date,text) to authenticated;
