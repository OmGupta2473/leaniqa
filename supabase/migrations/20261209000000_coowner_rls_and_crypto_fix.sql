-- Fix co-owner RLS recursion and pgcrypto search_path.
--
-- Root causes addressed:
--   1. `gym_co_owners_admin_select` policy called `is_gym_admin`, which
--      queries `gym_co_owners` — recursion when `postgres` is not a
--      superuser (or when SECURITY DEFINER does not bypass RLS for any
--      reason). Fixed by rewriting the RLS policies to use plain
--      auth.uid() comparisons; they no longer call is_gym_admin at all.
--   2. `create_coowner_invite` / `redeem_coowner_invite` call pgcrypto
--      functions (`gen_random_bytes`, `digest`) that live in the
--      `extensions` schema. With `search_path = public` only, those calls
--      fail with "function ... does not exist". Fixed by SET search_path
--      = public, extensions on both.
--   3. `gym_member_access_log.resource_kind` check was reasserted to allow
--      'member_viewed' even if a prior migration narrowed it.
--   4. Explicit GRANT EXECUTE on every co-owner RPC to authenticated.
--
-- Rollback: re-apply the prior versions of these functions and policies
-- from 20261207000000_coowner_schema.sql and 20261208000000_coowner_rpc_fix.sql.

-- ── 1. RLS: non-recursive policies ──────────────────────────────────────
drop policy if exists gym_co_owners_admin_select on public.gym_co_owners;
create policy gym_co_owners_admin_select on public.gym_co_owners
  for select to authenticated
  using (
    user_id = auth.uid()
    or gym_id in (select id from public.gyms where owner_id = auth.uid())
  );

drop policy if exists gym_coowner_invites_admin_select on public.gym_coowner_invites;
create policy gym_coowner_invites_admin_select on public.gym_coowner_invites
  for select to authenticated
  using (
    gym_id in (select id from public.gyms where owner_id = auth.uid())
  );

-- ── 2. Re-assert pgcrypto in search_path ────────────────────────────────
create or replace function public.create_coowner_invite(p_gym_id uuid)
returns text
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_owner_id uuid := auth.uid();
  v_code text;
  v_hash text;
begin
  if v_owner_id is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.gyms where id = p_gym_id and owner_id = v_owner_id) then
    raise exception 'not_gym_owner';
  end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then
    raise exception 'subscription_required';
  end if;
  if exists (select 1 from public.gym_co_owners where gym_id = p_gym_id) then
    raise exception 'coowner_exists';
  end if;

  update public.gym_coowner_invites set revoked_at = now()
  where gym_id = p_gym_id and redeemed_at is null and revoked_at is null;

  v_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
  v_hash := encode(digest(v_code, 'sha256'), 'hex');

  insert into public.gym_coowner_invites (gym_id, code_hash, created_by, expires_at)
  values (p_gym_id, v_hash, v_owner_id, now() + interval '7 days');

  return v_code;
end;
$$;

create or replace function public.redeem_coowner_invite(p_code text)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_invite public.gym_coowner_invites%rowtype;
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'not_authenticated'; end if;
  v_hash := encode(digest(upper(p_code), 'sha256'), 'hex');

  select * into v_invite from public.gym_coowner_invites
  where code_hash = v_hash and redeemed_at is null and revoked_at is null and expires_at > now()
  for update;

  if not found then raise exception 'invalid_or_expired'; end if;
  if exists (select 1 from public.gyms where id = v_invite.gym_id and owner_id = v_user_id) then
    raise exception 'cannot_be_owner';
  end if;
  if exists (select 1 from public.promo_redemptions where gym_id = v_invite.gym_id and user_id = v_user_id) then
    raise exception 'already_member';
  end if;
  if exists (select 1 from public.gym_co_owners where user_id = v_user_id) then
    raise exception 'already_coowner';
  end if;

  update public.gym_coowner_invites set redeemed_by = v_user_id, redeemed_at = now() where id = v_invite.id;
  insert into public.gym_co_owners (gym_id, user_id, invited_by) values (v_invite.gym_id, v_user_id, v_invite.created_by);
end;
$$;

-- ── 3. gym_member_access_log check reassert ─────────────────────────────
alter table public.gym_member_access_log
  drop constraint if exists gym_member_access_log_resource_kind_check;
alter table public.gym_member_access_log
  add constraint gym_member_access_log_resource_kind_check
  check (resource_kind in ('meal_logs', 'weekly_reports', 'member_viewed'));

-- ── 4. Re-assert get_gym_member_detail (unchanged logic, safe after RLS fix)
create or replace function public.get_gym_member_detail(p_gym_id uuid, p_member_user_id uuid)
returns table (
  user_id uuid, name text, redeemed_at timestamptz, premium_until timestamptz,
  membership_until timestamptz, share_meal_data boolean, share_name boolean,
  consent_granted_at timestamptz, consent_revoked_at timestamptz,
  is_active boolean, has_meal_access boolean
)
language plpgsql security definer set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_row public.promo_redemptions%rowtype;
  v_name text;
  v_is_admin boolean := false;
  v_share boolean := false;
begin
  if v_caller is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, v_caller) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  if p_member_user_id = (select owner_id from public.gyms where id = p_gym_id) then
    v_is_admin := true;
    v_share := (select owner_share_meals from public.gyms where id = p_gym_id);
  elsif p_member_user_id = (select user_id from public.gym_co_owners where gym_id = p_gym_id) then
    v_is_admin := true;
    v_share := (select share_meals from public.gym_co_owners where gym_id = p_gym_id and user_id = p_member_user_id);
  else
    select * into v_row from public.promo_redemptions pr
    where pr.gym_id = p_gym_id and pr.user_id = p_member_user_id
    order by pr.redeemed_at desc limit 1;
    if not found then raise exception 'member_not_found'; end if;
    v_share := v_row.share_meal_data;
  end if;

  select p.name into v_name from public.profiles p where p.id = p_member_user_id;
  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1);

  if v_is_admin then
    return query select
      p_member_user_id, coalesce(v_name, 'Admin')::text, now(), null::timestamptz,
      now() + interval '100 years', v_share, true, null::timestamptz,
      null::timestamptz, true, v_share;
  else
    return query select
      v_row.user_id,
      (case when v_row.share_name then v_name else 'Anonymous Member' end)::text,
      v_row.redeemed_at, v_row.premium_until, v_row.membership_until,
      v_row.share_meal_data, v_row.share_name, v_row.consent_granted_at,
      v_row.consent_revoked_at, (v_row.membership_until > now())::boolean,
      (v_row.share_meal_data and v_row.membership_until > now())::boolean;
  end if;
end;
$$;

-- ── 5. Grants ───────────────────────────────────────────────────────────
grant execute on function public.create_coowner_invite(uuid) to authenticated;
grant execute on function public.revoke_coowner_invite(uuid) to authenticated;
grant execute on function public.redeem_coowner_invite(text) to authenticated;
grant execute on function public.remove_coowner(uuid) to authenticated;
grant execute on function public.leave_as_coowner(uuid) to authenticated;
grant execute on function public.get_gym_team(uuid) to authenticated;
grant execute on function public.is_gym_admin(uuid, uuid) to authenticated;
grant execute on function public.get_gym_member_detail(uuid, uuid) to authenticated;