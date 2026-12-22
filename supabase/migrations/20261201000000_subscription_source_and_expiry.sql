CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- Fix "expired subscription blocks new Razorpay purchase" bug.
--
-- 1. Add subscriptions.source (razorpay | manual | beta) so comped grants are
--    distinguishable from paid Razorpay subs.
-- 2. Backfill source from existing data (idempotent).
-- 3. Add provision_subscription(...) — single canonical write path.
--    Manual operators and the Razorpay webhook both use it.
-- 4. Add resolve_purchase_guard(user_id) — single decision point for
--    "may this user start a new Razorpay subscription?". Composes
--    resolve_user_access (the existing single source of truth for effective
--    access) with subscriptions.source.
-- 5. Add sweep_expired_subscriptions() + cron (separate from the existing
--    cleanup_expired_one_time_subs cron).
--
-- Rollback (manual; run only if needed):
--   SELECT cron.unschedule('sweep-expired-subscriptions');
--   DROP FUNCTION IF EXISTS public.sweep_expired_subscriptions();
--   DROP FUNCTION IF EXISTS public.resolve_purchase_guard(UUID);
--   DROP FUNCTION IF EXISTS public.provision_subscription(UUID,TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ,TEXT,TEXT,TEXT,TIMESTAMPTZ);
--   DROP INDEX IF EXISTS public.subscriptions_source_idx;
--   ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_source_check;
--   ALTER TABLE public.subscriptions DROP COLUMN IF EXISTS source;

-- =========================================================================
-- Step A: verify subscriptions.user_id has a UNIQUE constraint.
-- provision_subscription() does ON CONFLICT (user_id) DO UPDATE, which
-- requires it. Base migration 20260624000002 creates it as `... NOT NULL
-- UNIQUE`. Fail loudly if that ever changes.
-- =========================================================================
DO $$
DECLARE
  v_has_unique BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
     WHERE t.relname = 'subscriptions'
       AND t.relnamespace = 'public'::regnamespace
       AND c.contype IN ('u', 'p')
       AND c.conkey = ARRAY[
         (SELECT attnum FROM pg_attribute
           WHERE attrelid = t.oid AND attname = 'user_id')
       ]
  ) INTO v_has_unique;

  IF NOT v_has_unique THEN
    RAISE EXCEPTION
      'subscriptions.user_id has no unique constraint; provision_subscription upsert would be unsafe. Add one before applying this migration.';
  END IF;
END $$;

-- =========================================================================
-- Step B: add source column and backfill.
-- =========================================================================
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS source TEXT;

ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_source_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_source_check
  CHECK (source IS NULL OR source IN ('razorpay', 'manual', 'beta'));

-- Backfill (idempotent: only NULL source rows are touched).
-- 1. Anything with a Razorpay linkage → razorpay.
UPDATE public.subscriptions
   SET source = 'razorpay'
 WHERE source IS NULL
   AND razorpay_subscription_id IS NOT NULL;

-- 2. Legacy beta rows: plan='beta_pro' OR a beta window is set.
UPDATE public.subscriptions
   SET source = 'beta'
 WHERE source IS NULL
   AND (plan = 'beta_pro' OR beta_expires_at IS NOT NULL);

-- 3. Manual grants: paid-tier plan, no Razorpay link, no beta window.
UPDATE public.subscriptions
   SET source = 'manual'
 WHERE source IS NULL
   AND plan IN ('discipline', 'premium')
   AND razorpay_subscription_id IS NULL
   AND beta_expires_at IS NULL;

-- Remaining NULL-source rows are 'free' tier with no linkage — by design.

CREATE INDEX IF NOT EXISTS subscriptions_source_idx
  ON public.subscriptions (source)
  WHERE source IS NOT NULL;

