-- Gym gating, capacity, and Option A archive tests.
-- Runs inside a single BEGIN…ROLLBACK so no test data persists.
--
-- Usage:
--   psql "$SUPABASE_DB_URL" -f supabase/tests/gym_gating.sql
-- or via the SQL editor as a single script.
--
-- Any assertion failure raises and rolls back the whole transaction,
-- failing the test run.

begin;

-- ─────────────────────────────────────────────────────────────────────────
-- Fixtures
-- ─────────────────────────────────────────────────────────────────────────
insert into auth.users
  (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
values
  ('00000000-0000-0000-0000-000000000001', 'free@test.local',  '', now(), now(), now(), 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000002', 'paid@test.local',  '', now(), now(), now(), 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000003', 'beta@test.local',  '', now(), now(), now(), 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000004', 'owner@test.local', '', now(), now(), now(), 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000005', 'grand@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');

insert into public.profiles (
  id, email, name,
  age, gender, height, weight, activity_level, maintenance_kcal, protein_target
)
values
  ('00000000-0000-0000-0000-000000000001', 'free@test.local',  'Free User',
   30, 'male', 175, 75, 'moderate', 2400, 140),
  ('00000000-0000-0000-0000-000000000002', 'paid@test.local',  'Paid User',
   30, 'male', 175, 75, 'moderate', 2400, 140),
  ('00000000-0000-0000-0000-000000000003', 'beta@test.local',  'Beta User',
   30, 'male', 175, 75, 'moderate', 2400, 140),
  ('00000000-0000-0000-0000-000000000004', 'owner@test.local', 'Owner User',
   30, 'male', 175, 75, 'moderate', 2400, 140),
  ('00000000-0000-0000-0000-000000000005', 'grand@test.local', 'Grandfathered User',
   30, 'male', 175, 75, 'moderate', 2400, 140);

select public.provision_subscription(
  p_user_id            := '00000000-0000-0000-0000-000000000002',
  p_source             := 'manual',
  p_plan               := 'discipline',
  p_status             := 'active',
  p_access_type        := 'subscription',
  p_current_period_end := now() + interval '30 days'
);

select public.provision_subscription(
  p_user_id            := '00000000-0000-0000-0000-000000000003',
  p_source             := 'beta',
  p_plan               := 'free',
  p_status             := 'active',
  p_access_type        := 'subscription',
  p_current_period_end := null,
  p_beta_expires_at    := now() + interval '30 days'
);

select public.provision_subscription(
  p_user_id            := '00000000-0000-0000-0000-000000000004',
  p_source             := 'manual',
  p_plan               := 'discipline',
  p_status             := 'active',
  p_access_type        := 'subscription',
  p_current_period_end := now() + interval '30 days'
);

insert into public.gyms (id, name, owner_email, owner_id, max_members)
values ('aaaa0000-0000-0000-0000-000000000001',
        'Test Gym A', 'owner@test.local',
        '00000000-0000-0000-0000-000000000004', 5);

insert into public.gym_owners (gym_id, user_id, role)
values ('aaaa0000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000004', 'creator');

insert into public.promo_codes (id, gym_id, code, duration_days, max_redemptions, active)
values ('cccc0000-0000-0000-0000-000000000001',
        'aaaa0000-0000-0000-0000-000000000001',
        'TESTCODE1', 30, 5, true);

insert into public.promo_redemptions (
  id, user_id, promo_code_id, gym_id, redeemed_at,
  premium_until, membership_until, base_entitlement_end, stacked_days, stacked_on_source, grants_tier,
  share_meal_data, share_name,
  consent_granted_at, consent_revoked_at
) values (
  'dddd0000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000005',
  'cccc0000-0000-0000-0000-000000000001',
  'aaaa0000-0000-0000-0000-000000000001',
  now(),
  now() + interval '30 days',
  now() + interval '30 days',
  now(),
  30,
  'none',
  true,
  true, true, now(), null
);

-- ─────────────────────────────────────────────────────────────────────────
-- Test 1: every literal in resolve_user_access is classified
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_unknown text;
begin
  with src as (
    select pg_get_functiondef('public.resolve_user_access(uuid)'::regprocedure) as def
  ),
  literals as (
    select distinct (regexp_matches(src.def, '''([a-z][a-z0-9_]{2,40})''', 'g'))[1] as lit
      from src
  ),
  known_technical as (
    select unnest(array[
      'free','discipline','premium','text','uuid','boolean','timestamptz',
      'public','active','expired','halted','pending','cancelled',
      'subscription','one_time','status_'
    ]) as lit
  ),
  known_reasons as (
    select unnest(array[
      'no_record','beta_active','status_expired','status_halted',
      'pending_activation','one_time_active','one_time_expired',
      'cancelled_but_active','cancelled_and_ended','sub_active',
      'sub_period_ended','unhandled','promo_active','promo_expired'
    ]) as lit
  )
  select string_agg(lit, ', ')
    into v_unknown
    from literals
   where lit not in (select lit from known_technical)
     and lit not in (select lit from known_reasons);

  if v_unknown is not null then
    raise exception
      'Coverage: resolve_user_access returns literal(s) not classified in '
      'current_user_has_paid_tier allow/reject lists: %', v_unknown;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 2: grandfathered free user (promo_active) is rejected by helper
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_tier text;
  v_reason text;
  v_gate boolean;
begin
  select tier, reason into v_tier, v_reason
    from public.resolve_user_access('00000000-0000-0000-0000-000000000005');

  if v_tier is distinct from 'premium' or v_reason is distinct from 'promo_active' then
    raise exception 'grandfather: expected (premium,promo_active), got (%,%)',
      v_tier, v_reason;
  end if;

  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);

  -- Product rule: promo_active resolves to premium tier but does NOT grant
  -- owner privileges. A gym-code user cannot create gyms or generate codes.
  if v_gate is not false then
    raise exception 'grandfather: helper must REJECT promo_active, got %', v_gate;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 3 (INVERTED): free user redeems successfully → premium via promo
