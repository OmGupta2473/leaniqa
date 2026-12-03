-- Additive stacking for gym promo codes.
--
-- A promo code, when redeemed, extends whatever entitlement the user already
-- has (paid subscription or a prior promo) rather than overwriting it. The
-- breakdown is stored on the redemption row so the UI can render truthfully
-- and audits can verify the arithmetic without guessing.
--
-- New columns on promo_redemptions (mirrored on promo_redemption_history):
--   base_entitlement_end timestamptz — the entitlement end the promo
--                                       stacked onto (current_period_end
--                                       of an active sub, or now()).
--   stacked_days         int         — the promo's own duration (from
--                                       promo_codes.duration_days at
--                                       redemption time).
--   stacked_on_source    text        — 'paid' | 'promo' | 'none'
--
-- membership_until remains the final computed end
-- (= base_entitlement_end + stacked_days * interval '1 day').
--
-- Rollback: drop the three columns from both tables; DROP + CREATE the RPC
-- from 20261202000006_redeem_open_and_one_time.sql.

-- ── Step 1: new columns on the live table ───────────────────────────────
alter table public.promo_redemptions
  add column if not exists base_entitlement_end timestamptz,
  add column if not exists stacked_days         int,
  add column if not exists stacked_on_source    text;

-- Backfill (pre-stacking rows: base = redeemed_at, source = 'none',
-- stacked_days derived from the already-written span, ~30).
update public.promo_redemptions
   set base_entitlement_end = redeemed_at
 where base_entitlement_end is null;

update public.promo_redemptions
   set stacked_days = greatest(
         1,
         (extract(epoch from (membership_until - redeemed_at))::int / 86400)
       )
 where stacked_days is null;

update public.promo_redemptions
   set stacked_on_source = 'none'
 where stacked_on_source is null;

alter table public.promo_redemptions
  alter column base_entitlement_end set not null,
  alter column stacked_days         set not null,
  alter column stacked_on_source    set not null;

alter table public.promo_redemptions
  drop constraint if exists promo_redemptions_stacked_on_source_check;
alter table public.promo_redemptions
  add constraint promo_redemptions_stacked_on_source_check
  check (stacked_on_source in ('paid', 'promo', 'none'));

-- ── Step 2: mirror on history ───────────────────────────────────────────
alter table public.promo_redemption_history
  add column if not exists base_entitlement_end timestamptz,
  add column if not exists stacked_days         int,
  add column if not exists stacked_on_source    text;

update public.promo_redemption_history
   set base_entitlement_end = redeemed_at
 where base_entitlement_end is null;

update public.promo_redemption_history
   set stacked_days = greatest(
         1,
         (extract(epoch from (membership_until - redeemed_at))::int / 86400)
       )
 where stacked_days is null;

update public.promo_redemption_history
   set stacked_on_source = 'none'
 where stacked_on_source is null;

alter table public.promo_redemption_history
  alter column base_entitlement_end set not null,
  alter column stacked_days         set not null,
  alter column stacked_on_source    set not null;

alter table public.promo_redemption_history
  drop constraint if exists promo_redemption_history_archived_reason_check;
alter table public.promo_redemption_history
  add constraint promo_redemption_history_archived_reason_check
  check (archived_reason in ('replaced_on_redeem', 'mirror_on_redeem'));

-- ── Step 3: redeem_promo_code — DROP + CREATE (return shape grows) ─────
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
   where d.refobjid = 'public.redeem_promo_code(text,boolean,boolean)'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'redeem_promo_code has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.redeem_promo_code(text, boolean, boolean);

create function public.redeem_promo_code(
  p_code text,
  p_share_meal_data boolean,
  p_share_name boolean
)
returns table (
  gym_id             uuid,
  gym_name           text,
  premium_until      timestamptz,  -- legacy, mirrors membership_until
  share_meal_data    boolean,
  share_name         boolean,
  membership_until   timestamptz,
  base_entitlement_end timestamptz,
  stacked_days       int,
  stacked_on_source  text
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

  -- Hard one-time rule (unchanged). Any prior row in either table blocks.
  if exists (select 1 from public.promo_redemptions where user_id = auth.uid())
     or exists (select 1 from public.promo_redemption_history where user_id = auth.uid()) then
    raise exception 'already_redeemed';
  end if;

  -- ── Additive stacking computation ──
  -- Read the current paid period end (if active). Razorpay may have set it
  -- via webhook; we never rewrite it here.
  select s.current_period_end into v_paid_end
    from public.subscriptions s
   where s.user_id = auth.uid()
     and s.current_period_end is not null
     and s.current_period_end > now()
   limit 1;

  -- Defensive: this branch is unreachable under the current one-time rule,
  -- but preserved so the arithmetic stays correct if the rule is relaxed.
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

  -- Single-row insert. premium_until is dual-written for old-client
  -- compatibility during the deploy window.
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

  -- Mirror into history in the same transaction. The history table becomes
  -- an append-only audit log of redemption events (archived_reason =
  -- 'mirror_on_redeem'), independent of the mutable live row.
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
  if pg_get_function_identity_arguments(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'p_code text, p_share_meal_data boolean, p_share_name boolean' then
    raise exception 'redeem_promo_code signature drift';
  end if;
  if pg_get_function_result(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text, premium_until timestamp with time zone, share_meal_data boolean, share_name boolean, membership_until timestamp with time zone, base_entitlement_end timestamp with time zone, stacked_days integer, stacked_on_source text)' then
    raise exception 'redeem_promo_code return drift';
  end if;
end $$;

-- ── Step 4: resolve_user_access — comment-only (verification) ───────────
-- No logic change: the current implementation already returns:
--   * sub reason with has_access=true when sub is live,
--   * promo_active with has_access=true when promo is live,
--   * (false,'free',<specific>) when both are past.
-- This is equivalent to greatest(sub_end, promo_end, now) > now() for
-- the purposes of access. The RPC does not return an end date; the UI
-- reads that from getSubscriptionStatus / promoService.