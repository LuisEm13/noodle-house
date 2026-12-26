insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('nh-images','nh-images',true,3000000,array['image/png','image/jpeg','image/webp']),
 ('nh-documents','nh-documents',false,3000000,array['image/png','image/jpeg','image/webp','application/pdf']);
create function public.nh_is_owner() returns boolean language sql stable security definer set search_path='' as $$ select coalesce(nh.my_role()='Owner',false) $$;
revoke all on function public.nh_is_owner() from public,anon;
grant execute on function public.nh_is_owner() to authenticated;
create policy nh_upload on storage.objects for insert to authenticated with check
 (bucket_id in ('nh-images','nh-documents') and (select nh.my_role()) in ('Owner','Manager'));
create function nh.is_portrait(path text) returns boolean language sql stable security definer set search_path='' as $portrait$
 select exists(select from nh.staff e where e.id=auth.uid() and active and e.data->>'photo'=path and starts_with(path,'profiles/'))
$portrait$;
revoke all on function nh.is_portrait(text) from public,anon;
grant execute on function nh.is_portrait(text) to authenticated;
create policy nh_own_portrait on storage.objects for select to authenticated using (bucket_id='nh-documents' and nh.is_portrait(name));
create policy nh_private on storage.objects for select to authenticated using
 (bucket_id='nh-documents' and (select nh.my_role()) in ('Owner','Manager'));
