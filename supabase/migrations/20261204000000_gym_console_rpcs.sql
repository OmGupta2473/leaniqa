-- Gym console RPCs: owner-checked settings update + code active toggle.
--
-- Owner verification uses public.is_gym_owner (gym_owners junction), so
-- co-owners can act just like the creator. RLS on gyms / promo_codes
-- remains SELECT-only; these SECURITY DEFINER functions are the ONLY
-- write path.
--
-- Rollback:
--   drop function if exists public.update_gym_settings(uuid,text,integer);
--   drop function if exists public.toggle_promo_code(uuid,boolean);

create or replace function public.update_gym_settings(
  p_gym_id uuid, p_name text, p_max_members integer
) returns public.gyms
language plpgsql security definer set search_path = public as $$
declare g public.gyms;
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'invalid_name';
  end if;
  if p_max_members is null or p_max_members < 1 then
    raise exception 'invalid_capacity';
  end if;
  if p_max_members < (
    select count(*) from public.promo_redemptions
    where gym_id = p_gym_id and membership_until > now()
  ) then
    raise exception 'capacity_below_current';
  end if;
  update public.gyms
     set name = btrim(p_name), max_members = p_max_members
   where id = p_gym_id
  returning * into g;
  return g;
end $$;
revoke all on function public.update_gym_settings(uuid,text,integer) from public;
grant execute on function public.update_gym_settings(uuid,text,integer) to authenticated;

create or replace function public.toggle_promo_code(
  p_code_id uuid, p_active boolean
) returns public.promo_codes
language plpgsql security definer set search_path = public as $$
declare c public.promo_codes;
begin
  if not exists (
    select 1 from public.promo_codes pc
    where pc.id = p_code_id
      and public.is_gym_owner(pc.gym_id, auth.uid())
  ) then
    raise exception 'not_gym_owner' using errcode = '42501';
  end if;
  update public.promo_codes set active = p_active
   where id = p_code_id
  returning * into c;
  return c;
end $$;
revoke all on function public.toggle_promo_code(uuid,boolean) from public;
grant execute on function public.toggle_promo_code(uuid,boolean) to authenticated;