-- Workout Progress hardening — Commit A2 (revised).
-- Idempotent. Safe to re-run.
--
-- Changes vs. 20261227000000_workout_progress.sql:
--   1. update_my_sharing: p_share_workouts becomes default null; body uses
--      coalesce(p_share_workouts, v_member.share_workouts) so a 4-arg call
--      leaves share_workouts unchanged. Previous version had default false,
--      which silently flipped share_workouts to false on 4-arg calls.
--   2. RLS hardening on workout_exercises + workout_sets:
--      the `with check` now also verifies the parent row exists and belongs
--      to auth.uid(). Blocks cross-user insert (A into B's session / B's
--      workout_exercise) and cross-user re-parenting on UPDATE.
--      The parent column in the exists subquery is qualified with the table
--      name (workout_exercises.session_id, workout_sets.workout_exercise_id)
--      — matches the pattern used by meal_logs_owner_promo_read
--      (meal_logs.user_id inside the subquery). No ambiguity.
--   3. get_member_workouts: `notes` column removed from returns table and
--      from the RETURN QUERY select list. Same grants (authenticated only).
--   4. workout_sessions_user_date_idx dropped — the `unique(user_id,
--      workout_date)` constraint already creates an index on those columns.
--
-- Rollback:
--   re-apply the previous definitions of update_my_sharing and
--   get_member_workouts (with notes and default false) from
--   20261227000000_workout_progress.sql; restore the previous
--   workout_exercises_owner / workout_sets_owner policies (without the exists
--   sub-clauses); recreate workout_sessions_user_date_idx on
--   (user_id, workout_date).

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. update_my_sharing — p_share_workouts defaults to null; coalesce preserves.
--    Signature (types) unchanged → create or replace works.
--    Grants: authenticated + service_role (matches live proacl).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.update_my_sharing(
  p_share_name boolean,
  p_share_meals boolean,
  p_share_reports boolean,
  p_share_body_stats boolean,
  p_share_workouts boolean default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_member public.gym_members%rowtype;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select gm.* into v_member from public.gym_members gm where gm.user_id = auth.uid() and gm.status = 'active' for update;
  if not found then raise exception 'member_not_found'; end if;
  update public.gym_members gm
     set share_name = p_share_name,
         share_meals = p_share_meals,
         share_reports = p_share_reports,
         share_body_stats = p_share_body_stats,
         share_workouts = coalesce(p_share_workouts, v_member.share_workouts),
         consent_updated_at = now()
   where gm.id = v_member.id;
  insert into public.gym_consent_events(gym_id, user_id, actor_user_id, share_name, share_meals, share_reports, share_body_stats, share_workouts, source)
   values(v_member.gym_id, auth.uid(), auth.uid(), p_share_name, p_share_meals, p_share_reports, p_share_body_stats, coalesce(p_share_workouts, v_member.share_workouts), 'member_update');
end;
$$;

revoke all on function public.update_my_sharing(boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.update_my_sharing(boolean, boolean, boolean, boolean, boolean) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. RLS hardening on workout_exercises and workout_sets.
--    `using` clauses unchanged (owner-only reads/writes).
--    `with check` now also requires the parent row to exist and belong to
--    auth.uid() — the exists subquery is subject to RLS itself, so if the
--    parent row belongs to another user it returns 0 rows and the insert is
--    rejected with "new row violates row-level security policy".
--    Parent columns qualified with the table name (workout_exercises.session_id,
--    workout_sets.workout_exercise_id) — same pattern as
--    meal_logs_owner_promo_read (meal_logs.user_id inside the subquery).
-- ═══════════════════════════════════════════════════════════════════════════

drop policy if exists workout_exercises_owner on public.workout_exercises;
create policy workout_exercises_owner on public.workout_exercises
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.workout_sessions s
       where s.id = workout_exercises.session_id
         and s.user_id = auth.uid()
    )
  );

drop policy if exists workout_sets_owner on public.workout_sets;
create policy workout_sets_owner on public.workout_sets
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.workout_exercises we
       where we.id = workout_sets.workout_exercise_id
         and we.user_id = auth.uid()
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. get_member_workouts — drop the `notes` column from the return shape.
--    Return-type change → drop first (create or replace would fail).
--    Same gates (unchanged), same grants (authenticated only — no service_role).
-- ═══════════════════════════════════════════════════════════════════════════

drop function if exists public.get_member_workouts(uuid, uuid, date, date);

create or replace function public.get_member_workouts(
  p_gym_id uuid,
  p_member_id uuid,
  p_from date,
  p_to date
)
returns table(
  session_id uuid,
  workout_date date,
  workout_exercise_id uuid,
  exercise_id uuid,
  exercise_slug text,
  exercise_name text,
  muscle text,
  muscle_group text,
  secondary_muscles text[],
  equipment text,
  is_unilateral boolean,
  exercise_position int,
  set_id uuid,
  set_number int,
  weight_kg numeric,
  reps int,
  set_created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_joined timestamptz;
  v_today_ist date;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;

  if p_from is null or p_to is null then raise exception 'invalid_window'; end if;
  if p_to < p_from then raise exception 'invalid_window'; end if;
  if (p_to - p_from) > 30 then raise exception 'invalid_window'; end if;

  select gm.joined_at into v_joined
    from public.gym_members gm
   where gm.gym_id = p_gym_id
     and gm.user_id = p_member_id
     and gm.status = 'active'
     and gm.share_workouts
     and ((gm.legacy and gm.legacy_membership_until > now())
          or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then
    raise exception 'member_not_sharing';
  end if;

  v_today_ist := (now() at time zone 'Asia/Kolkata')::date;

  insert into public.gym_member_access_log
    (gym_id, owner_id, member_user_id, resource_kind, row_count)
  select p_gym_id, auth.uid(), p_member_id, 'workout_logs', count(*)::integer
    from public.workout_sets ws
    join public.workout_exercises we on we.id = ws.workout_exercise_id
    join public.workout_sessions w on w.id = we.session_id
   where w.user_id = p_member_id
     and w.workout_date >= greatest((v_joined at time zone 'Asia/Kolkata')::date, p_from)
     and w.workout_date <= least(p_to, v_today_ist);

  return query
  select
    w.id as session_id,
    w.workout_date,
    we.id as workout_exercise_id,
    e.id as exercise_id,
    e.slug as exercise_slug,
    e.name as exercise_name,
    e.muscle,
    e.muscle_group,
    e.secondary_muscles,
    e.equipment,
    e.is_unilateral,
    we.position as exercise_position,
    ws.id as set_id,
    ws.set_number,
    ws.weight_kg,
    ws.reps,
    ws.created_at as set_created_at
  from public.workout_sessions w
  join public.workout_exercises we on we.session_id = w.id
  join public.exercises e on e.id = we.exercise_id
  join public.workout_sets ws on ws.workout_exercise_id = we.id
  where w.user_id = p_member_id
    and w.workout_date >= greatest((v_joined at time zone 'Asia/Kolkata')::date, p_from)
    and w.workout_date <= least(p_to, v_today_ist)
  order by w.workout_date asc, we.position asc, ws.set_number asc;
end;
$$;

revoke all on function public.get_member_workouts(uuid, uuid, date, date) from public, anon;
grant execute on function public.get_member_workouts(uuid, uuid, date, date) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Drop the redundant workout_sessions_user_date_idx.
--    `unique (user_id, workout_date)` on workout_sessions already creates an
--    index on those columns — the standalone index is duplicate storage.
-- ═══════════════════════════════════════════════════════════════════════════

drop index if exists public.workout_sessions_user_date_idx;