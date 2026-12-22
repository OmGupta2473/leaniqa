-- Additive approval, membership, and consent RPCs. Existing promo RPCs and
-- callers are intentionally unchanged until the final transition migration.
-- Rollback: drop the functions in this migration and gym_join_attempts;
-- retain gym_join_requests, gym_members, and consent history once populated.

create table if not exists public.gym_join_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index if not exists gym_join_attempts_user_time_idx
  on public.gym_join_attempts(user_id, attempted_at desc);
alter table public.gym_join_attempts enable row level security;
revoke all on public.gym_join_attempts from public, anon, authenticated;
grant all on public.gym_join_attempts to service_role;

create or replace function public.gym_user_has_paid_tier(p_user_id uuid)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare v_access boolean; v_tier text; v_reason text;
begin
  select rua.has_access, rua.tier, rua.reason into v_access, v_tier, v_reason
    from public.resolve_user_access(p_user_id) rua;
  if coalesce(v_access,false) and v_tier in ('discipline','premium')
     and v_reason in ('sub_active','cancelled_but_active','one_time_active','beta_active') then return true; end if;
  return exists(select 1 from public.gym_members gm where gm.user_id=p_user_id
    and gm.legacy and gm.status='active' and gm.legacy_membership_until>now());
end;
$$;
revoke all on function public.gym_user_has_paid_tier(uuid) from public, anon, authenticated;
grant execute on function public.gym_user_has_paid_tier(uuid) to service_role;

create or replace function public.submit_join_request(
  p_code text, p_share_name boolean, p_share_meals boolean default false,
  p_share_reports boolean default false, p_share_body_stats boolean default false
) returns uuid language plpgsql security definer set search_path = public
as $$
declare v_uid uuid:=auth.uid(); v_gym_id uuid; v_attempts integer;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if not coalesce(p_share_name,false) then raise exception 'name_consent_required'; end if;
  if not public.gym_user_has_paid_tier(v_uid) then raise exception 'plan_required'; end if;
  update public.gym_members gm set status='left',left_at=coalesce(gm.left_at,now())
   where gm.user_id=v_uid and gm.status='active' and gm.legacy and gm.legacy_membership_until<=now();
  delete from public.gym_join_attempts ja where ja.user_id=v_uid and ja.attempted_at<now()-interval '1 hour';
  select count(*) into v_attempts from public.gym_join_attempts ja where ja.user_id=v_uid and ja.attempted_at>now()-interval '10 minutes';
  if v_attempts>=5 then raise exception 'code_rate_limited'; end if;
  select g.id into v_gym_id from public.gyms g where upper(g.join_code)=upper(btrim(p_code)) and g.status='active';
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

create or replace function public.list_join_requests(p_gym_id uuid)
returns table(request_id uuid,user_id uuid,requester_name text,requested_at timestamptz,
 share_name boolean,share_meals boolean,share_reports boolean,share_body_stats boolean)
language plpgsql stable security definer set search_path = public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 return query select jr.id,jr.user_id,coalesce(p.name,'Member')::text,jr.requested_at,
   jr.share_name,jr.share_meals,jr.share_reports,jr.share_body_stats
 from public.gym_join_requests jr left join public.profiles p on p.id=jr.user_id
 where jr.gym_id=p_gym_id and jr.status='pending' order by jr.requested_at;
end;
$$;
revoke all on function public.list_join_requests(uuid) from public;
grant execute on function public.list_join_requests(uuid) to authenticated;

create or replace function public.decide_join_request(p_request_id uuid,p_approve boolean)
returns text language plpgsql security definer set search_path = public
as $$
declare v_req public.gym_join_requests%rowtype; v_uid uuid:=auth.uid();
begin
 if v_uid is null then raise exception 'not_authenticated'; end if;
 select jr.* into v_req from public.gym_join_requests jr where jr.id=p_request_id for update;
 if not found then raise exception 'request_not_found'; end if;
 if not public.is_gym_admin(v_req.gym_id,v_uid) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(v_req.gym_id) then raise exception 'gym_paused'; end if;
 if v_req.status<>'pending' then raise exception 'request_not_pending'; end if;
 if not p_approve then
   update public.gym_join_requests jr set status='rejected',decided_at=now(),decided_by=v_uid where jr.id=p_request_id;
   return 'rejected';
 end if;
 if not public.gym_user_has_paid_tier(v_req.user_id) then raise exception 'plan_required'; end if;
 update public.gym_members gm set status='left',left_at=coalesce(gm.left_at,now())
  where gm.user_id=v_req.user_id and gm.status='active' and gm.legacy and gm.legacy_membership_until<=now();
 begin
   insert into public.gym_members(gym_id,user_id,status,joined_at,share_name,share_meals,share_reports,share_body_stats,consent_updated_at)
    values(v_req.gym_id,v_req.user_id,'active',now(),v_req.share_name,v_req.share_meals,v_req.share_reports,v_req.share_body_stats,now());
 exception when unique_violation then raise exception 'already_member'; end;
 update public.gym_join_requests jr set status='approved',decided_at=now(),decided_by=v_uid where jr.id=p_request_id;
 insert into public.gym_consent_events(gym_id,user_id,actor_user_id,share_name,share_meals,share_reports,share_body_stats,source)
  values(v_req.gym_id,v_req.user_id,v_uid,v_req.share_name,v_req.share_meals,v_req.share_reports,v_req.share_body_stats,'approval');
 return 'approved';