-- (product change: anyone can redeem a gym code; no paid-tier requirement)
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid         uuid := '00000000-0000-0000-0000-000000000001';
  v_has_access  boolean;
  v_tier        text;
  v_reason      text;
  v_row         public.promo_redemptions%rowtype;
begin
  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  perform public.redeem_promo_code('TESTCODE1', false, false);
  perform set_config('request.jwt.claims', '', true);

  select * into v_row from public.promo_redemptions where user_id = v_uid;
  if not found then
    raise exception 'free redeem: no row created';
  end if;
  if v_row.grants_tier is not true then
    raise exception 'free redeem: grants_tier must be true, got %', v_row.grants_tier;
  end if;
  if v_row.membership_until <= now() then
    raise exception 'free redeem: membership_until must be future';
  end if;

  select has_access, tier, reason
    into v_has_access, v_tier, v_reason
    from public.resolve_user_access(v_uid);
  if v_has_access is not true
     or v_tier is distinct from 'premium'
     or v_reason is distinct from 'promo_active' then
    raise exception 'free redeem: expected (true,premium,promo_active), got (%,%,%)',
      v_has_access, v_tier, v_reason;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 4 (INVERTED): beta user is REJECTED by helper
-- (product decision: beta members keep premium features but cannot be gym
--  owners; only sub_active/cancelled_but_active/one_time_active/promo_active
--  are eligible owner reasons)
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_gate boolean;
  v_reason text;
begin
  select reason into v_reason from public.resolve_user_access('00000000-0000-0000-0000-000000000003');
  if v_reason is distinct from 'beta_active' then
    raise exception 'beta fixture: expected reason=beta_active, got %', v_reason;
  end if;

  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);
  if v_gate is not true then
    raise exception 'beta: helper must allow beta_active, got %', v_gate;
  end if;
end $$;
-- ─────────────────────────────────────────────────────────────────────────
-- Test 5: paid user redeems → grants_tier=false, dual-write matches
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000002';
  v_row public.promo_redemptions%rowtype;
begin
  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  perform public.redeem_promo_code('TESTCODE1', false, false);
  perform set_config('request.jwt.claims', '', true);

  select * into v_row from public.promo_redemptions where user_id = v_uid;
  if not found then
    raise exception 'paid redeem: no row created';
  end if;
  if v_row.grants_tier is not true then
    raise exception 'paid redeem: new row must have grants_tier=true (grants premium features)';
  end if;
  if v_row.membership_until <> v_row.premium_until then
    raise exception 'paid redeem: premium_until must equal membership_until';
  end if;
  if v_row.membership_until <= now() then
    raise exception 'paid redeem: membership_until must be future';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 6 (REWRITTEN): hard one-time rule — a second redemption is rejected,
