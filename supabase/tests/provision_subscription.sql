-- Manual verification script for the subscription source/expiry migration.
-- Run against a dev or staging database. Wrapped in BEGIN/ROLLBACK; nothing
-- is persisted. Requires pgcrypto (installed on Supabase by default).

BEGIN;

-- Temporary test user (FK target for subscriptions.user_id).
INSERT INTO auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
) VALUES (
  '00000000-0000-0000-0000-000000000001'::uuid,
  '00000000-0000-0000-0000-000000000000'::uuid,
  'authenticated', 'authenticated',
  'test-provision@example.com',
  'x', now(), now(), now(),
  '{}'::jsonb, '{}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

DELETE FROM public.subscriptions
 WHERE user_id = '00000000-0000-0000-0000-000000000001'::uuid;

-- ============================================================
-- Scenario 1: manual active (future period_end) → guard allows
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'manual', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 1 (manual active): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 1 (manual active) passed';
END $$;

-- ============================================================
-- Scenario 2: manual expired (past period_end) → guard allows
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'manual', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() - interval '1 day'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 2 (manual expired): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 2 (manual expired) passed';
END $$;

-- ============================================================
-- Scenario 3: razorpay active (future) → guard BLOCKS
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days',
    p_razorpay_subscription_id := 'sub_test_1',
    p_razorpay_plan_id := 'plan_test_1',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Scenario 3 (razorpay active): expected blocked=true, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 3 (razorpay active) passed';
END $$;

-- ============================================================
-- Scenario 4: razorpay cancelled but period_end future → BLOCKS
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'cancelled',
    p_access_type := 'subscription',
    p_current_period_end := now() + interval '15 days',
    p_razorpay_subscription_id := 'sub_test_1',
    p_razorpay_plan_id := 'plan_test_1',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Scenario 4 (cancelled-but-active): expected blocked=true, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 4 (cancelled-but-active) passed';
END $$;

-- ============================================================
-- Scenario 5: razorpay cancelled AND period_end past → allows
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'cancelled',
    p_access_type := 'subscription',
    p_current_period_end := now() - interval '1 day',
    p_razorpay_subscription_id := 'sub_test_1',
    p_razorpay_plan_id := 'plan_test_1',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 5 (cancelled-and-ended): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 5 (cancelled-and-ended) passed';
END $$;

-- ============================================================
-- Scenario 6 (THE BUG): stale active flag, period_end past → allows
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() - interval '5 days',
    p_razorpay_subscription_id := 'sub_test_1',
    p_razorpay_plan_id := 'plan_test_1',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 6 (stale active bug): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 6 (stale active bug) passed';
END $$;

-- ============================================================
-- Scenario 7: invariant — active razorpay with NULL period_end rejected
-- ============================================================
DO $$
DECLARE v_caught boolean := false;
BEGIN
  BEGIN
    PERFORM public.provision_subscription(
      p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
      p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
      p_access_type := 'subscription',
      p_current_period_end := NULL,
      p_razorpay_subscription_id := 'sub_test_1',
      p_razorpay_plan_id := 'plan_test_1',
      p_billing_cycle := 'monthly'
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
    IF position('requires p_current_period_end' in SQLERRM) = 0 THEN
      RAISE EXCEPTION 'Scenario 7: wrong exception raised: %', SQLERRM;
    END IF;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'Scenario 7 (invariant): expected exception, none raised';
  END IF;
  RAISE NOTICE 'Scenario 7 (invariant) passed';
END $$;

-- ============================================================
-- Scenario 8: beta active (no period_end) → allows
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'beta', p_plan := 'free', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := NULL,
    p_beta_expires_at := now() + interval '60 days'
  );
  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 8 (beta active): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 8 (beta active) passed';
END $$;

-- ============================================================
-- Scenario 9: sweeper flips stale active razorpay → expired
-- ============================================================
DO $$
DECLARE v_count integer; v_status text;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() - interval '2 days',
    p_razorpay_subscription_id := 'sub_test_1',
    p_razorpay_plan_id := 'plan_test_1',
    p_billing_cycle := 'monthly'
  );
  v_count := public.sweep_expired_subscriptions();
  IF v_count < 1 THEN
    RAISE EXCEPTION 'Scenario 9: sweeper updated 0 rows';
  END IF;
  SELECT s.status INTO v_status FROM public.subscriptions s
    WHERE s.user_id = '00000000-0000-0000-0000-000000000001'::uuid;
  IF v_status != 'expired' THEN
    RAISE EXCEPTION 'Scenario 9: expected status=expired, got %', v_status;
  END IF;
  RAISE NOTICE 'Scenario 9 (sweeper) passed';