end;
$$;
revoke all on function public.decide_join_request(uuid,boolean) from public;
grant execute on function public.decide_join_request(uuid,boolean) to authenticated;

create or replace function public.cancel_join_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 update public.gym_join_requests jr set status='cancelled',decided_at=now(),decided_by=auth.uid()
  where jr.id=p_request_id and jr.user_id=auth.uid() and jr.status='pending';
 if not found then raise exception 'request_not_found'; end if;
end;
$$;
revoke all on function public.cancel_join_request(uuid) from public;
grant execute on function public.cancel_join_request(uuid) to authenticated;

create or replace function public.leave_gym()
returns void language plpgsql security definer set search_path = public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 update public.gym_members gm set status='left',left_at=now()
  where gm.user_id=auth.uid() and gm.status='active';
 if not found then raise exception 'member_not_found'; end if;
end;
$$;
revoke all on function public.leave_gym() from public;
grant execute on function public.leave_gym() to authenticated;

create or replace function public.update_my_sharing(
 p_share_name boolean,p_share_meals boolean,p_share_reports boolean,p_share_body_stats boolean
) returns void language plpgsql security definer set search_path = public
as $$
declare v_member public.gym_members%rowtype;
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 select gm.* into v_member from public.gym_members gm where gm.user_id=auth.uid() and gm.status='active' for update;
 if not found then raise exception 'member_not_found'; end if;
 update public.gym_members gm set share_name=p_share_name,share_meals=p_share_meals,
  share_reports=p_share_reports,share_body_stats=p_share_body_stats,consent_updated_at=now() where gm.id=v_member.id;
 insert into public.gym_consent_events(gym_id,user_id,actor_user_id,share_name,share_meals,share_reports,share_body_stats,source)
  values(v_member.gym_id,auth.uid(),auth.uid(),p_share_name,p_share_meals,p_share_reports,p_share_body_stats,'member_update');
end;
$$;
revoke all on function public.update_my_sharing(boolean,boolean,boolean,boolean) from public;
grant execute on function public.update_my_sharing(boolean,boolean,boolean,boolean) to authenticated;

create or replace function public.remove_member(p_gym_id uuid,p_member_user_id uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 update public.gym_members gm set status='removed',left_at=now(),removed_by=auth.uid()
  where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active';
 if not found then raise exception 'member_not_found'; end if;
end;
$$;
revoke all on function public.remove_member(uuid,uuid) from public;
grant execute on function public.remove_member(uuid,uuid) to authenticated;

create or replace function public.rotate_join_code(p_gym_id uuid)
returns text language plpgsql security definer set search_path = public
as $$
declare v_code text;
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 loop
  v_code:='G-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  exit when not exists(select 1 from public.gyms g where g.join_code=v_code);
 end loop;
 update public.gyms g set join_code=v_code,join_code_rotated_at=now() where g.id=p_gym_id;
 return v_code;
end;
$$;
revoke all on function public.rotate_join_code(uuid) from public;
grant execute on function public.rotate_join_code(uuid) to authenticated;

create or replace function public.get_my_approval_gym_state()
returns table(gym_id uuid,gym_name text,membership_status text,request_status text,
 joined_at timestamptz,share_name boolean,share_meals boolean,share_reports boolean,
 share_body_stats boolean,gym_paused boolean,requested_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 return query
 select g.id,g.name,gm.status,null::text,gm.joined_at,gm.share_name,gm.share_meals,
  gm.share_reports,gm.share_body_stats,not public.gym_is_active(g.id),null::timestamptz
 from public.gym_members gm join public.gyms g on g.id=gm.gym_id
 where gm.user_id=auth.uid() and gm.status='active'
 union all
 select g.id,g.name,null::text,jr.status,null::timestamptz,jr.share_name,jr.share_meals,
  jr.share_reports,jr.share_body_stats,not public.gym_is_active(g.id),jr.requested_at
 from public.gym_join_requests jr join public.gyms g on g.id=jr.gym_id
 where jr.user_id=auth.uid() and jr.status='pending';
end;
$$;
revoke all on function public.get_my_approval_gym_state() from public;
grant execute on function public.get_my_approval_gym_state() to authenticated;
