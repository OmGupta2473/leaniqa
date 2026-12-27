-- Workout Progress — data model, consent plumbing, owner read RPC.
-- Idempotent. Safe to re-run.
--
-- QUEUED FOLLOW-UP: a separate "decision-gated migration" will change the
-- membership rule (members pay or owners pay — rule to be provided). In
-- Commit A, decide_join_request KEEPS the live plan_required check
-- (`if not public.gym_user_has_paid_tier(v_req.user_id) then raise
-- exception 'plan_required'`). This means a free-tier member can now submit
-- a join request (submit_join_request has no paid-tier gate since the
-- free-join migration) but the owner cannot approve it. Intentional for A.
-- Do NOT remove the plan_required line here without the decision-gated
-- migration — SQL test 8 depends on the current gate.
--
-- Rollback (manual, only before later migrations depend on these objects):
--   drop function if exists public.get_member_workouts(uuid, uuid, date, date);
--   drop function if exists public.wk_touch_updated_at();
--   drop function if exists public.wk_enforce_exercise_limit();
--   drop function if exists public.wk_enforce_set_limit();
--   -- restore the 3 read RPCs (gym_privacy_my_state, gym_privacy_list_members,
--   -- gym_privacy_member_detail) and 3 consent RPCs (submit_join_request,
--   -- update_my_sharing, decide_join_request) from the pre-migration
--   -- pg_get_functiondef snapshots kept in this session's report.
--   -- restore gym_member_access_log_resource_kind_check to the 3-value version.
--   -- drop tables workout_sets, workout_exercises, workout_sessions, exercises.
--   -- drop columns share_workouts from gym_consent_events, gym_join_requests,
--   --   gym_members.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Consent columns: share_workouts (plural, matching share_meals, etc.)
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.gym_members
  add column if not exists share_workouts boolean not null default false;

alter table public.gym_join_requests
  add column if not exists share_workouts boolean not null default false;

alter table public.gym_consent_events
  add column if not exists share_workouts boolean not null default false;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Workout tables
--    NOTE: `workout_exercises.position` stays named `position` — CREATE TABLE
--    accepts it as a column name (POSITION is a non-reserved keyword for
--    table/column names). It only fails as a RETURNS TABLE output name
--    (fixed in §9, where the output column is `exercise_position`).
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  muscle text not null check (muscle in (
    'upper_chest','mid_chest','lower_chest',
    'lats','mid_back','traps','lower_back',
    'front_delts','side_delts','rear_delts',
    'biceps','triceps','forearms',
    'upper_abs','lower_abs','obliques','core',
    'quads','hamstrings','adductors','abductors',
    'glutes','calves'
  )),
  muscle_group text not null check (muscle_group in (
    'chest','back','shoulders','arms','abs','legs','glutes','calves'
  )),
  secondary_muscles text[] not null default '{}',
  equipment text not null check (equipment in (
    'barbell','dumbbell','cable','machine','smith','bodyweight','other'
  )),
  is_unilateral boolean not null default false,
  aliases text[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_date date not null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, workout_date)
);

create table if not exists public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id),
  position int not null default 1,
  created_at timestamptz not null default now(),
  unique (session_id, exercise_id)
);

create table if not exists public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  workout_exercise_id uuid not null references public.workout_exercises(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  set_number int not null,
  weight_kg numeric(6,2) not null check (weight_kg >= 0 and weight_kg <= 1000),
  reps int not null check (reps >= 1 and reps <= 100),
  client_token uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workout_exercise_id, set_number)
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Indexes
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists workout_sessions_user_date_idx
  on public.workout_sessions (user_id, workout_date);

create index if not exists workout_exercises_exercise_user_idx
  on public.workout_exercises (exercise_id, user_id);