-- =========================================================================
-- Step C: provision_subscription — canonical write path.
-- =========================================================================
CREATE OR REPLACE FUNCTION public.provision_subscription(
  p_user_id UUID,
  p_source TEXT,          -- 'razorpay' | 'manual' | 'beta'
  p_plan TEXT,            -- 'free' | 'discipline' | 'premium' | 'beta_pro'
  p_status TEXT,          -- 'active' | 'cancelled' | 'expired' | 'halted' | 'pending'
  p_access_type TEXT,     -- 'subscription' | 'one_time'
  p_current_period_end TIMESTAMPTZ,
  p_razorpay_subscription_id TEXT DEFAULT NULL,
  p_razorpay_plan_id TEXT DEFAULT NULL,
  p_billing_cycle TEXT DEFAULT NULL,
  p_beta_expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS public.subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.subscriptions;
  v_access_type TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'provision_subscription: p_user_id is required';
  END IF;

  IF p_source IS NULL OR p_source NOT IN ('razorpay', 'manual', 'beta') THEN
    RAISE EXCEPTION
      'provision_subscription: p_source must be razorpay|manual|beta (got %)', p_source;
  END IF;

  v_access_type := COALESCE(p_access_type, 'subscription');
  IF v_access_type NOT IN ('subscription', 'one_time') THEN
    RAISE EXCEPTION
      'provision_subscription: p_access_type must be subscription|one_time (got %)', v_access_type;
  END IF;

  -- Invariant (user-approved): an active subscription row for razorpay/
  -- manual MUST have a period end. Closes the "active forever" footgun.
  -- Beta rows are exempt (they use beta_expires_at).
  IF p_status = 'active'
     AND v_access_type = 'subscription'
     AND p_source IN ('razorpay', 'manual')
     AND p_current_period_end IS NULL THEN
    RAISE EXCEPTION
      'provision_subscription: active subscription for % requires p_current_period_end',
      p_source;
  END IF;

  -- Source-specific linkage invariants.
  -- Razorpay rows carry a linkage id EXCEPT on terminal cleanup events
  -- (expired/halted) where the linkage is cleared by design.
  IF p_source = 'razorpay'
     AND p_razorpay_subscription_id IS NULL
     AND p_status NOT IN ('expired', 'halted') THEN
    RAISE EXCEPTION
      'provision_subscription: source=razorpay requires p_razorpay_subscription_id (status=%)',
      p_status;
  END IF;

  -- Manual rows must never carry a Razorpay linkage.
  IF p_source = 'manual' AND p_razorpay_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION
      'provision_subscription: source=manual must not carry p_razorpay_subscription_id';
  END IF;

  INSERT INTO public.subscriptions (
    user_id, plan, status, access_type, current_period_end,
    razorpay_subscription_id, razorpay_plan_id, billing_cycle,
    beta_expires_at, source
  )
  VALUES (
    p_user_id, p_plan, p_status, v_access_type, p_current_period_end,
    p_razorpay_subscription_id, p_razorpay_plan_id, p_billing_cycle,
    p_beta_expires_at, p_source
  )
  ON CONFLICT (user_id) DO UPDATE SET
    plan                     = EXCLUDED.plan,
    status                   = EXCLUDED.status,
    access_type              = EXCLUDED.access_type,
    current_period_end       = EXCLUDED.current_period_end,
    razorpay_subscription_id = EXCLUDED.razorpay_subscription_id,
    razorpay_plan_id         = EXCLUDED.razorpay_plan_id,
    billing_cycle            = EXCLUDED.billing_cycle,
    beta_expires_at          = EXCLUDED.beta_expires_at,
    source                   = EXCLUDED.source
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.provision_subscription(
  UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TIMESTAMPTZ
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.provision_subscription(
  UUID, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TIMESTAMPTZ
) TO service_role;

-- =========================================================================
-- Step D: resolve_purchase_guard — single decision point for the
--         Razorpay "start a new subscription" check.
-- =========================================================================
CREATE OR REPLACE FUNCTION public.resolve_purchase_guard(p_user_id UUID)
RETURNS TABLE (blocked BOOLEAN, reason TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_access BOOLEAN;
  v_tier TEXT;
  v_access_reason TEXT;
  v_source TEXT;
BEGIN
  SELECT r.has_access, r.tier, r.reason
    INTO v_has_access, v_tier, v_access_reason
    FROM public.resolve_user_access(p_user_id) r;

  -- No paid access at all → allow.
  IF NOT COALESCE(v_has_access, false) THEN
    RETURN QUERY SELECT false, COALESCE(v_access_reason, 'no_access')::TEXT;
    RETURN;
  END IF;

  -- Fetch source to distinguish paid from comped.
  SELECT s.source INTO v_source
    FROM public.subscriptions s
   WHERE s.user_id = p_user_id
   LIMIT 1;

  -- BLOCK ONLY genuine paid-active Razorpay subs.
  IF v_access_reason IN ('sub_active', 'cancelled_but_active')
     AND v_source = 'razorpay'
     AND v_tier IN ('discipline', 'premium') THEN
    RETURN QUERY SELECT true, v_access_reason;
    RETURN;
  END IF;

  -- ALLOW everything else: beta, promo, one-time, expired,
  -- cancelled-and-ended, halted, pending, manual/comped, no_record.
  RETURN QUERY SELECT false, COALESCE(v_access_reason, 'non_blocking')::TEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.resolve_purchase_guard(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_purchase_guard(UUID) TO service_role;

-- =========================================================================
-- Step E: sweep_expired_subscriptions — cleanup cron (Razorpay + manual,
--         excludes beta).
-- =========================================================================
CREATE OR REPLACE FUNCTION public.sweep_expired_subscriptions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.subscriptions
     SET plan = CASE
                  WHEN plan IN ('discipline', 'premium') THEN 'free'
                  ELSE plan
                END,
         status                   = 'expired',
         razorpay_subscription_id = NULL,
         razorpay_plan_id         = NULL
         -- current_period_end intentionally retained (A5 invariant).
   WHERE access_type = 'subscription'
     AND source IN ('razorpay', 'manual')
     AND status IN ('active', 'cancelled')
     AND current_period_end IS NOT NULL
     AND current_period_end < now() - interval '1 day';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sweep_expired_subscriptions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sweep_expired_subscriptions() TO service_role;

DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'sweep-expired-subscriptions'
    ) THEN
      -- 20:45 UTC = 15 min after cleanup-expired-one-time-subs (20:30 UTC).
      PERFORM cron.schedule(
        'sweep-expired-subscriptions',
        '45 20 * * *',
        $inner$select public.sweep_expired_subscriptions();$inner$
      );
    END IF;
  END IF;
END;
$outer$;
