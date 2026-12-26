-- Demo profiles only. Existing identities and prior shifts stay intact.
do $$
declare
  e record; u uuid; a uuid; b uuid; c uuid; f uuid; t uuid; boss uuid;
  d date; pair uuid[];
begin
  for e in select * from (values
    ('rina','Rina Ramos','Staff','Active'),
    ('luis','Luis Diaz','Staff','Active'),
    ('nina','Nina Lim','Trainee','Active'),
    ('joy','Joy Gomez','Staff','Inactive'),
    ('ben','Ben Flores','Staff','Resigned')
  ) as x(account,full_name,role,status) loop
    if not exists(select from auth.users where email=e.account||'@demo.local') then
      insert into auth.users(id,email) values(gen_random_uuid(),e.account||'@demo.local') returning id into u;
      insert into nh.staff(id,email,name,role,employment,active)
        values(u,e.account||'@demo.local',e.full_name,e.role::nh.role,e.status,e.status='Active');
    end if;
  end loop;
  update nh.staff set data=jsonb_build_object('date',nh.day()-case when role='Trainee' then 10 else 120 end,
    'position',case when role='Staff' then 'All-around staff' else role::text end)||data
    where email like '%@demo.local';
  select id into boss from nh.staff where role='Owner' and active order by created_at limit 1;
  select id into a from nh.staff where email='cashier@demo.local' and active and role='Staff';
  select id into b from nh.staff where email='kitchen@demo.local' and active and role='Staff';
  select id into c from nh.staff where email='rina@demo.local';
  select id into f from nh.staff where email='luis@demo.local';
  select id into t from nh.staff where email='nina@demo.local';
  if boss is null or a is null or b is null or exists(select from nh.schedule) then return;end if;
  perform set_config('request.jwt.claim.sub',boss::text,true);
  perform set_config('nh.action','Demo schedule',true);
  for n in 0..6 loop
    d:=nh.day()+n;
    pair:=case n%4 when 0 then array[a,b] when 1 then array[c,f] when 2 then array[a,c] else array[b,f] end;
    perform nh.set_roster(jsonb_build_object('date',d,'kind','Regular','start','09:00','end','21:00',
      'staff',pair,'training',case when n=0 then jsonb_build_array(jsonb_build_object('actor',t,'trainer',a)) else '[]'::jsonb end));
  end loop;
  insert into nh.training(actor,trainer,progress,evaluation,author)
    values(t,a,30,'Practiced food safety and portioning. Next up is packing orders.',boss);
  perform set_config('request.jwt.claim.sub','',true);
end$$;
