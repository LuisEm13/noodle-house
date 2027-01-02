-- Keep the legacy enum and paid receipts for historical reconciliation.
update nh.settings set data=jsonb_set(data,'{methods}',
  case when (data->'methods') - 'Maya'::text = '[]'::jsonb then '["Cash"]'::jsonb
       else (data->'methods') - 'Maya'::text end)
where data->'methods' ? 'Maya';
alter table nh.settings add constraint accepted_methods check (
  jsonb_typeof(data->'methods')='array' and jsonb_array_length(data->'methods')>0
  and data->'methods' <@ '["Cash","GCash"]'::jsonb
);

create table nh.leave_requests (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references nh.staff,
  kind text not null check(kind in ('Vacation','Sick','Emergency','Personal','Other')),
  start_day date not null, end_day date not null,
  reason text not null check(reason ~ '[^[:space:]]'),
  created_at timestamptz not null default clock_timestamp(),
  status text not null default 'Pending' check(status in ('Pending','Approved','Rejected','Cancelled')),
  decided_by uuid references nh.staff, decided_at timestamptz, decision_note text,
  covers jsonb not null default '{}',
  check(end_day>=start_day),
  check((status='Pending')=(decided_by is null and decided_at is null))
);
create index leave_employee on nh.leave_requests(actor,start_day,end_day);
create trigger changes after insert or update on nh.leave_requests for each row execute function nh.track();
alter table nh.leave_requests enable row level security;
revoke all on nh.leave_requests from public,anon,authenticated;
alter table nh.unavailable add column leave_id uuid references nh.leave_requests;

-- Recheck the roster inside the write lock. Fail the entire request if any
-- replacement has become unavailable, or if a shift is already in progress.
create function nh.approve_leave(l nh.leave_requests, choices jsonb) returns jsonb
language plpgsql set search_path=nh,pg_temp as $$
declare s record; cover uuid; replacements jsonb:='{}'; why text:='Approved leave';
begin
  if l.start_day<day() or not exists(select from staff where id=l.actor and active and role in ('Staff','Trainee'))
    then raise exception 'Review the dates and employee status before approval';end if;
  if exists(select from unavailable where actor=l.actor and work_day between l.start_day and l.end_day)
    then raise exception 'Already unavailable on these dates';end if;
  for s in select a.*,h.plan,h.revision,d.outgoing,d.available
    from schedule a left join rosters h on h.id=a.roster
    left join change_days d on d.work_day=a.work_day
    where a.actor=l.actor and not a.retired and a.work_day between l.start_day and l.end_day
    order by a.work_day
  loop
    if s.absence is not null or s.ends<=now() or s.plan is null or exists(select from attendance where assignment=s.id)
      or exists(select from closings where day=s.work_day and status='Closed')
      then raise exception 'Review attendance and schedule for % before approving',s.work_day;end if;
    if not s.counted and s.training then
      perform set_roster(s.plan||jsonb_build_object('revision',s.revision,'reason',why,
        'training',coalesce((select jsonb_agg(value) from jsonb_array_elements(s.plan->'training')
          where value->>'actor'<>l.actor::text),'[]'::jsonb)));
    else
      cover:=nullif(choices->>s.id::text,'')::uuid;
      if (l.actor=any(s.outgoing)) is not true or (cover=any(s.available)) is not true then
        raise exception 'Select an available replacement for % or update Work Schedules first',s.work_day;
      end if;
      perform replace_slot(s.work_day,s.revision,l.actor,cover,why);
      replacements:=replacements||jsonb_build_object(s.work_day::text,cover);
    end if;
    update schedule set absence='Excused',absence_reason=why where id=s.id and retired;
  end loop;
  insert into unavailable(actor,work_day,reason,leave_id)
    select l.actor,l.start_day+n,why,l.id from generate_series(0,l.end_day-l.start_day) n;
  return replacements;
end $$;

alter function public.nh_write(uuid,jsonb) rename to write_before_leave;
alter function public.write_before_leave(uuid,jsonb) set schema nh;
alter function public.nh_read(date,date,text) rename to read_before_leave;
alter function public.read_before_leave(date,date,text) set schema nh;
revoke all on function nh.write_before_leave(uuid,jsonb),nh.read_before_leave(date,date,text),
  nh.approve_leave(nh.leave_requests,jsonb) from public,anon,authenticated;

create function public.nh_write(request_id uuid,p jsonb) returns uuid language plpgsql security definer set search_path=nh,pg_temp as $$
declare op text:=required(p->>'op'); u uuid:=auth.uid(); r role; l leave_requests%rowtype;
  result_ uuid; note text:=nullif(trim(p->>'note'),'');