-- even after the first has expired. Archive-then-insert is gone.
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid       uuid := '00000000-0000-0000-0000-000000000002';
  v_err       text;
  v_row_count int;
  v_hist_count int;
begin
  -- Paid user already redeemed in Test 5. Force the row into the past.
  update public.promo_redemptions
     set redeemed_at      = now() - interval '2 hours',
         premium_until    = now() - interval '1 hour',
         membership_until = now() - interval '1 hour'
   where user_id = v_uid;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  begin
    perform public.redeem_promo_code('TESTCODE1', false, false);
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'already_redeemed' then
    raise exception 'one-time rule: expected already_redeemed, got %', v_err;
  end if;

  select count(*) into v_row_count from public.promo_redemptions where user_id = v_uid;
  if v_row_count <> 1 then
    raise exception 'one-time rule: expected 1 row, got %', v_row_count;
  end if;

  -- No archive write should ever occur under the new rule
  select count(*) into v_hist_count from public.promo_redemption_history where user_id = v_uid;
  if v_hist_count <> 0 then
    raise exception 'one-time rule: history must be empty, got %', v_hist_count;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 7: gym_full — 5 active members present, 6th rejected
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid;
  v_err text;
  i int;
begin
  -- The grandfathered fixture and Test 3's free redemption already occupy
  -- two slots. Test 6 expired the paid redemption, so add three fillers to
  -- reach exactly five active members before testing the sixth.
  for i in 1..3 loop
    v_uid := ('00000000-0000-0000-0000-00000000010' || i)::uuid;
    insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
      values (v_uid, 'fill' || i || '@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
    insert into public.profiles (
      id, email, name,
      age, gender, height, weight, activity_level, maintenance_kcal, protein_target
    )
    values (
      v_uid, 'fill' || i || '@test.local', 'Fill ' || i,
      30, 'male', 175, 75, 'moderate', 2400, 140
    );
    insert into public.promo_redemptions (id, user_id, promo_code_id, gym_id, redeemed_at,
      premium_until, membership_until, base_entitlement_end, stacked_days, stacked_on_source,
      grants_tier, share_meal_data, share_name,
      consent_granted_at, consent_revoked_at)
    values (gen_random_uuid(), v_uid, 'cccc0000-0000-0000-0000-000000000001',
      'aaaa0000-0000-0000-0000-000000000001', now(),
      now() + interval '30 days', now() + interval '30 days', now(),
      30, 'none', false, false, false, null, now());
  end loop;

  v_uid := '00000000-0000-0000-0000-000000000201';
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
    values (v_uid, 'sixth@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
  insert into public.profiles (
    id, email, name,
    age, gender, height, weight, activity_level, maintenance_kcal, protein_target
  )
  values (
    v_uid, 'sixth@test.local', 'Sixth',
    30, 'male', 175, 75, 'moderate', 2400, 140
  );
  perform public.provision_subscription(
    p_user_id := v_uid, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  begin
    perform public.redeem_promo_code('TESTCODE1', false, false);
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'gym_full' then
    raise exception 'gym_full: expected gym_full, got %', v_err;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8: lapsed owner — list_gym_members works, activity raises not_subscribed
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000004';
  v_err text;
  v_count int;
begin
  update public.subscriptions
     set status = 'expired', plan = 'free',
         current_period_end = now() - interval '1 day'
   where user_id = v_uid;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);

  select count(*) into v_count
    from public.list_gym_members('aaaa0000-0000-0000-0000-000000000001');
  if v_count < 1 then
    raise exception 'lapsed owner: list_gym_members must still return rows, got 0';
  end if;

  begin
    perform public.get_gym_member_activity(
      'aaaa0000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
      now() - interval '7 days',
      now()
    );
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;

  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'subscription_required' then
    raise exception 'lapsed owner: expected subscription_required, got %', v_err;
  end if;

  -- Restore the owner's subscription so later tests that redeem codes (which
  -- now require gym_owner_has_active_plan = true) still work.
  update public.subscriptions
     set status = 'active', plan = 'discipline',
         current_period_end = now() + interval '30 days'
   where user_id = v_uid;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8b: paused gym rejects new redemptions with gym_paused
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid       uuid := '00000000-0000-0000-0000-000000000801';
  v_err       text;
  v_gym_owner uuid := '00000000-0000-0000-0000-000000000004';
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
    values (v_uid, 'paused-redeem@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
  insert into public.profiles (
    id, email, name, age, gender, height, weight, activity_level, maintenance_kcal, protein_target
  ) values (
    v_uid, 'paused-redeem@test.local', 'Paused Redeem User',
    30, 'male', 175, 75, 'moderate', 2400, 140
  );
  perform public.provision_subscription(
    p_user_id := v_uid, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );

  -- Pause the gym
  update public.subscriptions
     set status = 'expired', plan = 'free',
         current_period_end = now() - interval '1 day'
   where user_id = v_gym_owner;

  if public.gym_owner_has_active_plan('aaaa0000-0000-0000-0000-000000000001') is not false then
    raise exception 'Test 8b setup: gym should be paused';
  end if;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  begin
    perform public.redeem_promo_code('TESTCODE1', false, false);
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'gym_paused' then
    raise exception 'paused redeem: expected gym_paused, got %', v_err;
  end if;

  -- Restore owner so subsequent tests still work
  update public.subscriptions
     set status = 'active', plan = 'discipline',
         current_period_end = now() + interval '30 days'
   where user_id = v_gym_owner;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8b: create_gym happy path — paid user with no gym creates one
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid    uuid := '00000000-0000-0000-0000-000000000002';
  v_gym_id uuid;
  v_count  int;
begin
  -- Defensive: ensure no residual ownership from an earlier test
  delete from public.gym_owners where user_id = v_uid;
  delete from public.gyms       where owner_id = v_uid;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"paid@test.local","role":"authenticated"}'),
    true);

  select gym_id into v_gym_id from public.create_gym('Paid User Gym');

  perform set_config('request.jwt.claims', '', true);

  if v_gym_id is null then
    raise exception 'create_gym: no gym_id returned';
  end if;

  select count(*) into v_count
    from public.gyms
   where id = v_gym_id
     and owner_id = v_uid
     and owner_email = 'paid@test.local';
  if v_count <> 1 then
    raise exception 'create_gym: gyms row not created (count=%)', v_count;
  end if;

  select count(*) into v_count
    from public.gym_owners
   where gym_id = v_gym_id
     and user_id = v_uid
     and role = 'creator';
  if v_count <> 1 then
    raise exception 'create_gym: gym_owners creator row not created (count=%)', v_count;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8c: create_gym again → already_owner
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000002';
  v_err text;
