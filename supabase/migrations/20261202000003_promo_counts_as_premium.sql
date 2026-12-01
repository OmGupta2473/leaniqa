-- Product change: any active premium/discipline access grants owner
-- privileges, regardless of source. promo_active is no longer special-cased
-- as ineligible. Beta (beta_active) intentionally excluded per product
-- decision on <date>.
--
-- Rollback: re-run the prior CREATE OR REPLACE from
-- 20261202000000_gym_gating_capacity_and_membership.sql.

create or replace function public.current_user_has_paid_tier()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select rua.has_access
             and rua.tier   in ('discipline', 'premium')
             and rua.reason in ('sub_active', 'cancelled_but_active',
                                'one_time_active', 'promo_active')
        from public.resolve_user_access(auth.uid()) rua
    ),
    false
  );
$$;

revoke all on function public.current_user_has_paid_tier() from public;
grant  execute on function public.current_user_has_paid_tier()
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.current_user_has_paid_tier()'::regprocedure
     ) <> '' then
    raise exception 'current_user_has_paid_tier signature drift';
  end if;
  if pg_get_function_result(
       'public.current_user_has_paid_tier()'::regprocedure
     ) <> 'boolean' then
    raise exception 'current_user_has_paid_tier return drift';
  end if;
end $$;