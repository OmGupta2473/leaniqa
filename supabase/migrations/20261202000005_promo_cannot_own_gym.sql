-- Promo (gym-code) premium must NOT grant owner privileges.
--
-- Rationale: allowing promo users to create gyms / generate codes lets anyone
-- obtain a 1-month code and spin up a gym — an exploit. Beta stays allowed.
--
-- Reverts the current_user_has_paid_tier() change from
-- 20261202000003_promo_counts_as_premium.sql. Does NOT touch
-- resolve_user_access — promo users still get premium FEATURES (AI parses,
-- unlimited history) via reason='promo_active'. They only lose OWNER rights
-- (create_gym, generate_promo_code, owner-only RLS on meal_logs/weekly_reports).
--
-- Redeem duration stays at interval '1 month' (from 20261202000003); not
-- touched here.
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
                                'one_time_active', 'beta_active')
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