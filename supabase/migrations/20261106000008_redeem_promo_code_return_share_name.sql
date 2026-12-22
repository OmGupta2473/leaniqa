-- Adds share_name to redeem_promo_code's RETURNS TABLE so the edge function
-- can echo a row-derived value rather than the client-parsed input.
--
-- Approach: pg_get_functiondef captures the CURRENT body (which already writes
-- share_name to promo_redemptions — verified in Query 2), then two exact-string
-- replacements inject the new column into the return type and the RETURN QUERY.
-- Anything unexpected raises and rolls back.

do $migration$
declare
  v_body text;
  v_prev text;
  v_hits int;
begin
  select pg_get_functiondef(p.oid)
  into v_body
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'redeem_promo_code'
  limit 1;

  if v_body is null then
    raise exception 'preflight: public.redeem_promo_code not found';
  end if;

  if v_body like '%share_name boolean%' then
    raise notice 'redeem_promo_code already returns share_name; no-op';
    return;
  end if;

  -- Edit 1: RETURNS TABLE adds share_name boolean
  v_prev := v_body;
  v_body := replace(
    v_body,
    'share_meal_data boolean)',
    'share_meal_data boolean, share_name boolean)'
  );
  if v_body = v_prev then
    raise exception
      'edit 1 failed: RETURNS TABLE pattern did not match. Capture body with: select pg_get_functiondef(''public.redeem_promo_code''::regproc);';
  end if;

  -- Edit 2: RETURN QUERY appends pr.share_name next to pr.share_meal_data.
  -- Requires exactly one occurrence to be safe (would otherwise duplicate
  -- share_name into a WHERE clause or a CTE).
  v_hits := (length(v_body) - length(replace(v_body, 'pr.share_meal_data', '')))
            / length('pr.share_meal_data');
  if v_hits <> 1 then
    raise exception
      'edit 2 failed: expected exactly one `pr.share_meal_data` in body, found %. Capture body via pg_get_functiondef and adjust the replace target.', v_hits;
  end if;

  v_body := replace(
    v_body,
    'pr.share_meal_data',
    'pr.share_meal_data, pr.share_name'
  );

  -- Atomic swap. Inside a Supabase migration transaction, concurrent callers
  -- see either the old or the new function, never neither.
  execute 'drop function public.redeem_promo_code(text, boolean, boolean)';
  execute v_body;

  -- DROP removes grants; restore them. redeem-promo is invoked with the
  -- user's JWT (auth.uid() context), so `authenticated` is required;
  -- service_role is kept for admin/debug.
  execute 'grant execute on function public.redeem_promo_code(text, boolean, boolean) to authenticated, service_role';
end;
$migration$;

drop function if exists public.redeem_promo_code(text, boolean, boolean);

create or replace function public.redeem_promo_code(
  p_code text,
  p_share_meal_data boolean,
  p_share_name boolean
)
returns table (
  gym_id uuid,
  gym_name text,
  premium_until timestamptz,
  share_meal_data boolean,
  share_name boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym_id           uuid;
  v_gym_row          public.gyms%rowtype;
  v_code_row         public.promo_codes%rowtype;
  v_active_members   int;
  v_membership_until timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  if not public.current_user_has_paid_tier() then
    raise exception 'not_subscribed';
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

  select count(*) into v_active_members
    from public.promo_redemptions pr
   where pr.gym_id = v_gym_id
     and pr.membership_until > now();
  if v_active_members >= v_gym_row.max_members then
    raise exception 'gym_full';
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

  if exists (
    select 1 from public.promo_redemptions
     where user_id = auth.uid()
       and membership_until > now()
  ) then
    raise exception 'already_redeemed';
  end if;

  insert into public.promo_redemption_history (
    id, user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at,
    archived_at, archived_reason
  )
  select
    pr.id, pr.user_id, pr.promo_code_id, pr.gym_id, pr.redeemed_at,
    pr.premium_until, pr.membership_until, pr.grants_tier,
    pr.share_meal_data, pr.share_name,
    pr.consent_granted_at, pr.consent_revoked_at,
    now(), 'replaced_on_redeem'
  from public.promo_redemptions pr
  where pr.user_id = auth.uid()
    and pr.membership_until <= now();

  delete from public.promo_redemptions
   where user_id = auth.uid()
     and membership_until <= now();

  -- CHANGED: 1 calendar month, not 30 fixed days. duration_days no longer
  -- drives the calculation; the column is retained for audit only.
  v_membership_until := now() + interval '1 month';

  insert into public.promo_redemptions (
    user_id, promo_code_id, gym_id, redeemed_at,
    premium_until, membership_until, grants_tier,
    share_meal_data, share_name,
    consent_granted_at, consent_revoked_at
  ) values (
    auth.uid(), v_code_row.id, v_code_row.gym_id, now(),
    v_membership_until, v_membership_until, false,
    p_share_meal_data, p_share_name,
    case when p_share_meal_data then now() else null end,
    case when p_share_meal_data then null else now() end
  );

  update public.promo_codes
     set current_redemptions = current_redemptions + 1
   where id = v_code_row.id;

  return query select
    v_code_row.gym_id,
    v_gym_row.name,
    v_membership_until,
    p_share_meal_data,
    p_share_name;
end;
$$;

revoke all on function public.redeem_promo_code(text, boolean, boolean) from public;
grant  execute on function public.redeem_promo_code(text, boolean, boolean)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_identity_arguments(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'p_code text, p_share_meal_data boolean, p_share_name boolean' then
    raise exception 'redeem_promo_code signature drift';
  end if;
  if pg_get_function_result(
       'public.redeem_promo_code(text, boolean, boolean)'::regprocedure
     ) <> 'TABLE(gym_id uuid, gym_name text, premium_until timestamp with time zone, share_meal_data boolean, share_name boolean)' then
    raise exception 'redeem_promo_code return drift';
  end if;
end $$;
