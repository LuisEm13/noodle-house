-- Local food cart example. On-hand amounts are the remaining stock after the sample sales.
update nh.ingredients i set
  stock = s.remaining,
  minimum = s.reorder_at,
  expiry = case i.name when 'Bean Sprouts' then nh.day()+2 when 'Fresh Noodles' then nh.day()+4 end
from (values
  ('Fresh Noodles',3000,900), ('Pork Siomai',30,12), ('Beef Siomai',18,9),
  ('Wonton Siomai',6,9), ('Sharksfin Siomai',12,6), ('Beef Balls',16,8),
  ('Bean Sprouts',600,180), ('Soy Sauce',450,120), ('Chili Garlic',120,40),
  ('Teriyaki Sauce',180,60), ('Cooking Oil',350,100), ('Beef Strips',325,130),
  ('Paper Bowls',32,10), ('Plastic Forks',35,10), ('Chopsticks',15,5),
  ('Plastic Bags',5,6), ('Bottled Water',10,4), ('Soft Drinks',8,4)
) s(name,remaining,reorder_at) where i.name=s.name;

insert into nh.customers(name,data) values ('Miguel Garcia','{}'),('Sofia Reyes','{}'),('Paolo Cruz','{}');
update nh.settings set data=data||'{"max_discount":10}';

do $$
declare
  cashier uuid := (select id from nh.staff where email='cashier@demo.local');
  opened timestamptz; day_start timestamptz; ts timestamptz;
  sid uuid; tid uuid; pid uuid; line_id uuid; exp uuid;
  n int; q int; code_ text; p nh.menu%rowtype;
  m nh.method; st text; buyer text; amount numeric;
  category_ text; description_ text;
begin
  for d in reverse 6..0 loop
    day_start := (nh.day()-d)::timestamp at time zone 'Asia/Manila';
    opened := day_start + interval '9 hours';
    if d=0 then
      opened := greatest(day_start, least(opened, now()-interval '90 minutes'));
    end if;
    insert into nh.shifts(actor,opening,terminal,created_at)
      values(cashier,300,'Front counter',opened) returning id into sid;

    n := (array[8,7,10,6,9,5,8])[d+1];
    for z in 1..n loop
      ts := opened + interval '12 hours' * (z-0.5)/n;
      if d=0 then
        ts := opened + (now()-opened) * (z-0.5)/n;
        if z>=n-1 then ts := greatest(ts,now()-(1+3*(n-z))*interval '1 minute'); end if;
      end if;
      st := case when d=0 and z=n then 'Confirmed'
                 when d=0 and z=n-1 then 'Preparing' else 'Completed' end;
      buyer := (array['Mia',null,'Carlo','Bea',null,'Jun','Grace','Ben','Joy',null])[1+(z+d-1)%10];
      insert into nh.orders(actor,number,kind,details,status,consumed,created_at)
        values(cashier,'NH-'||nextval('nh.ticket'),
          case when (z+d)%3=0 then 'Dine-in' else 'Takeout' end,
          jsonb_strip_nulls(jsonb_build_object('name',buyer)),st,true,ts) returning id into tid;

      -- Most customers buy one serving. Some share two or add a drink.
      code_ := 'NH'||(array[102,101,108,109,103,102,107,104,106,102,105,103])[1+(z+3*d-1)%12];
      amount := 0;
      for p in select * from nh.menu where code=code_ or (z=1 and code='NH115') loop
        q := case when z=4 and d%2=0 then 2 else 1 end;
        amount := amount + p.price*q;
        insert into nh.lines(ticket,product,name,category,qty,price,cost,discount)
          values(tid,p.id,p.name,p.category_name,q,p.price,p.cost*q,0) returning id into line_id;
        insert into nh.usage(line,ingredient,qty,cost)
          select line_id,i.id,q*r.qty,i.cost from nh.recipe r
          join nh.ingredients i on i.id=r.ingredient where r.product=p.id and not r.optional;
      end loop;
      update nh.orders set gross=amount where id=tid;
      insert into nh.history(ticket,status,actor,created_at) values(tid,st,cashier,ts);

      -- Imported example receipts only. Interactive GCash checkouts still require a photo.
      m := case when z in (3,7) then 'GCash' when z=5 and d%2=0 then 'Maya' else 'Cash' end;
      insert into nh.payments(number,method,amount,tendered,actor,shift,created_at,reference)
        values('TX-'||nextval('nh.transaction_no'),m,amount,
          case when m='Cash' then ceil(amount/50)*50 else amount end,cashier,sid,ts,
          case when m<>'Cash' then 'DEMO-'||d||'-'||z end) returning id into pid;
      insert into nh.allocations(payment,ticket,amount) values(pid,tid,amount);
    end loop;

    select * into category_,description_,amount from (values
      ('Transportation','Tricycle fare to the market',40),
      ('Cleaning Supplies','Dishwashing liquid',35),
      ('Water','Drinking water refill',30),
      ('Transportation','Jeepney fare for supplies',28),
      ('Cleaning Supplies','Sponges and soap',45),
      ('Other Operating Expenses','Receipt paper roll',25),
      ('Transportation','Tricycle fare for restocking',50)
    ) as expenses(category,description,cost) offset d limit 1;
    insert into nh.expenses(category,description,amount,method,drawer,status,actor,created_at,approved)
      values(category_,description_,amount,'Cash',false,'Approved',cashier,opened,opened) returning id into exp;
    insert into nh.funds(kind,amount,method,reason,expense,actor,created_at)
      values('Expense',-amount,'Cash',description_,exp,cashier,opened);
    if d>0 then
      update nh.shifts set actual=(select expected from nh.drawers where id=sid),
        closed=opened+interval '12 hours' where id=sid;
    end if;
  end loop;
end$$;
