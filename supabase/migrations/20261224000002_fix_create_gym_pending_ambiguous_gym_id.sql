-- Recovered 2026-12-26 from supabase_migrations.schema_migrations in production.
-- The file was missing from local git even though the migration had been applied
-- to prod, blocking `supabase db push` with "Remote migration versions not found".
-- This is the exact statement set that was applied. A subsequent migration
-- (20261225000000) rewrites create_gym_pending with the `return next` form,
-- fixing the ambiguity that this migration still left in place.

-- Fix SQLSTATE 42702 in create_gym_pending.
-- The prior function body mixed an OUT parameter named gym_id with table
-- columns named gym_id. Qualify table references and use a dedicated local
-- v_gym_id variable. The RPC signature and returned gym_id/gym_name shape
-- remain unchanged.

create or replace function public.create_gym_pending(p_owner uuid, p_name text)
returns table(gym_id uuid, gym_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(p_name);
  v_gym_id uuid;
begin
  if p_owner is null then
    raise exception 'invalid_owner';
  end if;
  if v_name is null or length(v_name) not between 1 and 120 then
    raise exception 'invalid_name';
  end if;
  if not exists (
    select 1
      from auth.users as u
     where u.id = p_owner
  ) then
    raise exception 'invalid_owner';
  end if;

  select g.id
    into v_gym_id
    from public.gyms as g
   where g.owner_id = p_owner
     and g.status = 'pending_payment'
   order by g.created_at desc
   limit 1
  for update;

  if v_gym_id is not null then
    update public.gyms as g
       set name = v_name
     where g.id = v_gym_id;
  else
    insert into public.gyms as g (name, owner_email, owner_id, status)
      select v_name, u.email, p_owner, 'pending_payment'
        from auth.users as u
       where u.id = p_owner
     returning g.id into v_gym_id;

    insert into public.gym_owners as go (gym_id, user_id, role)
      values (v_gym_id, p_owner, 'creator')
      on conflict (gym_id, user_id) do nothing;
  end if;

  return query
  select g.id as gym_id, g.name as gym_name
    from public.gyms as g
   where g.id = v_gym_id;
end;
$$;

revoke all on function public.create_gym_pending(uuid,text) from public, anon, authenticated;

grant execute on function public.create_gym_pending(uuid,text) to service_role;