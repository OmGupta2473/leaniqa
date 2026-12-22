-- Switch the app to gym-billing lifecycle gates and retire legacy promo
-- redemption after the approval-based UI is available.
-- Rollback: restore the previous gym_owner_has_active_plan/list_my_gyms
-- definitions from 20261204000012_list_my_gyms_paused_and_member_rpc.sql,
-- then re-grant the promo and owner data RPCs listed below. Promo rows and
-- memberships are retained; this migration only changes access/call paths.

create or replace function public.gym_owner_has_active_plan(p_gym_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select public.gym_is_active(p_gym_id); $$;
revoke all on function public.gym_owner_has_active_plan(uuid) from public,anon;
grant execute on function public.gym_owner_has_active_plan(uuid) to authenticated,service_role;

create or replace function public.list_my_gyms()
returns table(id uuid,name text,created_at timestamptz,role text,max_members integer,paused boolean)
language sql stable security definer set search_path = public
as $$
  select g.id,g.name,g.created_at,go.role,g.max_members,
         (g.status='paused' or (g.status='active' and not public.gym_is_active(g.id)))
    from public.gyms g
    join public.gym_owners go on go.gym_id=g.id
   where go.user_id=auth.uid()
   order by g.created_at desc;
$$;
revoke all on function public.list_my_gyms() from public,anon;
grant execute on function public.list_my_gyms() to authenticated,service_role;

-- All current app reads use the consent-scoped gym_privacy_* RPCs. Prevent
-- old promo-era data RPCs from bypassing the approval membership/window.
revoke all on function public.list_gym_members(uuid) from public,anon,authenticated,service_role;
revoke all on function public.get_gym_member_detail(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.get_gym_member_activity(uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated,service_role;
revoke all on function public.get_gym_member_weekly_reports(uuid,uuid,date,date) from public,anon,authenticated,service_role;

-- New gym creation and code management use the paid-per-gym Edge Functions
-- and approval join-code RPCs. Legacy promo redemptions remain readable but
-- cannot be extended or newly created.
revoke all on function public.create_gym(text) from public,anon,authenticated,service_role;
revoke all on function public.redeem_promo_code(text,boolean,boolean) from public,anon,authenticated,service_role;
revoke all on function public.generate_promo_code(uuid,integer,integer,text) from public,anon,authenticated,service_role;
revoke all on function public.toggle_promo_code(uuid,boolean) from public,anon,authenticated,service_role;
