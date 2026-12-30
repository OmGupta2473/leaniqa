-- resolve_user_access is SECURITY DEFINER and accepts an arbitrary p_user_id.
-- get_or_create_subscription(uuid) already enforces auth.uid() = p_user_id;
-- resolve_user_access does not. Add the same ownership guard so an
-- authenticated caller cannot read another user's access state.
--
-- Severity: medium. The UUID is random and requires prior knowledge to
-- target a specific user, but SECURITY DEFINER bypasses RLS so no policy
-- catches the leak. Service role (auth.uid() is null) is allowed through
-- so webhooks and edge functions can still resolve access on the app's
-- behalf.
--
-- NOTE: verify no in-DB caller resolves another user's access before
-- applying — e.g. gym_user_has_paid_tier / is_gym_admin, if they call
-- resolve_user_access with a target user_id, will start raising
-- 'not_authorized' inside the caller's session. See the two verification
-- queries in the PR description.
--
-- Verify:
--   select pg_get_functiondef('public.resolve_user_access(uuid)'::regprocedure)
--            like '%auth.uid() <> p_user_id%' as has_guard;  -- t
--   -- Authenticated user cannot resolve another user's access:
--   set local role authenticated;
--   set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000000"}';
--   select * from public.resolve_user_access('b1d69045-15b6-4617-9334-d1e558b2f418');
--   -- Expected: ERROR: not_authorized
--   reset role;
--
-- Rollback: re-create the previous body from
--   supabase/migrations/20261202000002_resolve_user_access_order_by.sql
--   (or the most recent migration that last defined this function).

CREATE OR REPLACE FUNCTION public.resolve_user_access(p_user_id uuid)
RETURNS TABLE(has_access boolean, tier text, reason text)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_plan             text;
  v_status           text;
  v_access_type      text;
  v_beta_expires     timestamptz;
  v_period_end       timestamptz;
  v_sub_has_access   boolean := false;
  v_sub_tier         text    := 'free';
  v_sub_reason       text    := 'no_record';
  v_membership_until timestamptz;
  v_grants_tier      boolean;
begin
  -- NEW: ownership guard. Service role (auth.uid() = null) is allowed to
  -- impersonate — webhooks and edge functions run as service role and read
  -- another user's access on the app's behalf. Authenticated users can only
  -- resolve their own UUID.
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'not_authorized';
  end if;

  select plan, status, access_type, beta_expires_at, current_period_end
    into v_plan, v_status, v_access_type, v_beta_expires, v_period_end
    from public.subscriptions
   where user_id = p_user_id
   order by created_at desc nulls last
   limit 1;

  if v_plan is null then
    v_sub_reason := 'no_record';
  elsif v_plan = 'free'
        and v_beta_expires is not null
        and v_beta_expires > now() then
    v_sub_has_access := true;
    v_sub_tier := 'discipline';
    v_sub_reason := 'beta_active';
  elsif v_status in ('expired', 'halted') then
    v_sub_reason := 'status_' || v_status;
  elsif v_status = 'pending' then
    v_sub_reason := 'pending_activation';
  elsif v_access_type = 'one_time' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'one_time_active';
    else
      v_sub_reason := 'one_time_expired';
    end if;
  elsif v_status = 'cancelled' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'cancelled_but_active';
    else
      v_sub_reason := 'cancelled_and_ended';
    end if;
  elsif v_status = 'active' then
    if v_period_end is null or v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'sub_active';
    else
      v_sub_reason := 'sub_period_ended';
    end if;
  else
    v_sub_reason := 'unhandled';
  end if;

  if v_sub_has_access then
    return query select v_sub_has_access, v_sub_tier, v_sub_reason;
    return;
  end if;

  select membership_until, grants_tier
    into v_membership_until, v_grants_tier
    from public.promo_redemptions
   where user_id = p_user_id
   limit 1;

  if v_grants_tier is true
     and v_membership_until is not null
     and v_membership_until > now() then
    return query select true, 'premium'::text, 'promo_active'::text;
    return;
  end if;

  if v_membership_until is not null
     and v_membership_until <= now()
     and v_plan is null then
    return query select false, 'free'::text, 'promo_expired'::text;
    return;
  end if;

  return query select v_sub_has_access, v_sub_tier, v_sub_reason;
end;
$function$;