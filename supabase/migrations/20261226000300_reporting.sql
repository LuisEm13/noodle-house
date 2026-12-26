create view nh.drawers as
 select s.*,p.cash,p.gcash,p.maya,p.transactions,r.refunds,f.cash_in,f.cash_out,
 s.opening+p.cash+f.cash_in-f.cash_out-r.refunds expected,s.actual-(s.opening+p.cash+f.cash_in-f.cash_out-r.refunds) variance
 from nh.shifts s cross join lateral (
 select coalesce(sum(amount) filter(where method='Cash'),0) cash,coalesce(sum(amount) filter(where method='GCash'),0) gcash,coalesce(sum(amount) filter(where method='Maya'),0) maya,count(*) transactions from nh.payments where shift=s.id
 ) p cross join lateral (select coalesce(sum(r.amount),0) refunds from nh.refunds r join nh.allocations a on a.id=r.allocation join nh.payments p on p.id=a.payment where r.shift=s.id and p.method='Cash') r
 cross join lateral (select coalesce(sum(amount) filter(where amount>0),0) cash_in, -coalesce(sum(amount) filter(where amount<0),0) cash_out from nh.funds where shift=s.id) f;
create view nh.ledger as
 select created_at,method,amount,'Collection' kind from nh.payments
 union all select r.created_at,p.method,-r.amount,'Refund' from nh.refunds r join nh.allocations a on a.id=r.allocation join nh.payments p on p.id=a.payment
 union all select created_at,method,amount,kind from nh.funds where kind not in ('Drawer in','Drawer out');
create function nh.summary(lo date,hi date) returns jsonb language sql stable set search_path=nh,pg_temp as $$
 with sales as (
 select coalesce(sum(gross+fee),0) gross,coalesce(sum(discount),0) discounts,coalesce(sum(tax),0) tax,
 count(*) orders, count(*) filter(where status='Completed') completed, count(*) filter(where due>0) unpaid,
 coalesce(sum(due),0) outstanding,round(coalesce(sum(cogs) filter(where consumed),0),2) cogs,coalesce(sum(units),0) units
 from bills where day(created_at) between lo and hi and status not in ('Held','Voided','Cancelled')
 ),flow as (
 select coalesce(sum(amount) filter(where method='Cash' and kind='Collection'),0) cash,
 coalesce(sum(amount) filter(where method='GCash' and kind='Collection'),0) gcash,
 coalesce(sum(amount) filter(where method='Maya' and kind='Collection'),0) maya,
 -coalesce(sum(amount) filter(where kind='Supplier'),0) purchases,
 -coalesce(sum(amount) filter(where kind='Expense'),0) expenses,
 coalesce(sum(amount),0) cash_flow,
 -coalesce(sum(amount) filter(where kind='Refund' and method='Cash'),0) cash_refunds
 from ledger where day(created_at) between lo and hi
 ),totals as (
 select sales.*,flow.*,
 (select count(*) from orders where status in ('Cancelled','Voided') and day(created_at) between lo and hi and exists(select from lines l join usage u on u.line=l.id where l.ticket=orders.id)) cancelled,
 (select coalesce(sum(r.amount),0) from refunds r join allocations a on a.id=r.allocation join orders o on o.id=a.ticket where o.status not in ('Cancelled','Voided') and day(r.created_at) between lo and hi) refunds,
 (select coalesce(sum(amount),0) from expenses where category='Employee Salary' and day(approved) between lo and hi) salary,
 (select coalesce(round(sum(qty*cost),2),0) from waste where day(approved) between lo and hi) loss
 from sales,flow
 ),profits as (select *,gross-discounts-refunds net,gross-discounts-refunds-cogs profit,gross-discounts-refunds-cogs-expenses-loss operating from totals)
 select to_jsonb(p)||jsonb_build_object('margin',coalesce(round(100*operating/nullif(net,0),2),0),'gross_margin',coalesce(round(100*profit/nullif(net,0),2),0)) from profits p
$$;
create function nh.snapshot(d date) returns jsonb language sql stable set search_path=nh,pg_temp as $$
 select jsonb_build_object('summary',summary(d,d),'shifts',coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('name',e.name)) from drawers s join staff e on e.id=s.actor where day(s.created_at)=d),'[]'),
 'balances',(select jsonb_object_agg(method,balance) from (select method,sum(amount) balance from ledger where day(created_at)<=d group by method) a))
$$;
-- One pass per ledger for multi-period trend charts.
create view nh.daily as
 with events as (
 select nh.day(created_at) d,gross+fee gross,discount,0 refunded,case when consumed then cogs else 0 end cost,0 expense,0 loss,1 orders from nh.bills where status not in ('Held','Cancelled','Voided')
 union all select nh.day(r.created_at),0,0,r.amount,0,0,0,0 from nh.refunds r join nh.allocations a on a.id=r.allocation join nh.orders o on o.id=a.ticket where o.status not in ('Cancelled','Voided')
 union all select nh.day(approved),0,0,0,0,amount,0,0 from nh.expenses where approved is not null
 union all select nh.day(approved),0,0,0,0,0,qty*cost,0 from nh.waste where approved is not null
 )
 select d,sum(gross) gross,sum(gross-discount-refunded) sales,sum(orders) orders,sum(cost) cost,sum(expense) expenses,sum(loss) loss,
 sum(gross-discount-refunded-cost-expense-loss) operating from events group by d;
