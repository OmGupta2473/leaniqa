-- Co-owner feature: schema, invites, roles, and RPCs.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Owner sharing toggle
ALTER TABLE public.gyms ADD COLUMN IF NOT EXISTS owner_share_meals boolean NOT NULL DEFAULT true;

-- 2. Co-owners table
CREATE TABLE IF NOT EXISTS public.gym_co_owners (
  gym_id uuid NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  invited_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  share_meals boolean NOT NULL DEFAULT true,
  PRIMARY KEY (gym_id),
  UNIQUE (user_id)
);

-- 3. Invites table
CREATE TABLE IF NOT EXISTS public.gym_coowner_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gym_id uuid NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  revoked_at timestamptz
);

-- Only one active invite per gym
CREATE UNIQUE INDEX IF NOT EXISTS gym_coowner_invites_one_active
  ON public.gym_coowner_invites (gym_id)
  WHERE redeemed_at IS NULL AND revoked_at IS NULL;

-- 4. Admin role check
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

-- Keep is_gym_owner for backward compatibility
CREATE OR REPLACE FUNCTION public.is_gym_owner(p_gym_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.is_gym_admin(p_gym_id, p_user_id);
$$;

-- 5. RLS
ALTER TABLE public.gym_co_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gym_coowner_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gym_co_owners_admin_select ON public.gym_co_owners;
CREATE POLICY gym_co_owners_admin_select ON public.gym_co_owners
  FOR SELECT TO authenticated
  USING (public.is_gym_admin(gym_id, auth.uid()));

DROP POLICY IF EXISTS gym_coowner_invites_admin_select ON public.gym_coowner_invites;
CREATE POLICY gym_coowner_invites_admin_select ON public.gym_coowner_invites
  FOR SELECT TO authenticated
  USING (public.is_gym_admin(gym_id, auth.uid()));

-- 6. RPCs
CREATE OR REPLACE FUNCTION public.create_coowner_invite(p_gym_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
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
  v_hash := encode(sha256(v_code::bytea), 'hex');
  
  INSERT INTO public.gym_coowner_invites (gym_id, code_hash, created_by, expires_at)
  VALUES (p_gym_id, v_hash, v_owner_id, now() + interval '7 days');
  
  RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_coowner_invite(p_gym_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gyms WHERE id = p_gym_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'not_gym_owner';
  END IF;
  UPDATE public.gym_coowner_invites SET revoked_at = now()
  WHERE gym_id = p_gym_id AND redeemed_at IS NULL AND revoked_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_coowner_invite(p_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_hash text;
  v_invite public.gym_coowner_invites%rowtype;
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  v_hash := encode(sha256(upper(p_code)::bytea), 'hex');
  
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

CREATE OR REPLACE FUNCTION public.remove_coowner(p_gym_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gyms WHERE id = p_gym_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'not_gym_owner';
  END IF;
  DELETE FROM public.gym_co_owners WHERE gym_id = p_gym_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_as_coowner(p_gym_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'not_coowner';
  END IF;
  DELETE FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = auth.uid();
END;
$$;

CREATE OR REPLACE FUNCTION public.get_gym_team(p_gym_id uuid)
RETURNS TABLE (user_id uuid, name text, role text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_gym_admin(p_gym_id, auth.uid()) THEN
    RAISE EXCEPTION 'not_gym_admin';
  END IF;
  
  RETURN QUERY
  SELECT g.owner_id AS user_id, COALESCE(p.name, 'Owner')::text AS name, 'owner'::text AS role
  FROM public.gyms g
  LEFT JOIN public.profiles p ON p.id = g.owner_id
  WHERE g.id = p_gym_id
  
  UNION ALL
  
  SELECT c.user_id, COALESCE(p.name, 'Co-owner')::text AS name, 'coowner'::text AS role
  FROM public.gym_co_owners c
  LEFT JOIN public.profiles p ON p.id = c.user_id
  WHERE c.gym_id = p_gym_id;
END;
$$;

-- 7. Update existing RPCs to use is_gym_admin and the new sharing logic
-- (generate_promo_code, toggle_promo_code, update_gym_settings)
CREATE OR REPLACE FUNCTION public.generate_promo_code(
  p_gym_id          uuid,
  p_duration_days   int default 30,
  p_max_redemptions int default 5,
  p_custom_code     text default null
)
RETURNS TABLE (promo_code_id uuid, code text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_owner_id       uuid := auth.uid();
  v_code           text;
  v_attempt        int := 0;
  v_max_attempts   int := 10;
  v_id             uuid;
  v_live_count     int;
BEGIN
  IF v_owner_id IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT public.is_gym_admin(p_gym_id, v_owner_id) THEN RAISE EXCEPTION 'not_gym_owner'; END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;

  p_duration_days   := coalesce(p_duration_days, 30);
  p_max_redemptions := coalesce(p_max_redemptions, 5);

  IF p_duration_days != 30 THEN RAISE EXCEPTION 'invalid_duration_v1'; END IF;
  IF p_max_redemptions != 5 THEN RAISE EXCEPTION 'invalid_max_redemptions_v1'; END IF;
  IF p_custom_code IS NOT NULL THEN RAISE EXCEPTION 'custom_code_not_allowed_v1'; END IF;

  SELECT count(*) INTO v_live_count FROM public.promo_codes pc
  WHERE pc.gym_id = p_gym_id AND pc.active = true AND (pc.max_redemptions IS NULL OR pc.current_redemptions < pc.max_redemptions);

  IF v_live_count >= 2 THEN RAISE EXCEPTION 'max_active_codes'; END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_code := 'G-' || upper(substr(md5(random()::text || clock_timestamp()::text || gen_random_uuid()::text), 1, 8));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.promo_codes WHERE upper(code) = v_code);
    IF v_attempt >= v_max_attempts THEN RAISE EXCEPTION 'code_generation_failed'; END IF;
  END LOOP;

  INSERT INTO public.promo_codes (gym_id, code, duration_days, max_redemptions)
  VALUES (p_gym_id, v_code, p_duration_days, p_max_redemptions)
  RETURNING id INTO v_id;

  RETURN QUERY SELECT v_id, v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_promo_code(p_code_id uuid, p_active boolean)
RETURNS public.promo_codes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  c public.promo_codes;
  v_gym_id uuid;
BEGIN
  SELECT pc.gym_id INTO v_gym_id FROM public.promo_codes pc WHERE pc.id = p_code_id;
  IF v_gym_id IS NULL THEN RAISE EXCEPTION 'not_gym_owner' USING errcode = '42501'; END IF;
  IF NOT public.is_gym_admin(v_gym_id, auth.uid()) THEN RAISE EXCEPTION 'not_gym_owner' USING errcode = '42501'; END IF;
  IF NOT public.gym_owner_has_active_plan(v_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;
  
  UPDATE public.promo_codes SET active = p_active WHERE id = p_code_id RETURNING * INTO c;
  RETURN c;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_gym_settings(p_gym_id uuid, p_name text, p_max_members integer)
RETURNS public.gyms
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE g public.gyms;
BEGIN
  IF NOT public.is_gym_admin(p_gym_id, auth.uid()) THEN RAISE EXCEPTION 'not_gym_owner' USING errcode = '42501'; END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'invalid_name'; END IF;
  IF p_max_members IS NOT NULL AND p_max_members < 1 THEN RAISE EXCEPTION 'invalid_capacity'; END IF;
  IF p_max_members IS NOT NULL AND p_max_members < (SELECT count(*) FROM public.promo_redemptions WHERE gym_id = p_gym_id AND membership_until > now()) THEN
    RAISE EXCEPTION 'capacity_below_current';
  END IF;
  
  UPDATE public.gyms SET name = btrim(p_name), max_members = p_max_members WHERE id = p_gym_id RETURNING * INTO g;
  RETURN g;
END;
$$;

-- 8. Member data RPCs updates (get_gym_member_activity, get_gym_member_weekly_reports, get_gym_member_detail)
-- The key change here is replacing the "member_not_shareable" check to allow admins to view each other.
CREATE OR REPLACE FUNCTION public.get_gym_member_activity(
  p_gym_id uuid, p_member_user_id uuid, p_since timestamptz, p_until timestamptz
)
RETURNS TABLE (
  member_user_id uuid, meal_id uuid, meal_time timestamptz, meal_text text, calories numeric, protein numeric, fat numeric, carbs numeric, fiber numeric, meal_slot text, target_kcal numeric, protein_target numeric, carbs_target numeric, fat_target numeric
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_row_count int;
BEGIN
  IF NOT public.is_gym_admin(p_gym_id, auth.uid()) THEN RAISE EXCEPTION 'not_gym_owner'; END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;

  IF p_member_user_id = (SELECT owner_id FROM public.gyms WHERE id = p_gym_id) THEN
    IF NOT (SELECT owner_share_meals FROM public.gyms WHERE id = p_gym_id) THEN RAISE EXCEPTION 'member_not_shareable'; END IF;
  ELSIF p_member_user_id = (SELECT user_id FROM public.gym_co_owners WHERE gym_id = p_gym_id) THEN
    IF NOT (SELECT share_meals FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = p_member_user_id) THEN RAISE EXCEPTION 'member_not_shareable'; END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.promo_redemptions WHERE gym_id = p_gym_id AND user_id = p_member_user_id AND share_meal_data = true AND membership_until > now()) THEN
      RAISE EXCEPTION 'member_not_shareable';
    END IF;
  END IF;

  SELECT count(*) INTO v_row_count FROM public.meal_logs ml WHERE ml.user_id = p_member_user_id AND ml.meal_time >= p_since AND ml.meal_time < p_until;
  INSERT INTO public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count) VALUES (p_gym_id, auth.uid(), p_member_user_id, 'meal_logs', v_row_count);

  RETURN QUERY SELECT ml.user_id, ml.id, ml.meal_time, ml.meal_text, ml.calories, ml.protein, ml.fat, ml.carbs, coalesce(ml.fiber, 0)::numeric, ml.meal_slot, coalesce(p.target_kcal, round((p.maintenance_kcal - coalesce(g.deficit_kcal, 0)) / 10.0) * 10)::numeric, p.protein_target::numeric, p.carbs_target::numeric, p.fat_target::numeric
  FROM public.meal_logs ml JOIN public.profiles p ON p.id = ml.user_id LEFT JOIN public.goals g ON g.user_id = ml.user_id
  WHERE ml.user_id = p_member_user_id AND ml.meal_time >= p_since AND ml.meal_time < p_until ORDER BY ml.meal_time asc;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_gym_member_weekly_reports(
  p_gym_id uuid, p_member_user_id uuid, p_since_date date, p_until_date date
)
RETURNS TABLE (
  member_user_id uuid, week_start date, week_end date, days_with_meals int, total_calories numeric, avg_calories numeric, total_protein_g numeric, avg_protein_g numeric, total_carbs_g numeric, avg_carbs_g numeric, total_fat_g numeric, avg_fat_g numeric, weekly_score int, confidence text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_row_count int;
BEGIN
  IF NOT public.is_gym_admin(p_gym_id, auth.uid()) THEN RAISE EXCEPTION 'not_gym_owner'; END IF;
  IF NOT public.gym_owner_has_active_plan(p_gym_id) THEN RAISE EXCEPTION 'subscription_required'; END IF;

  IF p_member_user_id = (SELECT owner_id FROM public.gyms WHERE id = p_gym_id) THEN
    IF NOT (SELECT owner_share_meals FROM public.gyms WHERE id = p_gym_id) THEN RAISE EXCEPTION 'member_not_shareable'; END IF;
  ELSIF p_member_user_id = (SELECT user_id FROM public.gym_co_owners WHERE gym_id = p_gym_id) THEN
    IF NOT (SELECT share_meals FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = p_member_user_id) THEN RAISE EXCEPTION 'member_not_shareable'; END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.promo_redemptions WHERE gym_id = p_gym_id AND user_id = p_member_user_id AND share_meal_data = true AND membership_until > now()) THEN
      RAISE EXCEPTION 'member_not_shareable';
    END IF;
  END IF;

  SELECT count(*) INTO v_row_count FROM public.weekly_reports wr WHERE wr.user_id = p_member_user_id AND wr.week_start >= p_since_date AND wr.week_start <= p_until_date;
  INSERT INTO public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count) VALUES (p_gym_id, auth.uid(), p_member_user_id, 'weekly_reports', v_row_count);

  RETURN QUERY SELECT wr.user_id, wr.week_start, wr.week_end, wr.days_with_meals, wr.total_calories::numeric, wr.avg_calories::numeric, wr.total_protein_g::numeric, wr.avg_protein_g::numeric, coalesce(mc.total_carbs, 0)::numeric, case when wr.days_with_meals > 0 then (coalesce(mc.total_carbs, 0) / wr.days_with_meals)::numeric else 0::numeric end, coalesce(mc.total_fat, 0)::numeric, case when wr.days_with_meals > 0 then (coalesce(mc.total_fat, 0) / wr.days_with_meals)::numeric else 0::numeric end, wr.weekly_score, wr.confidence
  FROM public.weekly_reports wr LEFT JOIN lateral (
    SELECT coalesce(sum(ml.carbs), 0) as total_carbs, coalesce(sum(ml.fat), 0) as total_fat
    FROM public.meal_logs ml WHERE ml.user_id = wr.user_id AND ml.meal_time >= (wr.week_start::timestamp at time zone 'Asia/Kolkata') AND ml.meal_time < ((wr.week_end + 1)::timestamp at time zone 'Asia/Kolkata')
  ) mc on true WHERE wr.user_id = p_member_user_id AND wr.week_start >= p_since_date AND wr.week_start <= p_until_date ORDER BY wr.week_start desc;
END;
$$;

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

-- 9. Update RLS policies to use is_gym_admin
DROP POLICY IF EXISTS meal_logs_owner_promo_read ON public.meal_logs;
CREATE POLICY meal_logs_owner_promo_read ON public.meal_logs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.promo_redemptions pr
       WHERE pr.user_id = meal_logs.user_id
         AND pr.share_meal_data = true
         AND pr.membership_until > now()
         AND public.is_gym_admin(pr.gym_id, auth.uid())
         AND public.gym_owner_has_active_plan(pr.gym_id)
    )
  );

DROP POLICY IF EXISTS weekly_reports_owner_promo_read ON public.weekly_reports;
CREATE POLICY weekly_reports_owner_promo_read ON public.weekly_reports
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.promo_redemptions pr
       WHERE pr.user_id = weekly_reports.user_id
         AND pr.share_meal_data = true
         AND pr.membership_until > now()
         AND public.is_gym_admin(pr.gym_id, auth.uid())
         AND public.gym_owner_has_active_plan(pr.gym_id)
    )
  );