-- Gym gating, capacity, and membership_until — single transaction.
--
-- Reference: product decisions (Q1 option B + grandfather, Q2 owner-expiry,
-- G3 gym-level cap, G4 card visibility) and session notes.
--
-- What this migration does:
--   1. Adds promo_redemptions.membership_until (source of truth for access).
--   2. Adds promo_redemptions.grants_tier — TRUE only for rows that existed
--      at migration time. New redemptions are grants_tier = FALSE.
--   3. Adds gyms.max_members (default 5).
--   4. Creates promo_redemption_history (audit-only; no client policies).
--   5. Adds current_user_has_paid_tier() — single product gate. Allow-list
--      fails closed. Excludes promo_active so grandfathered free users do not
--      gain owner privileges.
--   6. Replaces resolve_user_access: promo branch gates on grants_tier; the
--      old implicit "premium_until grants premium" behavior is removed for
--      post-cutover rows. Grandfathered rows keep their tier until their own
--      expiry. Branch 3 fixed to require v_membership_until <= now().
--   7. Replaces redeem_promo_code: tier gate (via helper), gym-row lock
--      before code-row lock, gym-level active-member cap, Option A archive
--      of an expired user row before inserting the new one, dual-write
--      premium_until = membership_until for old-client compatibility.
--   8. Replaces generate_promo_code: same tier gate.
--   9. Rebuilds list_gym_members and get_gym_member_detail with an extra
--      membership_until return column (DROP + CREATE; no tier gate per Q2).
--  10. Replaces get_gym_member_activity and get_gym_member_weekly_reports
--      with a tier gate and membership_until predicates.
--  11. Replaces owner-read RLS on meal_logs / weekly_reports: helper + tier.
--  12. Asserts signatures and column-set parity (history vs live).
--
-- NOT in this migration (separate, later):
--   * DROP COLUMN premium_until (after S12 clean).
--   * create_gym() RPC and ProfilePage create-gym UI.
--
-- Rollback: reverse-order DROP of the new table and functions; restore the
-- previous bodies from 20261107000001_gym_owners_checks.sql; drop
-- grants_tier/membership_until/max_members columns. Do not delete
-- promo_redemptions rows blindly.

-- ===========================================================================
-- 0. Audit — how many users currently rely on the promo fallback
-- ===========================================================================
do $$
declare
  v_rely int;
  v_active int;
begin
  select
    count(*) filter (where coalesce(
      (select rua.tier from public.resolve_user_access(pr.user_id) rua), 'free'
    ) = 'free')
  , count(*)
  into v_rely, v_active
  from public.promo_redemptions pr
   where pr.premium_until > now();

  raise notice 'gym_gating migration: active_redemptions=%, users_relying_on_promo_fallback=%',
    v_active, v_rely;
end $$;

-- ===========================================================================
-- 1. Schema adds (idempotent on re-run)
-- ===========================================================================
do $$
declare
  v_first_run boolean;
begin
  select not exists (
    select 1 from pg_attribute
     where attrelid = 'public.promo_redemptions'::regclass
       and attname  = 'grants_tier'
       and not attisdropped
  ) into v_first_run;

  if v_first_run then
    alter table public.promo_redemptions
      add column membership_until timestamptz;
    update public.promo_redemptions
       set membership_until = premium_until
     where membership_until is null;
    alter table public.promo_redemptions
      alter column membership_until set not null;

    alter table public.promo_redemptions
      add column grants_tier boolean not null default false;
    update public.promo_redemptions
       set grants_tier = true
     where membership_until > now();
  end if;
end $$;

alter table public.gyms
  add column if not exists max_members int not null default 5;
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.gyms'::regclass
       and conname  = 'gyms_max_members_positive'
  ) then
    alter table public.gyms
      add constraint gyms_max_members_positive check (max_members > 0);
  end if;
end $$;

create index if not exists promo_redemptions_membership_until_idx
  on public.promo_redemptions (gym_id, membership_until);

-- ===========================================================================
-- 2. promo_redemption_history (audit-only; no client policies)
-- ===========================================================================
create table if not exists public.promo_redemption_history (
  id                 uuid primary key,
  user_id            uuid not null references auth.users(id) on delete cascade,
  promo_code_id      uuid not null references public.promo_codes(id) on delete restrict,
  gym_id             uuid not null references public.gyms(id) on delete restrict,
  redeemed_at        timestamptz not null,
  premium_until      timestamptz not null,
  membership_until   timestamptz not null,
  grants_tier        boolean not null,
  share_meal_data    boolean not null,
  share_name         boolean,
  consent_granted_at timestamptz,
  consent_revoked_at timestamptz,
  archived_at        timestamptz not null default now(),
  archived_reason    text not null
    check (archived_reason in ('replaced_on_redeem'))
);