create function public.nh_read(lo date default nh.day(),hi date default nh.day(),screen text default 'Full') returns jsonb language plpgsql stable security definer set search_path=nh,pg_temp as $$
declare u uuid:=auth.uid(); r role:=my_role(); lead_ boolean:=r in ('Owner','Manager'); clerk boolean:=r='Cashier'; kitchen boolean:=r='Kitchen'; a jsonb; since_ date:=least(lo-14,lo-(hi-lo+1));
begin
 if r is null then raise exception 'Employee account inactive or missing';end if;
 if lo is null or hi is null or hi<lo or hi-lo>730 then raise exception 'Invalid date range';end if;
 a:=jsonb_build_object(
 'me',(select to_jsonb(e) from staff e where id=u),
 'settings',(select case when kitchen then jsonb_build_object('name',data->'name','logo',data->'logo','hours',data->'hours','late',data->'late') else data end from settings),
 'staff',(select jsonb_agg(case when r='Owner' then to_jsonb(e) else jsonb_build_object('id',id,'name',name,'role',role,'active',active) end) from staff e where lead_ or id=u or clerk),
 'attendance',(select jsonb_agg(e order by created_at desc) from attendance e where (lead_ or actor=u) and (finished is null or day(created_at) between lo and hi)),
 'schedule',(select jsonb_agg(e order by starts) from schedule e where (lead_ or actor=u) and day(starts) between lo-31 and hi+62),
 'orders',(select jsonb_agg(
 (case when kitchen then jsonb_build_object('id',o.id,'number',o.number,'kind',o.kind,'created_at',o.created_at,'status',o.status,'details',jsonb_build_object('note',o.details->'note'))
 when lead_ then to_jsonb(o) else to_jsonb(o)-'cogs' end)||
 jsonb_build_object('lines',(select jsonb_agg(case when kitchen then to_jsonb(l)-array['cost','price','discount'] when clerk then to_jsonb(l)-'cost' else to_jsonb(l) end order by l.id) from lines l where l.ticket=o.id),
 'history',(select jsonb_agg(case when kitchen then to_jsonb(h)-'reason' else to_jsonb(h) end order by created_at) from history h where h.ticket=o.id),
 'payments',case when not kitchen then (select jsonb_agg(to_jsonb(p)||jsonb_build_object('allocation',x.id,'portion',x.amount,'refunds',(select jsonb_agg(z) from refunds z where z.allocation=x.id))) from allocations x join payments p on p.id=x.payment where x.ticket=o.id) end)
 order by o.created_at desc) from bills o where
 (lead_ or (clerk and (o.actor=u or (o.customer is not null and o.due>0))) or (kitchen and o.status not in ('Held','Cancelled','Voided'))) and
 (day(o.created_at) between (case when lead_ then lo-1 else lo end) and hi or o.status not in ('Completed','Cancelled','Voided') or (not kitchen and o.due>0) or exists(select from allocations x join payments p on p.id=x.payment where x.ticket=o.id and day(p.created_at) between lo and hi)))
 );
 if kitchen then return a;end if;
 a:=a||jsonb_build_object(
 'categories',(select jsonb_agg(c order by name) from categories c where lead_ or active),
 'products',(select jsonb_agg((case when lead_ then to_jsonb(m) else to_jsonb(m)-array['cost','packaging'] end)||jsonb_build_object('options',(select jsonb_agg(i.name) from recipe z join ingredients i on z.ingredient=i.id where z.product=m.id and z.optional and i.active and i.stock-i.reserved>=z.qty)) order by code) from menu m where lead_ or (active and enabled)),
 'customers',(select jsonb_agg(to_jsonb(c)||case when lead_ and screen='Customers' then jsonb_build_object('stats',(select jsonb_build_object('orders',count(*),'purchases',coalesce(sum(total-refunded),0),'outstanding',coalesce(sum(due),0),'last',max(created_at)) from bills where customer=c.id and status not in ('Held','Voided','Cancelled'))) else '{}'::jsonb end order by name) from customers c where lead_ or active),
 'shifts',(select jsonb_agg(s order by created_at desc) from drawers s where (lead_ or actor=u) and (closed is null or day(created_at) between lo and hi)),
 'funds',(select jsonb_agg(f order by created_at desc) from funds f where day(created_at) between lo and hi and (r='Owner' or (lead_ and kind in ('Drawer in','Drawer out','Supplier','Expense')) or (actor=u and shift is not null))));
 if not lead_ then return a;end if;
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
