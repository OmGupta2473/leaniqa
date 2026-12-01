-- Re-add beta_active to the owner-privilege allow-list. Beta users keep
-- gym-creation and code-generation rights alongside other premium sources.
--
-- Rollback: re-run the CREATE OR REPLACE from
-- 20261202000003_promo_counts_as_premium.sql.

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
                                'one_time_active', 'promo_active',
                                'beta_active')
        from public.resolve_user_access(auth.uid()) rua
    ),
    false
  );
$$;

revoke all on function public.current_user_has_paid_tier() from public;
grant  execute on function public.current_user_has_paid_tier()
  to authenticated, service_role;