END $$;

-- ============================================================
-- Scenario 10: expired → allowed → activate → blocked
-- ============================================================
DO $$
DECLARE v1 boolean; v2 boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'free', p_status := 'expired',
    p_access_type := 'subscription',
    p_current_period_end := now() - interval '10 days',
    p_razorpay_subscription_id := NULL,
    p_razorpay_plan_id := NULL,
    p_billing_cycle := NULL
  );
  SELECT g.blocked INTO v1
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v1 IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 10 step 1: expected blocked=false, got %', v1;
  END IF;

  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days',
    p_razorpay_subscription_id := 'sub_test_2',
    p_razorpay_plan_id := 'plan_test_2',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v2
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v2 IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Scenario 10 step 2: expected blocked=true, got %', v2;
  END IF;
  RAISE NOTICE 'Scenario 10 (expired-then-resubscribe) passed';
END $$;

-- ============================================================
-- Scenario 11: webhook terminal preserves current_period_end
-- ============================================================
DO $$
DECLARE v_period_end timestamptz;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'free', p_status := 'expired',
    p_access_type := 'subscription',
    p_current_period_end := '2026-10-01T00:00:00Z'::timestamptz,
    p_razorpay_subscription_id := NULL,
    p_razorpay_plan_id := NULL,
    p_billing_cycle := NULL,
    p_beta_expires_at := NULL
  );
  SELECT s.current_period_end INTO v_period_end FROM public.subscriptions s
    WHERE s.user_id = '00000000-0000-0000-0000-000000000001'::uuid;
  IF v_period_end IS NULL THEN
    RAISE EXCEPTION 'Scenario 11: current_period_end was erased (A5 regression)';
  END IF;
  IF v_period_end != '2026-10-01T00:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'Scenario 11: current_period_end changed unexpectedly: %', v_period_end;
  END IF;
  RAISE NOTICE 'Scenario 11 (webhook terminal preserves period_end) passed';
END $$;

-- ============================================================
-- Scenario 12: duplicate prevention — both concurrent attempts blocked
-- ============================================================
DO $$
DECLARE v1 boolean; v2 boolean;
BEGIN
  PERFORM public.provision_subscription(
    p_user_id := '00000000-0000-0000-0000-000000000001'::uuid,
    p_source := 'razorpay', p_plan := 'discipline', p_status := 'active',
    p_access_type := 'subscription',
    p_current_period_end := now() + interval '30 days',
    p_razorpay_subscription_id := 'sub_test_3',
    p_razorpay_plan_id := 'plan_test_3',
    p_billing_cycle := 'monthly'
  );
  SELECT g.blocked INTO v1 FROM public.resolve_purchase_guard(
    '00000000-0000-0000-0000-000000000001'::uuid) g;
  SELECT g.blocked INTO v2 FROM public.resolve_purchase_guard(
    '00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v1 IS DISTINCT FROM true OR v2 IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Scenario 12: expected both blocked, got % and %', v1, v2;
  END IF;
  RAISE NOTICE 'Scenario 12 (duplicate prevention) passed';
END $$;

ROLLBACK;

-- ============================================================
-- Scenario 13: legacy razorpay active with NULL period_end → allows
-- (pre-fix webhook nulled period_end; guard must not block these)
-- ============================================================
DO $$
DECLARE v_blocked boolean;
BEGIN
  UPDATE public.subscriptions
     SET plan = 'discipline',
         status = 'active',
         source = 'razorpay',
         access_type = 'subscription',
         current_period_end = NULL,
         razorpay_subscription_id = 'sub_legacy_1',
         razorpay_plan_id = 'plan_legacy_1',
         billing_cycle = 'monthly',
         beta_expires_at = NULL
   WHERE user_id = '00000000-0000-0000-0000-000000000001'::uuid;

  SELECT g.blocked INTO v_blocked
    FROM public.resolve_purchase_guard('00000000-0000-0000-0000-000000000001'::uuid) g;
  IF v_blocked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Scenario 13 (legacy active+NULL period): expected blocked=false, got %', v_blocked;
  END IF;
  RAISE NOTICE 'Scenario 13 (legacy active+NULL period) passed';
END $$;