create index if not exists workout_sets_workout_exercise_idx
  on public.workout_sets (workout_exercise_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. RLS
--    - exercises: READ-ONLY for clients. Global rows (created_by is null) plus
--      any future own rows. No custom-exercise feature yet → no write policy,
--      no write grant.
--    - workout_*: owner of the row has full CRUD.
--    - gym owners get no direct table access (they read via get_member_workouts).
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.exercises enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.workout_exercises enable row level security;
alter table public.workout_sets enable row level security;

-- Exercises: read only.
grant select on public.exercises to authenticated;
grant all on public.exercises to service_role;
revoke all on public.exercises from public, anon;

drop policy if exists exercises_select on public.exercises;
create policy exercises_select on public.exercises
  for select to authenticated
  using (created_by is null or created_by = auth.uid());

-- Drop any write policies left over from an earlier draft of this migration.
drop policy if exists exercises_insert on public.exercises;
drop policy if exists exercises_update on public.exercises;
drop policy if exists exercises_delete on public.exercises;

-- workout_* : owner CRUD.
grant select, insert, update, delete on public.workout_sessions to authenticated;
grant select, insert, update, delete on public.workout_exercises to authenticated;
grant select, insert, update, delete on public.workout_sets to authenticated;

grant all on public.workout_sessions to service_role;
grant all on public.workout_exercises to service_role;
grant all on public.workout_sets to service_role;

revoke all on public.workout_sessions from public, anon;
revoke all on public.workout_exercises from public, anon;
revoke all on public.workout_sets from public, anon;

drop policy if exists workout_sessions_owner on public.workout_sessions;
create policy workout_sessions_owner on public.workout_sessions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists workout_exercises_owner on public.workout_exercises;
create policy workout_exercises_owner on public.workout_exercises
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists workout_sets_owner on public.workout_sets;
create policy workout_sets_owner on public.workout_sets
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Triggers — updated_at, per-day exercise limit, per-exercise set limit
--    All trigger functions set search_path = public.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.wk_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.wk_touch_updated_at() from public, anon;

drop trigger if exists workout_sessions_touch on public.workout_sessions;
create trigger workout_sessions_touch
  before update on public.workout_sessions
  for each row execute function public.wk_touch_updated_at();

drop trigger if exists workout_sets_touch on public.workout_sets;
create trigger workout_sets_touch
  before update on public.workout_sets
  for each row execute function public.wk_touch_updated_at();

create or replace function public.wk_enforce_exercise_limit()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_count int;
begin
  perform 1 from public.workout_sessions where id = new.session_id for update;
  select count(*) into v_count from public.workout_exercises where session_id = new.session_id;
  if v_count >= 30 then
    raise exception 'workout_exercise_limit_reached';
  end if;
  return new;
end;
$$;

revoke all on function public.wk_enforce_exercise_limit() from public, anon;

drop trigger if exists workout_exercises_limit on public.workout_exercises;
create trigger workout_exercises_limit
  before insert on public.workout_exercises
  for each row execute function public.wk_enforce_exercise_limit();

create or replace function public.wk_enforce_set_limit()
returns trigger
language plpgsql
set search_path = public
as $$
declare v_count int;
begin
  perform 1 from public.workout_exercises where id = new.workout_exercise_id for update;
  select count(*) into v_count from public.workout_sets where workout_exercise_id = new.workout_exercise_id;
  if v_count >= 30 then
    raise exception 'workout_set_limit_reached';
  end if;
  return new;
end;
$$;

revoke all on function public.wk_enforce_set_limit() from public, anon;

drop trigger if exists workout_sets_limit on public.workout_sets;
create trigger workout_sets_limit
  before insert on public.workout_sets
  for each row execute function public.wk_enforce_set_limit();

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. Audit log: extend resource_kind CHECK to include 'workout_logs'.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.gym_member_access_log
  drop constraint if exists gym_member_access_log_resource_kind_check;
alter table public.gym_member_access_log
  add constraint gym_member_access_log_resource_kind_check
  check (resource_kind in ('meal_logs', 'weekly_reports', 'member_viewed', 'workout_logs'));

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. Consent RPCs — drop old signature, recreate with trailing p_share_workouts.
--    Body otherwise identical to the live definition. Grants preserved:
--    authenticated + service_role (matches the live proacl; no anon, no public).
-- ═══════════════════════════════════════════════════════════════════════════

drop function if exists public.submit_join_request(text, boolean, boolean, boolean, boolean);
create or replace function public.submit_join_request(
  p_code text,
  p_share_name boolean,
  p_share_meals boolean default false,
  p_share_reports boolean default false,
  p_share_body_stats boolean default false,
  p_share_workouts boolean default false
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gym_id uuid;
  v_attempts integer;
  v_global_attempts integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not coalesce(p_share_name, false) then raise exception 'name_consent_required'; end if;
  -- Joining a gym is free (per 20261226000000_free_join_gym.sql).
  -- The gym's own plan is enforced by gym_is_active below.

  update public.gym_members gm
     set status = 'left',
         left_at = coalesce(gm.left_at, now())
   where gm.user_id = v_uid
     and gm.status = 'active'
     and gm.legacy
     and gm.legacy_membership_until <= now();

  perform pg_advisory_xact_lock(hashtextextended('gym-join-code-rate-limit', 0));
  delete from public.gym_join_attempts ja
   where ja.attempted_at < now() - interval '1 hour';
  select count(*) into v_attempts
    from public.gym_join_attempts ja
   where ja.user_id = v_uid
     and ja.attempted_at > now() - interval '10 minutes';
  if v_attempts >= 5 then raise exception 'code_rate_limited'; end if;
  select count(*) into v_global_attempts
    from public.gym_join_attempts ja
   where ja.attempted_at > now() - interval '10 minutes';
  if v_global_attempts >= 500 then raise exception 'code_rate_limited'; end if;

  select g.id into v_gym_id
    from public.gyms g
   where upper(g.join_code) = upper(btrim(p_code))
     and g.status = 'active';
  if v_gym_id is null or not public.gym_is_active(v_gym_id) then
    insert into public.gym_join_attempts(user_id) values (v_uid);
    return null;
  end if;
  if public.is_gym_admin(v_gym_id, v_uid) then raise exception 'cannot_join_own_gym'; end if;
  if exists(select 1 from public.gym_members gm where gm.user_id = v_uid and gm.status = 'active') then raise exception 'already_member'; end if;
  if exists(select 1 from public.gym_join_requests jr where jr.user_id = v_uid and jr.status = 'pending') then raise exception 'request_pending'; end if;
  perform 1 from public.gyms g where g.id = v_gym_id for update;
  if (select count(*) from public.gym_join_requests jr where jr.gym_id = v_gym_id and jr.status = 'pending') >= 50 then raise exception 'gym_request_limit'; end if;
  insert into public.gym_join_requests(gym_id, user_id, status, share_name, share_meals, share_reports, share_body_stats, share_workouts)
   values(v_gym_id, v_uid, 'pending', p_share_name, p_share_meals, p_share_reports, p_share_body_stats, p_share_workouts)
   returning id into v_gym_id;
  insert into public.gym_consent_events(gym_id, user_id, actor_user_id, share_name, share_meals, share_reports, share_body_stats, share_workouts, source)
   select jr.gym_id, v_uid, v_uid, jr.share_name, jr.share_meals, jr.share_reports, jr.share_body_stats, jr.share_workouts, 'request'
     from public.gym_join_requests jr
    where jr.id = v_gym_id;
  return v_gym_id;
end;
$$;

revoke all on function public.submit_join_request(text, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.submit_join_request(text, boolean, boolean, boolean, boolean, boolean) to authenticated, service_role;

drop function if exists public.update_my_sharing(boolean, boolean, boolean, boolean);
create or replace function public.update_my_sharing(
  p_share_name boolean,
  p_share_meals boolean,
  p_share_reports boolean,
  p_share_body_stats boolean,
  p_share_workouts boolean default false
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
         share_workouts = p_share_workouts,
         consent_updated_at = now()
   where gm.id = v_member.id;
  insert into public.gym_consent_events(gym_id, user_id, actor_user_id, share_name, share_meals, share_reports, share_body_stats, share_workouts, source)
   values(v_member.gym_id, auth.uid(), auth.uid(), p_share_name, p_share_meals, p_share_reports, p_share_body_stats, p_share_workouts, 'member_update');
end;
$$;

revoke all on function public.update_my_sharing(boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.update_my_sharing(boolean, boolean, boolean, boolean, boolean) to authenticated, service_role;

-- decide_join_request: same signature; body passes share_workouts through.
-- IMPORTANT: the live body still contains the plan_required gate
-- (`if not public.gym_user_has_paid_tier(v_req.user_id) then raise exception
-- 'plan_required'; end if;`). Kept here per "build from the LIVE definition,
-- do not re-add or remove gates". A separate decision-gated migration is
-- queued to revisit this rule. SQL test 8 (workout_progress.sql) depends on
-- the current gate — see the comment above test 8.
create or replace function public.decide_join_request(p_request_id uuid, p_approve boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare v_req public.gym_join_requests%rowtype; v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select jr.* into v_req from public.gym_join_requests jr where jr.id = p_request_id for update;
  if not found then raise exception 'request_not_found'; end if;
  if not public.is_gym_admin(v_req.gym_id, v_uid) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(v_req.gym_id) then raise exception 'gym_paused'; end if;
  if v_req.status <> 'pending' then raise exception 'request_not_pending'; end if;
  if not p_approve then
    update public.gym_join_requests jr set status = 'rejected', decided_at = now(), decided_by = v_uid where jr.id = p_request_id;
    return 'rejected';
  end if;
  if not public.gym_user_has_paid_tier(v_req.user_id) then raise exception 'plan_required'; end if;
  update public.gym_members gm set status = 'left', left_at = coalesce(gm.left_at, now())
   where gm.user_id = v_req.user_id and gm.status = 'active' and gm.legacy and gm.legacy_membership_until <= now();
  begin
    insert into public.gym_members(gym_id, user_id, status, joined_at, share_name, share_meals, share_reports, share_body_stats, share_workouts, consent_updated_at)
     values(v_req.gym_id, v_req.user_id, 'active', now(), v_req.share_name, v_req.share_meals, v_req.share_reports, v_req.share_body_stats, v_req.share_workouts, now());
  exception when unique_violation then raise exception 'already_member'; end;
  update public.gym_join_requests jr set status = 'approved', decided_at = now(), decided_by = v_uid where jr.id = p_request_id;
  insert into public.gym_consent_events(gym_id, user_id, actor_user_id, share_name, share_meals, share_reports, share_body_stats, share_workouts, source)
   values(v_req.gym_id, v_req.user_id, v_uid, v_req.share_name, v_req.share_meals, v_req.share_reports, v_req.share_body_stats, v_req.share_workouts, 'approval');
  return 'approved';
end;
$$;

revoke all on function public.decide_join_request(uuid, boolean) from public, anon;
grant execute on function public.decide_join_request(uuid, boolean) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. Read RPCs whose return type gains a share_workouts column.
--    Return-type change requires DROP + CREATE. All other return columns are
--    byte-identical to the live definitions. ACLs re-applied: authenticated +
--    service_role (matching the live proacl — no anon, no public).
-- ═══════════════════════════════════════════════════════════════════════════

drop function if exists public.gym_privacy_my_state();
create or replace function public.gym_privacy_my_state()
returns table(
  gym_id uuid, gym_name text, membership_status text, request_status text,
  request_id uuid, joined_at timestamptz, share_name boolean, share_meals boolean,
  share_reports boolean, share_body_stats boolean, share_workouts boolean,
  gym_paused boolean, requested_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return query
  select g.id, g.name, gm.status, null::text, null::uuid, gm.joined_at,
         gm.share_name, gm.share_meals, gm.share_reports, gm.share_body_stats, gm.share_workouts,
         not public.gym_is_active(g.id), null::timestamptz
    from public.gym_members gm join public.gyms g on g.id = gm.gym_id
   where gm.user_id = auth.uid() and gm.status = 'active'
  union all
  select g.id, g.name, null::text, jr.status, jr.id, null::timestamptz,
         jr.share_name, jr.share_meals, jr.share_reports, jr.share_body_stats, jr.share_workouts,
         not public.gym_is_active(g.id), jr.requested_at
    from public.gym_join_requests jr join public.gyms g on g.id = jr.gym_id
   where jr.user_id = auth.uid() and jr.status = 'pending';
end;
$$;

revoke all on function public.gym_privacy_my_state() from public, anon;
grant execute on function public.gym_privacy_my_state() to authenticated, service_role;

drop function if exists public.gym_privacy_list_members(uuid);
create or replace function public.gym_privacy_list_members(p_gym_id uuid)
returns table(
  user_id uuid, display_name text, joined_at timestamptz,
  share_name boolean, share_meals boolean, share_reports boolean,
  share_body_stats boolean, share_workouts boolean, plan_active boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  return query
  select gm.user_id,
         case when gm.share_name and ((gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id))
              then coalesce(nullif(btrim(p.name), ''), 'Member') else 'Member' end::text,
         gm.joined_at, gm.share_name, gm.share_meals, gm.share_reports,
         gm.share_body_stats, gm.share_workouts,
         (gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id)
    from public.gym_members gm
    left join public.profiles p on p.id = gm.user_id
   where gm.gym_id = p_gym_id and gm.status = 'active'
   order by gm.joined_at desc;
end;
$$;

revoke all on function public.gym_privacy_list_members(uuid) from public, anon;
grant execute on function public.gym_privacy_list_members(uuid) to authenticated, service_role;

drop function if exists public.gym_privacy_member_detail(uuid, uuid);
create or replace function public.gym_privacy_member_detail(p_gym_id uuid, p_member_user_id uuid)
returns table(
  user_id uuid, display_name text, joined_at timestamptz,
  share_name boolean, share_meals boolean, share_reports boolean,
  share_body_stats boolean, share_workouts boolean, plan_active boolean,
  age integer, height numeric, weight numeric
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  if not exists (select 1 from public.gym_members gm where gm.gym_id = p_gym_id and gm.user_id = p_member_user_id and gm.status = 'active') then
    raise exception 'member_not_found';
  end if;
  insert into public.gym_member_access_log(gym_id, owner_id, member_user_id, resource_kind, row_count)
  values(p_gym_id, auth.uid(), p_member_user_id, 'member_viewed', 1);
  return query
  select gm.user_id,
         case when gm.share_name and ((gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id))
              then coalesce(nullif(btrim(p.name), ''), 'Member') else 'Member' end::text,
         gm.joined_at, gm.share_name, gm.share_meals, gm.share_reports,
         gm.share_body_stats, gm.share_workouts,
         (gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id),
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.age end,
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.height::numeric end,
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.weight::numeric end
    from public.gym_members gm
    left join public.profiles p on p.id = gm.user_id
   where gm.gym_id = p_gym_id and gm.user_id = p_member_user_id and gm.status = 'active';
end;
$$;

revoke all on function public.gym_privacy_member_detail(uuid, uuid) from public, anon;
grant execute on function public.gym_privacy_member_detail(uuid, uuid) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. get_member_workouts — mirrors the live gym_privacy_member_meals gate
--    exactly, swapping share_meals → share_workouts. Per the current live
--    definition the member must STILL have a paid tier or legacy grace —
--    this is reported back to you and NOT changed here.
--    ACL: authenticated only (per Commit A review; no service_role grant).
--
--    OUTPUT COLUMN NOTE: the 13th output column is named `exercise_position`,
--    NOT `position`. POSITION is a Postgres keyword (the POSITION(x IN y)
--    string function) and the RETURNS TABLE parser rejects it with
--    SQLSTATE 42601. The underlying table column workout_exercises.position
--    keeps its name — CREATE TABLE accepts `position` as an identifier.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.get_member_workouts(
  p_gym_id uuid,
  p_member_id uuid,
  p_from date,
  p_to date
)
returns table(
  session_id uuid,
  workout_date date,
  notes text,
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

  -- Window validation: null/inverted/too-wide are rejected. A single-day
  -- request (p_from = p_to) is valid; the inclusive span is at most 31 days
  -- (p_to - p_from <= 30).
  if p_from is null or p_to is null then raise exception 'invalid_window'; end if;
  if p_to < p_from then raise exception 'invalid_window'; end if;
  if (p_to - p_from) > 30 then raise exception 'invalid_window'; end if;

  -- Member must be active, sharing workouts, and plan-eligible (mirrors
  -- gym_privacy_member_meals exactly — share_meals → share_workouts).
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

  -- Access audit (row_count = number of workout_sets rows in window).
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
    w.notes,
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