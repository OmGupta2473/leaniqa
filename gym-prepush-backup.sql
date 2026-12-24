


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";








ALTER SCHEMA "public" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "public";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "public";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."backfill_profile_from_identity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_email text;
  v_name text;
begin
  if coalesce(OLD.is_anonymous, false) = true
     and coalesce(NEW.is_anonymous, false) = false
  then
    select
      identity_data ->> 'email',
      coalesce(
        identity_data ->> 'full_name',
        identity_data ->> 'name'
      )
    into v_email, v_name
    from auth.identities
    where user_id = NEW.id
    order by created_at asc
    limit 1;

    update public.profiles
    set
      email = coalesce(email, v_email),
      name  = coalesce(name,  v_name)
    where id = NEW.id;
  end if;

  return NEW;
end;
$$;


ALTER FUNCTION "public"."backfill_profile_from_identity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_rate_limit"("p_identifier" "text", "p_endpoint" "text", "p_max_requests" integer, "p_window_seconds" integer DEFAULT 60) RETURNS TABLE("allowed" boolean, "current_count" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  -- Truncate now() to the window boundary.
  v_window_start := to_timestamp(
    floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds
  );

  INSERT INTO public.rate_limits (identifier, endpoint, request_count, window_start)
  VALUES (p_identifier, p_endpoint, 1, v_window_start)
  ON CONFLICT (identifier, endpoint, window_start)
  DO UPDATE SET request_count = public.rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN QUERY SELECT (v_count <= p_max_requests), v_count;
END;
$$;


ALTER FUNCTION "public"."check_rate_limit"("p_identifier" "text", "p_endpoint" "text", "p_max_requests" integer, "p_window_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_expired_one_time_subs"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE public.subscriptions
  SET plan = 'free',
      status = 'expired',
      access_type = 'subscription',
      billing_cycle = NULL
      -- current_period_end intentionally retained.
  WHERE access_type = 'one_time'
    AND current_period_end IS NOT NULL
    AND current_period_end < now()
    AND plan != 'free';
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_one_time_subs"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_rate_limits"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  DELETE FROM public.rate_limits
  WHERE window_start < now() - interval '1 hour';
END;
$$;


ALTER FUNCTION "public"."cleanup_rate_limits"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_stale_guests"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  DELETE FROM auth.users u
  WHERE u.is_anonymous = true
    AND u.created_at < now() - interval '30 days'
    AND NOT EXISTS (
      SELECT 1
      FROM public.meal_logs m
      WHERE m.user_id = u.id
        AND m.meal_time > now() - interval '30 days'
    );
END;
$$;


ALTER FUNCTION "public"."cleanup_stale_guests"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."count_user_meals"("p_user_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  SELECT COUNT(*)::INTEGER INTO v_count
    FROM public.meal_logs WHERE user_id = p_user_id;
  RETURN COALESCE(v_count, 0);
END;
$$;


ALTER FUNCTION "public"."count_user_meals"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_coowner_invite"("p_gym_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."create_coowner_invite"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_gym"("p_name" "text") RETURNS TABLE("gym_id" "uuid", "gym_name" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_uid      uuid := auth.uid();
  v_email    text;
  v_gym_id   uuid;
  v_gym_name text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  p_name := trim(p_name);
  if p_name is null or length(p_name) < 1 or length(p_name) > 120 then
    raise exception 'invalid_gym_name';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
  end if;

  -- gyms_owner_id_unique is the real guard; this exists to return a clean
  -- error code instead of a raw 23505 to the client.
  if exists (select 1 from public.gyms g where g.owner_id = v_uid) then
    raise exception 'already_owner';
  end if;

  -- owner_email is NOT NULL with a position('@' in owner_email) > 1 check.
  -- auth.email() reads the JWT claim; guests and phone-only users have no
  -- email, so we reject explicitly rather than fail on a constraint.
  v_email := auth.email();
  if v_email is null or position('@' in v_email) <= 1 then
    raise exception 'email_required';
  end if;

  insert into public.gyms (name, owner_email, owner_id)
    values (p_name, v_email, v_uid)
    returning id, name into v_gym_id, v_gym_name;

  insert into public.gym_owners (gym_id, user_id, role)
    values (v_gym_id, v_uid, 'creator');

  return query select v_gym_id, v_gym_name;
end;
$$;


ALTER FUNCTION "public"."create_gym"("p_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."current_user_has_paid_tier"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select public.user_has_paid_tier(auth.uid());
$$;


ALTER FUNCTION "public"."current_user_has_paid_tier"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_gym_owners_cap"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if (select count(*) from public.gym_owners where gym_id = new.gym_id) >= 3 then
    raise exception 'gym_owner_cap_reached'
      using hint = 'A gym may have at most 3 owners (1 creator + 2 co-owners).';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_gym_owners_cap"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_promo_code"("p_gym_id" "uuid", "p_duration_days" integer DEFAULT 30, "p_max_redemptions" integer DEFAULT 5, "p_custom_code" "text" DEFAULT NULL::"text") RETURNS TABLE("promo_code_id" "uuid", "code" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."generate_promo_code"("p_gym_id" "uuid", "p_duration_days" integer, "p_max_redemptions" integer, "p_custom_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") RETURNS TABLE("usage_count" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  RETURN QUERY
    SELECT COALESCE(au.usage_count, 0)
    FROM public.api_usage au
    WHERE au.user_id = p_user_id
      AND au.endpoint = p_endpoint
      AND au.date = p_date;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0;
  END IF;
END;
$$;


ALTER FUNCTION "public"."get_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_gym_member_activity"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since" timestamp with time zone, "p_until" timestamp with time zone) RETURNS TABLE("member_user_id" "uuid", "meal_id" "uuid", "meal_time" timestamp with time zone, "meal_text" "text", "calories" numeric, "protein" numeric, "fat" numeric, "carbs" numeric, "fiber" numeric, "meal_slot" "text", "target_kcal" numeric, "protein_target" numeric, "carbs_target" numeric, "fat_target" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_row_count int;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
  v_member_share boolean;
begin
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    if coalesce(v_owner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  elsif p_member_user_id = v_coowner_id then
    if coalesce(v_coowner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  else
    select pr.share_meal_data into v_member_share
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
       and pr.membership_until > now()
     order by pr.redeemed_at desc limit 1;
    if coalesce(v_member_share, false) is not true then raise exception 'member_not_shareable'; end if;
  end if;

  select count(*) into v_row_count
    from public.meal_logs ml
   where ml.user_id = p_member_user_id
     and ml.meal_time >= p_since
     and ml.meal_time < p_until;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'meal_logs', v_row_count);

  return query
  select
    ml.user_id, ml.id, ml.meal_time, ml.meal_text,
    ml.calories, ml.protein, ml.fat, ml.carbs,
    coalesce(ml.fiber, 0)::numeric, ml.meal_slot,
    coalesce(p.target_kcal, round((p.maintenance_kcal - coalesce(g.deficit_kcal, 0)) / 10.0) * 10)::numeric,
    p.protein_target::numeric, p.carbs_target::numeric, p.fat_target::numeric
  from public.meal_logs ml
  join public.profiles p on p.id = ml.user_id
  left join public.goals g on g.user_id = ml.user_id
  where ml.user_id = p_member_user_id
    and ml.meal_time >= p_since
    and ml.meal_time <  p_until
  order by ml.meal_time asc;
end;
$$;


ALTER FUNCTION "public"."get_gym_member_activity"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since" timestamp with time zone, "p_until" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_gym_member_detail"("p_gym_id" "uuid", "p_member_user_id" "uuid") RETURNS TABLE("user_id" "uuid", "name" "text", "redeemed_at" timestamp with time zone, "premium_until" timestamp with time zone, "membership_until" timestamp with time zone, "share_meal_data" boolean, "share_name" boolean, "consent_granted_at" timestamp with time zone, "consent_revoked_at" timestamp with time zone, "is_active" boolean, "has_meal_access" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_caller uuid := auth.uid();
  v_row    public.promo_redemptions%rowtype;
  v_name   text;
  v_is_admin boolean := false;
  v_share boolean := false;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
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
    v_share := coalesce(v_owner_share, true);
  elsif p_member_user_id = v_coowner_id then
    v_is_admin := true;
    v_share := coalesce(v_coowner_share, true);
  else
    select * into v_row
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
     order by pr.redeemed_at desc
     limit 1;
    if not found then raise exception 'member_not_found'; end if;
    v_share := v_row.share_meal_data;
  end if;

  select p.name into v_name from public.profiles p where p.id = p_member_user_id;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, v_caller, p_member_user_id, 'member_viewed', 1);

  if v_is_admin then
    return query select
      p_member_user_id,
      coalesce(v_name, 'Admin')::text,
      now(),
      null::timestamptz,
      now() + interval '100 years',
      v_share,
      true,
      null::timestamptz,
      null::timestamptz,
      true,
      v_share;
  else
    return query select
      v_row.user_id,
      (case when v_row.share_name then v_name else 'Anonymous Member' end)::text,
      v_row.redeemed_at,
      v_row.premium_until,
      v_row.membership_until,
      v_row.share_meal_data,
      v_row.share_name,
      v_row.consent_granted_at,
      v_row.consent_revoked_at,
      (v_row.membership_until > now())::boolean,
      (v_row.share_meal_data and v_row.membership_until > now())::boolean;
  end if;
end;
$$;


ALTER FUNCTION "public"."get_gym_member_detail"("p_gym_id" "uuid", "p_member_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_gym_member_weekly_reports"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since_date" "date", "p_until_date" "date") RETURNS TABLE("member_user_id" "uuid", "week_start" "date", "week_end" "date", "days_with_meals" integer, "total_calories" numeric, "avg_calories" numeric, "total_protein_g" numeric, "avg_protein_g" numeric, "total_carbs_g" numeric, "avg_carbs_g" numeric, "total_fat_g" numeric, "avg_fat_g" numeric, "weekly_score" integer, "confidence" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_row_count int;
  v_gym_owner_id uuid;
  v_coowner_id uuid;
  v_owner_share boolean;
  v_coowner_share boolean;
  v_member_share boolean;
begin
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;

  select g.owner_id, g.owner_share_meals into v_gym_owner_id, v_owner_share
    from public.gyms g where g.id = p_gym_id;

  select c.user_id, c.share_meals into v_coowner_id, v_coowner_share
    from public.gym_co_owners c where c.gym_id = p_gym_id;

  if p_member_user_id = v_gym_owner_id then
    if coalesce(v_owner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  elsif p_member_user_id = v_coowner_id then
    if coalesce(v_coowner_share, true) is not true then raise exception 'member_not_shareable'; end if;
  else
    select pr.share_meal_data into v_member_share
      from public.promo_redemptions pr
     where pr.gym_id = p_gym_id
       and pr.user_id = p_member_user_id
       and pr.membership_until > now()
     order by pr.redeemed_at desc limit 1;
    if coalesce(v_member_share, false) is not true then raise exception 'member_not_shareable'; end if;
  end if;

  select count(*) into v_row_count
    from public.weekly_reports wr
   where wr.user_id = p_member_user_id
     and wr.week_start >= p_since_date
     and wr.week_start <= p_until_date;

  insert into public.gym_member_access_log (gym_id, owner_id, member_user_id, resource_kind, row_count)
  values (p_gym_id, auth.uid(), p_member_user_id, 'weekly_reports', v_row_count);

  return query
  select
    wr.user_id, wr.week_start, wr.week_end, wr.days_with_meals,
    wr.total_calories::numeric, wr.avg_calories::numeric,
    wr.total_protein_g::numeric, wr.avg_protein_g::numeric,
    coalesce(mc.total_carbs, 0)::numeric,
    case when wr.days_with_meals > 0 then (coalesce(mc.total_carbs, 0) / wr.days_with_meals)::numeric else 0::numeric end,
    coalesce(mc.total_fat, 0)::numeric,
    case when wr.days_with_meals > 0 then (coalesce(mc.total_fat, 0) / wr.days_with_meals)::numeric else 0::numeric end,
    wr.weekly_score, wr.confidence
  from public.weekly_reports wr
  left join lateral (
    select coalesce(sum(ml.carbs), 0) as total_carbs,
           coalesce(sum(ml.fat), 0) as total_fat
    from public.meal_logs ml
    where ml.user_id = wr.user_id
      and ml.meal_time >= (wr.week_start::timestamp at time zone 'Asia/Kolkata')
      and ml.meal_time <  ((wr.week_end + 1)::timestamp at time zone 'Asia/Kolkata')
  ) mc on true
  where wr.user_id = p_member_user_id
    and wr.week_start >= p_since_date
    and wr.week_start <= p_until_date
  order by wr.week_start desc;
end;
$$;


ALTER FUNCTION "public"."get_gym_member_weekly_reports"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since_date" "date", "p_until_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_gym_team"("p_gym_id" "uuid") RETURNS TABLE("user_id" "uuid", "name" "text", "role" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."get_gym_team"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_gym_access_log"("p_limit" integer DEFAULT 20) RETURNS TABLE("viewed_at" timestamp with time zone, "gym_id" "uuid", "gym_name" "text", "resource_kind" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_caller uuid := auth.uid();
  v_lim int := greatest(1, least(coalesce(p_limit, 20), 100));
begin
  if v_caller is null then
    raise exception 'not_authenticated';
  end if;

  return query
  select
    a.accessed_at,
    a.gym_id,
    coalesce(g.name, 'Your gym'),
    a.resource_kind
  from public.gym_member_access_log a
  left join public.gyms g on g.id = a.gym_id
  where a.member_user_id = v_caller
  order by a.accessed_at desc
  limit v_lim;
end;
$$;


ALTER FUNCTION "public"."get_my_gym_access_log"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_gym_membership"() RETURNS TABLE("gym_id" "uuid", "gym_name" "text", "membership_until" timestamp with time zone, "base_entitlement_end" timestamp with time zone, "stacked_days" integer, "stacked_on_source" "text", "share_meal_data" boolean, "share_name" boolean, "redeemed_at" timestamp with time zone, "consent_granted_at" timestamp with time zone, "consent_revoked_at" timestamp with time zone, "paused" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    pr.gym_id,
    g.name as gym_name,
    pr.membership_until,
    pr.base_entitlement_end,
    pr.stacked_days,
    pr.stacked_on_source,
    pr.share_meal_data,
    pr.share_name,
    pr.redeemed_at,
    pr.consent_granted_at,
    pr.consent_revoked_at,
    not public.gym_owner_has_active_plan(pr.gym_id) as paused
  from public.promo_redemptions pr
  join public.gyms g on g.id = pr.gym_id
  where pr.user_id = auth.uid()
  order by pr.redeemed_at desc
  limit 1;
$$;


ALTER FUNCTION "public"."get_my_gym_membership"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_promo_membership_until"() RETURNS timestamp with time zone
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select pr.membership_until
    from public.promo_redemptions pr
   where pr.user_id = auth.uid()
     and pr.membership_until > now()
   limit 1;
$$;


ALTER FUNCTION "public"."get_my_promo_membership_until"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "plan" "text" DEFAULT 'free'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "beta_expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "revenuecat_customer_id" "text",
    "revenuecat_subscription_id" "text",
    "current_period_end" timestamp with time zone,
    "billing_cycle" "text",
    "razorpay_subscription_id" "text",
    "razorpay_customer_id" "text",
    "razorpay_plan_id" "text",
    "access_type" "text" DEFAULT 'subscription'::"text",
    "source" "text",
    CONSTRAINT "subscriptions_access_type_check" CHECK ((("access_type" IS NULL) OR ("access_type" = ANY (ARRAY['subscription'::"text", 'one_time'::"text"])))),
    CONSTRAINT "subscriptions_billing_cycle_check" CHECK ((("billing_cycle" IS NULL) OR ("billing_cycle" = ANY (ARRAY['monthly'::"text", 'annual'::"text"])))),
    CONSTRAINT "subscriptions_source_check" CHECK ((("source" IS NULL) OR ("source" = ANY (ARRAY['razorpay'::"text", 'manual'::"text", 'beta'::"text"]))))
);


ALTER TABLE "public"."subscriptions" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_or_create_subscription"("p_user_id" "uuid") RETURNS "public"."subscriptions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  sub public.subscriptions;
BEGIN
  IF auth.uid() != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO sub FROM public.subscriptions WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    INSERT INTO public.subscriptions (user_id, plan, status, beta_expires_at)
    VALUES (p_user_id, 'free', 'active', NULL)
    RETURNING * INTO sub;
  END IF;

  RETURN sub;
END;
$$;


ALTER FUNCTION "public"."get_or_create_subscription"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_history_days"("p_user_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_has_access BOOLEAN;
  v_tier TEXT;
BEGIN
  SELECT has_access, tier INTO v_has_access, v_tier
    FROM public.resolve_user_access(p_user_id);

  IF NOT v_has_access THEN
    RETURN 14;
  END IF;

  IF v_tier = 'premium' THEN
    RETURN NULL;
  END IF;

  IF v_tier = 'discipline' THEN
    RETURN 180;
  END IF;

  RETURN 14;
END;
$$;


ALTER FUNCTION "public"."get_user_history_days"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."gym_owner_has_active_plan"("p_gym_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
      from public.gym_owners go
     where go.gym_id = p_gym_id
       and public.user_has_paid_tier(go.user_id)
  );
$$;


ALTER FUNCTION "public"."gym_owner_has_active_plan"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."increment_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  new_count INTEGER;
BEGIN
  IF auth.uid() != p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  INSERT INTO public.api_usage (user_id, endpoint, date, usage_count)
  VALUES (p_user_id, p_endpoint, p_date, 1)
  ON CONFLICT (user_id, endpoint, date)
  DO UPDATE SET usage_count = public.api_usage.usage_count + 1
  RETURNING usage_count INTO new_count;
  
  RETURN new_count;
END;
$$;


ALTER FUNCTION "public"."increment_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_gym_admin"("p_gym_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.gyms g WHERE g.id = p_gym_id AND g.owner_id = p_user_id
  ) OR EXISTS (
    SELECT 1 FROM public.gym_co_owners c WHERE c.gym_id = p_gym_id AND c.user_id = p_user_id
  );
$$;


ALTER FUNCTION "public"."is_gym_admin"("p_gym_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_gym_owner"("p_gym_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT public.is_gym_admin(p_gym_id, p_user_id);
$$;


ALTER FUNCTION "public"."is_gym_owner"("p_gym_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."leave_as_coowner"("p_gym_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'not_coowner';
  END IF;
  DELETE FROM public.gym_co_owners WHERE gym_id = p_gym_id AND user_id = auth.uid();
END;
$$;


ALTER FUNCTION "public"."leave_as_coowner"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_gym_members"("p_gym_id" "uuid") RETURNS TABLE("user_id" "uuid", "name" "text", "redeemed_at" timestamp with time zone, "premium_until" timestamp with time zone, "membership_until" timestamp with time zone, "share_meal_data" boolean, "consent_granted_at" timestamp with time zone, "consent_revoked_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not public.is_gym_owner(p_gym_id, auth.uid()) then
    raise exception 'not_gym_owner';
  end if;

  return query
  select
    latest.user_id,
    latest.name,
    latest.redeemed_at,
    latest.premium_until,
    latest.membership_until,
    latest.share_meal_data,
    latest.consent_granted_at,
    latest.consent_revoked_at
  from (
    select distinct on (pr.user_id)
      pr.user_id,
      case when pr.share_name then p.name else 'Anonymous Member' end as name,
      pr.redeemed_at,
      pr.premium_until,
      pr.membership_until,
      pr.share_meal_data,
      pr.consent_granted_at,
      pr.consent_revoked_at
    from public.promo_redemptions pr
    join public.profiles p on p.id = pr.user_id
    where pr.gym_id = p_gym_id
    order by pr.user_id, pr.redeemed_at desc
  ) latest
  order by latest.redeemed_at desc;
end;
$$;


ALTER FUNCTION "public"."list_gym_members"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_my_gyms"() RETURNS TABLE("id" "uuid", "name" "text", "created_at" timestamp with time zone, "role" "text", "max_members" integer, "paused" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    g.id,
    g.name,
    g.created_at,
    go.role,
    g.max_members,
    not public.gym_owner_has_active_plan(g.id) as paused
  from public.gyms g
  join public.gym_owners go on go.gym_id = g.id
  where go.user_id = auth.uid()
  order by g.created_at desc;
$$;


ALTER FUNCTION "public"."list_my_gyms"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."provision_subscription"("p_user_id" "uuid", "p_source" "text", "p_plan" "text", "p_status" "text", "p_access_type" "text", "p_current_period_end" timestamp with time zone, "p_razorpay_subscription_id" "text" DEFAULT NULL::"text", "p_razorpay_plan_id" "text" DEFAULT NULL::"text", "p_billing_cycle" "text" DEFAULT NULL::"text", "p_beta_expires_at" timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS "public"."subscriptions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_row public.subscriptions;
  v_access_type TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'provision_subscription: p_user_id is required';
  END IF;

  IF p_source IS NULL OR p_source NOT IN ('razorpay', 'manual', 'beta') THEN
    RAISE EXCEPTION
      'provision_subscription: p_source must be razorpay|manual|beta (got %)', p_source;
  END IF;

  v_access_type := COALESCE(p_access_type, 'subscription');
  IF v_access_type NOT IN ('subscription', 'one_time') THEN
    RAISE EXCEPTION
      'provision_subscription: p_access_type must be subscription|one_time (got %)', v_access_type;
  END IF;

  -- Invariant (user-approved): an active subscription row for razorpay/
  -- manual MUST have a period end. Closes the "active forever" footgun.
  -- Beta rows are exempt (they use beta_expires_at).
  IF p_status = 'active'
     AND v_access_type = 'subscription'
     AND p_source IN ('razorpay', 'manual')
     AND p_current_period_end IS NULL THEN
    RAISE EXCEPTION
      'provision_subscription: active subscription for % requires p_current_period_end',
      p_source;
  END IF;

  -- Source-specific linkage invariants.
  -- Razorpay rows carry a linkage id EXCEPT on terminal cleanup events
  -- (expired/halted) where the linkage is cleared by design.
  IF p_source = 'razorpay'
     AND p_razorpay_subscription_id IS NULL
     AND p_status NOT IN ('expired', 'halted') THEN
    RAISE EXCEPTION
      'provision_subscription: source=razorpay requires p_razorpay_subscription_id (status=%)',
      p_status;
  END IF;

  -- Manual rows must never carry a Razorpay linkage.
  IF p_source = 'manual' AND p_razorpay_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION
      'provision_subscription: source=manual must not carry p_razorpay_subscription_id';
  END IF;

  INSERT INTO public.subscriptions (
    user_id, plan, status, access_type, current_period_end,
    razorpay_subscription_id, razorpay_plan_id, billing_cycle,
    beta_expires_at, source
  )
  VALUES (
    p_user_id, p_plan, p_status, v_access_type, p_current_period_end,
    p_razorpay_subscription_id, p_razorpay_plan_id, p_billing_cycle,
    p_beta_expires_at, p_source
  )
  ON CONFLICT (user_id) DO UPDATE SET
    plan                     = EXCLUDED.plan,
    status                   = EXCLUDED.status,
    access_type              = EXCLUDED.access_type,
    current_period_end       = EXCLUDED.current_period_end,
    razorpay_subscription_id = EXCLUDED.razorpay_subscription_id,
    razorpay_plan_id         = EXCLUDED.razorpay_plan_id,
    billing_cycle            = EXCLUDED.billing_cycle,
    beta_expires_at          = EXCLUDED.beta_expires_at,
    source                   = EXCLUDED.source
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;


ALTER FUNCTION "public"."provision_subscription"("p_user_id" "uuid", "p_source" "text", "p_plan" "text", "p_status" "text", "p_access_type" "text", "p_current_period_end" timestamp with time zone, "p_razorpay_subscription_id" "text", "p_razorpay_plan_id" "text", "p_billing_cycle" "text", "p_beta_expires_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."redeem_coowner_invite"("p_code" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions'
    AS $$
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


ALTER FUNCTION "public"."redeem_coowner_invite"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."redeem_promo_code"("p_code" "text", "p_share_meal_data" boolean, "p_share_name" boolean) RETURNS TABLE("gym_id" "uuid", "gym_name" "text", "premium_until" timestamp with time zone, "share_meal_data" boolean, "share_name" boolean, "membership_until" timestamp with time zone, "base_entitlement_end" timestamp with time zone, "stacked_days" integer, "stacked_on_source" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_gym_id           uuid;
  v_gym_row          public.gyms%rowtype;
  v_code_row         public.promo_codes%rowtype;
  v_active_members   int;
  v_membership_until timestamptz;
  v_base_end         timestamptz;
  v_stacked_days     int;
  v_stacked_on       text;
  v_paid_end         timestamptz;
  v_existing_promo   timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select pc.gym_id into v_gym_id
    from public.promo_codes pc
   where upper(pc.code) = upper(trim(p_code))
     and pc.active = true;
  if not found then
    raise exception 'invalid_code';
  end if;

  select * into v_gym_row
    from public.gyms
   where id = v_gym_id
   for update;

  -- Gym-paused gate: refuse redemption into a paused gym. Members who
  -- already have a redemption keep it — this only blocks new joins.
  if not public.gym_owner_has_active_plan(v_gym_id) then
    raise exception 'gym_paused';
  end if;

  if v_gym_row.max_members is not null then
    select count(*) into v_active_members
      from public.promo_redemptions pr
     where pr.gym_id = v_gym_id
       and pr.membership_until > now();
    if v_active_members >= v_gym_row.max_members then
      raise exception 'gym_full';
    end if;
  end if;

  select * into v_code_row
    from public.promo_codes
   where upper(code) = upper(trim(p_code))
     and active = true
   for update;
  if not found then
    raise exception 'invalid_code';
  end if;
  if v_code_row.gym_id <> v_gym_id then
    raise exception 'invalid_code';
  end if;
  if v_code_row.max_redemptions is not null
     and v_code_row.current_redemptions >= v_code_row.max_redemptions then
    raise exception 'code_exhausted';
  end if;

  if public.is_gym_owner(v_code_row.gym_id, auth.uid()) then
    raise exception 'cannot_redeem_own_gym';
  end if;

  if exists (select 1 from public.promo_redemptions where user_id = auth.uid())
     or exists (select 1 from public.promo_redemption_history where user_id = auth.uid()) then
    raise exception 'already_redeemed';
  end if;

  select s.current_period_end into v_paid_end
    from public.subscriptions s
   where s.user_id = auth.uid()
     and s.current_period_end is not null
     and s.current_period_end > now()
   limit 1;

  select pr.membership_until into v_existing_promo
    from public.promo_redemptions pr
   where pr.user_id = auth.uid()
     and pr.membership_until > now()
   limit 1;

  if v_paid_end is not null then
    v_base_end   := v_paid_end;
    v_stacked_on := 'paid';
  elsif v_existing_promo is not null then
    v_base_end   := v_existing_promo;
    v_stacked_on := 'promo';
  else
    v_base_end   := now();
    v_stacked_on := 'none';
  end if;

  v_stacked_days     := v_code_row.duration_days;
  v_membership_until := v_base_end + (v_stacked_days || ' days')::interval;

  insert into public.promo_redemptions (
    user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    base_entitlement_end, stacked_days, stacked_on_source,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at
  ) values (
    auth.uid(), v_code_row.id, v_code_row.gym_id, now(),
    v_membership_until, v_membership_until, true,
    v_base_end, v_stacked_days, v_stacked_on,
    p_share_meal_data, p_share_name,
    case when p_share_meal_data then now() else null end,
    case when p_share_meal_data then null else now() end
  );

  insert into public.promo_redemption_history (
    id, user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    base_entitlement_end, stacked_days, stacked_on_source,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at,
    archived_at, archived_reason
  )
  select
    pr.id, pr.user_id, pr.promo_code_id, pr.gym_id, pr.redeemed_at,
    pr.premium_until, pr.membership_until, pr.grants_tier,
    pr.base_entitlement_end, pr.stacked_days, pr.stacked_on_source,
    pr.share_meal_data, pr.share_name,
    pr.consent_granted_at, pr.consent_revoked_at,
    now(), 'mirror_on_redeem'
  from public.promo_redemptions pr
  where pr.user_id = auth.uid();

  update public.promo_codes
     set current_redemptions = current_redemptions + 1
   where id = v_code_row.id;

  return query select
    v_code_row.gym_id,
    v_gym_row.name,
    v_membership_until,
    p_share_meal_data,
    p_share_name,
    v_membership_until,
    v_base_end,
    v_stacked_days,
    v_stacked_on;
end;
$$;


ALTER FUNCTION "public"."redeem_promo_code"("p_code" "text", "p_share_meal_data" boolean, "p_share_name" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refund_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_request_id" "text") RETURNS TABLE("usage_count" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
#variable_conflict use_column
DECLARE
  inserted INTEGER;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid p_user_id';
  END IF;
  IF p_request_id IS NULL OR length(p_request_id) = 0 THEN
    RAISE EXCEPTION 'Invalid request_id';
  END IF;

  INSERT INTO public.api_usage_refunds (request_id, user_id, endpoint, date)
  VALUES (p_request_id, p_user_id, p_endpoint, p_date)
  ON CONFLICT (request_id) DO NOTHING;

  GET DIAGNOSTICS inserted = ROW_COUNT;

  IF inserted > 0 THEN
    UPDATE public.api_usage
    SET usage_count = GREATEST(0, usage_count - 1)
    WHERE user_id = p_user_id AND endpoint = p_endpoint AND date = p_date;
  END IF;

  RETURN QUERY
    SELECT COALESCE(au.usage_count, 0)
    FROM public.api_usage au
    WHERE au.user_id = p_user_id
      AND au.endpoint = p_endpoint
      AND au.date = p_date;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0;
  END IF;
END;
$$;


ALTER FUNCTION "public"."refund_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_request_id" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reject_gym_consent_event_mutation"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  raise exception 'gym_consent_events_append_only';
end;
$$;


ALTER FUNCTION "public"."reject_gym_consent_event_mutation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_coowner"("p_gym_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gyms WHERE id = p_gym_id AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'not_gym_owner';
  END IF;
  DELETE FROM public.gym_co_owners WHERE gym_id = p_gym_id;
END;
$$;


ALTER FUNCTION "public"."remove_coowner"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reserve_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_limit" integer) RETURNS TABLE("usage_count" integer, "limit_value" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 THEN
    RAISE EXCEPTION 'Invalid limit';
  END IF;

  RETURN QUERY
  WITH reserved AS (
    INSERT INTO public.api_usage (user_id, endpoint, date, usage_count)
    VALUES (p_user_id, p_endpoint, p_date, 1)
    ON CONFLICT (user_id, endpoint, date)
    DO UPDATE
      SET usage_count = public.api_usage.usage_count + 1
    WHERE public.api_usage.usage_count < p_limit
    RETURNING public.api_usage.usage_count AS reserved_count
  )
  SELECT reserved.reserved_count, p_limit
  FROM reserved;
END;
$$;


ALTER FUNCTION "public"."reserve_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resolve_purchase_guard"("p_user_id" "uuid") RETURNS TABLE("blocked" boolean, "reason" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_has_access BOOLEAN;
  v_tier TEXT;
  v_access_reason TEXT;
  v_source TEXT;
BEGIN
  SELECT r.has_access, r.tier, r.reason
    INTO v_has_access, v_tier, v_access_reason
    FROM public.resolve_user_access(p_user_id) r;

  -- No paid access at all → allow.
  IF NOT COALESCE(v_has_access, false) THEN
    RETURN QUERY SELECT false, COALESCE(v_access_reason, 'no_access')::TEXT;
    RETURN;
  END IF;

  -- Fetch source to distinguish paid from comped.
  SELECT s.source INTO v_source
    FROM public.subscriptions s
   WHERE s.user_id = p_user_id
   LIMIT 1;

  -- BLOCK ONLY genuine paid-active Razorpay subs.
  IF v_access_reason IN ('sub_active', 'cancelled_but_active')
     AND v_source = 'razorpay'
     AND v_tier IN ('discipline', 'premium') THEN
    RETURN QUERY SELECT true, v_access_reason;
    RETURN;
  END IF;

  -- ALLOW everything else: beta, promo, one-time, expired,
  -- cancelled-and-ended, halted, pending, manual/comped, no_record.
  RETURN QUERY SELECT false, COALESCE(v_access_reason, 'non_blocking')::TEXT;
END;
$$;


ALTER FUNCTION "public"."resolve_purchase_guard"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resolve_user_access"("p_user_id" "uuid") RETURNS TABLE("has_access" boolean, "tier" "text", "reason" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_plan             text;
  v_status           text;
  v_access_type      text;
  v_beta_expires     timestamptz;
  v_period_end       timestamptz;
  v_sub_has_access   boolean := false;
  v_sub_tier         text    := 'free';
  v_sub_reason       text    := 'no_record';
  v_membership_until timestamptz;
  v_grants_tier      boolean;
begin
  select plan, status, access_type, beta_expires_at, current_period_end
    into v_plan, v_status, v_access_type, v_beta_expires, v_period_end
    from public.subscriptions
   where user_id = p_user_id
   order by created_at desc nulls last   -- NEW: deterministic
   limit 1;

  if v_plan is null then
    v_sub_reason := 'no_record';
  elsif v_plan = 'free'
        and v_beta_expires is not null
        and v_beta_expires > now() then
    v_sub_has_access := true;
    v_sub_tier := 'discipline';
    v_sub_reason := 'beta_active';
  elsif v_status in ('expired', 'halted') then
    v_sub_reason := 'status_' || v_status;
  elsif v_status = 'pending' then
    v_sub_reason := 'pending_activation';
  elsif v_access_type = 'one_time' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'one_time_active';
    else
      v_sub_reason := 'one_time_expired';
    end if;
  elsif v_status = 'cancelled' then
    if v_period_end is not null and v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'cancelled_but_active';
    else
      v_sub_reason := 'cancelled_and_ended';
    end if;
  elsif v_status = 'active' then
    if v_period_end is null or v_period_end > now() then
      v_sub_has_access := true;
      v_sub_tier := v_plan;
      v_sub_reason := 'sub_active';
    else
      v_sub_reason := 'sub_period_ended';
    end if;
  else
    v_sub_reason := 'unhandled';
  end if;

  if v_sub_has_access then
    return query select v_sub_has_access, v_sub_tier, v_sub_reason;
    return;
  end if;

  select membership_until, grants_tier
    into v_membership_until, v_grants_tier
    from public.promo_redemptions
   where user_id = p_user_id
   limit 1;

  if v_grants_tier is true
     and v_membership_until is not null
     and v_membership_until > now() then
    return query select true, 'premium'::text, 'promo_active'::text;
    return;
  end if;

  if v_membership_until is not null
     and v_membership_until <= now()
     and v_plan is null then
    return query select false, 'free'::text, 'promo_expired'::text;
    return;
  end if;

  return query select v_sub_has_access, v_sub_tier, v_sub_reason;
end;
$$;


ALTER FUNCTION "public"."resolve_user_access"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."revoke_coowner_invite"("p_gym_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."revoke_coowner_invite"("p_gym_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_food_aliases"("p_term" "text", "p_min_sim" numeric DEFAULT 0.3, "p_limit" integer DEFAULT 5) RETURNS TABLE("alias" "text", "food_id" bigint, "portion_grams" numeric, "portion_unit" "text", "confidence" numeric, "similarity" numeric)
    LANGUAGE "sql" STABLE
    AS $$
  SELECT
    fa.alias,
    fa.food_id,
    fa.portion_grams,
    fa.portion_unit,
    fa.confidence,
    word_similarity(p_term, fa.alias)::numeric AS similarity
  FROM public.food_aliases fa
  WHERE p_term <% fa.alias
    AND word_similarity(p_term, fa.alias) >= p_min_sim
  ORDER BY similarity DESC
  LIMIT p_limit;
$$;


ALTER FUNCTION "public"."search_food_aliases"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_foods"("p_term" "text", "p_min_sim" numeric DEFAULT 0.3, "p_limit" integer DEFAULT 5) RETURNS TABLE("food_id" bigint, "similarity" numeric)
    LANGUAGE "sql" STABLE
    AS $$
  SELECT
    f.id AS food_id,
    word_similarity(p_term, f.search_name)::numeric AS similarity
  FROM public.foods f
  WHERE p_term <% f.search_name
    AND word_similarity(p_term, f.search_name) >= p_min_sim
  ORDER BY similarity DESC, f.source_rank ASC
  LIMIT p_limit;
$$;


ALTER FUNCTION "public"."search_foods"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_foods_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_foods_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_promo_consent"("p_share_meal_data" boolean, "p_share_name" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
  UPDATE public.promo_redemptions
  SET
    share_meal_data = p_share_meal_data,
    share_name = p_share_name,
    consent_granted_at = CASE WHEN p_share_meal_data = true THEN now() ELSE NULL END,
    consent_revoked_at = CASE WHEN p_share_meal_data = false THEN now() ELSE NULL END
  WHERE user_id = auth.uid();
END;
$$;


ALTER FUNCTION "public"."set_promo_consent"("p_share_meal_data" boolean, "p_share_name" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sweep_expired_subscriptions"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.subscriptions
     SET plan = CASE
                  WHEN plan IN ('discipline', 'premium') THEN 'free'
                  ELSE plan
                END,
         status                   = 'expired',
         razorpay_subscription_id = NULL,
         razorpay_plan_id         = NULL
         -- current_period_end intentionally retained (A5 invariant).
   WHERE access_type = 'subscription'
     AND source IN ('razorpay', 'manual')
     AND status IN ('active', 'cancelled')
     AND current_period_end IS NOT NULL
     AND current_period_end < now() - interval '1 day';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;


ALTER FUNCTION "public"."sweep_expired_subscriptions"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."promo_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "duration_days" integer DEFAULT 30 NOT NULL,
    "max_redemptions" integer,
    "current_redemptions" integer DEFAULT 0 NOT NULL,
    "active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "promo_codes_code_check" CHECK ((("length"(TRIM(BOTH FROM "code")) >= 4) AND ("length"(TRIM(BOTH FROM "code")) <= 40))),
    CONSTRAINT "promo_codes_current_redemptions_check" CHECK (("current_redemptions" >= 0)),
    CONSTRAINT "promo_codes_duration_days_check" CHECK ((("duration_days" >= 1) AND ("duration_days" <= 365))),
    CONSTRAINT "promo_codes_max_redemptions_check" CHECK ((("max_redemptions" IS NULL) OR ("max_redemptions" > 0)))
);


ALTER TABLE "public"."promo_codes" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."toggle_promo_code"("p_code_id" "uuid", "p_active" boolean) RETURNS "public"."promo_codes"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."toggle_promo_code"("p_code_id" "uuid", "p_active" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_goals_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_goals_updated_at"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gyms" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "owner_email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "owner_id" "uuid",
    "max_members" integer,
    "owner_share_meals" boolean DEFAULT true NOT NULL,
    "status" "text" DEFAULT 'pending_payment'::"text" NOT NULL,
    "join_code" "text",
    "paused_at" timestamp with time zone,
    "join_code_rotated_at" timestamp with time zone,
    CONSTRAINT "gyms_max_members_positive" CHECK (("max_members" > 0)),
    CONSTRAINT "gyms_name_check" CHECK ((("length"(TRIM(BOTH FROM "name")) >= 1) AND ("length"(TRIM(BOTH FROM "name")) <= 120))),
    CONSTRAINT "gyms_owner_email_check" CHECK ((POSITION(('@'::"text") IN ("owner_email")) > 1)),
    CONSTRAINT "gyms_status_check" CHECK (("status" = ANY (ARRAY['pending_payment'::"text", 'active'::"text", 'paused'::"text", 'closed'::"text"])))
);


ALTER TABLE "public"."gyms" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_gym_settings"("p_gym_id" "uuid", "p_name" "text", "p_max_members" integer) RETURNS "public"."gyms"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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


ALTER FUNCTION "public"."update_gym_settings"("p_gym_id" "uuid", "p_name" "text", "p_max_members" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at_column"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."update_updated_at_column"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."user_has_paid_tier"("p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."user_has_paid_tier"("p_user_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_usage" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "usage_count" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "check_usage_count_positive" CHECK (("usage_count" >= 0))
);


ALTER TABLE "public"."api_usage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_usage_refunds" (
    "request_id" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "date" "date" NOT NULL,
    "refunded_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."api_usage_refunds" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."barcode_cache" (
    "barcode" "text" NOT NULL,
    "product_name" "text",
    "brand" "text",
    "image_url" "text",
    "nutrition_per_100g" "jsonb" NOT NULL,
    "serving_size" numeric,
    "serving_size_unit" "text",
    "detected_default_unit" "text",
    "unit_weights" "jsonb",
    "source" "text" NOT NULL,
    "fetched_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "barcode_cache_source_check" CHECK (("source" = ANY (ARRAY['openfoodfacts'::"text", 'edamam'::"text", 'fatsecret'::"text", 'nutritionix'::"text", 'manual'::"text"])))
);


ALTER TABLE "public"."barcode_cache" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chat_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "date" "date" NOT NULL,
    "role" "text" NOT NULL,
    "text" "text" NOT NULL,
    "data" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "chat_messages_role_check" CHECK (("role" = ANY (ARRAY['user'::"text", 'ai'::"text"])))
);


ALTER TABLE "public"."chat_messages" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."daily_metrics" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "date" "date" NOT NULL,
    "target_calories" numeric(10,2) NOT NULL,
    "actual_calories" numeric(10,2) NOT NULL,
    "target_protein" numeric(10,2) NOT NULL,
    "actual_protein" numeric(10,2) NOT NULL,
    "score" integer NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "goal_type" "text" DEFAULT 'cut'::"text" NOT NULL,
    CONSTRAINT "daily_metrics_actual_calories_check" CHECK (("actual_calories" >= (0)::numeric)),
    CONSTRAINT "daily_metrics_actual_protein_check" CHECK (("actual_protein" >= (0)::numeric)),
    CONSTRAINT "daily_metrics_goal_type_check" CHECK ((("goal_type" IS NULL) OR ("goal_type" = ANY (ARRAY['cut'::"text", 'recomp'::"text", 'bulk'::"text"])))),
    CONSTRAINT "daily_metrics_target_calories_check" CHECK (("target_calories" > (0)::numeric)),
    CONSTRAINT "daily_metrics_target_protein_check" CHECK (("target_protein" > (0)::numeric))
);


ALTER TABLE "public"."daily_metrics" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."deletion_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cancelled_at" timestamp with time zone,
    "executed_at" timestamp with time zone
);


ALTER TABLE "public"."deletion_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."food_aliases" (
    "id" bigint NOT NULL,
    "alias" "text" NOT NULL,
    "food_id" bigint NOT NULL,
    "portion_grams" numeric(7,2),
    "portion_unit" "text",
    "source" "text" DEFAULT 'seed'::"text" NOT NULL,
    "confidence" numeric(3,2) DEFAULT 1.0 NOT NULL,
    "uses" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "food_aliases_alias_normalized" CHECK (("alias" !~ '\m(bowls|katoris|katori|glasses|cups|pieces|slices|scoops|grams|gms)\M'::"text"))
);


ALTER TABLE "public"."food_aliases" OWNER TO "postgres";


ALTER TABLE "public"."food_aliases" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."food_aliases_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."food_ambiguous_candidates" (
    "term" "text" NOT NULL,
    "food_id" bigint NOT NULL,
    "rank" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."food_ambiguous_candidates" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."food_ambiguous_terms" (
    "term" "text" NOT NULL,
    "notes" "text"
);


ALTER TABLE "public"."food_ambiguous_terms" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."food_categories" (
    "slug" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "sort_order" integer DEFAULT 100 NOT NULL,
    "default_state" "text",
    "default_quantity_value" numeric,
    "default_quantity_unit" "text",
    "default_variant_slug" "text",
    "never_show_state" boolean DEFAULT false NOT NULL,
    "assumption_template" "text"
);


ALTER TABLE "public"."food_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."food_portions" (
    "id" bigint NOT NULL,
    "food_id" integer NOT NULL,
    "unit" "text" NOT NULL,
    "grams" numeric(7,2) NOT NULL,
    "confidence" numeric(3,2) DEFAULT 1.0 NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "source" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "piece_grams_min" numeric(7,2),
    "piece_grams_max" numeric(7,2),
    CONSTRAINT "food_portions_confidence_check" CHECK ((("confidence" >= (0)::numeric) AND ("confidence" <= (1)::numeric))),
    CONSTRAINT "food_portions_grams_check" CHECK (("grams" > (0)::numeric))
);


ALTER TABLE "public"."food_portions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."food_portions"."piece_grams_min" IS 'Minimum plausible per-piece weight. Resolver flags ambiguity when derived
   per-piece weight (grams / quantity) falls below this.';



COMMENT ON COLUMN "public"."food_portions"."piece_grams_max" IS 'Maximum plausible per-piece weight. Resolver flags ambiguity when derived
   per-piece weight (grams / quantity) exceeds this.';



CREATE SEQUENCE IF NOT EXISTS "public"."food_portions_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."food_portions_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."food_portions_id_seq" OWNED BY "public"."food_portions"."id";



CREATE TABLE IF NOT EXISTS "public"."food_variants" (
    "id" bigint NOT NULL,
    "base_food_id" bigint NOT NULL,
    "variant_slug" "text" NOT NULL,
    "display_label" "text" NOT NULL,
    "portion_grams" numeric(7,2) NOT NULL,
    "kcal_delta" numeric(8,2) DEFAULT 0 NOT NULL,
    "protein_delta" numeric(6,2) DEFAULT 0 NOT NULL,
    "fat_delta" numeric(6,2) DEFAULT 0 NOT NULL,
    "carbs_delta" numeric(6,2) DEFAULT 0 NOT NULL,
    "fiber_delta" numeric(6,2) DEFAULT 0 NOT NULL,
    "oil_grams" numeric(5,2),
    "assumption_text" "text",
    "is_default" boolean DEFAULT false NOT NULL,
    "source" "text",
    "review_status" "text" DEFAULT 'provisional'::"text" NOT NULL,
    "review_reason" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "food_variants_portion_grams_check" CHECK (("portion_grams" > (0)::numeric)),
    CONSTRAINT "food_variants_review_status_check" CHECK (("review_status" = ANY (ARRAY['verified'::"text", 'provisional'::"text", 'rejected'::"text"]))),
    CONSTRAINT "food_variants_variant_slug_check" CHECK (("variant_slug" = ANY (ARRAY['with_oil'::"text", 'no_oil'::"text", 'air_fried'::"text", 'with_ghee'::"text", 'with_tadka'::"text", 'plain'::"text", 'with_sugar'::"text", 'without_sugar'::"text", 'roasted'::"text", 'boiled'::"text", 'raw'::"text"])))
);


ALTER TABLE "public"."food_variants" OWNER TO "postgres";


COMMENT ON TABLE "public"."food_variants" IS 'Per-food variant deltas (oil vs no-oil, ghee vs plain, sugar vs none).
   Assumption_text is the user-facing "Assumed: ..." string.
   Macros for a log = base_per100g * (grams/100) + (delta * grams / portion_grams).';



CREATE SEQUENCE IF NOT EXISTS "public"."food_variants_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."food_variants_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."food_variants_id_seq" OWNED BY "public"."food_variants"."id";



CREATE TABLE IF NOT EXISTS "public"."foods" (
    "id" bigint NOT NULL,
    "source" "text" NOT NULL,
    "source_id" "text" NOT NULL,
    "source_rank" integer NOT NULL,
    "canonical_name" "text" NOT NULL,
    "display_name" "text" NOT NULL,
    "search_name" "text" NOT NULL,
    "category" "text",
    "kcal_per_100g" numeric(8,2) NOT NULL,
    "protein_per_100g" numeric(6,2) NOT NULL,
    "fat_per_100g" numeric(6,2) NOT NULL,
    "carbs_per_100g" numeric(6,2) NOT NULL,
    "fiber_per_100g" numeric(6,2) DEFAULT 0 NOT NULL,
    "default_portion_grams" numeric(7,2),
    "default_portion_label" "text",
    "is_ambiguous" boolean DEFAULT false NOT NULL,
    "compound_of" bigint[],
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "provenance" "text",
    "review_status" "text" DEFAULT 'provisional'::"text" NOT NULL,
    "oil_included" boolean DEFAULT false NOT NULL,
    "oil_per_100g" numeric(6,2),
    "preparation_state" "text" DEFAULT 'unknown'::"text",
    "raw_cooked_pair_id" integer,
    CONSTRAINT "foods_default_portion_label_normalized" CHECK ((("default_portion_label" IS NULL) OR ("default_portion_label" !~ '\m(bowls|katoris|katori|glasses|cups|pieces|slices|scoops|grams|gms)\M'::"text"))),
    CONSTRAINT "foods_preparation_state_check" CHECK (("preparation_state" = ANY (ARRAY['raw'::"text", 'cooked'::"text", 'boiled'::"text", 'steamed'::"text", 'fried'::"text", 'roasted'::"text", 'unknown'::"text"]))),
    CONSTRAINT "foods_provenance_check" CHECK ((("provenance" IS NULL) OR ("provenance" = ANY (ARRAY['lab_measured'::"text", 'recipe_calculated'::"text", 'published_reference'::"text", 'undocumented'::"text"])))),
    CONSTRAINT "foods_review_status_check" CHECK (("review_status" = ANY (ARRAY['verified'::"text", 'provisional'::"text", 'rejected'::"text"])))
);


ALTER TABLE "public"."foods" OWNER TO "postgres";


COMMENT ON TABLE "public"."foods" IS 'Master food catalog. Curated Indian dishes (source_rank 0) and IFCT
   (source_rank 1) are preferred over USDA. Never user-writable.';



COMMENT ON COLUMN "public"."foods"."provenance" IS 'How the nutrition values were obtained. NULL = unknown (treat as undocumented).';



COMMENT ON COLUMN "public"."foods"."review_status" IS 'verified = manually reviewed against a source. provisional = imported or
   estimated and not yet reviewed. rejected = known bad, do not serve.';



COMMENT ON COLUMN "public"."foods"."oil_included" IS 'TRUE when the per-100g kcal/fat values already include cooking oil. The
   resolver will skip a separately-logged oil item when this is TRUE.';



COMMENT ON COLUMN "public"."foods"."oil_per_100g" IS 'Estimated oil mass (g) per 100 g of cooked dish. NULL = unknown.';



ALTER TABLE "public"."foods" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."foods_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."goals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "current_bf" numeric NOT NULL,
    "target_bf" numeric NOT NULL,
    "strategy" "text" NOT NULL,
    "target_date" "date",
    "deficit_kcal" integer DEFAULT 400 NOT NULL,
    "target_weight" numeric,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "goal_type" "text" NOT NULL,
    "cut_pace" integer DEFAULT 22,
    "gain_pace" integer DEFAULT 8,
    CONSTRAINT "goals_current_bf_check" CHECK (("current_bf" > (0)::numeric)),
    CONSTRAINT "goals_cut_pace_check" CHECK ((("cut_pace" = ANY (ARRAY[22, 16, 10, 6])) OR ("cut_pace" IS NULL))),
    CONSTRAINT "goals_gain_pace_check" CHECK ((("gain_pace" IS NULL) OR ("gain_pace" = ANY (ARRAY[8, 10, 12])))),
    CONSTRAINT "goals_goal_type_check" CHECK ((("goal_type" IS NULL) OR ("goal_type" = ANY (ARRAY['cut'::"text", 'recomp'::"text", 'bulk'::"text"])))),
    CONSTRAINT "goals_target_bf_check" CHECK (("target_bf" > (0)::numeric))
);


ALTER TABLE "public"."goals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_billing" (
    "gym_id" "uuid" NOT NULL,
    "razorpay_subscription_id" "text",
    "razorpay_plan_id" "text",
    "status" "text" NOT NULL,
    "current_period_end" timestamp with time zone,
    "cancel_at_cycle_end" boolean DEFAULT false NOT NULL,
    "last_payment_status" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_event_id" "text",
    CONSTRAINT "gym_billing_status_check" CHECK (("status" = ANY (ARRAY['created'::"text", 'authenticated'::"text", 'active'::"text", 'pending'::"text", 'halted'::"text", 'expired'::"text", 'completed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."gym_billing" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_co_owners" (
    "gym_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "invited_by" "uuid" NOT NULL,
    "share_meals" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."gym_co_owners" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_consent_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "actor_user_id" "uuid",
    "share_name" boolean NOT NULL,
    "share_meals" boolean NOT NULL,
    "share_reports" boolean NOT NULL,
    "share_body_stats" boolean NOT NULL,
    "source" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "gym_consent_events_source_check" CHECK (("source" = ANY (ARRAY['request'::"text", 'approval'::"text", 'member_update'::"text", 'legacy_backfill'::"text"])))
);


ALTER TABLE "public"."gym_consent_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_coowner_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "code_hash" "text" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "redeemed_by" "uuid",
    "redeemed_at" timestamp with time zone,
    "revoked_at" timestamp with time zone
);


ALTER TABLE "public"."gym_coowner_invites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_join_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "decided_at" timestamp with time zone,
    "decided_by" "uuid",
    "share_name" boolean NOT NULL,
    "share_meals" boolean DEFAULT false NOT NULL,
    "share_reports" boolean DEFAULT false NOT NULL,
    "share_body_stats" boolean DEFAULT false NOT NULL,
    CONSTRAINT "gym_join_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'rejected'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."gym_join_requests" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_member_access_log" (
    "id" bigint NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "owner_id" "uuid" NOT NULL,
    "member_user_id" "uuid" NOT NULL,
    "resource_kind" "text" NOT NULL,
    "row_count" integer NOT NULL,
    "accessed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "gym_member_access_log_resource_kind_check" CHECK (("resource_kind" = ANY (ARRAY['meal_logs'::"text", 'weekly_reports'::"text", 'member_viewed'::"text"]))),
    CONSTRAINT "gym_member_access_log_row_count_check" CHECK (("row_count" >= 0))
);


ALTER TABLE "public"."gym_member_access_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."gym_member_access_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."gym_member_access_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."gym_member_access_log_id_seq" OWNED BY "public"."gym_member_access_log"."id";



CREATE TABLE IF NOT EXISTS "public"."gym_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "left_at" timestamp with time zone,
    "removed_by" "uuid",
    "share_name" boolean DEFAULT false NOT NULL,
    "share_meals" boolean DEFAULT false NOT NULL,
    "share_reports" boolean DEFAULT false NOT NULL,
    "share_body_stats" boolean DEFAULT false NOT NULL,
    "consent_updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "legacy" boolean DEFAULT false NOT NULL,
    "legacy_membership_until" timestamp with time zone,
    CONSTRAINT "gym_members_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'left'::"text", 'removed'::"text"])))
);


ALTER TABLE "public"."gym_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."gym_owners" (
    "gym_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "text" DEFAULT 'co_owner'::"text" NOT NULL,
    "added_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "gym_owners_role_check" CHECK (("role" = ANY (ARRAY['creator'::"text", 'co_owner'::"text"])))
);


ALTER TABLE "public"."gym_owners" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."meal_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "meal_text" "text" NOT NULL,
    "calories" numeric(10,2) NOT NULL,
    "protein" numeric(10,2) NOT NULL,
    "fat" numeric(10,2) NOT NULL,
    "carbs" numeric(10,2) NOT NULL,
    "meal_time" timestamp with time zone NOT NULL,
    "tip" "text",
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "meal_slot" "text",
    "fiber" numeric(10,2) DEFAULT 0,
    "client_token" "text",
    "meal_source" "text" DEFAULT 'legacy'::"text" NOT NULL,
    CONSTRAINT "meal_logs_calories_check" CHECK (("calories" >= (0)::numeric)),
    CONSTRAINT "meal_logs_carbs_check" CHECK (("carbs" >= (0)::numeric)),
    CONSTRAINT "meal_logs_fat_check" CHECK (("fat" >= (0)::numeric)),
    CONSTRAINT "meal_logs_fiber_check" CHECK (("fiber" >= (0)::numeric)),
    CONSTRAINT "meal_logs_meal_source_check" CHECK ((("meal_source" IS NULL) OR ("meal_source" = ANY (ARRAY['legacy'::"text", 'manual'::"text", 'kb'::"text", 'memory_cache'::"text", 'db_cache'::"text", 'ai'::"text", 'barcode'::"text"])))),
    CONSTRAINT "meal_logs_protein_check" CHECK (("protein" >= (0)::numeric))
);


ALTER TABLE "public"."meal_logs" OWNER TO "postgres";


COMMENT ON COLUMN "public"."meal_logs"."calories" IS 'Total calories (supports decimal precision)';



COMMENT ON COLUMN "public"."meal_logs"."protein" IS 'Total protein in grams (supports decimal precision)';



COMMENT ON COLUMN "public"."meal_logs"."fat" IS 'Total fat in grams (supports decimal precision)';



COMMENT ON COLUMN "public"."meal_logs"."carbs" IS 'Total carbohydrates in grams (supports decimal precision)';



COMMENT ON COLUMN "public"."meal_logs"."fiber" IS 'Total fiber in grams (supports decimal precision)';



COMMENT ON COLUMN "public"."meal_logs"."meal_source" IS 'How the meal was logged. legacy = pre-migration; manual = form entry; kb/memory_cache/db_cache = no AI credits; ai = AI parse, credits used.';



CREATE TABLE IF NOT EXISTS "public"."meal_parse_cache" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "normalized_text" "text" NOT NULL,
    "meal_type" "text" NOT NULL,
    "result" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."meal_parse_cache" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."meal_resolution_log" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "normalized_text" "text" NOT NULL,
    "result" "jsonb" NOT NULL,
    "layers_used" "text"[] NOT NULL,
    "ai_fallback" boolean NOT NULL,
    "overall_confidence" numeric(3,2),
    "resolution_ms" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."meal_resolution_log" OWNER TO "postgres";


ALTER TABLE "public"."meal_resolution_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."meal_resolution_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."popular_meal_cache" (
    "id" bigint NOT NULL,
    "normalized_text" "text" NOT NULL,
    "items" "jsonb" NOT NULL,
    "total_kcal" numeric(8,2) NOT NULL,
    "total_protein" numeric(7,2) NOT NULL,
    "total_fat" numeric(7,2) NOT NULL,
    "total_carbs" numeric(7,2) NOT NULL,
    "distinct_users" integer NOT NULL,
    "total_uses" integer NOT NULL,
    "last_computed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "popular_meal_cache_min_users" CHECK (("distinct_users" >= 10)),
    CONSTRAINT "popular_meal_cache_users_le_uses" CHECK (("total_uses" >= "distinct_users"))
);


ALTER TABLE "public"."popular_meal_cache" OWNER TO "postgres";


COMMENT ON TABLE "public"."popular_meal_cache" IS 'Cross-user aggregate cache. Structurally PII-free (no user_id column).
   Entries require >= 10 distinct users; enforced by CHECK constraint.
   Written only by the service-role promotion job.';



ALTER TABLE "public"."popular_meal_cache" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."popular_meal_cache_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "name" "text" NOT NULL,
    "age" integer NOT NULL,
    "gender" "text" NOT NULL,
    "height" numeric NOT NULL,
    "weight" numeric NOT NULL,
    "waist" numeric,
    "neck" numeric,
    "hip" numeric,
    "activity_level" "text" NOT NULL,
    "maintenance_kcal" integer NOT NULL,
    "protein_target" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "onboarding_completed" boolean DEFAULT false NOT NULL,
    "carbs_target" numeric,
    "fat_target" numeric,
    "dietary_preference" "text",
    "target_kcal" integer,
    "daily_ai_limit" integer DEFAULT 5 NOT NULL,
    CONSTRAINT "profiles_age_check" CHECK (("age" > 0)),
    CONSTRAINT "profiles_daily_ai_limit_check" CHECK ((("daily_ai_limit" >= 1) AND ("daily_ai_limit" <= 200))),
    CONSTRAINT "profiles_dietary_preference_check" CHECK ((("dietary_preference" IS NULL) OR ("dietary_preference" = ANY (ARRAY['veg'::"text", 'egg'::"text", 'nonveg'::"text"])))),
    CONSTRAINT "profiles_height_check" CHECK (("height" > (0)::numeric)),
    CONSTRAINT "profiles_maintenance_kcal_check" CHECK (("maintenance_kcal" > 0)),
    CONSTRAINT "profiles_protein_target_check" CHECK (("protein_target" > 0)),
    CONSTRAINT "profiles_target_kcal_check" CHECK ((("target_kcal" IS NULL) OR (("target_kcal" >= 500) AND ("target_kcal" <= 10000)))),
    CONSTRAINT "profiles_weight_check" CHECK (("weight" > (0)::numeric))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."promo_redemption_history" (
    "id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "promo_code_id" "uuid" NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "redeemed_at" timestamp with time zone NOT NULL,
    "premium_until" timestamp with time zone NOT NULL,
    "membership_until" timestamp with time zone NOT NULL,
    "grants_tier" boolean NOT NULL,
    "share_meal_data" boolean NOT NULL,
    "share_name" boolean,
    "consent_granted_at" timestamp with time zone,
    "consent_revoked_at" timestamp with time zone,
    "archived_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "archived_reason" "text" NOT NULL,
    "base_entitlement_end" timestamp with time zone NOT NULL,
    "stacked_days" integer NOT NULL,
    "stacked_on_source" "text" NOT NULL,
    CONSTRAINT "promo_redemption_history_archived_reason_check" CHECK (("archived_reason" = ANY (ARRAY['replaced_on_redeem'::"text", 'mirror_on_redeem'::"text"])))
);


ALTER TABLE "public"."promo_redemption_history" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."promo_redemptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "promo_code_id" "uuid" NOT NULL,
    "gym_id" "uuid" NOT NULL,
    "redeemed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "premium_until" timestamp with time zone NOT NULL,
    "share_meal_data" boolean DEFAULT false NOT NULL,
    "consent_granted_at" timestamp with time zone,
    "consent_revoked_at" timestamp with time zone,
    "share_name" boolean DEFAULT false NOT NULL,
    "membership_until" timestamp with time zone NOT NULL,
    "grants_tier" boolean DEFAULT false NOT NULL,
    "base_entitlement_end" timestamp with time zone NOT NULL,
    "stacked_days" integer NOT NULL,
    "stacked_on_source" "text" NOT NULL,
    CONSTRAINT "promo_redemptions_premium_after_redeem" CHECK (("premium_until" > "redeemed_at")),
    CONSTRAINT "promo_redemptions_stacked_on_source_check" CHECK (("stacked_on_source" = ANY (ARRAY['paid'::"text", 'promo'::"text", 'none'::"text"])))
);


ALTER TABLE "public"."promo_redemptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rate_limits" (
    "id" bigint NOT NULL,
    "identifier" "text" NOT NULL,
    "endpoint" "text" NOT NULL,
    "request_count" integer DEFAULT 1 NOT NULL,
    "window_start" timestamp with time zone DEFAULT "date_trunc"('minute'::"text", "now"()) NOT NULL
);


ALTER TABLE "public"."rate_limits" OWNER TO "postgres";


ALTER TABLE "public"."rate_limits" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."rate_limits_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."razorpay_webhook_events" (
    "event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "processed_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."razorpay_webhook_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."revenuecat_webhook_events" (
    "event_id" "text" NOT NULL,
    "event_type" "text" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "processed_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."revenuecat_webhook_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_awards" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "award_id" "text" NOT NULL,
    "unlocked_at" timestamp with time zone DEFAULT "now"(),
    "acknowledged_at" timestamp with time zone
);


ALTER TABLE "public"."user_awards" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_meal_memory" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "normalized_text" "text" NOT NULL,
    "items" "jsonb" NOT NULL,
    "total_kcal" numeric(8,2) NOT NULL,
    "total_protein" numeric(7,2) NOT NULL,
    "total_fat" numeric(7,2) NOT NULL,
    "total_carbs" numeric(7,2) NOT NULL,
    "uses" integer DEFAULT 1 NOT NULL,
    "last_used_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_meal_memory" OWNER TO "postgres";


COMMENT ON TABLE "public"."user_meal_memory" IS 'Per-user personal cache of resolved parses. NEVER authoritative. The
   resolver validates the cached food_id + per-100g snapshot against the
   current `foods` row and discards the cache entry if they disagree.';



ALTER TABLE "public"."user_meal_memory" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."user_meal_memory_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."user_streaks" (
    "user_id" "uuid" NOT NULL,
    "current_streak" integer DEFAULT 0 NOT NULL,
    "highest_streak" integer DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."user_streaks" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."weekly_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "week_start" "date" NOT NULL,
    "week_end" "date" NOT NULL,
    "status" "text" DEFAULT 'live'::"text" NOT NULL,
    "days_with_meals" integer DEFAULT 0 NOT NULL,
    "days_with_weight" integer DEFAULT 0 NOT NULL,
    "total_calories" numeric DEFAULT 0 NOT NULL,
    "avg_calories" numeric DEFAULT 0 NOT NULL,
    "target_calories" numeric DEFAULT 0 NOT NULL,
    "total_protein_g" numeric DEFAULT 0 NOT NULL,
    "avg_protein_g" numeric DEFAULT 0 NOT NULL,
    "target_protein_g" numeric DEFAULT 0 NOT NULL,
    "total_carbs_g" numeric DEFAULT 0 NOT NULL,
    "avg_carbs_g" numeric DEFAULT 0 NOT NULL,
    "target_carbs_g" numeric DEFAULT 0 NOT NULL,
    "total_fat_g" numeric DEFAULT 0 NOT NULL,
    "avg_fat_g" numeric DEFAULT 0 NOT NULL,
    "target_fat_g" numeric DEFAULT 0 NOT NULL,
    "weekly_score" integer DEFAULT 0 NOT NULL,
    "confidence" "text" DEFAULT 'empty'::"text" NOT NULL,
    "day_summaries" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "computed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "finalized_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "weekly_reports_confidence_check" CHECK (("confidence" = ANY (ARRAY['empty'::"text", 'insufficient'::"text", 'low'::"text", 'medium'::"text", 'high'::"text"]))),
    CONSTRAINT "weekly_reports_status_check" CHECK (("status" = ANY (ARRAY['live'::"text", 'final'::"text"])))
);


ALTER TABLE "public"."weekly_reports" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."weight_logs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "weight" numeric NOT NULL,
    "body_fat" numeric,
    "date" "date" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "weight_logs_weight_check" CHECK (("weight" > (0)::numeric))
);


ALTER TABLE "public"."weight_logs" OWNER TO "postgres";


ALTER TABLE ONLY "public"."food_portions" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."food_portions_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."food_variants" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."food_variants_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."gym_member_access_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."gym_member_access_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."api_usage"
    ADD CONSTRAINT "api_usage_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."api_usage_refunds"
    ADD CONSTRAINT "api_usage_refunds_pkey" PRIMARY KEY ("request_id");



ALTER TABLE ONLY "public"."api_usage"
    ADD CONSTRAINT "api_usage_user_id_endpoint_date_key" UNIQUE ("user_id", "endpoint", "date");



ALTER TABLE ONLY "public"."barcode_cache"
    ADD CONSTRAINT "barcode_cache_pkey" PRIMARY KEY ("barcode");



ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."daily_metrics"
    ADD CONSTRAINT "daily_metrics_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."daily_metrics"
    ADD CONSTRAINT "daily_metrics_user_id_date_key" UNIQUE ("user_id", "date");



ALTER TABLE ONLY "public"."deletion_requests"
    ADD CONSTRAINT "deletion_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."deletion_requests"
    ADD CONSTRAINT "deletion_requests_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."food_aliases"
    ADD CONSTRAINT "food_aliases_alias_food_id_key" UNIQUE ("alias", "food_id");



ALTER TABLE ONLY "public"."food_aliases"
    ADD CONSTRAINT "food_aliases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."food_ambiguous_candidates"
    ADD CONSTRAINT "food_ambiguous_candidates_pkey" PRIMARY KEY ("term", "food_id");



ALTER TABLE ONLY "public"."food_ambiguous_terms"
    ADD CONSTRAINT "food_ambiguous_terms_pkey" PRIMARY KEY ("term");



ALTER TABLE ONLY "public"."food_categories"
    ADD CONSTRAINT "food_categories_pkey" PRIMARY KEY ("slug");



ALTER TABLE ONLY "public"."food_portions"
    ADD CONSTRAINT "food_portions_food_id_unit_key" UNIQUE ("food_id", "unit");



ALTER TABLE ONLY "public"."food_portions"
    ADD CONSTRAINT "food_portions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."food_variants"
    ADD CONSTRAINT "food_variants_base_food_id_variant_slug_key" UNIQUE ("base_food_id", "variant_slug");



ALTER TABLE ONLY "public"."food_variants"
    ADD CONSTRAINT "food_variants_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."foods"
    ADD CONSTRAINT "foods_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."foods"
    ADD CONSTRAINT "foods_source_source_id_key" UNIQUE ("source", "source_id");



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."gym_billing"
    ADD CONSTRAINT "gym_billing_pkey" PRIMARY KEY ("gym_id");



ALTER TABLE ONLY "public"."gym_co_owners"
    ADD CONSTRAINT "gym_co_owners_pkey" PRIMARY KEY ("gym_id");



ALTER TABLE ONLY "public"."gym_co_owners"
    ADD CONSTRAINT "gym_co_owners_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."gym_consent_events"
    ADD CONSTRAINT "gym_consent_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gym_coowner_invites"
    ADD CONSTRAINT "gym_coowner_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gym_join_requests"
    ADD CONSTRAINT "gym_join_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gym_member_access_log"
    ADD CONSTRAINT "gym_member_access_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gym_members"
    ADD CONSTRAINT "gym_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."gym_owners"
    ADD CONSTRAINT "gym_owners_pkey" PRIMARY KEY ("gym_id", "user_id");



ALTER TABLE ONLY "public"."gyms"
    ADD CONSTRAINT "gyms_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."meal_logs"
    ADD CONSTRAINT "meal_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."meal_parse_cache"
    ADD CONSTRAINT "meal_parse_cache_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."meal_resolution_log"
    ADD CONSTRAINT "meal_resolution_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."popular_meal_cache"
    ADD CONSTRAINT "popular_meal_cache_normalized_text_key" UNIQUE ("normalized_text");



ALTER TABLE ONLY "public"."popular_meal_cache"
    ADD CONSTRAINT "popular_meal_cache_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."promo_codes"
    ADD CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."promo_redemption_history"
    ADD CONSTRAINT "promo_redemption_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."promo_redemptions"
    ADD CONSTRAINT "promo_redemptions_one_per_user" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."promo_redemptions"
    ADD CONSTRAINT "promo_redemptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rate_limits"
    ADD CONSTRAINT "rate_limits_identifier_endpoint_window_start_key" UNIQUE ("identifier", "endpoint", "window_start");



ALTER TABLE ONLY "public"."rate_limits"
    ADD CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."razorpay_webhook_events"
    ADD CONSTRAINT "razorpay_webhook_events_pkey" PRIMARY KEY ("event_id");



ALTER TABLE ONLY "public"."revenuecat_webhook_events"
    ADD CONSTRAINT "revenuecat_webhook_events_pkey" PRIMARY KEY ("event_id");



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."user_awards"
    ADD CONSTRAINT "user_awards_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_awards"
    ADD CONSTRAINT "user_awards_user_id_award_id_key" UNIQUE ("user_id", "award_id");



ALTER TABLE ONLY "public"."user_meal_memory"
    ADD CONSTRAINT "user_meal_memory_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_meal_memory"
    ADD CONSTRAINT "user_meal_memory_user_id_normalized_text_key" UNIQUE ("user_id", "normalized_text");



ALTER TABLE ONLY "public"."user_streaks"
    ADD CONSTRAINT "user_streaks_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."weekly_reports"
    ADD CONSTRAINT "weekly_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."weekly_reports"
    ADD CONSTRAINT "weekly_reports_user_id_week_start_key" UNIQUE ("user_id", "week_start");



ALTER TABLE ONLY "public"."weight_logs"
    ADD CONSTRAINT "weight_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."weight_logs"
    ADD CONSTRAINT "weight_logs_user_id_date_key" UNIQUE ("user_id", "date");



CREATE INDEX "chat_messages_user_date_created_idx" ON "public"."chat_messages" USING "btree" ("user_id", "date", "created_at");



CREATE INDEX "deletion_requests_due_idx" ON "public"."deletion_requests" USING "btree" ("requested_at") WHERE (("cancelled_at" IS NULL) AND ("executed_at" IS NULL));



CREATE INDEX "food_aliases_alias_idx" ON "public"."food_aliases" USING "btree" ("alias");



CREATE INDEX "food_aliases_food_id_idx" ON "public"."food_aliases" USING "btree" ("food_id");



CREATE INDEX "food_aliases_trgm_idx" ON "public"."food_aliases" USING "gin" ("alias" "public"."gin_trgm_ops");



CREATE INDEX "food_ambiguous_candidates_term_idx" ON "public"."food_ambiguous_candidates" USING "btree" ("term", "rank");



CREATE INDEX "foods_canonical_name_idx" ON "public"."foods" USING "btree" ("canonical_name");



CREATE INDEX "foods_category_idx" ON "public"."foods" USING "btree" ("category");



CREATE INDEX "foods_search_name_trgm_idx" ON "public"."foods" USING "gin" ("search_name" "public"."gin_trgm_ops");



CREATE INDEX "foods_source_rank_idx" ON "public"."foods" USING "btree" ("source_rank");



CREATE INDEX "gym_billing_period_end_idx" ON "public"."gym_billing" USING "btree" ("current_period_end");



CREATE UNIQUE INDEX "gym_billing_razorpay_subscription_key" ON "public"."gym_billing" USING "btree" ("razorpay_subscription_id") WHERE ("razorpay_subscription_id" IS NOT NULL);



CREATE INDEX "gym_consent_events_member_created_idx" ON "public"."gym_consent_events" USING "btree" ("user_id", "created_at" DESC);



CREATE UNIQUE INDEX "gym_coowner_invites_one_active" ON "public"."gym_coowner_invites" USING "btree" ("gym_id") WHERE (("redeemed_at" IS NULL) AND ("revoked_at" IS NULL));



CREATE INDEX "gym_join_requests_gym_pending_idx" ON "public"."gym_join_requests" USING "btree" ("gym_id", "requested_at") WHERE ("status" = 'pending'::"text");



CREATE UNIQUE INDEX "gym_join_requests_one_pending_per_user" ON "public"."gym_join_requests" USING "btree" ("user_id") WHERE ("status" = 'pending'::"text");



CREATE INDEX "gym_member_access_log_gym_idx" ON "public"."gym_member_access_log" USING "btree" ("gym_id", "accessed_at" DESC);



CREATE INDEX "gym_member_access_log_member_idx" ON "public"."gym_member_access_log" USING "btree" ("member_user_id", "accessed_at" DESC);



CREATE INDEX "gym_member_access_log_owner_idx" ON "public"."gym_member_access_log" USING "btree" ("owner_id", "accessed_at" DESC);



CREATE INDEX "gym_members_gym_status_idx" ON "public"."gym_members" USING "btree" ("gym_id", "status", "joined_at" DESC);



CREATE UNIQUE INDEX "gym_members_one_active_membership_per_user" ON "public"."gym_members" USING "btree" ("user_id") WHERE ("status" = 'active'::"text");



CREATE UNIQUE INDEX "gym_members_one_active_user_per_gym" ON "public"."gym_members" USING "btree" ("gym_id", "user_id") WHERE ("status" = 'active'::"text");



CREATE UNIQUE INDEX "gym_owners_one_creator_per_gym" ON "public"."gym_owners" USING "btree" ("gym_id") WHERE ("role" = 'creator'::"text");



CREATE INDEX "gym_owners_user_idx" ON "public"."gym_owners" USING "btree" ("user_id");



CREATE UNIQUE INDEX "gyms_join_code_key" ON "public"."gyms" USING "btree" ("join_code") WHERE ("join_code" IS NOT NULL);



CREATE INDEX "gyms_owner_email_idx" ON "public"."gyms" USING "btree" ("lower"("owner_email"));



CREATE INDEX "gyms_owner_id_idx" ON "public"."gyms" USING "btree" ("owner_id");



CREATE UNIQUE INDEX "gyms_owner_name_live_key" ON "public"."gyms" USING "btree" ("owner_id", "lower"("btrim"("name"))) WHERE (("owner_id" IS NOT NULL) AND ("status" <> 'closed'::"text"));



CREATE INDEX "idx_barcode_cache_fetched_at" ON "public"."barcode_cache" USING "btree" ("fetched_at");



CREATE INDEX "idx_food_portions_food_id" ON "public"."food_portions" USING "btree" ("food_id");



CREATE INDEX "idx_food_portions_unit" ON "public"."food_portions" USING "btree" ("unit");



CREATE INDEX "idx_food_variants_base" ON "public"."food_variants" USING "btree" ("base_food_id");



CREATE INDEX "idx_food_variants_default" ON "public"."food_variants" USING "btree" ("base_food_id") WHERE ("is_default" = true);



CREATE INDEX "idx_foods_category" ON "public"."foods" USING "btree" ("category");



CREATE INDEX "idx_foods_preparation_state" ON "public"."foods" USING "btree" ("preparation_state");



CREATE INDEX "idx_meal_parse_cache_lookup" ON "public"."meal_parse_cache" USING "btree" ("normalized_text", "meal_type");



CREATE INDEX "idx_rate_limits_lookup" ON "public"."rate_limits" USING "btree" ("identifier", "endpoint", "window_start");



CREATE INDEX "idx_user_awards_unacknowledged" ON "public"."user_awards" USING "btree" ("user_id") WHERE ("acknowledged_at" IS NULL);



CREATE UNIQUE INDEX "meal_logs_user_client_token_key" ON "public"."meal_logs" USING "btree" ("user_id", "client_token");



CREATE INDEX "meal_resolution_log_created_idx" ON "public"."meal_resolution_log" USING "btree" ("created_at" DESC);



CREATE INDEX "meal_resolution_log_user_created_idx" ON "public"."meal_resolution_log" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "popular_meal_cache_uses_idx" ON "public"."popular_meal_cache" USING "btree" ("total_uses" DESC);



CREATE UNIQUE INDEX "promo_codes_code_ci_key" ON "public"."promo_codes" USING "btree" ("upper"("code"));



CREATE INDEX "promo_codes_gym_id_idx" ON "public"."promo_codes" USING "btree" ("gym_id");



CREATE INDEX "promo_redemption_history_gym_idx" ON "public"."promo_redemption_history" USING "btree" ("gym_id", "archived_at" DESC);



CREATE INDEX "promo_redemption_history_user_idx" ON "public"."promo_redemption_history" USING "btree" ("user_id", "archived_at" DESC);



CREATE INDEX "promo_redemptions_gym_id_idx" ON "public"."promo_redemptions" USING "btree" ("gym_id");



CREATE INDEX "promo_redemptions_membership_until_idx" ON "public"."promo_redemptions" USING "btree" ("gym_id", "membership_until");



CREATE INDEX "promo_redemptions_premium_until_idx" ON "public"."promo_redemptions" USING "btree" ("premium_until");



CREATE UNIQUE INDEX "subscriptions_razorpay_subscription_id_key" ON "public"."subscriptions" USING "btree" ("razorpay_subscription_id") WHERE ("razorpay_subscription_id" IS NOT NULL);



CREATE UNIQUE INDEX "subscriptions_revenuecat_customer_id_key" ON "public"."subscriptions" USING "btree" ("revenuecat_customer_id") WHERE ("revenuecat_customer_id" IS NOT NULL);



CREATE INDEX "subscriptions_source_idx" ON "public"."subscriptions" USING "btree" ("source") WHERE ("source" IS NOT NULL);



CREATE INDEX "user_meal_memory_last_used_idx" ON "public"."user_meal_memory" USING "btree" ("last_used_at" DESC);



CREATE INDEX "user_meal_memory_lookup_idx" ON "public"."user_meal_memory" USING "btree" ("user_id", "normalized_text");



CREATE INDEX "weekly_reports_user_week_idx" ON "public"."weekly_reports" USING "btree" ("user_id", "week_start" DESC);



CREATE OR REPLACE TRIGGER "goals_updated_at_trigger" BEFORE UPDATE ON "public"."goals" FOR EACH ROW EXECUTE FUNCTION "public"."update_goals_updated_at"();



CREATE OR REPLACE TRIGGER "gym_consent_events_append_only_trigger" BEFORE DELETE OR UPDATE ON "public"."gym_consent_events" FOR EACH ROW EXECUTE FUNCTION "public"."reject_gym_consent_event_mutation"();



CREATE OR REPLACE TRIGGER "gym_owners_cap_trigger" BEFORE INSERT ON "public"."gym_owners" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_gym_owners_cap"();



CREATE OR REPLACE TRIGGER "set_daily_metrics_updated_at" BEFORE UPDATE ON "public"."daily_metrics" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "set_foods_updated_at" BEFORE UPDATE ON "public"."foods" FOR EACH ROW EXECUTE FUNCTION "public"."set_foods_updated_at"();



CREATE OR REPLACE TRIGGER "set_goals_updated_at" BEFORE UPDATE ON "public"."goals" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "set_meal_logs_updated_at" BEFORE UPDATE ON "public"."meal_logs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "set_profiles_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



CREATE OR REPLACE TRIGGER "set_weight_logs_updated_at" BEFORE UPDATE ON "public"."weight_logs" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at_column"();



ALTER TABLE ONLY "public"."api_usage_refunds"
    ADD CONSTRAINT "api_usage_refunds_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."api_usage"
    ADD CONSTRAINT "api_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."daily_metrics"
    ADD CONSTRAINT "daily_metrics_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."deletion_requests"
    ADD CONSTRAINT "deletion_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."food_aliases"
    ADD CONSTRAINT "food_aliases_food_id_fkey" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."food_ambiguous_candidates"
    ADD CONSTRAINT "food_ambiguous_candidates_food_id_fkey" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."food_ambiguous_candidates"
    ADD CONSTRAINT "food_ambiguous_candidates_term_fkey" FOREIGN KEY ("term") REFERENCES "public"."food_ambiguous_terms"("term") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."food_portions"
    ADD CONSTRAINT "food_portions_food_id_fkey" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."food_variants"
    ADD CONSTRAINT "food_variants_base_food_id_fkey" FOREIGN KEY ("base_food_id") REFERENCES "public"."foods"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."foods"
    ADD CONSTRAINT "foods_raw_cooked_pair_id_fkey" FOREIGN KEY ("raw_cooked_pair_id") REFERENCES "public"."foods"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_billing"
    ADD CONSTRAINT "gym_billing_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_co_owners"
    ADD CONSTRAINT "gym_co_owners_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_co_owners"
    ADD CONSTRAINT "gym_co_owners_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_co_owners"
    ADD CONSTRAINT "gym_co_owners_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_consent_events"
    ADD CONSTRAINT "gym_consent_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."gym_consent_events"
    ADD CONSTRAINT "gym_consent_events_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_consent_events"
    ADD CONSTRAINT "gym_consent_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_coowner_invites"
    ADD CONSTRAINT "gym_coowner_invites_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_coowner_invites"
    ADD CONSTRAINT "gym_coowner_invites_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_coowner_invites"
    ADD CONSTRAINT "gym_coowner_invites_redeemed_by_fkey" FOREIGN KEY ("redeemed_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."gym_join_requests"
    ADD CONSTRAINT "gym_join_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."gym_join_requests"
    ADD CONSTRAINT "gym_join_requests_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_join_requests"
    ADD CONSTRAINT "gym_join_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_member_access_log"
    ADD CONSTRAINT "gym_member_access_log_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."gym_member_access_log"
    ADD CONSTRAINT "gym_member_access_log_member_user_id_fkey" FOREIGN KEY ("member_user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."gym_member_access_log"
    ADD CONSTRAINT "gym_member_access_log_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."gym_members"
    ADD CONSTRAINT "gym_members_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_members"
    ADD CONSTRAINT "gym_members_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."gym_members"
    ADD CONSTRAINT "gym_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_owners"
    ADD CONSTRAINT "gym_owners_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gym_owners"
    ADD CONSTRAINT "gym_owners_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."gyms"
    ADD CONSTRAINT "gyms_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."meal_logs"
    ADD CONSTRAINT "meal_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."meal_resolution_log"
    ADD CONSTRAINT "meal_resolution_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."promo_codes"
    ADD CONSTRAINT "promo_codes_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."promo_redemption_history"
    ADD CONSTRAINT "promo_redemption_history_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."promo_redemption_history"
    ADD CONSTRAINT "promo_redemption_history_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_codes"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."promo_redemption_history"
    ADD CONSTRAINT "promo_redemption_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."promo_redemptions"
    ADD CONSTRAINT "promo_redemptions_gym_id_fkey" FOREIGN KEY ("gym_id") REFERENCES "public"."gyms"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."promo_redemptions"
    ADD CONSTRAINT "promo_redemptions_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_codes"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."promo_redemptions"
    ADD CONSTRAINT "promo_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."subscriptions"
    ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_awards"
    ADD CONSTRAINT "user_awards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_meal_memory"
    ADD CONSTRAINT "user_meal_memory_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_streaks"
    ADD CONSTRAINT "user_streaks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."weekly_reports"
    ADD CONSTRAINT "weekly_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."weight_logs"
    ADD CONSTRAINT "weight_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



CREATE POLICY "Anyone authenticated can read barcode cache" ON "public"."barcode_cache" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access for meal cache" ON "public"."meal_parse_cache" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access to food_aliases" ON "public"."food_aliases" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access to food_ambiguous_candidates" ON "public"."food_ambiguous_candidates" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access to food_ambiguous_terms" ON "public"."food_ambiguous_terms" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access to foods" ON "public"."foods" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Authenticated read access to popular_meal_cache" ON "public"."popular_meal_cache" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "Service role full access for meal cache" ON "public"."meal_parse_cache" TO "service_role" USING (true) WITH CHECK (true);



CREATE POLICY "Users can insert own deletion request" ON "public"."deletion_requests" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can manage their own awards" ON "public"."user_awards" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can manage their own daily_metrics" ON "public"."daily_metrics" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can manage their own goals" ON "public"."goals" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can manage their own profile" ON "public"."profiles" USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Users can manage their own streaks" ON "public"."user_streaks" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can manage their own weight_logs" ON "public"."weight_logs" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can read own deletion request" ON "public"."deletion_requests" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can read own refunds" ON "public"."api_usage_refunds" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can update own deletion request" ON "public"."deletion_requests" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view their own api_usage" ON "public"."api_usage" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users can view their own subscriptions" ON "public"."subscriptions" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users insert their own resolution logs" ON "public"."meal_resolution_log" FOR INSERT TO "authenticated" WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users manage their own meal memory" ON "public"."user_meal_memory" TO "authenticated" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users read their own resolution logs" ON "public"."meal_resolution_log" FOR SELECT TO "authenticated" USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."api_usage" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_usage_delete_permanent_users_only" ON "public"."api_usage" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ((COALESCE(( SELECT (("auth"."jwt"() ->> 'is_anonymous'::"text"))::boolean AS "bool"), false) IS FALSE));



CREATE POLICY "api_usage_insert_permanent_users_only" ON "public"."api_usage" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ((COALESCE(( SELECT (("auth"."jwt"() ->> 'is_anonymous'::"text"))::boolean AS "bool"), false) IS FALSE));



ALTER TABLE "public"."api_usage_refunds" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "api_usage_update_permanent_users_only" ON "public"."api_usage" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ((COALESCE(( SELECT (("auth"."jwt"() ->> 'is_anonymous'::"text"))::boolean AS "bool"), false) IS FALSE));



ALTER TABLE "public"."barcode_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chat_messages_delete_own" ON "public"."chat_messages" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "chat_messages_insert_own" ON "public"."chat_messages" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "chat_messages_select_own" ON "public"."chat_messages" FOR SELECT USING (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."daily_metrics" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."deletion_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."food_aliases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."food_ambiguous_candidates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."food_ambiguous_terms" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."food_portions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "food_portions readable by anon" ON "public"."food_portions" FOR SELECT TO "anon" USING (true);



CREATE POLICY "food_portions readable by authenticated" ON "public"."food_portions" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."food_variants" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "food_variants readable by anon" ON "public"."food_variants" FOR SELECT TO "anon" USING (true);



CREATE POLICY "food_variants readable by authenticated" ON "public"."food_variants" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."foods" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."goals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gym_billing" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gym_co_owners" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gym_co_owners_admin_select" ON "public"."gym_co_owners" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) OR ("gym_id" IN ( SELECT "gyms"."id"
   FROM "public"."gyms"
  WHERE ("gyms"."owner_id" = "auth"."uid"())))));



ALTER TABLE "public"."gym_consent_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gym_coowner_invites" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gym_coowner_invites_admin_select" ON "public"."gym_coowner_invites" FOR SELECT TO "authenticated" USING (("gym_id" IN ( SELECT "gyms"."id"
   FROM "public"."gyms"
  WHERE ("gyms"."owner_id" = "auth"."uid"()))));



ALTER TABLE "public"."gym_join_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gym_member_access_log" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gym_member_access_log_member_select" ON "public"."gym_member_access_log" FOR SELECT TO "authenticated" USING (("member_user_id" = "auth"."uid"()));



CREATE POLICY "gym_member_access_log_owner_select" ON "public"."gym_member_access_log" FOR SELECT TO "authenticated" USING (("owner_id" = "auth"."uid"()));



ALTER TABLE "public"."gym_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."gym_owners" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gym_owners_co_owner_select" ON "public"."gym_owners" FOR SELECT TO "authenticated" USING ("public"."is_gym_owner"("gym_id", "auth"."uid"()));



CREATE POLICY "gym_owners_self_select" ON "public"."gym_owners" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."gyms" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "gyms_authenticated_select" ON "public"."gyms" FOR SELECT TO "authenticated" USING (true);



CREATE POLICY "gyms_owner_select" ON "public"."gyms" FOR SELECT TO "authenticated" USING (("public"."is_gym_owner"("id", "auth"."uid"()) OR (("owner_id" IS NULL) AND ("lower"("owner_email") = "lower"(COALESCE(("auth"."jwt"() ->> 'email'::"text"), ''::"text"))))));



ALTER TABLE "public"."meal_logs" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "meal_logs_delete" ON "public"."meal_logs" FOR DELETE USING ((("auth"."uid"() = "user_id") AND (("public"."get_user_history_days"("user_id") IS NULL) OR ("meal_time" >= ("now"() - ((("public"."get_user_history_days"("user_id") + 1))::double precision * '1 day'::interval))))));



CREATE POLICY "meal_logs_insert" ON "public"."meal_logs" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "meal_logs_select" ON "public"."meal_logs" FOR SELECT USING ((("auth"."uid"() = "user_id") AND (("public"."get_user_history_days"("user_id") IS NULL) OR ("meal_time" >= ("now"() - ((("public"."get_user_history_days"("user_id") + 1))::double precision * '1 day'::interval))))));



CREATE POLICY "meal_logs_update" ON "public"."meal_logs" FOR UPDATE USING ((("auth"."uid"() = "user_id") AND (("public"."get_user_history_days"("user_id") IS NULL) OR ("meal_time" >= ("now"() - ((("public"."get_user_history_days"("user_id") + 1))::double precision * '1 day'::interval)))))) WITH CHECK ((("auth"."uid"() = "user_id") AND (("public"."get_user_history_days"("user_id") IS NULL) OR ("meal_time" >= ("now"() - ((("public"."get_user_history_days"("user_id") + 1))::double precision * '1 day'::interval))))));



ALTER TABLE "public"."meal_parse_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."meal_resolution_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."popular_meal_cache" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."promo_codes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "promo_codes_owner_select" ON "public"."promo_codes" FOR SELECT TO "authenticated" USING (("public"."is_gym_owner"("gym_id", "auth"."uid"()) OR ("gym_id" IN ( SELECT "g"."id"
   FROM "public"."gyms" "g"
  WHERE (("g"."owner_id" IS NULL) AND ("lower"("g"."owner_email") = "lower"(COALESCE(("auth"."jwt"() ->> 'email'::"text"), ''::"text"))))))));



ALTER TABLE "public"."promo_redemption_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."promo_redemptions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "promo_redemptions_owner_select" ON "public"."promo_redemptions" FOR SELECT TO "authenticated" USING (("public"."is_gym_owner"("gym_id", "auth"."uid"()) OR ("gym_id" IN ( SELECT "g"."id"
   FROM "public"."gyms" "g"
  WHERE (("g"."owner_id" IS NULL) AND ("lower"("g"."owner_email") = "lower"(COALESCE(("auth"."jwt"() ->> 'email'::"text"), ''::"text"))))))));



CREATE POLICY "promo_redemptions_self_select" ON "public"."promo_redemptions" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."rate_limits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."razorpay_webhook_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."revenuecat_webhook_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."subscriptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_awards" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_meal_memory" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_streaks" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."weekly_reports" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "weekly_reports_delete" ON "public"."weekly_reports" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "weekly_reports_insert" ON "public"."weekly_reports" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "weekly_reports_select" ON "public"."weekly_reports" FOR SELECT USING ((("auth"."uid"() = "user_id") AND (("public"."get_user_history_days"("user_id") IS NULL) OR ("week_start" >= (("now"())::"date" - ("public"."get_user_history_days"("user_id") + 7))))));



CREATE POLICY "weekly_reports_update" ON "public"."weekly_reports" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."weight_logs" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";





REVOKE USAGE ON SCHEMA "public" FROM PUBLIC;
GRANT ALL ON SCHEMA "public" TO "anon";
GRANT ALL ON SCHEMA "public" TO "authenticated";
GRANT ALL ON SCHEMA "public" TO "service_role";














































































































































































GRANT ALL ON FUNCTION "public"."backfill_profile_from_identity"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."check_rate_limit"("p_identifier" "text", "p_endpoint" "text", "p_max_requests" integer, "p_window_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."check_rate_limit"("p_identifier" "text", "p_endpoint" "text", "p_max_requests" integer, "p_window_seconds" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_expired_one_time_subs"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_rate_limits"() TO "service_role";



GRANT ALL ON FUNCTION "public"."cleanup_stale_guests"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."count_user_meals"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."count_user_meals"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."count_user_meals"("p_user_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."create_coowner_invite"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_coowner_invite"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."create_gym"("p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_gym"("p_name" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_gym"("p_name" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."current_user_has_paid_tier"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_has_paid_tier"() TO "service_role";
GRANT ALL ON FUNCTION "public"."current_user_has_paid_tier"() TO "authenticated";



GRANT ALL ON FUNCTION "public"."enforce_gym_owners_cap"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."generate_promo_code"("p_gym_id" "uuid", "p_duration_days" integer, "p_max_redemptions" integer, "p_custom_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."generate_promo_code"("p_gym_id" "uuid", "p_duration_days" integer, "p_max_redemptions" integer, "p_custom_code" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."generate_promo_code"("p_gym_id" "uuid", "p_duration_days" integer, "p_max_redemptions" integer, "p_custom_code" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_gym_member_activity"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since" timestamp with time zone, "p_until" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_gym_member_activity"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since" timestamp with time zone, "p_until" timestamp with time zone) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_gym_member_activity"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since" timestamp with time zone, "p_until" timestamp with time zone) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_gym_member_detail"("p_gym_id" "uuid", "p_member_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_gym_member_detail"("p_gym_id" "uuid", "p_member_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_gym_member_detail"("p_gym_id" "uuid", "p_member_user_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_gym_member_weekly_reports"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since_date" "date", "p_until_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_gym_member_weekly_reports"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since_date" "date", "p_until_date" "date") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_gym_member_weekly_reports"("p_gym_id" "uuid", "p_member_user_id" "uuid", "p_since_date" "date", "p_until_date" "date") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_gym_team"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_gym_team"("p_gym_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."get_my_gym_access_log"("p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_gym_access_log"("p_limit" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_my_gym_membership"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_gym_membership"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_gym_membership"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_my_promo_membership_until"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_promo_membership_until"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_promo_membership_until"() TO "authenticated";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."subscriptions" TO "authenticated";
GRANT SELECT ON TABLE "public"."subscriptions" TO "anon";
GRANT ALL ON TABLE "public"."subscriptions" TO "service_role";



GRANT ALL ON FUNCTION "public"."get_or_create_subscription"("p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_user_history_days"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_history_days"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_user_history_days"("p_user_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."gym_owner_has_active_plan"("p_gym_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."gym_owner_has_active_plan"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."gym_owner_has_active_plan"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."increment_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."increment_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."increment_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_gym_admin"("p_gym_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."is_gym_admin"("p_gym_id" "uuid", "p_user_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."is_gym_owner"("p_gym_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_gym_owner"("p_gym_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."is_gym_owner"("p_gym_id" "uuid", "p_user_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."leave_as_coowner"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."leave_as_coowner"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."list_gym_members"("p_gym_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_gym_members"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."list_gym_members"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."list_my_gyms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_gyms"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_my_gyms"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."provision_subscription"("p_user_id" "uuid", "p_source" "text", "p_plan" "text", "p_status" "text", "p_access_type" "text", "p_current_period_end" timestamp with time zone, "p_razorpay_subscription_id" "text", "p_razorpay_plan_id" "text", "p_billing_cycle" "text", "p_beta_expires_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."provision_subscription"("p_user_id" "uuid", "p_source" "text", "p_plan" "text", "p_status" "text", "p_access_type" "text", "p_current_period_end" timestamp with time zone, "p_razorpay_subscription_id" "text", "p_razorpay_plan_id" "text", "p_billing_cycle" "text", "p_beta_expires_at" timestamp with time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."redeem_coowner_invite"("p_code" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_coowner_invite"("p_code" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."redeem_promo_code"("p_code" "text", "p_share_meal_data" boolean, "p_share_name" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_promo_code"("p_code" "text", "p_share_meal_data" boolean, "p_share_name" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_promo_code"("p_code" "text", "p_share_meal_data" boolean, "p_share_name" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."refund_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_request_id" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."refund_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_request_id" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."refund_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_request_id" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reject_gym_consent_event_mutation"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reject_gym_consent_event_mutation"() TO "service_role";



GRANT ALL ON FUNCTION "public"."remove_coowner"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_coowner"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."reserve_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reserve_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."reserve_api_usage"("p_user_id" "uuid", "p_endpoint" "text", "p_date" "date", "p_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."resolve_purchase_guard"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_purchase_guard"("p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."resolve_user_access"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_user_access"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."resolve_user_access"("p_user_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."revoke_coowner_invite"("p_gym_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."revoke_coowner_invite"("p_gym_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."search_food_aliases"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_food_aliases"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."search_food_aliases"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."search_foods"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_foods"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."search_foods"("p_term" "text", "p_min_sim" numeric, "p_limit" integer) TO "authenticated";



GRANT ALL ON FUNCTION "public"."set_foods_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_promo_consent"("p_share_meal_data" boolean, "p_share_name" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."sweep_expired_subscriptions"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sweep_expired_subscriptions"() TO "service_role";



GRANT SELECT ON TABLE "public"."promo_codes" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."promo_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."promo_codes" TO "service_role";



REVOKE ALL ON FUNCTION "public"."toggle_promo_code"("p_code_id" "uuid", "p_active" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."toggle_promo_code"("p_code_id" "uuid", "p_active" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."toggle_promo_code"("p_code_id" "uuid", "p_active" boolean) TO "authenticated";



GRANT ALL ON FUNCTION "public"."update_goals_updated_at"() TO "service_role";



GRANT SELECT ON TABLE "public"."gyms" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gyms" TO "authenticated";
GRANT ALL ON TABLE "public"."gyms" TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_gym_settings"("p_gym_id" "uuid", "p_name" "text", "p_max_members" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_gym_settings"("p_gym_id" "uuid", "p_name" "text", "p_max_members" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."update_gym_settings"("p_gym_id" "uuid", "p_name" "text", "p_max_members" integer) TO "authenticated";



GRANT ALL ON FUNCTION "public"."update_updated_at_column"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."user_has_paid_tier"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."user_has_paid_tier"("p_user_id" "uuid") TO "service_role";
























GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."api_usage" TO "authenticated";
GRANT SELECT ON TABLE "public"."api_usage" TO "anon";
GRANT ALL ON TABLE "public"."api_usage" TO "service_role";



GRANT SELECT ON TABLE "public"."api_usage_refunds" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."api_usage_refunds" TO "authenticated";
GRANT ALL ON TABLE "public"."api_usage_refunds" TO "service_role";



GRANT SELECT ON TABLE "public"."barcode_cache" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."barcode_cache" TO "authenticated";
GRANT ALL ON TABLE "public"."barcode_cache" TO "service_role";



GRANT SELECT ON TABLE "public"."chat_messages" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."chat_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_messages" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."daily_metrics" TO "authenticated";
GRANT SELECT ON TABLE "public"."daily_metrics" TO "anon";
GRANT ALL ON TABLE "public"."daily_metrics" TO "service_role";



GRANT SELECT ON TABLE "public"."deletion_requests" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."deletion_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."deletion_requests" TO "service_role";



GRANT SELECT ON TABLE "public"."food_aliases" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_aliases" TO "authenticated";
GRANT ALL ON TABLE "public"."food_aliases" TO "service_role";



GRANT ALL ON SEQUENCE "public"."food_aliases_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."food_ambiguous_candidates" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_ambiguous_candidates" TO "authenticated";
GRANT ALL ON TABLE "public"."food_ambiguous_candidates" TO "service_role";



GRANT SELECT ON TABLE "public"."food_ambiguous_terms" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_ambiguous_terms" TO "authenticated";
GRANT ALL ON TABLE "public"."food_ambiguous_terms" TO "service_role";



GRANT SELECT ON TABLE "public"."food_categories" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."food_categories" TO "service_role";



GRANT SELECT ON TABLE "public"."food_portions" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_portions" TO "authenticated";
GRANT ALL ON TABLE "public"."food_portions" TO "service_role";



GRANT ALL ON SEQUENCE "public"."food_portions_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."food_variants" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."food_variants" TO "authenticated";
GRANT ALL ON TABLE "public"."food_variants" TO "service_role";



GRANT ALL ON SEQUENCE "public"."food_variants_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."foods" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."foods" TO "authenticated";
GRANT ALL ON TABLE "public"."foods" TO "service_role";



GRANT ALL ON SEQUENCE "public"."foods_id_seq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."goals" TO "authenticated";
GRANT SELECT ON TABLE "public"."goals" TO "anon";
GRANT ALL ON TABLE "public"."goals" TO "service_role";



GRANT ALL ON TABLE "public"."gym_billing" TO "service_role";



GRANT SELECT ON TABLE "public"."gym_co_owners" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gym_co_owners" TO "authenticated";
GRANT ALL ON TABLE "public"."gym_co_owners" TO "service_role";



GRANT ALL ON TABLE "public"."gym_consent_events" TO "service_role";



GRANT SELECT ON TABLE "public"."gym_coowner_invites" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gym_coowner_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."gym_coowner_invites" TO "service_role";



GRANT ALL ON TABLE "public"."gym_join_requests" TO "service_role";



GRANT SELECT ON TABLE "public"."gym_member_access_log" TO "authenticated";
GRANT ALL ON TABLE "public"."gym_member_access_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."gym_member_access_log_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."gym_members" TO "service_role";



GRANT SELECT ON TABLE "public"."gym_owners" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."gym_owners" TO "authenticated";
GRANT ALL ON TABLE "public"."gym_owners" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."meal_logs" TO "authenticated";
GRANT SELECT ON TABLE "public"."meal_logs" TO "anon";
GRANT ALL ON TABLE "public"."meal_logs" TO "service_role";



GRANT SELECT ON TABLE "public"."meal_parse_cache" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."meal_parse_cache" TO "authenticated";
GRANT ALL ON TABLE "public"."meal_parse_cache" TO "service_role";



GRANT SELECT ON TABLE "public"."meal_resolution_log" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."meal_resolution_log" TO "authenticated";
GRANT ALL ON TABLE "public"."meal_resolution_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."meal_resolution_log_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."popular_meal_cache" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."popular_meal_cache" TO "authenticated";
GRANT ALL ON TABLE "public"."popular_meal_cache" TO "service_role";



GRANT ALL ON SEQUENCE "public"."popular_meal_cache_id_seq" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."profiles" TO "authenticated";
GRANT SELECT ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."promo_redemption_history" TO "service_role";



GRANT SELECT ON TABLE "public"."promo_redemptions" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."promo_redemptions" TO "authenticated";
GRANT ALL ON TABLE "public"."promo_redemptions" TO "service_role";



GRANT SELECT ON TABLE "public"."rate_limits" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."rate_limits" TO "authenticated";
GRANT ALL ON TABLE "public"."rate_limits" TO "service_role";



GRANT ALL ON SEQUENCE "public"."rate_limits_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."razorpay_webhook_events" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."razorpay_webhook_events" TO "authenticated";
GRANT ALL ON TABLE "public"."razorpay_webhook_events" TO "service_role";



GRANT SELECT ON TABLE "public"."revenuecat_webhook_events" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."revenuecat_webhook_events" TO "authenticated";
GRANT ALL ON TABLE "public"."revenuecat_webhook_events" TO "service_role";



GRANT SELECT ON TABLE "public"."user_awards" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."user_awards" TO "authenticated";
GRANT ALL ON TABLE "public"."user_awards" TO "service_role";



GRANT SELECT ON TABLE "public"."user_meal_memory" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."user_meal_memory" TO "authenticated";
GRANT ALL ON TABLE "public"."user_meal_memory" TO "service_role";



GRANT ALL ON SEQUENCE "public"."user_meal_memory_id_seq" TO "service_role";



GRANT SELECT ON TABLE "public"."user_streaks" TO "anon";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."user_streaks" TO "authenticated";
GRANT ALL ON TABLE "public"."user_streaks" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."weekly_reports" TO "authenticated";
GRANT SELECT ON TABLE "public"."weekly_reports" TO "anon";
GRANT ALL ON TABLE "public"."weekly_reports" TO "service_role";



GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."weight_logs" TO "authenticated";
GRANT SELECT ON TABLE "public"."weight_logs" TO "anon";
GRANT ALL ON TABLE "public"."weight_logs" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";




























