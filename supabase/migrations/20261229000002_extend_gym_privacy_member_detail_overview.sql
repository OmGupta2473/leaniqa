-- Extend gym_privacy_member_detail for the owner Overview tab with
-- Activity, Maintenance and Plan fields. All three come from tables the
-- owner previously could not read (profiles.activity_level,
-- profiles.maintenance_kcal, goals.goal_type).
--
-- Keeps the same consent gate as age/height/weight: share_body_stats AND
-- active paid membership (legacy membership or gym_user_has_paid_tier).
-- When either is false, the new columns come back null; the UI renders "—".
--
-- NOTE: Postgres cannot change the OUT-parameter list (return type) via
-- CREATE OR REPLACE. We DROP the 12-column function and CREATE a
-- 16-column one, then re-grant EXECUTE. Pre-flight check for DB dependents
-- before applying.
--
-- Verify:
--   select pg_get_functiondef(
--            'public.gym_privacy_member_detail(uuid, uuid)'::regprocedure)
--            like '%activity_level%'   as has_activity,
--          pg_get_functiondef(
--            'public.gym_privacy_member_detail(uuid, uuid)'::regprocedure)
--            like '%maintenance_kcal%' as has_maintenance,
--          pg_get_functiondef(
--            'public.gym_privacy_member_detail(uuid, uuid)'::regprocedure)
--            like '%goal_type%'        as has_plan;
--   -- Expected: t, t, t
--   select has_function_privilege('authenticated',
--            'public.gym_privacy_member_detail(uuid, uuid)'::regprocedure,
--            'execute'); -- true
--   select has_function_privilege('anon',
--            'public.gym_privacy_member_detail(uuid, uuid)'::regprocedure,
--            'execute'); -- false
--
-- Rollback: re-create the 12-column body from
--   supabase/migrations/20261222000006_gym_privacy_rpc_layer.sql
--   (the migration that introduced gym_privacy_member_detail), then re-run:
--   revoke all on function public.gym_privacy_member_detail(uuid, uuid) from public;
--   revoke all on function public.gym_privacy_member_detail(uuid, uuid) from anon;
--   grant execute on function public.gym_privacy_member_detail(uuid, uuid) to authenticated;

drop function if exists public.gym_privacy_member_detail(uuid, uuid);

create function public.gym_privacy_member_detail(
  p_gym_id uuid,
  p_member_user_id uuid
)
returns table(
  user_id uuid,
  display_name text,
  joined_at timestamptz,
  share_name boolean,
  share_meals boolean,
  share_reports boolean,
  share_body_stats boolean,
  share_workouts boolean,
  plan_active boolean,
  age integer,
  height numeric,
  weight numeric,
  activity_level text,
  maintenance_kcal integer,
  goal_type text
)
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  if not exists (
    select 1 from public.gym_members gm
     where gm.gym_id = p_gym_id
       and gm.user_id = p_member_user_id
       and gm.status = 'active'
  ) then
    raise exception 'member_not_found';
  end if;

  insert into public.gym_member_access_log
    (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values
    (p_gym_id, auth.uid(), p_member_user_id, 'member_viewed', 1);

  return query
  select
    gm.user_id,
    case
      when gm.share_name
       and ((gm.legacy and gm.legacy_membership_until > now())
            or public.gym_user_has_paid_tier(gm.user_id))
      then coalesce(nullif(btrim(p.name), ''), 'Member')
      else 'Member'
    end::text,
    gm.joined_at,
    gm.share_name,
    gm.share_meals,
    gm.share_reports,
    gm.share_body_stats,
    gm.share_workouts,
    (gm.legacy and gm.legacy_membership_until > now())
      or public.gym_user_has_paid_tier(gm.user_id),
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then p.age end,
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then p.height::numeric end,
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then p.weight::numeric end,
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then p.activity_level end,
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then p.maintenance_kcal end,
    case when gm.share_body_stats
          and ((gm.legacy and gm.legacy_membership_until > now())
               or public.gym_user_has_paid_tier(gm.user_id))
         then g.goal_type end
    from public.gym_members gm
    left join public.profiles p on p.id = gm.user_id
    left join lateral (
      select g1.goal_type
        from public.goals g1
       where g1.user_id = gm.user_id
       order by g1.updated_at desc nulls last, g1.created_at desc nulls last
       limit 1
    ) g on true
   where gm.gym_id = p_gym_id
     and gm.user_id = p_member_user_id
     and gm.status = 'active';
end;
$function$;

-- ACL hygiene: DROP wiped the previous grants, so re-apply.
revoke all    on function public.gym_privacy_member_detail(uuid, uuid) from public;
revoke all    on function public.gym_privacy_member_detail(uuid, uuid) from anon;
grant execute on function public.gym_privacy_member_detail(uuid, uuid) to authenticated;

grant execute on function public.gym_privacy_member_detail(uuid, uuid) to service_role;