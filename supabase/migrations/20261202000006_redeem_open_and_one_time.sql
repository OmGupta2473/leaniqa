-- Gym code redemption: open to all users, hard one-time lifetime.
--
-- 1. REMOVE the current_user_has_paid_tier() gate. Free users can redeem and
--    receive 1 month of premium features.
-- 2. Write grants_tier = true on new redemptions so resolve_user_access
--    (untouched) returns (true, 'premium', 'promo_active') for any active
--    redemption. The grandfathering distinction is retired for new rows; the
--    column is preserved for audit and future cleanup.
-- 3. Hard one-time rule: if ANY row exists in promo_redemptions (active OR
--    expired) OR in promo_redemption_history, reject with 'already_redeemed'.
--    The archive-then-insert path from 20261202000000 is removed. UNIQUE
--    (user_id) on promo_redemptions is the concurrency safety net; the edge
--    function already maps 23505 → 'already_redeemed'.
--
-- Owner rights are still excluded (current_user_has_paid_tier from
-- 20261202000005). resolve_user_access is NOT touched.
--
-- Rollback: re-run the CREATE OR REPLACE from
-- 20261202000000_gym_gating_capacity_and_membership.sql (restores the tier
-- gate and the archive-then-insert behaviour).

create or replace function public.redeem_promo_code(
  p_code text,
  p_share_meal_data boolean,
  p_share_name boolean
)
returns table (
  gym_id uuid,
  gym_name text,
  premium_until timestamptz,
  share_meal_data boolean,
  share_name boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym_id           uuid;
  v_gym_row          public.gyms%rowtype;
  v_code_row         public.promo_codes%rowtype;
  v_active_members   int;
  v_membership_until timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- (REMOVED) if not public.current_user_has_paid_tier() then
  --   raise exception 'not_subscribed';
  -- end if;

  select pc.gym_id into v_gym_id
    from public.promo_codes pc
   where upper(pc.code) = upper(trim(p_code))
     and pc.active = true;
  if not found then
    raise exception 'invalid_code';
  end if;

  select * into v_gym_row
    from public.gyms
   where id = v_gym_id
   for update;

  select count(*) into v_active_members
    from public.promo_redemptions pr
   where pr.gym_id = v_gym_id
     and pr.membership_until > now();
  if v_active_members >= v_gym_row.max_members then
    raise exception 'gym_full';
  end if;

  select * into v_code_row
    from public.promo_codes
   where upper(code) = upper(trim(p_code))
     and active = true
   for update;
  if not found then
    raise exception 'invalid_code';
  end if;
  if v_code_row.gym_id <> v_gym_id then
    raise exception 'invalid_code';
  end if;

  if v_code_row.max_redemptions is not null
     and v_code_row.current_redemptions >= v_code_row.max_redemptions then
    raise exception 'code_exhausted';
  end if;

  if public.is_gym_owner(v_code_row.gym_id, auth.uid()) then
    raise exception 'cannot_redeem_own_gym';
  end if;

  -- Hard one-time rule. Any prior row (active OR expired) or any history row
  -- blocks a new grant. The archive-then-insert path is removed — a user can
  -- receive the 1-month promo exactly once, ever.
  if exists (
    select 1 from public.promo_redemptions
     where user_id = auth.uid()
  ) or exists (
    select 1 from public.promo_redemption_history
     where user_id = auth.uid()
  ) then
    raise exception 'already_redeemed';
  end if;

  -- 1 calendar month from now. resolve_user_access is untouched; writing
  -- grants_tier = true makes the existing promo_active branch grant tier to
  -- this row (which is what we want — free users get premium FEATURES, but
  -- current_user_has_paid_tier still excludes promo_active for owner rights).
  v_membership_until := now() + interval '1 month';

  insert into public.promo_redemptions (
    user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at
  ) values (
    auth.uid(), v_code_row.id, v_code_row.gym_id, now(),
    v_membership_until, v_membership_until, true,
    p_share_meal_data, p_share_name,
    case when p_share_meal_data then now() else null end,
    case when p_share_meal_data then null else now() end
  );

  update public.promo_codes
     set current_redemptions = current_redemptions + 1
   where id = v_code_row.id;

  return query select
    v_code_row.gym_id,
    v_gym_row.name,
    v_membership_until,
    p_share_meal_data,
    p_share_name;
end;
$$;

revoke all on function public.redeem_promo_code(text, boolean, boolean) from public;
grant  execute on function public.redeem_promo_code(text, boolean, boolean)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'p_code text, p_share_meal_data boolean, p_share_name boolean' then
    raise exception 'redeem_promo_code signature drift';
  end if;
  if pg_get_function_result(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text, premium_until timestamp with time zone, share_meal_data boolean, share_name boolean)' then
    raise exception 'redeem_promo_code return drift';
  end if;
end $$;