begin
  perform pg_advisory_xact_lock(67744573);
  r:=my_role();
  if r is null then raise exception 'Inactive account';end if;
  if exists(select from requests where id=request_id) then
    select result into strict result_ from requests where id=request_id and actor=u and command=p;
    return result_;
  end if;
  if op not in ('request_leave','review_leave','cancel_leave') then
    if p->>'method'='Maya' or (op='settings' and p->'methods' ? 'Maya')
      then raise exception 'Payment method unavailable';end if;
    if op='availability' and exists(select from unavailable where actor=(p->>'actor')::uuid
      and work_day=(p->>'date')::date and leave_id is not null)
      then raise exception 'This date is covered by approved leave';end if;
    return nh.write_before_leave(request_id,p);
  end if;
  perform set_config('nh.action',op,true);
  perform set_config('nh.reason','Leave request',true);
  if op='request_leave' then
    if r not in ('Staff','Trainee') then raise exception 'Employee account required';end if;
    l.start_day:=required(p->>'start')::date;
    l.end_day:=required(p->>'end')::date;
    if l.start_day<day() or l.end_day<l.start_day or l.end_day-l.start_day>365 then
      raise exception 'Choose today or later, up to one year per request';end if;
    if exists(select from leave_requests where actor=u and status in ('Pending','Approved')
      and start_day<=l.end_day and end_day>=l.start_day) then raise exception 'Dates overlap an existing leave request';end if;
    if exists(select from unavailable where actor=u and work_day between l.start_day and l.end_day)
      then raise exception 'Already unavailable on these dates';end if;
    if exists(select from schedule s where s.actor=u and not retired and work_day between l.start_day and l.end_day
      and (ends<=now() or absence is not null or exists(select from attendance where assignment=s.id)))
      then raise exception 'Choose dates without attendance or past shifts';end if;
    insert into leave_requests(actor,kind,start_day,end_day,reason)
      values(u,required(p->>'kind'),l.start_day,l.end_day,required(p->>'reason')) returning id into result_;
  else
    select * into l from leave_requests where id=required(p->>'id')::uuid and status='Pending'
      and (actor=u or r in ('Owner','Manager'));
    if not found then raise exception 'Pending leave request unavailable';end if;
    if op='cancel_leave' then
      if l.actor<>u then raise exception 'Only the requester can cancel';end if;
      l.status:='Cancelled';
    else
      if r not in ('Owner','Manager') or l.actor=u then raise exception 'Manager approval required';end if;
      l.status:=required(p->>'status');
      if l.status='Approved' then l.covers:=approve_leave(l,p->'covers');
      elsif l.status='Rejected' then perform required(note);
      else raise exception 'Choose approve or reject';end if;
    end if;
    update leave_requests set status=l.status,decided_by=u,decided_at=clock_timestamp(),
      decision_note=note,covers=l.covers where id=l.id returning id into result_;
  end if;
  insert into requests(id,actor,command,result) values(request_id,u,p,result_);
  update public.nh_updates set version=version+1;
  return result_;
end $$;

create function public.nh_read(lo date default nh.day(),hi date default nh.day(),screen text default 'Full')
returns jsonb language plpgsql stable security definer set search_path=nh,pg_temp as $$
declare u uuid:=auth.uid(); lead_ boolean:=my_role() in ('Owner','Manager');
  data_ jsonb:=nh.read_before_leave(lo,hi,screen);
begin
  if lead_ then
    data_:=data_||jsonb_build_object('pendingLeave',(select count(*) from leave_requests where status='Pending'));
  end if;
  if screen in ('Full','Leave Requests') then
    data_:=data_||jsonb_build_object('leaveRequests',(
      select jsonb_agg(to_jsonb(l)||jsonb_build_object('assignments',
        case when lead_ and l.status='Pending' then (
          select jsonb_agg(jsonb_build_object('id',s.id,'day',s.work_day,'training',s.training and not s.counted,
            'available',case when s.actor=any(d.outgoing) then d.available end) order by s.work_day)
          from schedule s left join change_days d on s.work_day=d.work_day
          where s.actor=l.actor and not s.retired and s.work_day between l.start_day and l.end_day
        ) end) order by (l.status='Pending') desc,l.created_at desc)
        from leave_requests l where lead_ or l.actor=u));
  end if;
  return data_;
end $$;
revoke all on function public.nh_write(uuid,jsonb),public.nh_read(date,date,text) from public,anon;
grant execute on function public.nh_write(uuid,jsonb),public.nh_read(date,date,text) to authenticated;