create index if not exists promo_redemption_history_user_idx
  on public.promo_redemption_history (user_id, archived_at desc);
create index if not exists promo_redemption_history_gym_idx
  on public.promo_redemption_history (gym_id, archived_at desc);

alter table public.promo_redemption_history enable row level security;
-- NO policies: only service_role (bypasses RLS) and SECURITY DEFINER
-- functions (run as function owner) can read/write. No client access.
revoke all on public.promo_redemption_history from public;
revoke all on public.promo_redemption_history from anon;
revoke all on public.promo_redemption_history from authenticated;
grant  select on public.promo_redemption_history to service_role;

-- ===========================================================================
-- 3. current_user_has_paid_tier() — the single owner-privilege gate
-- ===========================================================================
create or replace function public.current_user_has_paid_tier()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select rua.has_access
             and rua.tier   in ('discipline', 'premium')
             and rua.reason in ('sub_active', 'cancelled_but_active',
                                'one_time_active', 'beta_active')
        from public.resolve_user_access(auth.uid()) rua
    ),
    false
  );
$$;

revoke all on function public.current_user_has_paid_tier() from public;
grant  execute on function public.current_user_has_paid_tier()
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.current_user_has_paid_tier()'::regprocedure
     ) <> '' then
    raise exception 'current_user_has_paid_tier signature drift';
  end if;
  if pg_get_function_result(
       'public.current_user_has_paid_tier()'::regprocedure
     ) <> 'boolean' then
    raise exception 'current_user_has_paid_tier return drift';
  end if;
end $$;

-- ===========================================================================
-- 4. resolve_user_access — replace with membership_until + grants_tier
--    Branch 3 fixed to require v_membership_until <= now().
-- ===========================================================================
create or replace function public.resolve_user_access(p_user_id uuid)
returns table (has_access boolean, tier text, reason text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_plan             text;
  v_status           text;
  v_access_type      text;
  v_beta_expires     timestamptz;
  v_period_end       timestamptz;
  v_sub_has_access   boolean := false;
  v_sub_tier         text    := 'free';
  v_sub_reason       text    := 'no_record';
  v_membership_until timestamptz;
  v_grants_tier      boolean;
begin
  select plan, status, access_type, beta_expires_at, current_period_end
    into v_plan, v_status, v_access_type, v_beta_expires, v_period_end
    from public.subscriptions
   where user_id = p_user_id
   limit 1;

  -- ── subscription branches — verbatim from 20261105000001 ──
  if v_plan is null then
    v_sub_reason := 'no_record';
  elsif v_plan = 'free'
        and v_beta_expires is not null
        and v_beta_expires > now() then
    v_sub_has_access := true;
    v_sub_tier := 'discipline';
    v_sub_reason := 'beta_active';
  elsif v_status in ('expired', 'halted') then
    v_sub_reason := 'status_' || v_status;
  elsif v_status = 'pending' then
    v_sub_reason := 'pending_activation';
  elsif v_access_type = 'one_time' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'one_time_active';
    else
      v_sub_reason := 'one_time_expired';
    end if;
  elsif v_status = 'cancelled' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'cancelled_but_active';
    else
      v_sub_reason := 'cancelled_and_ended';
    end if;
  elsif v_status = 'active' then
    if v_period_end is null or v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'sub_active';
    else
      v_sub_reason := 'sub_period_ended';
    end if;
  else
    v_sub_reason := 'unhandled';
  end if;

  if v_sub_has_access then
    return query select v_sub_has_access, v_sub_tier, v_sub_reason;
    return;
  end if;

  select membership_until, grants_tier
    into v_membership_until, v_grants_tier
    from public.promo_redemptions
   where user_id = p_user_id
   limit 1;

  -- Grandfathered pre-cutover row that still grants tier.
  if v_grants_tier is true
     and v_membership_until is not null
     and v_membership_until > now() then
    return query select true, 'premium'::text, 'promo_active'::text;
    return;
  end if;

  -- Post-cutover row (grants_tier = false) with active membership:
  -- falls through, does NOT grant tier.

  -- Expired redemption with no subscription row at all.
  if v_membership_until is not null
     and v_membership_until <= now()
     and v_plan is null then
    return query select false, 'free'::text, 'promo_expired'::text;
    return;
  end if;

  return query select v_sub_has_access, v_sub_tier, v_sub_reason;
end;
$$;

revoke all on function public.resolve_user_access(uuid) from public;
grant  execute on function public.resolve_user_access(uuid)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.resolve_user_access(uuid)'::regprocedure
     ) <> 'p_user_id uuid' then
    raise exception 'resolve_user_access signature drift';
  end if;
  if pg_get_function_result(
       'public.resolve_user_access(uuid)'::regprocedure
     ) <> 'TABLE(has_access boolean, tier text, reason text)' then
    raise exception 'resolve_user_access return drift';
  end if;
