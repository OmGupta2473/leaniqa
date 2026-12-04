-- Enforce at most 2 live promo codes per gym.
--
-- A code is "live" when active = true AND
--   (max_redemptions IS NULL OR current_redemptions < max_redemptions).
--
-- Historical codes with max_redemptions = NULL count as live forever
-- (accepted edge case — generate_promo_code has always coalesced to 5).
--
-- Rollback: re-run the CREATE OR REPLACE from
--   20261107000001_gym_owners_checks.sql.

create or replace function public.generate_promo_code(
  p_gym_id          uuid,
  p_duration_days   int default 30,
  p_max_redemptions int default 5,
  p_custom_code     text default null
)
returns table (promo_code_id uuid, code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id       uuid := auth.uid();
  v_code           text;
  v_attempt        int := 0;
  v_max_attempts   int := 10;
  v_id             uuid;
  v_live_count     int;
begin
  if v_owner_id is null then
    raise exception 'not_authenticated';
  end if;

  if not public.is_gym_owner(p_gym_id, v_owner_id) then
    raise exception 'not_gym_owner';
  end if;

  p_duration_days   := coalesce(p_duration_days, 30);
  p_max_redemptions := coalesce(p_max_redemptions, 5);

  if p_duration_days != 30 then
    raise exception 'invalid_duration_v1';
  end if;
  if p_max_redemptions != 5 then
    raise exception 'invalid_max_redemptions_v1';
  end if;
  if p_custom_code is not null then
    raise exception 'custom_code_not_allowed_v1';
  end if;

  -- At most 2 live codes per gym.
  select count(*) into v_live_count
    from public.promo_codes pc
   where pc.gym_id = p_gym_id
     and pc.active = true
     and (pc.max_redemptions is null or pc.current_redemptions < pc.max_redemptions);

  if v_live_count >= 2 then
    raise exception 'max_active_codes';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := 'G-' || upper(substr(
      md5(random()::text || clock_timestamp()::text || gen_random_uuid()::text),
      1, 8
    ));
    exit when not exists (select 1 from public.promo_codes where upper(code) = v_code);
    if v_attempt >= v_max_attempts then
      raise exception 'code_generation_failed';
    end if;
  end loop;

  insert into public.promo_codes (gym_id, code, duration_days, max_redemptions)
    values (p_gym_id, v_code, p_duration_days, p_max_redemptions)
    returning id into v_id;

  return query select v_id, v_code;
end;
$$;

revoke all on function public.generate_promo_code(uuid, int, int, text) from public;
grant  execute on function public.generate_promo_code(uuid, int, int, text)
  to authenticated, service_role;

do $$
begin
  if pg_get_function_result(
       'public.generate_promo_code(uuid, integer, integer, text)'::regprocedure
     ) <> 'TABLE(promo_code_id uuid, code text)' then
    raise exception 'generate_promo_code return drift';
  end if;
end $$;