-- Single shop. Only the RPCs and the content-free refresh signal are exposed.
create schema nh;
revoke all on schema nh from public, anon, authenticated;
create type nh.role as enum ('Owner','Manager','Cashier','Kitchen');
create type nh.method as enum ('Cash','GCash','Maya','Bank');
create function nh.day(t timestamptz default now()) returns date language sql stable as $$ select (t at time zone 'Asia/Manila')::date $$;
create function nh.required(v text) returns text language plpgsql immutable as $$
begin if coalesce(trim(v),'')='' then raise exception 'Required value missing'; end if; return trim(v); end $$;
create function nh.positive(v text) returns numeric language plpgsql immutable as $$
begin if not(coalesce(v,'') ~ '^[0-9]{1,10}(\.[0-9]{1,6})?$' and v::numeric>0) then raise exception 'Enter a positive amount'; end if; return v::numeric; end $$;
create function nh.units(q numeric,u text,target text) returns numeric language plpgsql immutable as $$
begin
 if u=target or u is null or u='' then return q;
 elsif (u,target) in (('kg','g'),('L','ml')) then return q*1000;
 elsif (target,u) in (('kg','g'),('L','ml')) then return q/1000;
 else raise exception 'Incompatible units'; end if;
end $$;
create table nh.staff(
 id uuid primary key references auth.users, name text not null, email text unique not null, role nh.role not null, active boolean not null default true,
 data jsonb not null default '{}', created_at timestamptz default now());
create function nh.my_role() returns nh.role stable security definer language sql set search_path='' as $$
 select role from nh.staff where id=auth.uid() and active $$;
create table nh.settings(id boolean primary key default true check(id), data jsonb not null);
insert into nh.settings(data) values ('{"name":"Noodle House","logo":"/logo.webp","tax":0,"max_discount":0,"prefix":"NH","payment_prefix":"TX","stage":"Confirmed","expiry":7,"width":"80","footer":"Thank you for visiting Noodle House!","methods":["Cash","GCash","Maya"],"late":5,"hours":8,"currency":"PHP","timezone":"Asia/Manila","valuation":"Weighted average"}');
create table nh.categories(id uuid primary key default gen_random_uuid(),name text unique not null,active boolean not null default true);
insert into nh.categories(name) values ('Fried Noodles'),('Siomai'),('Toppings'),('Add-ons'),('Drinks'),('Combo Meals');
create table nh.suppliers(id uuid primary key default gen_random_uuid(), name text not null, data jsonb not null default '{}', active boolean not null default true, created_at timestamptz default now());
create table nh.customers(id uuid primary key default gen_random_uuid(), name text not null, data jsonb not null default '{}', active boolean not null default true, created_at timestamptz default now());
create table nh.ingredients(id uuid primary key default gen_random_uuid(),name text unique not null, category text not null, unit text not null check(unit in ('g','kg','ml','L','pcs','packs','bottles','boxes')),
 stock numeric(18,6) not null default 0 check(stock>=0), reserved numeric(18,6) not null default 0 check(reserved between 0 and stock), minimum numeric not null default 0 check(minimum>=0), cost numeric(18,8) not null check(cost>=0),
 expiry date, supplier uuid references nh.suppliers, active boolean not null default true, updated_at timestamptz default now());
create table nh.products(id uuid primary key default gen_random_uuid(),name text not null,code text unique not null, category uuid not null references nh.categories,
 price numeric(14,2) not null check(price>0),image text,description text, available boolean not null default true,active boolean not null default true,addon boolean not null default false,created_at timestamptz default now());
