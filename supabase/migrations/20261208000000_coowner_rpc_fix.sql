-- Fix co-owner RPC search paths and explicit grants.
-- Ensure functions can find pgcrypto (gen_random_bytes, digest) in extensions.

-- 1. Fix create_coowner_invite
CREATE OR REPLACE FUNCTION public.create_coowner_invite(p_gym_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  v_owner_id uuid := auth.uid();
  v_code text;
  v_hash text;
BEGIN
  IF v_owner_id IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gyms WHERE id = p_gym_id AND owner_id = v_owner_id) THEN
    RAISE EXCEPTION 'not_gym_owner';
  END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN
    RAISE EXCEPTION 'subscription_required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gym_co_owners WHERE gym_id = p_gym_id) THEN
    RAISE EXCEPTION 'coowner_exists';
  END IF;
  
  UPDATE public.gym_coowner_invites SET revoked_at = now()
  WHERE gym_id = p_gym_id AND redeemed_at IS NULL AND revoked_at IS NULL;
  
  v_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
  v_hash := encode(digest(v_code, 'sha256'), 'hex');
  
  INSERT INTO public.gym_coowner_invites (gym_id, code_hash, created_by, expires_at)
  VALUES (p_gym_id, v_hash, v_owner_id, now() + interval '7 days');
  
  RETURN v_code;
END;
$$;

-- 2. Fix redeem_coowner_invite
CREATE OR REPLACE FUNCTION public.redeem_coowner_invite(p_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  v_hash text;
  v_invite public.gym_coowner_invites%rowtype;
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  v_hash := encode(digest(upper(p_code), 'sha256'), 'hex');
  
  SELECT * INTO v_invite FROM public.gym_coowner_invites
  WHERE code_hash = v_hash AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at > now()
  FOR UPDATE;
  
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_or_expired'; END IF;
  IF EXISTS (SELECT 1 FROM public.gyms WHERE id = v_invite.gym_id AND owner_id = v_user_id) THEN
    RAISE EXCEPTION 'cannot_be_owner';
  END IF;
  IF EXISTS (SELECT 1 FROM public.promo_redemptions WHERE gym_id = v_invite.gym_id AND user_id = v_user_id) THEN
    RAISE EXCEPTION 'already_member';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gym_co_owners WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'already_coowner';
  END IF;
  
  UPDATE public.gym_coowner_invites SET redeemed_by = v_user_id, redeemed_at = now() WHERE id = v_invite.id;
  INSERT INTO public.gym_co_owners (gym_id, user_id, invited_by) VALUES (v_invite.gym_id, v_user_id, v_invite.created_by);
END;
$$;

-- 3. Replace is_gym_admin to prevent RLS recursion by using a security definer
CREATE OR REPLACE FUNCTION public.is_gym_admin(p_gym_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.gyms g WHERE g.id = p_gym_id AND g.owner_id = p_user_id
  ) OR EXISTS (
    SELECT 1 FROM public.gym_co_owners c WHERE c.gym_id = p_gym_id AND c.user_id = p_user_id
  );
$$;

-- 4. Fix get_gym_member_detail
CREATE OR REPLACE FUNCTION public.get_gym_member_detail(p_gym_id uuid, p_member_user_id uuid)
RETURNS TABLE (
  user_id uuid, name text, redeemed_at timestamptz, premium_until timestamptz, membership_until timestamptz, share_meal_data boolean, share_name boolean, consent_granted_at timestamptz, consent_revoked_at timestamptz, is_active boolean, has_meal_access boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_row public.promo_redemptions%rowtype;
  v_name text;
  v_is_admin boolean := false;
  v_share boolean := false;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT public.is_gym_admin(p_gym_id, v_caller) THEN RAISE EXCEPTION 'not_gym_owner'; END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;

  IF p_member_user_id = (SELECT owner_id FROM public.gyms WHERE id = p_gym_id) THEN
    v_is_admin := true;
    v_share := (SELECT owner_share_meals FROM public.gyms WHERE id = p_gym_id);
  ELSIF p_member_user_id = (SELECT user_id FROM public.gym_co_owners WHERE gym_id = p_gym_id) THEN
    v_is_admin := true;
    v_share := (SELECT share_meals FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = p_member_user_id);
  ELSE
    SELECT * INTO v_row FROM public.promo_redemptions pr WHERE pr.gym_id = p_gym_id AND pr.user_id = p_member_user_id ORDER BY pr.redeemed_at desc LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'member_not_found'; END IF;
    v_share := v_row.share_meal_data;
  END IF;

  SELECT p.name INTO v_name FROM public.profiles p WHERE p.id = p_member_user_id;
  INSERT INTO public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count) VALUES (p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1);

  IF v_is_admin THEN
    RETURN QUERY SELECT p_member_user_id, COALESCE(v_name, 'Admin')::text, now(), null::timestamptz, now() + interval '100 years', v_share, true, null::timestamptz, null::timestamptz, true, v_share;
  ELSE
    RETURN QUERY SELECT v_row.user_id, (case when v_row.share_name then v_name else 'Anonymous Member' end)::text, v_row.redeemed_at, v_row.premium_until, v_row.membership_until, v_row.share_meal_data, v_row.share_name, v_row.consent_granted_at, v_row.consent_revoked_at, (v_row.membership_until > now())::boolean, (v_row.share_meal_data and v_row.membership_until > now())::boolean;
  END IF;
END;
$$;

-- 5. Explicit grants for all new functions
GRANT EXECUTE ON FUNCTION public.create_coowner_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_coowner_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_coowner_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_coowner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_as_coowner(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_gym_team(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_gym_admin(uuid, uuid) TO authenticated;