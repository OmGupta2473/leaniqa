-- Compute carb/fat weekly averages from meal_logs (source of truth) instead
-- of trusting weekly_reports.total_carbs_g / total_fat_g, which are NULL for
-- reports generated before the macro-balance extension and remain NULL for
-- any generation path that hasn't been updated to populate them.
--
-- Calories and protein continue to come from weekly_reports — they are
-- populated correctly, and switching them would risk a regression if the
-- report's week window differs from the Kolkata meal_logs window at week
-- boundaries.
--
-- Isolation guarantees:
--   * auth-gated by is_gym_owner(p_gym_id, auth.uid()) and
--     current_user_has_paid_tier()
--   * consent-gated by promo_redemptions.share_meal_data = true AND
--     membership_until > now() — unchanged
--   * meal_logs filtered by ml.user_id = wr.user_id (report's user), which
--     is p_member_user_id — no cross-user leak possible
--
-- Return shape unchanged (14 columns) — CREATE OR REPLACE is safe.
--
-- Rollback: re-apply the DROP+CREATE from
--   20261204000004_weekly_reports_macros.sql.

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

do $$
begin
  if pg_get_function_identity_arguments(
       'public.get_gym_member_weekly_reports(uuid, uuid, date, date)'::regprocedure
     ) <> 'p_gym_id uuid, p_member_user_id uuid, p_since_date date, p_until_date date' then
    raise exception 'get_gym_member_weekly_reports signature drift';
  end if;
  if pg_get_function_result(
       'public.get_gym_member_weekly_reports(uuid, uuid, date, date)'::regprocedure
     ) <> 'TABLE(member_user_id uuid, week_start date, week_end date, days_with_meals integer, total_calories numeric, avg_calories numeric, total_protein_g numeric, avg_protein_g numeric, total_carbs_g numeric, avg_carbs_g numeric, total_fat_g numeric, avg_fat_g numeric, weekly_score integer, confidence text)' then
    raise exception 'get_gym_member_weekly_reports return drift';
  end if;
end $$;