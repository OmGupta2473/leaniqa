-- create_gym(p_name) — self-serve gym owner creation.
--
-- The ONLY self-serve path to insert into public.gyms. Gated on
-- current_user_has_paid_tier() — the same allow-list used by
-- generate_promo_code and redeem_promo_code, so a grandfathered
-- promo_active user is rejected (a gym code never grants owner rights).
--
-- RLS on gyms remains SELECT-only. This function is SECURITY DEFINER,
-- so its INSERT bypasses RLS as the function owner (postgres). No INSERT
-- policy is added — direct authenticated inserts continue to raise
-- insufficient_privilege (verified by Test 9 in gym_gating.sql).
--
-- Errors thrown:
--   not_authenticated
--   invalid_gym_name
--   not_subscribed       (also covers promo_active / grandfathered)
--   already_owner        (gyms_owner_id_unique enforces the same invariant)
--   email_required       (guests / phone-only users cannot be owners)
--
-- Rollback: drop function if exists public.create_gym(text);

create or replace function public.create_gym(p_name text)
returns table (gym_id uuid, gym_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_email    text;
  v_gym_id   uuid;
  v_gym_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  p_name := trim(p_name);
  if p_name is null or length(p_name) < 1 or length(p_name) > 120 then
    raise exception 'invalid_gym_name';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  -- gyms_owner_id_unique is the real guard; this exists to return a clean
  -- error code instead of a raw 23505 to the client.
  if exists (select 1 from public.gyms g where g.owner_id = v_uid) then
    raise exception 'already_owner';
  end if;

  -- owner_email is NOT NULL with a position('@' in owner_email) > 1 check.
  -- auth.email() reads the JWT claim; guests and phone-only users have no
  -- email, so we reject explicitly rather than fail on a constraint.
  v_email := auth.email();
  if v_email is null or position('@' in v_email) <= 1 then
    raise exception 'email_required';
  end if;

  insert into public.gyms (name, owner_email, owner_id)
    values (p_name, v_email, v_uid)
    returning id, name into v_gym_id, v_gym_name;

  insert into public.gym_owners (gym_id, user_id, role)
    values (v_gym_id, v_uid, 'creator');

  return query select v_gym_id, v_gym_name;
end;
$$;

revoke all on function public.create_gym(text) from public;
grant  execute on function public.create_gym(text)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.create_gym(text)'::regprocedure
     ) <> 'p_name text' then
    raise exception 'create_gym signature drift';
  end if;
  if pg_get_function_result(
       'public.create_gym(text)'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text)' then
    raise exception 'create_gym return drift';
  end if;
end $$;