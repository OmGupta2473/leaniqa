begin;
do $$
declare
  v_owner uuid := gen_random_uuid();
  v_gym_id uuid;
  v_gym_name text;
begin
  -- auth.users: id, email, encrypted_password, timestamps, aud, and role supplied.
  insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
  values(v_owner,v_owner||'@pending.test','',now(),now(),now(),'authenticated','authenticated');

  select g.gym_id, g.gym_name
    into v_gym_id, v_gym_name
    from public.create_gym_pending(v_owner,'  Unique Gym 42702  ') g;

  if v_gym_id is null or v_gym_name <> 'Unique Gym 42702' then
    raise exception 'create_gym_pending did not create and return the pending gym';
  end if;

  if not exists (
    select 1
      from public.gyms g
     where g.id=v_gym_id
       and g.owner_id=v_owner
       and g.status='pending_payment'
  ) then
    raise exception 'created gym has wrong owner or status';
  end if;

  select g.gym_id
    into v_gym_id
    from public.create_gym_pending(v_owner,'  Renamed Gym 42702  ') g;

  if not exists (
    select 1
      from public.gyms g
     where g.owner_id=v_owner
       and g.status='pending_payment'
       and g.name='Renamed Gym 42702'
  ) then
    raise exception 'create_gym_pending did not reuse and rename the pending gym';
  end if;

  begin
    perform * from public.create_gym_pending(v_owner,repeat('x',121));
    raise exception 'overlong pending gym name was allowed';
  exception when others then
    if sqlerrm not like '%invalid_name%' then raise; end if;
  end;
end $$;
rollback;