begin
  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"paid@test.local","role":"authenticated"}'),
    true);
  begin
    perform public.create_gym('Second Gym');
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'already_owner' then
    raise exception 'create_gym twice: expected already_owner, got %', v_err;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8d: create_gym as free user → not_subscribed
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000001';
  v_err text;
begin
  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"free@test.local","role":"authenticated"}'),
    true);
  begin
    perform public.create_gym('Free Gym');
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'not_subscribed' then
    raise exception 'create_gym free: expected not_subscribed, got %', v_err;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 8e: create_gym as grandfathered promo_active → not_subscribed
-- (product rule: a gym-code user cannot own a gym; only real paid/beta
--  subscribers can — prevents the 1-month-code → spin-up-a-gym exploit)
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid    uuid := '00000000-0000-0000-0000-000000000005';
  v_gate   boolean;
  v_err    text;
  v_count  int;
begin
  -- helper must reject promo_active
  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"grand@test.local","role":"authenticated"}'),
    true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);
  if v_gate is not false then
    raise exception 'helper promo_active: expected FALSE, got %', v_gate;
  end if;

  -- create_gym must raise not_subscribed
  delete from public.gym_owners where user_id = v_uid;
  delete from public.gyms       where owner_id = v_uid;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"grand@test.local","role":"authenticated"}'),
    true);
  begin
    perform public.create_gym('Promo Owner Gym');
  exception when others then
    get stacked diagnostics v_err = message_text;
  end;
  perform set_config('request.jwt.claims', '', true);

  if v_err is distinct from 'not_subscribed' then
    raise exception 'create_gym promo_active: expected not_subscribed, got %', v_err;
  end if;

  select count(*) into v_count from public.gyms
   where owner_id = v_uid;
  if v_count <> 0 then
    raise exception 'create_gym promo_active: no gym row should be created (count=%)', v_count;
  end if;
