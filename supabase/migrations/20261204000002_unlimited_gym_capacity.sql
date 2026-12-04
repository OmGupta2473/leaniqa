-- Remove the member cap from gyms. Intentional reversal of the earlier
-- capacity gating.
--
-- Changes:
--   1. gyms.max_members becomes nullable; default NULL means unlimited.
--   2. Existing gyms are backfilled to NULL (unlimited).
--   3. redeem_promo_code: skip the gym_full check when max_members IS NULL.
--   4. update_gym_settings: accept NULL p_max_members; skip both the
--      invalid_capacity and capacity_below_current guards when NULL.
--   5. create_gym: unchanged — relies on gyms.max_members DEFAULT (now NULL).
--
-- Rollback: re-apply the DEFAULT 5 + NOT NULL from
--   20261202000000_gym_gating_capacity_and_membership.sql, then
--   CREATE OR REPLACE redeem_promo_code and update_gym_settings from
--   20261203000000_promo_additive_stacking.sql and
--   20261204000000_gym_console_rpcs.sql.

-- ── Step 1: nullable max_members ────────────────────────────────────────
alter table public.gyms
  alter column max_members drop not null;

alter table public.gyms
  alter column max_members set default null;

-- Backfill existing gyms to unlimited (per product intent — reversal of
-- earlier gating).
update public.gyms
   set max_members = null
 where max_members is not null;

-- ── Step 2: redeem_promo_code — skip gym_full when NULL ─────────────────
create or replace function public.redeem_promo_code(
  p_code text,
  p_share_meal_data boolean,
  p_share_name boolean
)
returns table (
  gym_id               uuid,
  gym_name             text,
  premium_until        timestamptz,
  share_meal_data      boolean,
  share_name           boolean,
  membership_until     timestamptz,
  base_entitlement_end timestamptz,
  stacked_days         int,
  stacked_on_source    text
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
  v_base_end         timestamptz;
  v_stacked_days     int;
  v_stacked_on       text;
  v_paid_end         timestamptz;
  v_existing_promo   timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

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

  -- Capacity guard: only enforced when max_members IS NOT NULL.
  if v_gym_row.max_members is not null then
    select count(*) into v_active_members
      from public.promo_redemptions pr
     where pr.gym_id = v_gym_id
       and pr.membership_until > now();
    if v_active_members >= v_gym_row.max_members then
      raise exception 'gym_full';
    end if;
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

  if exists (select 1 from public.promo_redemptions where user_id = auth.uid())
     or exists (select 1 from public.promo_redemption_history where user_id = auth.uid()) then
    raise exception 'already_redeemed';
  end if;

  select s.current_period_end into v_paid_end
    from public.subscriptions s
   where s.user_id = auth.uid()
     and s.current_period_end is not null
     and s.current_period_end > now()
   limit 1;

  select pr.membership_until into v_existing_promo
    from public.promo_redemptions pr
   where pr.user_id = auth.uid()
     and pr.membership_until > now()
   limit 1;

  if v_paid_end is not null then
    v_base_end   := v_paid_end;
    v_stacked_on := 'paid';
  elsif v_existing_promo is not null then
    v_base_end   := v_existing_promo;
    v_stacked_on := 'promo';
  else
    v_base_end   := now();
    v_stacked_on := 'none';
  end if;

  v_stacked_days     := v_code_row.duration_days;
  v_membership_until := v_base_end + (v_stacked_days || ' days')::interval;

  insert into public.promo_redemptions (
    user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    base_entitlement_end, stacked_days, stacked_on_source,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at
  ) values (
    auth.uid(), v_code_row.id, v_code_row.gym_id, now(),
    v_membership_until, v_membership_until, true,
    v_base_end, v_stacked_days, v_stacked_on,
    p_share_meal_data, p_share_name,
    case when p_share_meal_data then now() else null end,
    case when p_share_meal_data then null else now() end
  );

  insert into public.promo_redemption_history (
    id, user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    base_entitlement_end, stacked_days, stacked_on_source,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at,
    archived_at, archived_reason
  )
  select
    pr.id, pr.user_id, pr.promo_code_id, pr.gym_id, pr.redeemed_at,
    pr.premium_until, pr.membership_until, pr.grants_tier,
    pr.base_entitlement_end, pr.stacked_days, pr.stacked_on_source,
    pr.share_meal_data, pr.share_name,
    pr.consent_granted_at, pr.consent_revoked_at,
    now(), 'mirror_on_redeem'
  from public.promo_redemptions pr
  where pr.user_id = auth.uid();

  update public.promo_codes
     set current_redemptions = current_redemptions + 1
   where id = v_code_row.id;

  return query select
    v_code_row.gym_id,
    v_gym_row.name,
    v_membership_until,
    p_share_meal_data,
    p_share_name,
    v_membership_until,
    v_base_end,
    v_stacked_days,
    v_stacked_on;
end;
$$;

revoke all on function public.redeem_promo_code(text, boolean, boolean) from public;
grant  execute on function public.redeem_promo_code(text, boolean, boolean)
  to authenticated, service_role;

-- ── Step 3: update_gym_settings — accept NULL p_max_members ─────────────
create or replace function public.update_gym_settings(
  p_gym_id uuid, p_name text, p_max_members integer
) returns public.gyms
language plpgsql security definer set search_path = public as $$
declare g public.gyms;
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'invalid_name';
  end if;
  -- NULL p_max_members = unlimited; skip both capacity guards.
  if p_max_members is not null and p_max_members < 1 then
    raise exception 'invalid_capacity';
  end if;
  if p_max_members is not null and p_max_members < (
    select count(*) from public.promo_redemptions
    where gym_id = p_gym_id and membership_until > now()
  ) then
    raise exception 'capacity_below_current';
  end if;
  update public.gyms
     set name = btrim(p_name), max_members = p_max_members
   where id = p_gym_id
  returning * into g;
  return g;
end $$;
revoke all on function public.update_gym_settings(uuid,text,integer) from public;
grant execute on function public.update_gym_settings(uuid,text,integer) to authenticated;