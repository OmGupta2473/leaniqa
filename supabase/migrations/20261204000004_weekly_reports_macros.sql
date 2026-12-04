-- Extend get_gym_member_weekly_reports to return carbs and fat (total +
-- avg), so the console can render the Macro balance block. Mirrors the
-- existing weekly_reports columns (avg_carbs_g, avg_fat_g, total_carbs_g,
-- total_fat_g).
--
-- DROP+CREATE required — CREATE OR REPLACE cannot change RETURNS TABLE.
--
-- Rollback: re-apply the DROP+CREATE from
--   20261107000001_gym_owners_checks.sql.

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
   where d.refobjid = 'public.get_gym_member_weekly_reports(uuid,uuid,date,date)'::regprocedure::oid
     and d.refclassid = 'pg_proc'::regclass
     and dn.nspname not in ('pg_catalog','information_schema');
  if v_deps is not null then
    raise exception 'get_gym_member_weekly_reports has dependents: %', v_deps;
  end if;
end $$;

drop function if exists public.get_gym_member_weekly_reports(uuid, uuid, date, date);

create function public.get_gym_member_weekly_reports(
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
    coalesce(wr.total_carbs_g, 0)::numeric,
    coalesce(wr.avg_carbs_g, 0)::numeric,
    coalesce(wr.total_fat_g, 0)::numeric,
    coalesce(wr.avg_fat_g, 0)::numeric,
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