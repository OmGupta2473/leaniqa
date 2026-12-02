-- get_my_promo_membership_until() — display-only helper that reads the
-- current user's active promo membership end. Backs the
-- GREATEST(current_period_end, membership_until) display in
-- subscriptionService.effectivePeriodEnd so a promo remainder is visible
-- on the Subscription card for users who have both a paid sub and an
-- active promo. Never gates access — resolve_user_access is the sole
-- source of truth.
--
-- Returns NULL when:
--   * the caller has no promo row, OR
--   * the caller's promo membership has already ended.
--
-- Rationale for a separate RPC (rather than extending resolve_user_access
-- or modifying get_or_create_subscription): resolve_user_access returns
-- (has_access, tier, reason) and its signature is asserted by tests.
-- Adding a column there would break the assertion and every consumer.
-- get_or_create_subscription returns subscriptions.* — promo_redemptions
-- is a different table. A dedicated read-only RPC is the smallest surface.
--
-- Rollback: drop function if exists public.get_my_promo_membership_until();

create or replace function public.get_my_promo_membership_until()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select pr.membership_until
    from public.promo_redemptions pr
   where pr.user_id = auth.uid()
     and pr.membership_until > now()
   limit 1;
$$;

revoke all on function public.get_my_promo_membership_until() from public;
grant  execute on function public.get_my_promo_membership_until()
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.get_my_promo_membership_until()'::regprocedure
     ) <> '' then
    raise exception 'get_my_promo_membership_until signature drift';
  end if;
  if pg_get_function_result(
       'public.get_my_promo_membership_until()'::regprocedure
     ) <> 'timestamp with time zone' then
    raise exception 'get_my_promo_membership_until return drift';
  end if;
end $$;