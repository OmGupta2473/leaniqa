-- resolve_user_access: add ORDER BY updated_at DESC to the subscription
-- SELECT ... LIMIT 1 so the row picked is deterministic.
--
-- Today subscriptions.user_id has a UNIQUE constraint (verified by the
-- DO block in 20261201000000_subscription_source_and_expiry.sql), so
-- there can only be one row and this ORDER BY is purely defensive. If
-- the UNIQUE constraint is ever dropped, this prevents the two RPCs
-- (resolve_user_access and get_or_create_subscription) from reading
-- different rows.
--
-- Rollback: re-run the CREATE OR REPLACE from
-- 20261202000000_gym_gating_capacity_and_membership.sql.

create or replace function public.resolve_user_access(p_user_id uuid)
returns table (has_access boolean, tier text, reason text)
language plpgsql
stable
security definer
set search_path = public
as $$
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
  select plan, status, access_type, beta_expires_at, current_period_end
    into v_plan, v_status, v_access_type, v_beta_expires, v_period_end
    from public.subscriptions
   where user_id = p_user_id
   order by created_at desc nulls last   -- NEW: deterministic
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
$$;

revoke all on function public.resolve_user_access(uuid) from public;
grant  execute on function public.resolve_user_access(uuid)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.resolve_user_access(uuid)'::regprocedure
     ) <> 'p_user_id uuid' then
    raise exception 'resolve_user_access signature drift';
  end if;
  if pg_get_function_result(
       'public.resolve_user_access(uuid)'::regprocedure
     ) <> 'TABLE(has_access boolean, tier text, reason text)' then
    raise exception 'resolve_user_access return drift';
  end if;
end $$;