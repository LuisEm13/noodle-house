-- Legacy collections remain as posted. Only new GCash collections require a photo.
alter table nh.payments add column proof text;
create unique index nh_proof_once on nh.payments(proof) where proof is not null;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('nh-gcash-proofs','nh-gcash-proofs',false,3000000,array['image/jpeg']);

create policy nh_proof_upload on storage.objects for insert to authenticated
with check (
  bucket_id='nh-gcash-proofs'
  and (select nh.my_role()) in ('Owner','Manager','Cashier')
  and owner_id=(select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}[.]jpg$'
);

create policy nh_proof_read on storage.objects for select to authenticated
using (
  bucket_id='nh-gcash-proofs' and (
    (select nh.my_role()) in ('Owner','Manager') or
    ((select nh.my_role())='Cashier' and owner_id=(select auth.uid())::text)
  )
);

-- Keep the upload path on the original payment even for multiple allocations.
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
 for b in select * from bills where id=any(ids) and due>0 and (nh.my_role()<>'Cashier' or actor=auth.uid() or customer is not null) order by created_at,id loop
 part:=least(left_,b.due);
 insert into allocations(payment,ticket,amount) values(payment_id,b.id,part);
 left_:=left_-part;exit when left_=0;
 end loop;
 if left_>0 then raise exception 'Payment exceeds the outstanding balance';end if;
 end loop;
end $$;

revoke all on function nh.pay(uuid[],jsonb,jsonb,uuid) from public,anon,authenticated;
