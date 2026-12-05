-- Gate owner-write and member-data RPCs behind gym_owner_has_active_plan.
--
-- Rationale: any owner of the gym paying keeps the gym active ("any owner
-- pays" model). Caller-level paid check is replaced by the gym-level check,
-- so a co-owner who isn't the one paying still unlocks the console.
--
-- Owner-write RPCs gated:
--   * generate_promo_code
--   * toggle_promo_code
--   * update_gym_settings
--
-- Member-data RPCs gated (owner gets NOTHING while paused, even with consent):
--   * get_gym_member_activity
--   * get_gym_member_weekly_reports
--   * get_gym_member_detail
--
-- Read-only RPCs (list_my_gyms, list_gym_members) deliberately NOT gated —
-- the owner must see the paused state. Codes list is a direct SELECT governed
-- by promo_codes_owner_select, unchanged.
--
-- RLS policies on meal_logs / weekly_reports are updated to call
-- gym_owner_has_active_plan instead of current_user_has_paid_tier, so direct
-- client reads (if any) also respect the paused gate.
--
-- Rollback: re-apply the CREATE OR REPLACE from
--   20261204000000_gym_console_rpcs.sql (toggle_promo_code,
--     update_gym_settings),
--   20261204000003_max_live_codes.sql (generate_promo_code),
--   20261202000000_gym_gating_capacity_and_membership.sql
--     (get_gym_member_activity, get_gym_member_detail,
--      meal_logs_owner_promo_read, weekly_reports_owner_promo_read),
--   20261204000005_weekly_reports_meal_logs_truth.sql
--     (get_gym_member_weekly_reports).

-- ── generate_promo_code ─────────────────────────────────────────────────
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
  v_live_count     int;
begin
  if v_owner_id is null then
    raise exception 'not_authenticated';
  end if;

  if not public.is_gym_owner(p_gym_id, v_owner_id) then
    raise exception 'not_gym_owner';
  end if;

  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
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

  select count(*) into v_live_count
    from public.promo_codes pc
   where pc.gym_id = p_gym_id
     and pc.active = true
     and (pc.max_redemptions is null or pc.current_redemptions < pc.max_redemptions);

  if v_live_count >= 2 then
    raise exception 'max_active_codes';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := 'G-' || upper(substr(
      md5(random()::text || clock_timestamp()::text || gen_random_uuid()::text),
      1, 8
    ));
    exit when not exists (select 1 from public.promo_codes where upper(code) = v_code);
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

-- ── toggle_promo_code ───────────────────────────────────────────────────
create or replace function public.toggle_promo_code(
  p_code_id uuid, p_active boolean
) returns public.promo_codes
language plpgsql security definer set search_path = public as $$
declare
  c public.promo_codes;
  v_gym_id uuid;
begin
  select pc.gym_id into v_gym_id
    from public.promo_codes pc
   where pc.id = p_code_id;
  if v_gym_id is null then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  if not public.is_gym_owner(v_gym_id, auth.uid()) then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  if not public.gym_owner_has_active_plan(v_gym_id) then
    raise exception 'subscription_required';
  end if;
  update public.promo_codes set active = p_active
   where id = p_code_id
  returning * into c;
  return c;
end $$;
revoke all on function public.toggle_promo_code(uuid,boolean) from public;
grant  execute on function public.toggle_promo_code(uuid,boolean) to authenticated;

-- ── update_gym_settings ─────────────────────────────────────────────────
create or replace function public.update_gym_settings(
  p_gym_id uuid, p_name text, p_max_members integer
) returns public.gyms
language plpgsql security definer set search_path = public as $$
declare g public.gyms;
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'invalid_name';
  end if;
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
grant  execute on function public.update_gym_settings(uuid,text,integer) to authenticated;

-- ── get_gym_member_activity ─────────────────────────────────────────────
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

  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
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

-- ── get_gym_member_weekly_reports ───────────────────────────────────────
create or replace function public.get_gym_member_weekly_reports(
  p_gym_id uuid,
  p_member_user_id uuid,
  p_since_date date,
  p_until_date date
)
returns table (
  member_user_id   uuid,
  week_start       date,
  week_end         date,
  days_with_meals  int,
  total_calories   numeric,
  avg_calories     numeric,
  total_protein_g  numeric,
  avg_protein_g    numeric,
  total_carbs_g    numeric,
  avg_carbs_g      numeric,
  total_fat_g      numeric,
  avg_fat_g        numeric,
  weekly_score     int,
  confidence       text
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

  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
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
    coalesce(mc.total_carbs, 0)::numeric,
    case
      when wr.days_with_meals > 0
        then (coalesce(mc.total_carbs, 0) / wr.days_with_meals)::numeric
      else 0::numeric
    end,
    coalesce(mc.total_fat, 0)::numeric,
    case
      when wr.days_with_meals > 0
        then (coalesce(mc.total_fat, 0) / wr.days_with_meals)::numeric
      else 0::numeric
    end,
    wr.weekly_score,
    wr.confidence
  from public.weekly_reports wr
  left join lateral (
    select
      coalesce(sum(ml.carbs), 0) as total_carbs,
      coalesce(sum(ml.fat), 0) as total_fat
    from public.meal_logs ml
    where ml.user_id = wr.user_id
      and ml.meal_time >= (wr.week_start::timestamp at time zone 'Asia/Kolkata')
      and ml.meal_time <  ((wr.week_end + 1)::timestamp at time zone 'Asia/Kolkata')
  ) mc on true
  where wr.user_id = p_member_user_id
    and wr.week_start >= p_since_date
    and wr.week_start <= p_until_date
  order by wr.week_start desc;
end;
$$;

revoke all on function public.get_gym_member_weekly_reports(uuid, uuid, date, date) from public;
grant  execute on function public.get_gym_member_weekly_reports(uuid, uuid, date, date)
  to authenticated, service_role;

-- ── get_gym_member_detail ───────────────────────────────────────────────
create or replace function public.get_gym_member_detail(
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

  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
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

-- ── RLS: meal_logs / weekly_reports use the gym-scoped gate ─────────────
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
         and public.gym_owner_has_active_plan(pr.gym_id)
    )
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
         and public.gym_owner_has_active_plan(pr.gym_id)
    )
  );

