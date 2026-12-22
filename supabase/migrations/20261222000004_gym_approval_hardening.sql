-- Tighten approval-era eligibility, code entropy, and failed-code limits.
-- Rollback: restore these function definitions from 20261222000002; no data
-- rollback is needed. This migration only adds a rate-limit index.

create index if not exists gym_join_attempts_global_time_idx
  on public.gym_join_attempts(attempted_at desc);

create or replace function public.gym_user_has_paid_tier(p_user_id uuid)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_access boolean; v_tier text; v_reason text;
begin
  select rua.has_access, rua.tier, rua.reason into v_access, v_tier, v_reason
    from public.resolve_user_access(p_user_id) rua;
  if coalesce(v_access,false) and v_tier in ('discipline','premium')
     and v_reason in ('sub_active','cancelled_but_active','one_time_active') then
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

create or replace function public.submit_join_request(
  p_code text, p_share_name boolean, p_share_meals boolean default false,
  p_share_reports boolean default false, p_share_body_stats boolean default false
) returns uuid language plpgsql security definer set search_path = public
as $$
declare v_uid uuid:=auth.uid(); v_gym_id uuid; v_attempts integer; v_global_attempts integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not coalesce(p_share_name,false) then raise exception 'name_consent_required'; end if;
  if not public.gym_user_has_paid_tier(v_uid) then raise exception 'plan_required'; end if;

  update public.gym_members gm set status='left',left_at=coalesce(gm.left_at,now())
   where gm.user_id=v_uid and gm.status='active' and gm.legacy and gm.legacy_membership_until<=now();

  -- Serialize failed attempts globally so concurrent invalid submissions
  -- cannot pass the shared cap. This lock also protects the per-user count.
  perform pg_advisory_xact_lock(hashtextextended('gym-join-code-rate-limit',0));
  delete from public.gym_join_attempts ja where ja.attempted_at<now()-interval '1 hour';
  select count(*) into v_attempts from public.gym_join_attempts ja
   where ja.user_id=v_uid and ja.attempted_at>now()-interval '10 minutes';
  if v_attempts>=5 then raise exception 'code_rate_limited'; end if;
  select count(*) into v_global_attempts from public.gym_join_attempts ja
   where ja.attempted_at>now()-interval '10 minutes';
  if v_global_attempts>=500 then raise exception 'code_rate_limited'; end if;

  select g.id into v_gym_id from public.gyms g
   where upper(g.join_code)=upper(btrim(p_code)) and g.status='active';
  if v_gym_id is null or not public.gym_is_active(v_gym_id) then
    insert into public.gym_join_attempts(user_id) values(v_uid);
    return null;
  end if;
  if public.is_gym_admin(v_gym_id,v_uid) then raise exception 'cannot_join_own_gym'; end if;
  if exists(select 1 from public.gym_members gm where gm.user_id=v_uid and gm.status='active') then raise exception 'already_member'; end if;
  if exists(select 1 from public.gym_join_requests jr where jr.user_id=v_uid and jr.status='pending') then raise exception 'request_pending'; end if;
  perform 1 from public.gyms g where g.id=v_gym_id for update;
  if (select count(*) from public.gym_join_requests jr where jr.gym_id=v_gym_id and jr.status='pending')>=50 then raise exception 'gym_request_limit'; end if;
  insert into public.gym_join_requests(gym_id,user_id,status,share_name,share_meals,share_reports,share_body_stats)
   values(v_gym_id,v_uid,'pending',p_share_name,p_share_meals,p_share_reports,p_share_body_stats) returning id into v_gym_id;
  insert into public.gym_consent_events(gym_id,user_id,actor_user_id,share_name,share_meals,share_reports,share_body_stats,source)
   select jr.gym_id,v_uid,v_uid,jr.share_name,jr.share_meals,jr.share_reports,jr.share_body_stats,'request'
   from public.gym_join_requests jr where jr.id=v_gym_id;
  return v_gym_id;
end;
$$;
revoke all on function public.submit_join_request(text,boolean,boolean,boolean,boolean) from public;
grant execute on function public.submit_join_request(text,boolean,boolean,boolean,boolean) to authenticated;

create or replace function public.rotate_join_code(p_gym_id uuid)
returns text language plpgsql security definer set search_path = public
as $$
declare v_code text;
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 loop
  v_code:='G-'||upper(replace(gen_random_uuid()::text,'-',''));
  exit when not exists(select 1 from public.gyms g where g.join_code=v_code);
 end loop;
 update public.gyms g set join_code=v_code,join_code_rotated_at=now() where g.id=p_gym_id;
 return v_code;
end;
$$;
revoke all on function public.rotate_join_code(uuid) from public;
grant execute on function public.rotate_join_code(uuid) to authenticated;