create table nh.recipe(id uuid primary key default gen_random_uuid(), product uuid not null references nh.products, ingredient uuid not null references nh.ingredients,qty numeric(18,6) not null check(qty>0),optional boolean not null default false,unique(product,ingredient));
create table nh.shifts(id uuid primary key default gen_random_uuid(), actor uuid not null references nh.staff, terminal text not null, opening numeric(14,2) not null check(opening>=0),created_at timestamptz default now(),closed timestamptz, actual numeric(14,2) check(actual>=0), remarks text);
create unique index single_shift on nh.shifts(actor) where closed is null;
create sequence nh.ticket start 1001;
create sequence nh.transaction_no start 10001;
create table nh.orders(id uuid primary key default gen_random_uuid(), number text unique not null, actor uuid not null references nh.staff,customer uuid references nh.customers, kind text not null check(kind in ('Dine-in','Takeout','Delivery')), details jsonb not null,
 status text not null check(status in ('Held','Pending','Confirmed','Preparing','Ready','Completed','Cancelled','Voided')),
 gross numeric(14,2) not null default 0,discount numeric(14,2) not null default 0 check(discount>=0), fee numeric(14,2) not null default 0 check(fee>=0),tax numeric(14,2) not null default 0 check(tax>=0),
 total numeric generated always as (gross-discount+fee+tax) stored,consumed boolean not null default false, created_at timestamptz not null default now());
