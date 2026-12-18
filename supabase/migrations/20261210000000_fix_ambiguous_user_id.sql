-- Fix 42702 (ambiguous column reference "user_id") in get_gym_member_detail.
--
-- The function returns OUT parameters named user_id, name, redeemed_at, ...
-- Every column reference in the body must be table-aliased to avoid the
-- collision with those OUT variables. Also audits the sibling member-data
-- RPCs for the same hazard.

-- ── get_gym_member_detail ───────────────────────────────────────────────
create or replace function public.get_gym_member_detail(p_gym_id uuid, p_member_user_id uuid)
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
language plpgsql security definer set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_row    public.promo_redemptions%rowtype;
  v_name   text;
  v_is_admin boolean := false;
  v_share boolean := false;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
begin
  if v_caller is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, v_caller) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals
    into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals
    into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    v_is_admin := true;
    v_share := coalesce(v_owner_share, true);
  elsif p_member_user_id = v_coowner_id then
    v_is_admin := true;
    v_share := coalesce(v_coowner_share, true);
  else
    select * into v_row
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
     order by pr.redeemed_at desc
     limit 1;
    if not found then raise exception 'member_not_found'; end if;
    v_share := v_row.share_meal_data;
  end if;

  select p.name into v_name from public.profiles p where p.id = p_member_user_id;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1);

  if v_is_admin then
    return query select
      p_member_user_id,
      coalesce(v_name, 'Admin')::text,
      now(),
      null::timestamptz,
      now() + interval '100 years',
      v_share,
      true,
      null::timestamptz,
      null::timestamptz,
      true,
      v_share;
  else
    return query select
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
  end if;
end;
$$;

grant execute on function public.get_gym_member_detail(uuid, uuid) to authenticated;

-- ── get_gym_member_activity (audit — aliased everywhere) ────────────────
create or replace function public.get_gym_member_activity(
  p_gym_id uuid,
  p_member_user_id uuid,
  p_since timestamptz,
  p_until timestamptz
)
returns table (
  member_user_id uuid, meal_id uuid, meal_time timestamptz, meal_text text,
  calories numeric, protein numeric, fat numeric, carbs numeric, fiber numeric,
  meal_slot text, target_kcal numeric, protein_target numeric,
  carbs_target numeric, fat_target numeric
)
language plpgsql security definer set search_path = public
as $$
declare
  v_row_count int;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
  v_member_share boolean;
begin
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    if coalesce(v_owner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  elsif p_member_user_id = v_coowner_id then
    if coalesce(v_coowner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  else
    select pr.share_meal_data into v_member_share
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
       and pr.membership_until > now()
     order by pr.redeemed_at desc limit 1;
    if coalesce(v_member_share, false) is not true then raise exception 'member_not_shareable'; end if;
  end if;

  select count(*) into v_row_count
    from public.meal_logs ml
   where ml.user_id = p_member_user_id
     and ml.meal_time >= p_since
     and ml.meal_time < p_until;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'meal_logs', v_row_count);

  return query
  select
    ml.user_id, ml.id, ml.meal_time, ml.meal_text,
    ml.calories, ml.protein, ml.fat, ml.carbs,
    coalesce(ml.fiber, 0)::numeric, ml.meal_slot,
    coalesce(p.target_kcal, round((p.maintenance_kcal - coalesce(g.deficit_kcal, 0)) / 10.0) * 10)::numeric,
    p.protein_target::numeric, p.carbs_target::numeric, p.fat_target::numeric
  from public.meal_logs ml
  join public.profiles p on p.id = ml.user_id
  left join public.goals g on g.user_id = ml.user_id
  where ml.user_id = p_member_user_id
    and ml.meal_time >= p_since
    and ml.meal_time <  p_until
  order by ml.meal_time asc;
end;
$$;

grant execute on function public.get_gym_member_activity(uuid, uuid, timestamptz, timestamptz) to authenticated;

-- ── get_gym_member_weekly_reports (audit — aliased everywhere) ──────────
create or replace function public.get_gym_member_weekly_reports(
  p_gym_id uuid, p_member_user_id uuid, p_since_date date, p_until_date date
)
returns table (
  member_user_id uuid, week_start date, week_end date, days_with_meals int,
  total_calories numeric, avg_calories numeric, total_protein_g numeric,
  avg_protein_g numeric, total_carbs_g numeric, avg_carbs_g numeric,
  total_fat_g numeric, avg_fat_g numeric, weekly_score int, confidence text
)
language plpgsql security definer set search_path = public
as $$
declare
  v_row_count int;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
  v_member_share boolean;
begin
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    if coalesce(v_owner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  elsif p_member_user_id = v_coowner_id then
    if coalesce(v_coowner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  else
    select pr.share_meal_data into v_member_share
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
       and pr.membership_until > now()
     order by pr.redeemed_at desc limit 1;
    if coalesce(v_member_share, false) is not true then raise exception 'member_not_shareable'; end if;
  end if;

  select count(*) into v_row_count
    from public.weekly_reports wr
   where wr.user_id = p_member_user_id
     and wr.week_start >= p_since_date
     and wr.week_start <= p_until_date;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'weekly_reports', v_row_count);

  return query
  select
    wr.user_id, wr.week_start, wr.week_end, wr.days_with_meals,
    wr.total_calories::numeric, wr.avg_calories::numeric,
    wr.total_protein_g::numeric, wr.avg_protein_g::numeric,
    coalesce(mc.total_carbs, 0)::numeric,
    case when wr.days_with_meals > 0 then (coalesce(mc.total_carbs, 0) / wr.days_with_meals)::numeric else 0::numeric end,
    coalesce(mc.total_fat, 0)::numeric,
    case when wr.days_with_meals > 0 then (coalesce(mc.total_fat, 0) / wr.days_with_meals)::numeric else 0::numeric end,
    wr.weekly_score, wr.confidence
  from public.weekly_reports wr
  left join lateral (
    select coalesce(sum(ml.carbs), 0) as total_carbs,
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

grant execute on function public.get_gym_member_weekly_reports(uuid, uuid, date, date) to authenticated;