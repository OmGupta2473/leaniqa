-- Workout Progress — SQL tests.
-- Format matches gym_privacy.sql / gym_readonly_mirror.sql: transaction +
-- rollback, anonymous DO block, raise-exception assertions.
--
-- Run (PowerShell):
--   psql $env:DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress.sql
--
-- Run (bash):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/workout_progress.sql
--
-- Expected: exit code 0, no output (8 tests pass).
-- If any test fails, psql aborts on the first error and the transaction is
-- rolled back — no state is left behind.
--
-- NOTE: gym_is_active is STABLE but updates gyms to paused when there is no
-- valid gym_billing row (current_period_end > now() AND (razorpay_subscription_id
-- is null OR status in ('active','cancelled'))). The setup below inserts a
-- gym_billing row with razorpay_subscription_id = null and current_period_end
-- in the future so the happy-path gating never hits the STABLE+UPDATE branch.

begin;

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_other_owner uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_other_member uuid := gen_random_uuid();
  v_gym uuid;
  v_session uuid;
  v_exercise uuid;
  v_workout_exercise uuid;
  v_set uuid;
  v_rows integer;
  v_audit integer;
  v_other_request_id uuid;
  v_share_workouts boolean;
begin
  -- ── Setup ────────────────────────────────────────────────────────────
  insert into auth.users(id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
  values
    (v_owner, v_owner || '@wp.test', '', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_other_owner, v_other_owner || '@wp.test', '', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_member, v_member || '@wp.test', '', now(), now(), now(), 'authenticated', 'authenticated'),
    (v_other_member, v_other_member || '@wp.test', '', now(), now(), now(), 'authenticated', 'authenticated');

  insert into public.profiles(id, email, name, age, gender, height, weight, activity_level, maintenance_kcal, protein_target)
  values
    (v_owner, v_owner || '@wp.test', 'Owner', 30, 'male', 175, 75, 'moderate', 2400, 140),
    (v_other_owner, v_other_owner || '@wp.test', 'Other Owner', 30, 'male', 175, 75, 'moderate', 2400, 140),
    (v_member, v_member || '@wp.test', 'Member', 27, 'female', 165, 62, 'moderate', 1900, 110),
    (v_other_member, v_other_member || '@wp.test', 'Other Member', 27, 'female', 165, 62, 'moderate', 1900, 110);

  -- Both members get an active Discipline subscription. For v_member this
  -- makes the paid-tier gate inside get_member_workouts pass; for
  -- v_other_member it makes decide_join_request's plan_required gate pass
  -- (test 8 depends on the current gate — see the comment above test 8).
  perform public.provision_subscription(
    p_user_id := v_member, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );
  perform public.provision_subscription(
    p_user_id := v_other_member, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );

  insert into public.gyms(name, owner_email, owner_id, status, join_code)
  values ('WP Gym', v_owner || '@wp.test', v_owner, 'active', 'G-WP1')
  returning id into v_gym;

  insert into public.gym_owners(gym_id, user_id, role)
  values (v_gym, v_owner, 'creator');

  -- gym_billing with razorpay_subscription_id = null and current_period_end
  -- in the future. gym_is_active evaluates the row as active (current_period_end
  -- > now() AND subscription_id is null), so no STABLE+UPDATE branch.
  insert into public.gym_billing(gym_id, status, current_period_end, razorpay_subscription_id)
  values (v_gym, 'active', now() + interval '30 days', null);

  insert into public.gym_members(gym_id, user_id, status, joined_at, share_name, share_meals, share_reports, share_body_stats, share_workouts, consent_updated_at)
  values (v_gym, v_member, 'active', now() - interval '3 days', true, false, false, false, true, now());

  -- Use the seed row if present; otherwise insert a fallback so the test
  -- works on an empty DB.
  select id into v_exercise from public.exercises where slug = 'flat-barbell-bench-press' limit 1;
  if v_exercise is null then
    insert into public.exercises(slug, name, muscle, muscle_group, equipment)
    values ('flat-barbell-bench-press', 'Flat Barbell Bench Press', 'mid_chest', 'chest', 'barbell')
    returning id into v_exercise;
  end if;

  -- ── Test 1 & 2 — RLS isolation (as authenticated) ────────────────────
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', v_member::text, true);

  insert into public.workout_sessions(user_id, workout_date)
  values (v_member, current_date)
  returning id into v_session;

  insert into public.workout_exercises(session_id, user_id, exercise_id, position)
  values (v_session, v_member, v_exercise, 1)
  returning id into v_workout_exercise;

  insert into public.workout_sets(workout_exercise_id, user_id, set_number, weight_kg, reps, client_token)
  values (v_workout_exercise, v_member, 1, 40, 8, gen_random_uuid())
  returning id into v_set;

  -- Test 1: own-row isolation.
  select count(*) into v_rows from public.workout_sets where id = v_set;
  if v_rows <> 1 then raise exception 'test 1 failed: own set not visible (%)', v_rows; end if;

  -- Test 2: no cross-user reads.
  perform set_config('request.jwt.claim.sub', v_other_member::text, true);
  select count(*) into v_rows from public.workout_sets where id = v_set;
  if v_rows <> 0 then raise exception 'test 2 failed: cross-user read leaked (%)', v_rows; end if;

  -- Back to postgres for the RPC tests.
  execute 'reset role';

  -- ── Test 3 — owner allowed with consent ──────────────────────────────
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  select count(*) into v_rows from public.get_member_workouts(v_gym, v_member, current_date - 7, current_date);
  if v_rows < 1 then raise exception 'test 3 failed: owner with consent got 0 rows'; end if;

  -- ── Test 4 — audit row written with resource_kind = workout_logs ─────
  select count(*) into v_audit from public.gym_member_access_log
   where gym_id = v_gym and member_user_id = v_member and resource_kind = 'workout_logs';
  if v_audit < 1 then raise exception 'test 4 failed: audit row not written'; end if;

  -- ── Test 5 — consent revoked via the real RPC → owner denied ─────────
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  perform public.update_my_sharing(true, false, false, false, false);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  begin
    perform * from public.get_member_workouts(v_gym, v_member, current_date - 7, current_date);
    raise exception 'test 5 failed: owner without share_workouts was allowed';
  exception when others then
    if sqlerrm not like '%member_not_sharing%' then raise; end if;
  end;
  -- Restore consent so the next test starts from a clean baseline.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  perform public.update_my_sharing(true, false, false, false, true);

  -- ── Test 6 — membership ended → owner denied ─────────────────────────
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  update public.gym_members set status = 'removed', left_at = now()
   where gym_id = v_gym and user_id = v_member;
  begin
    perform * from public.get_member_workouts(v_gym, v_member, current_date - 7, current_date);
    raise exception 'test 6 failed: removed-member workouts were allowed';
  exception when others then
    if sqlerrm not like '%member_not_sharing%' then raise; end if;
  end;
  update public.gym_members set status = 'active', left_at = null
   where gym_id = v_gym and user_id = v_member;

  -- ── Test 7 — gym paused → owner denied ───────────────────────────────
  update public.gym_billing set status = 'expired', current_period_end = now() - interval '1 day'
   where gym_id = v_gym;
  update public.gyms set status = 'paused' where id = v_gym;
  begin
    perform * from public.get_member_workouts(v_gym, v_member, current_date - 7, current_date);
    raise exception 'test 7 failed: paused-gym workouts were allowed';
  exception when others then
    if sqlerrm not like '%gym_paused%' then raise; end if;
  end;
  -- Restore gym so test 8 can proceed.
  update public.gyms set status = 'active', paused_at = null where id = v_gym;
  update public.gym_billing set status = 'active', current_period_end = now() + interval '30 days'
   where gym_id = v_gym;

  -- ── Test 8 — decide_join_request copies share_workouts ───────────────
  -- Depends on the CURRENT plan_required gate in decide_join_request:
  -- v_other_member was given an active Discipline subscription above so
  -- the owner's approve call passes the gate. When the queued
  -- decision-gated migration changes that rule, revisit this test setup
  -- (v_other_member's subscription may no longer be needed, or a
  -- different provisioning may be required).
  perform set_config('request.jwt.claim.sub', v_other_member::text, true);
  select public.submit_join_request('G-WP1', true, false, false, false, true)
    into v_other_request_id;

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform public.decide_join_request(v_other_request_id, true);

  select gm.share_workouts into v_share_workouts
    from public.gym_members gm
   where gm.gym_id = v_gym and gm.user_id = v_other_member and gm.status = 'active';
  if v_share_workouts is not true then
    raise exception 'test 8 failed: share_workouts not copied from join request (got %)', v_share_workouts;
  end if;
end $$;

rollback;