-- ── Signature / return assertions ───────────────────────────────────────
do $$
begin
  if pg_get_function_result(
       'public.get_gym_member_activity(uuid,uuid,timestamp with time zone,timestamp with time zone)'::regprocedure
     ) <> 'TABLE(member_user_id uuid, meal_id uuid, meal_time timestamp with time zone, meal_text text, calories numeric, protein numeric, fat numeric, carbs numeric, fiber numeric, meal_slot text, target_kcal numeric, protein_target numeric, carbs_target numeric, fat_target numeric)' then
    raise exception 'get_gym_member_activity return drift';
  end if;
  if pg_get_function_result(
       'public.get_gym_member_weekly_reports(uuid,uuid,date,date)'::regprocedure
     ) <> 'TABLE(member_user_id uuid, week_start date, week_end date, days_with_meals integer, total_calories numeric, avg_calories numeric, total_protein_g numeric, avg_protein_g numeric, total_carbs_g numeric, avg_carbs_g numeric, total_fat_g numeric, avg_fat_g numeric, weekly_score integer, confidence text)' then
    raise exception 'get_gym_member_weekly_reports return drift';
  end if;
  if pg_get_function_result(
       'public.get_gym_member_detail(uuid,uuid)'::regprocedure
     ) <> 'TABLE(user_id uuid, name text, redeemed_at timestamp with time zone, premium_until timestamp with time zone, membership_until timestamp with time zone, share_meal_data boolean, share_name boolean, consent_granted_at timestamp with time zone, consent_revoked_at timestamp with time zone, is_active boolean, has_meal_access boolean)' then
    raise exception 'get_gym_member_detail return drift';
  end if;
end $$;