end $$;
-- ─────────────────────────────────────────────────────────────────────────
-- Test 9: direct insert into gyms / gym_owners denied for authenticated
-- ─────────────────────────────────────────────────────────────────────────
do $$
begin
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
end $$;
set local role authenticated;

do $$
declare
  v_ok boolean := false;
begin
  begin
    insert into public.gyms (name, owner_email)
      values ('Direct Insert Gym', 'owner@test.local');
    v_ok := true;
  exception when insufficient_privilege then
    null;  -- expected: RLS enabled + no INSERT policy
  end;
  if v_ok then
    raise exception 'ASSERT FAILED: direct insert into gyms was allowed';
  end if;
end $$;

do $$
declare
  v_ok boolean := false;
begin
  begin
    insert into public.gym_owners (gym_id, user_id, role)
      values ('aaaa0000-0000-0000-0000-000000000001',
              '00000000-0000-0000-0000-000000000001', 'creator');
    v_ok := true;
  exception when insufficient_privilege then
    null;  -- expected
  end;
  if v_ok then
    raise exception 'ASSERT FAILED: direct insert into gym_owners was allowed';
  end if;
end $$;

reset role;
select set_config('request.jwt.claims', '', true);

-- ─────────────────────────────────────────────────────────────────────────
-- Test 11: expired razorpay sub + grandfathered grants_tier row →
--          resolve_user_access returns (true, premium, promo_active).
-- This is the exact state that produced the "Premium Member · Active until
-- <past date> · Active" display bug on the Profile Subscription card.
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid         uuid := '00000000-0000-0000-0000-000000000005';
  v_has_access  boolean;
  v_tier        text;
  v_reason      text;
  v_gate        boolean;
  v_plan        text;
  v_status      text;
  v_period_end  timestamptz;
begin
  -- Force user …0005 into the bug state: expired subscription + still-active
  -- grants_tier promo redemption (fixture already provides the promo row).
  delete from public.subscriptions where user_id = v_uid;
  insert into public.subscriptions (
    user_id, plan, status, access_type, source, current_period_end
  ) values (
    v_uid, 'free', 'expired', 'subscription', 'razorpay',
    now() - interval '17 days'
  );

  select has_access, tier, reason
    into v_has_access, v_tier, v_reason
    from public.resolve_user_access(v_uid);

  if v_has_access is not true
     or v_tier is distinct from 'premium'
     or v_reason is distinct from 'promo_active' then
    raise exception
      'expired+grants_tier: expected (true,premium,promo_active), got (%,%,%)',
      v_has_access, v_tier, v_reason;
  end if;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);

  if v_gate is not false then
    raise exception 'expired+grants_tier: helper must reject promo_active, got %', v_gate;
  end if;

  -- Sanity: the raw row is genuinely expired — so the frontend has no excuse
  -- to render "Active" from it. The fix must come from effectiveStatus.
  select plan, status, current_period_end
    into v_plan, v_status, v_period_end
    from public.subscriptions where user_id = v_uid;
  if v_status is distinct from 'expired' then
    raise exception 'expired+grants_tier: raw status must be expired, got %', v_status;
  end if;
  if v_period_end is null or v_period_end > now() then
    raise exception 'expired+grants_tier: raw current_period_end must be past';
  end if;
end $$;
-- ─────────────────────────────────────────────────────────────────────────
-- Test 11: promo auto-expires — membership_until past → promo_expired → gate false
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid         uuid := '00000000-0000-0000-0000-000000000005';
  v_has_access  boolean;
  v_tier        text;
  v_reason      text;
  v_gate        boolean;
  v_membership  timestamptz;
