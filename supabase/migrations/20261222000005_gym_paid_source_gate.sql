-- Gym paid-tier eligibility requires active access from a real billing source.
-- Rollback: restore gym_user_has_paid_tier from 20261222000004; no row changes.

create or replace function public.gym_user_has_paid_tier(p_user_id uuid)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_access boolean; v_tier text; v_reason text;
begin
  select rua.has_access, rua.tier, rua.reason into v_access, v_tier, v_reason
    from public.resolve_user_access(p_user_id) rua;
  if coalesce(v_access,false) and v_tier in ('discipline','premium')
     and v_reason in ('sub_active','cancelled_but_active','one_time_active')
     and exists(
       select 1 from public.subscriptions s
        where s.user_id=p_user_id and s.source in ('manual','razorpay')
     ) then
    return true;
  end if;
  return exists(
    select 1 from public.gym_members gm
     where gm.user_id=p_user_id and gm.legacy and gm.status='active'
       and gm.legacy_membership_until>now()
  );
end;
$$;
revoke all on function public.gym_user_has_paid_tier(uuid) from public, anon, authenticated;
grant execute on function public.gym_user_has_paid_tier(uuid) to service_role;