end $$;

-- ===========================================================================
-- 5. redeem_promo_code — tier gate, gym lock then code lock, gym cap,
--    Option A archive, dual-write premium_until.
--    Signature and return unchanged → CREATE OR REPLACE (no DROP).
-- ===========================================================================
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

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  -- Read gym_id from code (no lock).
  select pc.gym_id into v_gym_id
    from public.promo_codes pc
   where upper(pc.code) = upper(trim(p_code))
     and pc.active = true;
  if not found then
    raise exception 'invalid_code';
  end if;

  -- Lock gym first — consistent order to avoid deadlock.
  select * into v_gym_row
    from public.gyms
   where id = v_gym_id
   for update;

  -- Gym-level cap on active members. Table aliased because `gym_id` is a
  -- RETURNS TABLE output variable in this function scope; without the alias
  -- Postgres raises 42702 (ambiguous column reference). Same for
  -- `share_meal_data`, `share_name`, `premium_until` — always qualify when
  -- these names appear bare in a query inside this function.
  select count(*) into v_active_members
    from public.promo_redemptions pr
   where pr.gym_id = v_gym_id
     and pr.membership_until > now();
  if v_active_members >= v_gym_row.max_members then
    raise exception 'gym_full';
  end if;

  -- Lock code row second.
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

  -- Active membership row already exists → already_redeemed.
  if exists (
    select 1 from public.promo_redemptions
     where user_id = auth.uid()
       and membership_until > now()
  ) then
    raise exception 'already_redeemed';
  end if;

  -- Option A — archive expired row, explicit column list.
  insert into public.promo_redemption_history (
    id, user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at,
    archived_at, archived_reason
  )
  select
    pr.id, pr.user_id, pr.promo_code_id, pr.gym_id, pr.redeemed_at,
    pr.premium_until, pr.membership_until, pr.grants_tier,
    pr.share_meal_data, pr.share_name,
    pr.consent_granted_at, pr.consent_revoked_at,
    now(), 'replaced_on_redeem'
  from public.promo_redemptions pr
  where pr.user_id = auth.uid()
    and pr.membership_until <= now();

  delete from public.promo_redemptions
   where user_id = auth.uid()
     and membership_until <= now();

  v_membership_until := now()
    + (v_code_row.duration_days::text || ' days')::interval;

  -- Dual-write premium_until = membership_until for old-client display
  -- compatibility during the deploy gap. Column remains NOT NULL.
  insert into public.promo_redemptions (
    user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at
  ) values (
    auth.uid(), v_code_row.id, v_code_row.gym_id, now(),
    v_membership_until, v_membership_until, false,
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
    v_membership_until,   -- returned as premium_until (equal by dual-write)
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

-- ===========================================================================
-- 6. generate_promo_code — tier gate. Signature unchanged.
-- ===========================================================================
create or replace function public.generate_promo_code(
  p_gym_id          uuid,
  p_duration_days   int default 30,
  p_max_redemptions int default 5,
  p_custom_code     text default null
)
returns table (promo_code_id uuid, code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id       uuid := auth.uid();
  v_code           text;
  v_attempt        int := 0;
  v_max_attempts   int := 10;
  v_id             uuid;
begin
  if v_owner_id is null then
    raise exception 'not_authenticated';
  end if;

  if not public.is_gym_owner(p_gym_id, v_owner_id) then
    raise exception 'not_gym_owner';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  p_duration_days   := coalesce(p_duration_days, 30);
  p_max_redemptions := coalesce(p_max_redemptions, 5);

  if p_duration_days != 30 then
    raise exception 'invalid_duration_v1';
  end if;
  if p_max_redemptions != 5 then
    raise exception 'invalid_max_redemptions_v1';
  end if;
  if p_custom_code is not null then
    raise exception 'custom_code_not_allowed_v1';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := 'G-' || upper(substr(
      md5(random()::text || clock_timestamp()::text || gen_random_uuid()::text),
      1, 8
    ));
    -- `code` is an output variable in this function's scope; alias the
    -- table so the WHERE clause resolves to the column, not the variable.
    exit when not exists (
      select 1 from public.promo_codes pc where upper(pc.code) = v_code
    );
    if v_attempt >= v_max_attempts then
      raise exception 'code_generation_failed';
    end if;
  end loop;

  insert into public.promo_codes (gym_id, code, duration_days, max_redemptions)
    values (p_gym_id, v_code, p_duration_days, p_max_redemptions)
    returning id into v_id;

  return query select v_id, v_code;
end;
$$;

revoke all on function public.generate_promo_code(uuid, int, int, text) from public;
grant  execute on function public.generate_promo_code(uuid, int, int, text)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_result(
       'public.generate_promo_code(uuid, integer, integer, text)'::regprocedure
     ) <> 'TABLE(promo_code_id uuid, code text)' then
    raise exception 'generate_promo_code return drift';
  end if;
end $$;

-- ===========================================================================
-- 7. list_gym_members — DROP + CREATE (adds membership_until return).
--    NO tier gate (lapsed owners still see the member list).
-- ===========================================================================
do $$
declare
  v_deps text;
begin
  select string_agg(distinct dn.nspname || '.' || dc.relname, ', ')
    into v_deps
    from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    join pg_class  dc on dc.oid = r.ev_class
    join pg_namespace dn on dn.oid = dc.relnamespace
   where d.refobjid = 'public.list_gym_members(uuid)'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'list_gym_members has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.list_gym_members(uuid);

create function public.list_gym_members(p_gym_id uuid)
returns table (
  user_id            uuid,
  name               text,
  redeemed_at        timestamptz,
  premium_until      timestamptz,
  membership_until   timestamptz,
  share_meal_data    boolean,
  consent_granted_at timestamptz,
  consent_revoked_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner';
  end if;

  return query
  select
    latest.user_id,
    latest.name,
    latest.redeemed_at,
    latest.premium_until,
    latest.membership_until,
    latest.share_meal_data,
    latest.consent_granted_at,
    latest.consent_revoked_at
  from (
    select distinct on (pr.user_id)
      pr.user_id,
      case when pr.share_name then p.name else 'Anonymous Member' end as name,
      pr.redeemed_at,
      pr.premium_until,
      pr.membership_until,
      pr.share_meal_data,
      pr.consent_granted_at,
      pr.consent_revoked_at
    from public.promo_redemptions pr
    join public.profiles p on p.id = pr.user_id
    where pr.gym_id = p_gym_id
    order by pr.user_id, pr.redeemed_at desc
  ) latest
  order by latest.redeemed_at desc;
end;
$function$;

revoke all on function public.list_gym_members(uuid) from public;
grant  execute on function public.list_gym_members(uuid)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.list_gym_members(uuid)'::regprocedure
     ) <> 'p_gym_id uuid' then
    raise exception 'list_gym_members signature drift';
  end if;
  if pg_get_function_result(
       'public.list_gym_members(uuid)'::regprocedure
     ) <> 'TABLE(user_id uuid, name text, redeemed_at timestamp with time zone, premium_until timestamp with time zone, membership_until timestamp with time zone, share_meal_data boolean, consent_granted_at timestamp with time zone, consent_revoked_at timestamp with time zone)' then
    raise exception 'list_gym_members return drift';
  end if;
end $$;

-- ===========================================================================
-- 8. get_gym_member_detail — DROP + CREATE (adds membership_until return).
--    NO tier gate.
-- ===========================================================================
do $$
declare
  v_deps text;
begin
  select string_agg(distinct dn.nspname || '.' || dc.relname, ', ')
    into v_deps
    from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    join pg_class  dc on dc.oid = r.ev_class
    join pg_namespace dn on dn.oid = dc.relnamespace
   where d.refobjid = 'public.get_gym_member_detail(uuid, uuid)'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'get_gym_member_detail has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.get_gym_member_detail(uuid, uuid);

create function public.get_gym_member_detail(
  p_gym_id uuid,
  p_member_user_id uuid
)
returns table (
  user_id            uuid,
  name               text,
  redeemed_at        timestamptz,
  premium_until      timestamptz,
  membership_until   timestamptz,
  share_meal_data    boolean,
  share_name         boolean,
  consent_granted_at timestamptz,
  consent_revoked_at timestamptz,
  is_active          boolean,
  has_meal_access    boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_row    public.promo_redemptions%rowtype;
  v_name   text;
begin
  if v_caller is null then
    raise exception 'not_authenticated';
  end if;

  if not public.is_gym_owner(p_gym_id, v_caller) then
    raise exception 'not_gym_owner';
  end if;

  select * into v_row
  from public.promo_redemptions pr
  where pr.gym_id = p_gym_id
    and pr.user_id = p_member_user_id
  order by pr.redeemed_at desc
  limit 1;

  if not found then
    raise exception 'member_not_found';
  end if;

  select p.name into v_name from public.profiles p where p.id = p_member_user_id;

  insert into public.gym_member_access_log (
    gym_id, owner_id, member_user_id, resource_kind, row_count
  ) values (
    p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1
  );

  return query
  select
    v_row.user_id,
    (case when v_row.share_name then v_name else 'Anonymous Member' end)::text,
    v_row.redeemed_at,
    v_row.premium_until,
    v_row.membership_until,
    v_row.share_meal_data,
    v_row.share_name,
    v_row.consent_granted_at,
    v_row.consent_revoked_at,
    (v_row.membership_until > now())::boolean,
    (v_row.share_meal_data and v_row.membership_until > now())::boolean;
end;
$$;

revoke all on function public.get_gym_member_detail(uuid, uuid) from public;
grant  execute on function public.get_gym_member_detail(uuid, uuid)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.get_gym_member_detail(uuid, uuid)'::regprocedure
     ) <> 'p_gym_id uuid, p_member_user_id uuid' then
    raise exception 'get_gym_member_detail signature drift';
  end if;
  if pg_get_function_result(
       'public.get_gym_member_detail(uuid, uuid)'::regprocedure
     ) <> 'TABLE(user_id uuid, name text, redeemed_at timestamp with time zone, premium_until timestamp with time zone, membership_until timestamp with time zone, share_meal_data boolean, share_name boolean, consent_granted_at timestamp with time zone, consent_revoked_at timestamp with time zone, is_active boolean, has_meal_access boolean)' then
    raise exception 'get_gym_member_detail return drift';
  end if;
end $$;

-- ===========================================================================
-- 9. get_gym_member_activity — tier gate + membership_until. Return unchanged.
-- ===========================================================================
create or replace function public.get_gym_member_activity(
  p_gym_id uuid,
  p_member_user_id uuid,
  p_since timestamptz,
  p_until timestamptz
)
returns table (
  member_user_id uuid,
  meal_id uuid,
  meal_time timestamptz,
  meal_text text,
  calories numeric,
  protein numeric,
  fat numeric,
  carbs numeric,
  fiber numeric,
  meal_slot text,
  target_kcal numeric,
  protein_target numeric,
  carbs_target numeric,
  fat_target numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row_count int;
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  if not exists (
    select 1 from public.promo_redemptions
    where gym_id = p_gym_id
      and user_id = p_member_user_id
      and share_meal_data = true
      and membership_until > now()
  ) then
    raise exception 'member_not_shareable';
  end if;

  select count(*) into v_row_count
  from public.meal_logs ml
  where ml.user_id = p_member_user_id
    and ml.meal_time >= p_since
    and ml.meal_time <  p_until;

  insert into public.gym_member_access_log
    (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'meal_logs', v_row_count);

  return query
  select
    ml.user_id,
    ml.id,
    ml.meal_time,
    ml.meal_text,
    ml.calories,
    ml.protein,
    ml.fat,
    ml.carbs,
    coalesce(ml.fiber, 0)::numeric,
    ml.meal_slot,
    coalesce(
      p.target_kcal,
      round((p.maintenance_kcal - coalesce(g.deficit_kcal, 0)) / 10.0) * 10
    )::numeric,
    p.protein_target::numeric,
    p.carbs_target::numeric,
    p.fat_target::numeric
  from public.meal_logs ml
  join public.profiles p on p.id = ml.user_id
  left join public.goals g on g.user_id = ml.user_id
  where ml.user_id = p_member_user_id
    and ml.meal_time >= p_since
    and ml.meal_time <  p_until
  order by ml.meal_time asc;
end;
$$;

revoke all on function public.get_gym_member_activity(uuid, uuid, timestamptz, timestamptz) from public;
grant  execute on function public.get_gym_member_activity(uuid, uuid, timestamptz, timestamptz)
  to authenticated, service_role;

-- ===========================================================================
-- 10. get_gym_member_weekly_reports — tier gate + membership_until.
-- ===========================================================================
create or replace function public.get_gym_member_weekly_reports(
  p_gym_id uuid,
  p_member_user_id uuid,
  p_since_date date,
  p_until_date date
)
returns table (
  member_user_id uuid,
  week_start date,
  week_end date,
  days_with_meals int,
  total_calories numeric,
  avg_calories numeric,
  total_protein_g numeric,
  avg_protein_g numeric,
  weekly_score int,
  confidence text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row_count int;
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  if not exists (
    select 1 from public.promo_redemptions
    where gym_id = p_gym_id
      and user_id = p_member_user_id
      and share_meal_data = true
      and membership_until > now()
  ) then
    raise exception 'member_not_shareable';
  end if;

  select count(*) into v_row_count
  from public.weekly_reports wr
  where wr.user_id = p_member_user_id
    and wr.week_start >= p_since_date
    and wr.week_start <= p_until_date;

  insert into public.gym_member_access_log
    (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'weekly_reports', v_row_count);

  return query
  select
    wr.user_id,
    wr.week_start,
    wr.week_end,
    wr.days_with_meals,
    wr.total_calories::numeric,
    wr.avg_calories::numeric,
    wr.total_protein_g::numeric,
    wr.avg_protein_g::numeric,
    wr.weekly_score,
    wr.confidence
  from public.weekly_reports wr
  where wr.user_id = p_member_user_id
    and wr.week_start >= p_since_date
    and wr.week_start <= p_until_date
  order by wr.week_start desc;
end;
$$;

revoke all on function public.get_gym_member_weekly_reports(uuid, uuid, date, date) from public;
grant  execute on function public.get_gym_member_weekly_reports(uuid, uuid, date, date)
  to authenticated, service_role;

-- ===========================================================================
-- 11. RLS on meal_logs and weekly_reports — helper + membership_until
-- ===========================================================================
drop policy if exists meal_logs_owner_promo_read on public.meal_logs;
create policy meal_logs_owner_promo_read on public.meal_logs
  for select to authenticated
  using (
    exists (
      select 1 from public.promo_redemptions pr
       where pr.user_id = meal_logs.user_id
         and pr.share_meal_data = true
         and pr.membership_until > now()
         and public.is_gym_owner(pr.gym_id, auth.uid())
    )
    and (select public.current_user_has_paid_tier())
  );

drop policy if exists weekly_reports_owner_promo_read on public.weekly_reports;
create policy weekly_reports_owner_promo_read on public.weekly_reports
  for select to authenticated
  using (
    exists (
      select 1 from public.promo_redemptions pr
       where pr.user_id = weekly_reports.user_id
         and pr.share_meal_data = true
         and pr.membership_until > now()
         and public.is_gym_owner(pr.gym_id, auth.uid())
    )
    and (select public.current_user_has_paid_tier())
  );

-- ===========================================================================
-- 12. Column-set parity: history must mirror live table's columns (+2 audit)
-- ===========================================================================
do $$
declare
  v_missing text;
  v_extra   text;
begin
  select string_agg(c.column_name, ', ')
    into v_missing
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name   = 'promo_redemptions'
     and c.column_name not in (
       select column_name from information_schema.columns
        where table_schema = 'public'
          and table_name   = 'promo_redemption_history'
     );
  if v_missing is not null then
    raise exception 'history missing columns: %', v_missing;
  end if;

  select string_agg(c.column_name, ', ')
    into v_extra
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name   = 'promo_redemption_history'
     and c.column_name not in (
       select column_name from information_schema.columns
        where table_schema = 'public'
          and table_name   = 'promo_redemptions'
     )
     and c.column_name not in ('archived_at', 'archived_reason');
  if v_extra is not null then
    raise exception 'history has unexpected extra columns: %', v_extra;
  end if;
end $$;

do $$
begin
  raise notice 'gym_gating migration complete — % grandfathered rows',
    (select count(*) from public.promo_redemptions where grants_tier = true);
end $$;