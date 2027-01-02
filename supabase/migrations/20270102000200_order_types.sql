-- Block new delivery sales and holds without rewriting historical tickets.
-- Prior orders can still be settled, completed, voided or resumed.
create function nh.check_order_kind() returns trigger
language plpgsql set search_path=nh,pg_temp as $$
begin
  if new.kind not in ('Dine-in','Takeout') then
    raise exception 'Choose Dine-in or Takeout';
  end if;
  return new;
end $$;
revoke all on function nh.check_order_kind() from public,anon,authenticated;
create trigger order_kind before insert or update of kind on nh.orders
  for each row execute function nh.check_order_kind();