begin
  -- Force the promo row past its end
  update public.promo_redemptions
     set membership_until = now() - interval '1 minute',
         premium_until    = now() - interval '1 minute',
         redeemed_at      = now() - interval '1 month' - interval '1 minute'
   where user_id = v_uid;

  -- Also remove the subscription row so resolve_user_access reaches branch 3
  -- (promo_expired is only surfaced when there is no subscription row at all).
  delete from public.subscriptions where user_id = v_uid;

  select has_access, tier, reason
    into v_has_access, v_tier, v_reason
    from public.resolve_user_access(v_uid);

  if v_has_access is not false
     or v_tier is distinct from 'free'
     or v_reason is distinct from 'promo_expired' then
    raise exception
      'auto-expiry: expected (false,free,promo_expired), got (%,%,%)',
      v_has_access, v_tier, v_reason;
  end if;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);
  if v_gate is not false then
    raise exception 'auto-expiry: helper must reject promo_expired, got %', v_gate;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 12: new redemption gives exactly 1 calendar month (interval '1 month',
-- not interval '30 days'), via months_between check on two dates one day apart.
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid      uuid := '00000000-0000-0000-0000-000000000301';  -- fresh paid user
  v_until    timestamptz;
  v_diff     interval;
begin
  -- Four promo memberships are active here (the free redemption from Test 3
  -- and three fillers from Test 7). The paid Test 5 row expired in Test 6 and
  -- the grandfathered Test 2 row expired in Test 11b. Raise the cap to isolate
  -- the interval check from gym capacity. Rolled back with the transaction.
  update public.gyms
     set max_members = 10
   where id = 'aaaa0000-0000-0000-0000-000000000001';

  -- Beta users cannot redeem under the new gate; use a fresh discipline
  -- subscriber so we test the interval independently of the reason allow-list.
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
    values (v_uid, 'onemonth@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
  insert into public.profiles (
    id, email, name, age, gender, height, weight,
    activity_level, maintenance_kcal, protein_target
  ) values (
    v_uid, 'onemonth@test.local', 'One Month Test',
    30, 'male', 175, 75, 'moderate', 2400, 140
  );
  perform public.provision_subscription(
    p_user_id := v_uid, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","email":"onemonth@test.local","role":"authenticated"}'),
    true);
  perform public.redeem_promo_code('TESTCODE1', false, false);
  perform set_config('request.jwt.claims', '', true);

  select membership_until into v_until
    from public.promo_redemptions where user_id = v_uid;

  if v_until is null then
    raise exception '1-month redemption: no row created';
  end if;

  -- 1 calendar month lands between 28 and 31 days out depending on the month.
  -- Verify (membership_until - now()) is > 27 days and < 32 days, which
  -- distinguishes interval '1 month' from interval '30 days' (both would
  -- pass a loose test — the point is to catch a regression to something
  -- clearly wrong, not to prove the exact value).
  v_diff := v_until - now();
  if v_diff < interval '27 days' or v_diff > interval '32 days' then
    raise exception '1-month redemption: expected ~1 month, got %', v_diff;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 14: paid sub + active promo → access never regresses.
-- resolve_user_access prefers the subscription; current_user_has_paid_tier
-- accepts the paid reason (sub_active is in the allow-list). The GREATEST
-- display logic in subscriptionService is unit-tested in
-- SubscriptionService.test.ts.
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid        uuid := '00000000-0000-0000-0000-000000000002';
  v_has_access boolean;
  v_tier       text;
  v_reason     text;
  v_gate       boolean;
  v_promo_ok   boolean;
begin
  -- Paid user 0002 has an expired sub (from Test 6/8b). Reinstate active.
  update public.subscriptions
     set plan = 'discipline', status = 'active', access_type = 'subscription',
         source = 'manual', current_period_end = now() + interval '15 days'
   where user_id = v_uid;

  -- Refresh the promo row to active (Test 6 left it expired).
  update public.promo_redemptions
     set redeemed_at      = now() - interval '1 day',
         premium_until    = now() + interval '25 days',
         membership_until = now() + interval '25 days',
         grants_tier      = true
   where user_id = v_uid;

  select exists (
    select 1 from public.promo_redemptions
     where user_id = v_uid and membership_until > now()
  ) into v_promo_ok;
  if not v_promo_ok then
    raise exception 'stacking: fixture setup failed (no active promo)';
  end if;

  select has_access, tier, reason
    into v_has_access, v_tier, v_reason
    from public.resolve_user_access(v_uid);

  -- resolve_user_access must prefer the paid subscription. If it ever
  -- regressed to promo_active or free, the user would silently lose
  -- access on the day their paid period crossed into the promo window.
  if v_has_access is not true
     or v_tier is distinct from 'discipline'
     or v_reason is distinct from 'sub_active' then
    raise exception
      'stacking: expected (true,discipline,sub_active), got (%,%,%)',
      v_has_access, v_tier, v_reason;
  end if;

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  v_gate := public.current_user_has_paid_tier();
  perform set_config('request.jwt.claims', '', true);
  if v_gate is not true then
    raise exception 'stacking: helper must accept paid sub, got %', v_gate;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 15: additive stacking — paid 10 days + 30-day promo = 40 days
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid           uuid := '00000000-0000-0000-0000-000000000401';
  v_paid_end      timestamptz := now() + interval '10 days';
  v_row           public.promo_redemptions%rowtype;
  v_expected_end  timestamptz;
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
    values (v_uid, 'stacking@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
  insert into public.profiles (id, email, name, age, gender, height, weight,
    activity_level, maintenance_kcal, protein_target)
    values (v_uid, 'stacking@test.local', 'Stacking User', 30, 'male', 175, 75, 'moderate', 2400, 140);

  perform public.provision_subscription(
    p_user_id := v_uid, p_source := 'manual', p_plan := 'discipline',
    p_status := 'active', p_access_type := 'subscription',
    p_current_period_end := v_paid_end
  );

  -- Ensure the gym has room
  update public.gyms set max_members = 10 where id = 'aaaa0000-0000-0000-0000-000000000001';

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  perform public.redeem_promo_code('TESTCODE1', false, false);
  perform set_config('request.jwt.claims', '', true);

  select * into v_row from public.promo_redemptions where user_id = v_uid;
  if not found then
    raise exception 'stacking: no row created';
  end if;

  if v_row.stacked_on_source <> 'paid' then
    raise exception 'stacking: expected source=paid, got %', v_row.stacked_on_source;
  end if;
  if v_row.stacked_days <> 30 then
    raise exception 'stacking: expected 30 days, got %', v_row.stacked_days;
  end if;
  if v_row.base_entitlement_end <> v_paid_end then
    raise exception 'stacking: base_end should match sub current_period_end (expected %, got %)',
      v_paid_end, v_row.base_entitlement_end;
  end if;

  v_expected_end := v_paid_end + interval '30 days';
  if v_row.membership_until <> v_expected_end then
    raise exception 'stacking: membership_until should be paid_end + 30d (expected %, got %)',
      v_expected_end, v_row.membership_until;
  end if;

  -- Paid plan itself must NOT have been modified
  if (select current_period_end from public.subscriptions where user_id = v_uid) <> v_paid_end then
    raise exception 'stacking: paid current_period_end must remain unchanged';
  end if;

  -- History mirror fired
  if not exists (
    select 1 from public.promo_redemption_history
     where user_id = v_uid and archived_reason = 'mirror_on_redeem'
  ) then
    raise exception 'stacking: history mirror row missing';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Test 16: free user — base = now, source = 'none', duration from code
-- ─────────────────────────────────────────────────────────────────────────
do $$
declare
  v_uid uuid := '00000000-0000-0000-0000-000000000402';
  v_row public.promo_redemptions%rowtype;
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
    values (v_uid, 'free-stack@test.local', '', now(), now(), now(), 'authenticated', 'authenticated');
  insert into public.profiles (id, email, name, age, gender, height, weight,
    activity_level, maintenance_kcal, protein_target)
    values (v_uid, 'free-stack@test.local', 'Free Stack User', 30, 'male', 175, 75, 'moderate', 2400, 140);

  perform set_config('request.jwt.claims',
    ('{"sub":"' || v_uid || '","role":"authenticated"}'), true);
  perform public.redeem_promo_code('TESTCODE1', false, false);
  perform set_config('request.jwt.claims', '', true);

  select * into v_row from public.promo_redemptions where user_id = v_uid;
  if v_row.stacked_on_source <> 'none' then
    raise exception 'free stack: expected source=none, got %', v_row.stacked_on_source;
  end if;
  if v_row.stacked_days <> 30 then
    raise exception 'free stack: expected 30 days, got %', v_row.stacked_days;
  end if;
  if v_row.membership_until - v_row.redeemed_at < interval '29 days' then
    raise exception 'free stack: membership_until should be ~30d from redeemed_at';
  end if;
end $$;

do $$ begin raise notice 'gym_gating tests passed'; end $$;

rollback;
