-- Three changes in one migration:
--   1. list_my_gyms gains a `paused boolean` column so the console can render
--      the paused banner and disable actions. Existing columns preserved.
--   2. get_my_gym_membership() — new self-scoping RPC for the member side.
--      Carries the `paused` flag so PromoRedemptionSection can show the
--      notice. Filters only on user_id — NOT on membership_until — so a
--      member whose membership has lapsed still sees the paused notice.
--   3. redeem_promo_code rejects redemption into a paused gym with
--      'gym_paused'.
--
-- Rollback:
--   * re-apply DROP+CREATE list_my_gyms from
--     20261204000001_list_my_gyms_max_members.sql
--   * drop function if exists public.get_my_gym_membership();
--   * re-apply CREATE OR REPLACE redeem_promo_code from
--     20261204000002_unlimited_gym_capacity.sql

-- ── list_my_gyms: add paused ────────────────────────────────────────────
do $$
declare
  v_deps text;
begin
  select string_agg(distinct dn.nspname || '.' || dc.relname, ', ')
    into v_deps
    from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    join pg_class   dc on dc.oid = r.ev_class
    join pg_namespace dn on dn.oid = dc.relnamespace
   where d.refobjid = 'public.list_my_gyms()'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'list_my_gyms has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.list_my_gyms();

create function public.list_my_gyms()
returns table (
  id          uuid,
  name        text,
  created_at  timestamptz,
  role        text,
  max_members integer,
  paused      boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    g.id,
    g.name,
    g.created_at,
    go.role,
    g.max_members,
    not public.gym_owner_has_active_plan(g.id) as paused
  from public.gyms g
  join public.gym_owners go on go.gym_id = g.id
  where go.user_id = auth.uid()
  order by g.created_at desc;
$$;

revoke all on function public.list_my_gyms() from public;
grant  execute on function public.list_my_gyms() to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments('public.list_my_gyms()'::regprocedure) <> '' then
    raise exception 'list_my_gyms signature drift';
  end if;
  if pg_get_function_result('public.list_my_gyms()'::regprocedure)
     <> 'TABLE(id uuid, name text, created_at timestamp with time zone, role text, max_members integer, paused boolean)' then
    raise exception 'list_my_gyms return drift';
  end if;
end $$;

-- ── get_my_gym_membership: self-scoping member RPC ──────────────────────
create or replace function public.get_my_gym_membership()
returns table (
  gym_id               uuid,
  gym_name             text,
  membership_until     timestamptz,
  base_entitlement_end timestamptz,
  stacked_days         int,
  stacked_on_source    text,
  share_meal_data      boolean,
  share_name           boolean,
  redeemed_at          timestamptz,
  consent_granted_at   timestamptz,
  consent_revoked_at   timestamptz,
  paused               boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    pr.gym_id,
    g.name as gym_name,
    pr.membership_until,
    pr.base_entitlement_end,
    pr.stacked_days,
    pr.stacked_on_source,
    pr.share_meal_data,
    pr.share_name,
    pr.redeemed_at,
    pr.consent_granted_at,
    pr.consent_revoked_at,
    not public.gym_owner_has_active_plan(pr.gym_id) as paused
  from public.promo_redemptions pr
  join public.gyms g on g.id = pr.gym_id
  where pr.user_id = auth.uid()
  order by pr.redeemed_at desc
  limit 1;
$$;

revoke all on function public.get_my_gym_membership() from public;
grant  execute on function public.get_my_gym_membership() to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.get_my_gym_membership()'::regprocedure
     ) <> '' then
    raise exception 'get_my_gym_membership signature drift';
  end if;
  if pg_get_function_result(
       'public.get_my_gym_membership()'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text, membership_until timestamp with time zone, base_entitlement_end timestamp with time zone, stacked_days integer, stacked_on_source text, share_meal_data boolean, share_name boolean, redeemed_at timestamp with time zone, consent_granted_at timestamp with time zone, consent_revoked_at timestamp with time zone, paused boolean)' then
    raise exception 'get_my_gym_membership return drift';
  end if;
end $$;

-- ── redeem_promo_code: reject redemption into a paused gym ──────────────
drop function if exists public.redeem_promo_code(text, boolean, boolean);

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

  -- Gym-paused gate: refuse redemption into a paused gym. Members who
  -- already have a redemption keep it — this only blocks new joins.
  if not public.gym_owner_has_active_plan(v_gym_id) then
    raise exception 'gym_paused';
  end if;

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

do $$
begin
  if pg_get_function_result(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text, premium_until timestamp with time zone, share_meal_data boolean, share_name boolean, membership_until timestamp with time zone, base_entitlement_end timestamp with time zone, stacked_days integer, stacked_on_source text)' then
    raise exception 'redeem_promo_code return drift';
  end if;
end $$;
