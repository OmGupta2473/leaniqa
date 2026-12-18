-- Add goal_type to daily_metrics so streak logic can be goal-aware.
--
-- The tolerance band for calories depends on whether the user was cutting,
-- bulking, or recomping on that day:
--   cut:    actual in [target - 150, target + 100]
--   bulk:   actual in [target - 100, target + 150]
--   recomp: actual in [target - 100, target + 100]
--
-- Backfill uses each user's most recent goal row — the only historical
-- signal available. Rows that predate goals, or users with no goal, fall
-- back to 'cut'. Future rows are written by complianceService with the
-- goal that was live at write time.

alter table public.daily_metrics
  add column if not exists goal_type text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.daily_metrics'::regclass
      and conname = 'daily_metrics_goal_type_check'
  ) then
    alter table public.daily_metrics
      add constraint daily_metrics_goal_type_check
      check (goal_type is null or goal_type in ('cut', 'recomp', 'bulk'));
  end if;
end $$;

-- Backfill from the latest goal per user.
update public.daily_metrics dm
set goal_type = g.goal_type
from (
  select distinct on (user_id) user_id, goal_type
  from public.goals
  order by user_id, created_at desc nulls last
) g
where dm.user_id = g.user_id
  and dm.goal_type is null;

-- Fallback for users with no goal row.
update public.daily_metrics
set goal_type = 'cut'
where goal_type is null;

alter table public.daily_metrics
  alter column goal_type set default 'cut';
alter table public.daily_metrics
  alter column goal_type set not null;