alter table nh.orders add column draft uuid unique;
create index recent on nh.orders(created_at desc);
create index customer_orders on nh.orders(customer);
create table nh.lines(id uuid primary key default gen_random_uuid(),ticket uuid not null references nh.orders,product uuid not null references nh.products, name text not null, category text not null,qty integer not null check(qty between 1 and 999),price numeric(14,2) not null,discount numeric(14,2) not null check(discount between 0 and qty*price),note text, extras jsonb default '[]',cost numeric(14,4) not null default 0);
create index tickets on nh.lines(ticket);
create table nh.usage(id uuid primary key default gen_random_uuid(),line uuid not null references nh.lines,ingredient uuid not null references nh.ingredients,qty numeric(18,6) not null check(qty>0),cost numeric(18,8) not null,unique(line,ingredient));
create table nh.history(id uuid primary key default gen_random_uuid(),ticket uuid not null references nh.orders,status text not null,reason text,actor uuid not null references nh.staff,created_at timestamptz default now());
create index changes on nh.history(ticket);
create table nh.payments(id uuid primary key default gen_random_uuid(), number text unique not null,method nh.method not null,amount numeric(14,2) not null check(amount>0), tendered numeric(14,2) not null check(tendered>=amount),reference text,actor uuid not null references nh.staff, shift uuid references nh.shifts,created_at timestamptz not null default now(),check(method='Cash' or nullif(trim(reference),'') is not null));
create unique index unique_receipt on nh.payments(method,lower(trim(reference))) where method<>'Cash';
create table nh.allocations(id uuid primary key default gen_random_uuid(),payment uuid not null references nh.payments,ticket uuid not null references nh.orders,amount numeric(14,2) not null check(amount>0),unique(ticket,payment));
create table nh.refunds(id uuid primary key default gen_random_uuid(),allocation uuid not null references nh.allocations, amount numeric(14,2) not null check(amount>0),reason text not null,actor uuid not null references nh.staff, shift uuid references nh.shifts,created_at timestamptz default now());
create index reversals on nh.refunds(allocation);
create table nh.purchases(id uuid primary key default gen_random_uuid(),number text unique not null,supplier uuid not null references nh.suppliers,status text default 'Pending' check(status in ('Pending','Received','Cancelled')),attachment text,actor uuid not null references nh.staff,created_at timestamptz default now(),received timestamptz);
create table nh.purchase_items(id uuid primary key default gen_random_uuid(),purchase uuid not null references nh.purchases,ingredient uuid not null references nh.ingredients,qty numeric(18,6) not null check(qty>0),cost numeric(18,8) not null check(cost>0),expiry date);
create table nh.expenses(id uuid primary key default gen_random_uuid(),category text not null,description text not null,amount numeric(14,2) not null check(amount>0),method nh.method not null,drawer boolean not null,recurrence text,attachment text,status text default 'Pending',actor uuid not null references nh.staff,created_at timestamptz default now(),approved timestamptz);
create table nh.funds(id uuid primary key default gen_random_uuid(),kind text not null,amount numeric(14,2) not null check(amount<>0),method nh.method not null,reason text not null, contributor text,share numeric check(share between 0 and 100),purchase uuid references nh.purchases,expense uuid unique references nh.expenses,shift uuid references nh.shifts,actor uuid not null references nh.staff,created_at timestamptz default now());
create table nh.waste(id uuid primary key default gen_random_uuid(),ingredient uuid not null references nh.ingredients,qty numeric(18,6) not null check(qty>0),cost numeric(18,8) not null, reason text not null,actor uuid not null references nh.staff,approved_by uuid references nh.staff,approved timestamptz,ticket uuid references nh.orders,created_at timestamptz default now());
create table nh.movements(id uuid primary key default gen_random_uuid(),ingredient uuid not null references nh.ingredients,qty numeric(18,6) not null,cost numeric(18,8) not null,reason text not null,usage_id uuid references nh.usage,purchase_item uuid unique references nh.purchase_items,waste uuid unique references nh.waste,actor uuid not null references nh.staff,created_at timestamptz default now(),unique(usage_id,reason));
create index ingredient_log on nh.movements(ingredient,created_at);
create table nh.attendance(id uuid primary key default gen_random_uuid(),actor uuid not null references nh.staff,created_at timestamptz not null default now(),finished timestamptz,breaks int default 0 check(breaks>=0),check(finished is null or finished>created_at+breaks*interval '1 minute'));
create unique index single_clock on nh.attendance(actor) where finished is null;
create table nh.schedule(id uuid primary key default gen_random_uuid(),actor uuid not null references nh.staff,starts timestamptz not null,ends timestamptz not null check(ends>starts),note text);
create table nh.closings(id uuid primary key default gen_random_uuid(),day date unique not null,status text not null check(status in ('Pending review','Reconciled','Closed')),snapshot jsonb not null,actor uuid not null references nh.staff,created_at timestamptz default now());
create table nh.audit(id uuid primary key default gen_random_uuid(),actor uuid references nh.staff,employee text,action text not null,entity text not null,record_id text,before_value jsonb,after_value jsonb,reason text,created_at timestamptz default clock_timestamp());
create index log_time on nh.audit(created_at desc);
create table nh.requests(id uuid primary key,actor uuid not null references nh.staff,command jsonb not null,result uuid,created_at timestamptz default now());
create table public.nh_updates(id bool primary key default true check(id),version bigint not null default 0);
insert into public.nh_updates default values;
alter table public.nh_updates enable row level security;
revoke all on public.nh_updates from anon,authenticated;
grant select on public.nh_updates to authenticated;
create policy refresh_employee on public.nh_updates for select to authenticated using (nh.my_role() is not null);
do $$begin
 if exists(select from pg_publication where pubname='supabase_realtime') then alter publication supabase_realtime add table public.nh_updates; end if;
end$$;
create function nh.track() returns trigger language plpgsql set search_path=nh,pg_temp as $$
begin
 insert into audit(actor,employee,action,entity,record_id,before_value,after_value,reason)
 values(auth.uid(),(select name from staff where id=auth.uid()),coalesce(nullif(current_setting('nh.action',true),''),tg_op),tg_table_name,coalesce(to_jsonb(new)->>'id',to_jsonb(old)->>'id'),to_jsonb(old),to_jsonb(new),current_setting('nh.reason',true));
 return null;
end $$;
do $$declare t text; begin
 for t in select tablename from pg_tables where schemaname='nh' loop
 execute format('alter table nh.%I enable row level security',t);
 -- deny all direct writes and reads. RPCs project only permitted columns.
 execute format('revoke all on nh.%I from anon,authenticated,public',t);
 if t not in ('audit','requests') then
 execute format('create trigger changes after insert or update or delete on nh.%I for each row execute function nh.track()',t);
 end if;
 end loop;
end$$;
