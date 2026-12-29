-- Redefine get_gym_member_detail so owner-facing member detail reads consent
-- from gym_members (the single source of truth written by update_my_sharing),
-- not from the legacy promo_redemptions table.
--
-- Adds share_workouts, share_reports, share_body_stats to the return shape.
-- Keeps backward-compatible column names (share_meal_data, share_name,
-- premium_until, redeemed_at) so gymOwnerService.getMemberDetail and any
-- other caller continue to work.
--
-- NOTE: Postgres cannot change the OUT-parameter list (return type) via
-- CREATE OR REPLACE. We must DROP the old 11-column function and CREATE
-- the new 14-column one, then re-grant EXECUTE. Pre-flight: verify no
-- in-DB dependents with the query in the PR description.
--
-- Preserves all existing gates (not_authenticated, not_gym_owner,
-- subscription_required), the member_viewed audit write, and the
-- owner/co-owner admin branch.
--
-- Verify:
--   select pg_get_functiondef('public.get_gym_member_detail(uuid, uuid)'::regprocedure)
--            like '%share_workouts%'    as has_share_workouts,
--          pg_get_functiondef('public.get_gym_member_detail(uuid, uuid)'::regprocedure)
--            like '%gym_members%'       as reads_gym_members,
--          pg_get_functiondef('public.get_gym_member_detail(uuid, uuid)'::regprocedure)
--            like '%promo_redemptions%' as still_reads_promo;
--   -- Expected: t, t, f
--   select has_function_privilege('authenticated',
--            'public.get_gym_member_detail(uuid, uuid)'::regprocedure, 'execute'); -- true
--   select has_function_privilege('anon',
--            'public.get_gym_member_detail(uuid, uuid)'::regprocedure, 'execute'); -- false
--
-- Rollback: re-create the previous 11-column body. That definition lives in
--   supabase/migrations/20261106000012_fix_get_gym_member_detail_ambiguity.sql
--   (or whichever migration last defined the function before this one).
--   Then re-run:
--   revoke all on function public.get_gym_member_detail(uuid, uuid) from public;
--   revoke all on function public.get_gym_member_detail(uuid, uuid) from anon;
--   grant execute on function public.get_gym_member_detail(uuid, uuid) to authenticated;

-- DROP (not CASCADE) — fails loudly if anything unexpected depends on it.
-- IF EXISTS makes this idempotent on replay.
drop function if exists public.get_gym_member_detail(uuid, uuid);

create function public.get_gym_member_detail(
  p_gym_id uuid,
  p_member_user_id uuid
)
returns table(
  user_id uuid,
  name text,
  redeemed_at timestamptz,
  premium_until timestamptz,
  membership_until timestamptz,
  share_meal_data boolean,
  share_name boolean,
  share_workouts boolean,
  share_reports boolean,
  share_body_stats boolean,
  consent_granted_at timestamptz,
  consent_revoked_at timestamptz,
  is_active boolean,
  has_meal_access boolean
)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_caller uuid := auth.uid();
  v_member public.gym_members%rowtype;
  v_name text;
  v_is_admin boolean := false;
  v_share_meals boolean := false;
  v_share_workouts boolean := false;
  v_share_reports boolean := false;
  v_share_body_stats boolean := false;
  v_share_name boolean := false;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
  v_is_active boolean := false;
  v_membership_until timestamptz;
begin
  if v_caller is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, v_caller) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals
    into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals
    into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    v_is_admin := true;
    v_share_meals := coalesce(v_owner_share, true);
  elsif p_member_user_id = v_coowner_id then
    v_is_admin := true;
    v_share_meals := coalesce(v_coowner_share, true);
  else
    -- Prefer the active row for this gym+user.
    select * into v_member
      from public.gym_members gm
     where gm.gym_id = p_gym_id
       and gm.user_id = p_member_user_id
       and gm.status = 'active'
     order by gm.joined_at desc
     limit 1;

    if not found then
      -- Fall back to the most recent row (including removed) so we can
      -- return a consistent "member_not_found" rather than leaking.
      select * into v_member
        from public.gym_members gm
       where gm.gym_id = p_gym_id
         and gm.user_id = p_member_user_id
       order by gm.joined_at desc
       limit 1;
      if not found then raise exception 'member_not_found'; end if;
    end if;

    v_share_meals      := coalesce(v_member.share_meals, false);
    v_share_workouts   := coalesce(v_member.share_workouts, false);
    v_share_reports    := coalesce(v_member.share_reports, false);
    v_share_body_stats := coalesce(v_member.share_body_stats, false);
    v_share_name       := coalesce(v_member.share_name, false);
    -- Active gate: status must be active, and for legacy members the
    -- legacy membership must not have expired. New members (legacy=false)
    -- are active as long as status='active'.
    v_is_active := (v_member.status = 'active')
                   and (v_member.legacy_membership_until is null
                        or v_member.legacy_membership_until > now());
    v_membership_until := coalesce(v_member.legacy_membership_until,
                                   now() + interval '100 years');
  end if;

  select p.name into v_name from public.profiles p where p.id = p_member_user_id;

  insert into public.gym_member_access_log
    (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1);

  if v_is_admin then
    return query select
      p_member_user_id,
      coalesce(v_name, 'Admin')::text,
      now(),
      null::timestamptz,
      now() + interval '100 years',
      v_share_meals,
      true,
      true,
      true,
      true,
      null::timestamptz,
      null::timestamptz,
      true,
      v_share_meals;
  else
    return query select
      v_member.user_id,
      (case when v_share_name then v_name else 'Anonymous Member' end)::text,
      v_member.joined_at,
      v_member.legacy_membership_until,
      v_membership_until,
      v_share_meals,
      v_share_name,
      v_share_workouts,
      v_share_reports,
      v_share_body_stats,
      v_member.consent_updated_at,
      null::timestamptz,
      v_is_active,
      (v_share_meals and v_is_active)::boolean;
  end if;
end;
$function$;

-- SECURITY DEFINER hygiene. Re-grant because DROP removed the previous ACL.
-- (The previous migration 20261229000000 granted EXECUTE to authenticated;
-- that grant vanished with the DROP, so we redo it here.)
revoke all    on function public.get_gym_member_detail(uuid, uuid) from public;
revoke all    on function public.get_gym_member_detail(uuid, uuid) from anon;
grant execute on function public.get_gym_member_detail(uuid, uuid) to authenticated;