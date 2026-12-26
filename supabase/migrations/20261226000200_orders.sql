create view nh.bills as
 select o.id,o.number,o.actor,o.customer,o.kind,o.details,o.status,o.gross,o.discount,o.fee,o.tax,o.total,o.consumed,o.created_at, coalesce(a.paid,0) paid,coalesce(a.refunded,0) refunded,
 case when status in ('Cancelled','Voided','Held') then 0 else total-coalesce(a.paid,0) end due,
 coalesce(c.cost,0) cogs,coalesce(c.units,0) units
 from nh.orders o left join (
 select ticket,sum(amount) paid,sum((select sum(r.amount) from nh.refunds r where r.allocation=a.id)) refunded from nh.allocations a group by ticket
 ) a on a.ticket=o.id left join (select ticket,sum(cost) cost,sum(qty) units from nh.lines group by ticket) c on c.ticket=o.id;
create view nh.menu as
 select p.*,c.name category_name,c.active enabled,coalesce(sum(r.qty*i.cost) filter(where not r.optional),0) cost,
 coalesce(sum(r.qty*i.cost) filter(where not r.optional and i.category in ('Packaging','Supplies','Consumables')),0) packaging,
 coalesce(min(case when i.active then floor((i.stock-i.reserved)/r.qty) else 0 end) filter(where not r.optional),0) servings
 from nh.products p join nh.categories c on c.id=p.category left join nh.recipe r on r.product=p.id left join nh.ingredients i on i.id=r.ingredient group by p.id,c.id;
create function nh.consume(t uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
declare u record;
begin
 update orders set consumed=true where id=t and not consumed;
 if not found then raise exception 'Stock already deducted'; end if;
 for u in select s.* from usage s join lines l on s.line=l.id where l.ticket=t loop
 update ingredients set stock=stock-u.qty,reserved=reserved-u.qty,updated_at=now() where id=u.ingredient;
 insert into movements(ingredient,qty,cost,usage_id,reason,actor) values(u.ingredient,-u.qty,u.cost,u.id,'Sale',auth.uid());
 end loop;
end $$;
create function nh.make_order(p jsonb,cfg jsonb,holding boolean) returns uuid language plpgsql set search_path=nh,pg_temp as $$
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
 if nh.my_role()='Cashier' and d>prod.price*q*(cfg->>'max_discount')::numeric/100 then raise exception 'Discount exceeds cashier limit'; end if;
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
create function nh.pay(ids uuid[],payments_ jsonb,cfg jsonb,s uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
declare m method; a numeric; left_ numeric; part numeric; j jsonb; b record; payment_id uuid; cash numeric;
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
 insert into payments(number,method,amount,tendered,reference,actor,shift) values((cfg->>'payment_prefix')||'-'||nextval('transaction_no'),m,a,cash,case when m<>'Cash' then trim(j->>'reference') end,auth.uid(),s) returning id into payment_id;
 left_:=a;
 for b in select * from bills where id=any(ids) and due>0 and (nh.my_role()<>'Cashier' or actor=auth.uid() or customer is not null) order by created_at,id loop
 part:=least(left_,b.due);
 insert into allocations(payment,ticket,amount) values(payment_id,b.id,part);
 left_:=left_-part;exit when left_=0;
 end loop;
 if left_>0 then raise exception 'Payment exceeds the outstanding balance';end if;
 end loop;
end $$;
create function nh.reverse_payment(a uuid,amount_ numeric,why text,s uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
declare m method; bal numeric;
begin
 select p.method,x.amount-coalesce((select sum(amount) from refunds where allocation=a),0) into strict m,bal from allocations x join payments p on x.payment=p.id where x.id=a;
 if amount_>bal then raise exception 'Refund exceeds original collection';end if;
 if m='Cash' and s is null then raise exception 'Open a shift for cash refunds';end if;
 insert into refunds(allocation,amount,reason,actor,shift) values(a,amount_,required(why),auth.uid(),s);
end $$;
create function nh.transition(t uuid,new_status text,why text,s uuid) returns void language plpgsql set search_path=nh,pg_temp as $$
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
 if nh.my_role()='Cashier' and (o.actor<>auth.uid() or new_status<>'Completed') then raise exception 'Kitchen access required';end if;
 if not o.consumed and new_status='Preparing' then perform consume(t);end if;
 else raise exception 'Invalid order transition';end if;
 update orders set status=new_status where id=t;
 insert into history(ticket,status,reason,actor) values(t,new_status,why,auth.uid());
end $$;
