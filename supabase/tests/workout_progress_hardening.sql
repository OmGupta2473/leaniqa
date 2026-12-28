-- Workout Progress — Commit A2 hardening SQL tests.
--
-- Covers:
--   Test 9  — 4-arg update_my_sharing(true, false, false, false) must not
--             change an existing share_workouts = true (coalesce default).
--   Positive controls — v_member inserts own session / exercise / set and
--             edits own set; v_other inserts own session / exercise.
--   Test 10 — v_member cannot insert a workout_exercises row into v_other's
--             session (RLS with check requires parent's user_id = auth.uid()).
--   Test 11 — v_member cannot insert a workout_sets row into v_other's
--             workout_exercises row (same pattern, one level down).
--   Test 12 — v_member cannot update their own workout_exercises.session_id
--             to v_other's session (WITH CHECK fails because v_other's session
--             isn't visible to v_member under RLS).
--
-- JWT is set with request.jwt.claims JSON — the format the existing gym
-- tests use. If future tests switch to the singular claim format
-- (request.jwt.claim.sub) either works — Supabase's auth.uid() reads both.
--
-- Role handling:
--   * `gym_members` has no SELECT policy for authenticated (RPC-mediated by
--     design — see 20261222000000_gym_billing_membership_schema.sql comment).
--     So test 9's assertion read of gym_members runs as postgres
--     (reset role → select → set local role authenticated).
--   * Tests 10/11/12 rely on RLS — they must run as authenticated.
--
-- Run (PowerShell):
--   psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress_hardening.sql
--
-- Run (bash):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress_hardening.sql
--
-- Expected: exit code 0, no output (5 tests pass).
-- If any test fails, psql aborts on the first error and the transaction
-- rolls back — no state is left behind.
--
-- NOTE: this test requires 20261227000002_workout_progress_hardening.sql to
-- have been applied. Run against pre-A2 state:
--   • test 9 will FAIL (4-arg update_my_sharing flips share_workouts to false)
--   • tests 10/11 will FAIL (cross-user inserts succeed — old with check
--     only verified user_id = auth.uid())
-- That failure-on-pre-A2 behaviour is expected and confirms the tests catch
-- the bugs.

begin;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_gym uuid;
  v_exercise uuid;
  v_exercise2 uuid;
  v_share_workouts boolean;
  v_session_m uuid;
  v_we_m uuid;
  v_ws_m uuid;
  v_session_o uuid;
  v_we_o uuid;
  v_weight numeric;
  v_current_session_id uuid;
begin
  -- ── Setup (as postgres; RLS bypassed) ────────────────────────────────
  insert into auth.users(id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
  values
    (v_owner,  v_owner  || '@hp.test', '', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_member, v_member || '@hp.test', '', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_other,  v_other  || '@hp.test', '', now(), now(), now(), 'authenticated', 'authenticated');

  insert into public.profiles(id, email, name, age, gender, height, weight, activity_level, maintenance_kcal, protein_target)
  values
    (v_owner,  v_owner  || '@hp.test', 'Owner',  30, 'male',   175, 75, 'moderate', 2400, 140),
    (v_member, v_member || '@hp.test', 'Member', 27, 'female', 165, 62, 'moderate', 1900, 110),
    (v_other,  v_other  || '@hp.test', 'Other',  27, 'female', 165, 62, 'moderate', 1900, 110);

  insert into public.gyms(name, owner_email, owner_id, status, join_code)
  values ('Hardening Gym', v_owner || '@hp.test', v_owner, 'active', 'G-HARD1')
  returning id into v_gym;

  insert into public.gym_members(gym_id, user_id, status, joined_at, share_name, share_meals, share_reports, share_body_stats, share_workouts, consent_updated_at)
  values (v_gym, v_member, 'active', now(), true, false, false, false, true, now());

  -- Two exercises so the cross-user insert (test 10) doesn't trip the
  -- (session_id, exercise_id) unique constraint before RLS fires.
  select id into v_exercise from public.exercises where slug = 'flat-barbell-bench-press' limit 1;
  if v_exercise is null then
    insert into public.exercises(slug, name, muscle, muscle_group, equipment)
    values ('flat-barbell-bench-press', 'Flat Barbell Bench Press', 'mid_chest', 'chest', 'barbell')
    returning id into v_exercise;
  end if;

  select id into v_exercise2 from public.exercises where slug = 'dumbbell-fly' limit 1;
  if v_exercise2 is null then
    insert into public.exercises(slug, name, muscle, muscle_group, equipment)
    values ('dumbbell-fly', 'Dumbbell Fly', 'mid_chest', 'chest', 'dumbbell')
    returning id into v_exercise2;
  end if;

  -- ── Switch to authenticated for the RLS-sensitive tests ──────────────
  execute 'set local role authenticated';

  -- ── Test 9 — 4-arg update_my_sharing preserves share_workouts ────────
  -- v_member has share_workouts = true. Call update_my_sharing with 4 args.
  -- With the A2 coalesce default (p_share_workouts default null), share_workouts
  -- must remain true. With the pre-A2 default (false), it would flip to false.
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_member::text, 'role', 'authenticated')::text,
    true
  );
  perform public.update_my_sharing(true, false, false, false);

  -- gym_members has no SELECT policy for authenticated — read as postgres.
  execute 'reset role';
  select gm.share_workouts into v_share_workouts
    from public.gym_members gm
   where gm.gym_id = v_gym and gm.user_id = v_member and gm.status = 'active';
  execute 'set local role authenticated';

  if v_share_workouts is not true then
    raise exception 'test 9 failed: 4-arg update_my_sharing changed share_workouts (got %)', v_share_workouts;
  end if;

  -- ── Positive controls — v_member inserts own session / exercise / set ─
  -- Each insert with RETURNING proves success: if RLS blocked it, PL/pgSQL
  -- would raise and abort the DO block. Then edit own set and verify.
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_member::text, 'role', 'authenticated')::text,
    true
  );

  insert into public.workout_sessions(user_id, workout_date)
  values (v_member, current_date)
  returning id into v_session_m;

  insert into public.workout_exercises(session_id, user_id, exercise_id, position)
  values (v_session_m, v_member, v_exercise, 1)
  returning id into v_we_m;

  insert into public.workout_sets(workout_exercise_id, user_id, set_number, weight_kg, reps)
  values (v_we_m, v_member, 1, 40, 8)
  returning id into v_ws_m;

  update public.workout_sets set weight_kg = 45 where id = v_ws_m;
  select ws.weight_kg into v_weight from public.workout_sets ws where ws.id = v_ws_m;
  if v_weight <> 45 then
    raise exception 'positive control failed: edit own set (expected 45, got %)', v_weight;
  end if;

  -- ── v_other creates their own session + workout_exercise ─────────────
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_other::text, 'role', 'authenticated')::text,
    true
  );

  insert into public.workout_sessions(user_id, workout_date)
  values (v_other, current_date - 1)
  returning id into v_session_o;

  insert into public.workout_exercises(session_id, user_id, exercise_id, position)
  values (v_session_o, v_other, v_exercise, 1)
  returning id into v_we_o;

  -- ── Test 10 — cross-user workout_exercises insert ────────────────────
  -- v_member inserts a workout_exercise into v_other's session. Different
  -- exercise (v_exercise2) so the (session_id, exercise_id) unique doesn't
  -- fire first — the only violation should be RLS.
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_member::text, 'role', 'authenticated')::text,
    true
  );
  begin
    insert into public.workout_exercises(session_id, user_id, exercise_id, position)
    values (v_session_o, v_member, v_exercise2, 2);
    raise exception 'test 10 failed: cross-user workout_exercises insert succeeded';
  exception when others then
    if sqlerrm not like '%row-level security%' then raise; end if;
  end;

  -- ── Test 11 — cross-user workout_sets insert ─────────────────────────
  -- v_member inserts a workout_set into v_other's workout_exercise.
  begin
    insert into public.workout_sets(workout_exercise_id, user_id, set_number, weight_kg, reps)
    values (v_we_o, v_member, 1, 40, 8);
    raise exception 'test 11 failed: cross-user workout_sets insert succeeded';
  exception when others then
    if sqlerrm not like '%row-level security%' then raise; end if;
  end;

  -- ── Test 12 — cross-user workout_exercises.session_id update ─────────
  -- v_member tries to reparent their own workout_exercises row into
  -- v_other's session. USING passes (row belongs to v_member); WITH CHECK
  -- must fail because v_other's session isn't visible to v_member under the
  -- workout_sessions_owner policy (user_id = auth.uid()).
  begin
    update public.workout_exercises
       set session_id = v_session_o
     where id = v_we_m;
    raise exception 'test 12 failed: cross-user session_id update succeeded';
  exception when others then
    if sqlerrm not like '%row-level security%' then raise; end if;
  end;

  -- Follow-up: the row's session_id must be unchanged.
  select we.session_id into v_current_session_id
    from public.workout_exercises we where we.id = v_we_m;
  if v_current_session_id <> v_session_m then
    raise exception 'test 12 followup failed: session_id changed unexpectedly (got %)', v_current_session_id;
  end if;

  execute 'reset role';
end $$;

rollback;