-- Extend only original demo rosters. Keep assignment IDs for open punches
-- and preserve completed, manually edited and requested shifts.
do $$
declare h nh.rosters%rowtype; boss uuid;
begin
  select id into boss from nh.staff where role='Owner' and active and email='owner@demo.local';
  if boss is null then return; end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform set_config('nh.action','Demo shift hours',true);
  for h in
    select r.* from nh.rosters r
    where r.work_day>=nh.day() and r.revision=1 and r.kind='Regular'
      and r.plan->>'start'='09:00' and r.plan->>'end'='17:00'
      and exists(select from nh.audit where entity='rosters' and record_id=r.id::text and action='Demo schedule')
      and not exists(select from nh.closings where day=r.work_day)
      and not exists(select from nh.schedule s left join nh.attendance a on a.assignment=s.id
        where s.roster=r.id and (s.absence is not null or a.finished is not null))
      and not exists(select from nh.schedule s join nh.schedule other on other.actor=s.actor and other.id<>s.id
        where s.roster=r.id and not other.retired and other.starts < (r.work_day+time '21:00') at time zone 'Asia/Manila'
        and other.ends>s.ends)
      and not exists(select from nh.shift_changes c where c.status='Pending'
        and r.work_day in (c.work_day,c.proposed_day))
  loop
    update nh.schedule set ends=(h.work_day+time '21:00') at time zone 'Asia/Manila'
      where roster=h.id and not retired;
    update nh.rosters set plan=plan||jsonb_build_object('end','21:00'),
      revision=revision+1,reason='Demo shift updated to 9 AM – 9 PM',changed_by=boss,changed_at=now()
      where id=h.id;
  end loop;
end $$;
