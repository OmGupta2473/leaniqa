-- Gym-paused gating: shared helpers.
--
-- user_has_paid_tier(uuid) — per-user allow-list check, extracted from the
-- current_user_has_paid_tier body so a gym-scoped variant can call it. This
-- function is the single source of truth for "what reasons count as owner-
-- privileged". Service-role only — no legitimate client use; calling it
-- directly from anon/authenticated would let a caller probe another user's
-- reason.
--
-- current_user_has_paid_tier() — thin wrapper, behavior unchanged. Every
-- existing caller (create_gym, RLS predicates, generate_promo_code) keeps
-- working without edits.
--
-- gym_owner_has_active_plan(uuid) — true when ANY owner of the gym has an
-- active paid plan. A gym is paused when this returns false. Uses
-- user_has_paid_tier under the hood, so the allow-list is one place.
--
-- Rollback: drop function if exists
--   public.gym_owner_has_active_plan(uuid);
--   drop function if exists public.user_has_paid_tier(uuid);
--   then re-apply current_user_has_paid_tier from
--   20261202000005_promo_cannot_own_gym.sql.

create or replace function public.user_has_paid_tier(p_user_id uuid)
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
        from public.resolve_user_access(p_user_id) rua
    ),
    false
  );
$$;

revoke all on function public.user_has_paid_tier(uuid) from public;
revoke all on function public.user_has_paid_tier(uuid) from anon;
revoke all on function public.user_has_paid_tier(uuid) from authenticated;
grant  execute on function public.user_has_paid_tier(uuid) to service_role;

create or replace function public.current_user_has_paid_tier()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.user_has_paid_tier(auth.uid());
$$;

revoke all on function public.current_user_has_paid_tier() from public;
grant  execute on function public.current_user_has_paid_tier()
  to authenticated, service_role;

create or replace function public.gym_owner_has_active_plan(p_gym_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.gym_owners go
     where go.gym_id = p_gym_id
       and public.user_has_paid_tier(go.user_id)
  );
$$;

revoke all on function public.gym_owner_has_active_plan(uuid) from public;
revoke all on function public.gym_owner_has_active_plan(uuid) from anon;
grant  execute on function public.gym_owner_has_active_plan(uuid)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.user_has_paid_tier(uuid)'::regprocedure
     ) <> 'p_user_id uuid' then
    raise exception 'user_has_paid_tier signature drift';
  end if;
  if pg_get_function_result(
       'public.user_has_paid_tier(uuid)'::regprocedure
     ) <> 'boolean' then
    raise exception 'user_has_paid_tier return drift';
  end if;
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
  if pg_get_function_identity_arguments(
       'public.gym_owner_has_active_plan(uuid)'::regprocedure
     ) <> 'p_gym_id uuid' then
    raise exception 'gym_owner_has_active_plan signature drift';
  end if;
  if pg_get_function_result(
       'public.gym_owner_has_active_plan(uuid)'::regprocedure
     ) <> 'boolean' then
    raise exception 'gym_owner_has_active_plan return drift';
  end if;
end $$;