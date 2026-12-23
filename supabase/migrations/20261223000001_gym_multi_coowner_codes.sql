-- Expand the existing single co-owner invite feature to five single-use codes.
-- Rollback: restore the prior uniqueness constraints and invite functions only
-- after removing excess co-owners and revoking all but one unused code per gym.

alter table public.gym_co_owners drop constraint if exists gym_co_owners_pkey;
alter table public.gym_co_owners drop constraint if exists gym_co_owners_user_id_key;
alter table public.gym_co_owners drop constraint if exists gym_co_owners_gym_id_key;
alter table public.gym_co_owners add constraint gym_co_owners_pkey primary key (gym_id,user_id);
alter table public.gym_coowner_invites add column if not exists code text;
drop index if exists public.gym_coowner_invites_one_active;
create unique index if not exists gym_coowner_invites_code_hash_unique on public.gym_coowner_invites(code_hash);
create unique index if not exists gym_coowner_invites_code_unique on public.gym_coowner_invites(code) where code is not null;

create table if not exists public.gym_coowner_join_attempts(
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default now()
);
create index if not exists gym_coowner_join_attempts_window on public.gym_coowner_join_attempts(user_id,attempted_at desc);
alter table public.gym_coowner_join_attempts enable row level security;
revoke all on public.gym_coowner_join_attempts from public,anon,authenticated;
grant all on public.gym_coowner_join_attempts to service_role;
alter table public.gym_coowner_invites enable row level security;
drop policy if exists gym_coowner_invites_admin_select on public.gym_coowner_invites;
revoke all on public.gym_coowner_invites from public,anon,authenticated;
grant all on public.gym_coowner_invites to service_role;

-- OWNER ONLY: create unused co-owner codes. Up to five live codes per gym.
create or replace function public.create_coowner_code(p_gym_id uuid)
returns text language plpgsql security definer set search_path=public,extensions
as $$
declare v_uid uuid:=auth.uid(); v_code text; v_hash text; v_live integer;
begin
 if v_uid is null then raise exception 'not_authenticated'; end if;
 perform 1 from public.gyms g where g.id=p_gym_id and g.owner_id=v_uid for update;
 if not found then raise exception 'not_gym_owner'; end if;
 select count(*) into v_live from public.gym_coowner_invites i
  where i.gym_id=p_gym_id and i.redeemed_at is null
    and i.revoked_at is null and i.expires_at>now();
 if v_live>=5 then raise exception 'coowner_code_limit'; end if;
 loop
  v_code:='C-'||upper(substr(encode(gen_random_bytes(12),'hex'),1,20));
  exit when not exists(select 1 from public.gym_coowner_invites i where i.code=v_code or i.code_hash=encode(sha256(v_code::bytea),'hex'));
 end loop;
 v_hash:=encode(sha256(v_code::bytea),'hex');
 insert into public.gym_coowner_invites(gym_id,code_hash,code,created_by,expires_at)
 values(p_gym_id,v_hash,v_code,v_uid,now()+interval '30 days');
 return v_code;
end $$;
revoke all on function public.create_coowner_code(uuid) from public,anon;
grant execute on function public.create_coowner_code(uuid) to authenticated;

-- Compatibility alias: owner-only and subject to the same five-live-code limit.
create or replace function public.create_coowner_invite(p_gym_id uuid)
returns text language sql security definer set search_path=public,extensions
as $$ select public.create_coowner_code(p_gym_id); $$;
revoke all on function public.create_coowner_invite(uuid) from public,anon;
grant execute on function public.create_coowner_invite(uuid) to authenticated;

create or replace function public.list_coowner_codes(p_gym_id uuid)
returns table(code_id uuid,code text,status text,redeemed_by_name text,redeemed_by_user_id uuid,created_at timestamptz)
language plpgsql security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then raise exception 'not_gym_owner'; end if;
 return query select i.id,i.code,
   case when i.redeemed_at is not null then 'used' when i.revoked_at is not null or i.expires_at<=now() then 'revoked' else 'unused' end,
   case when i.redeemed_at is not null then coalesce(p.name,'Member') else null end,i.redeemed_by,
   i.created_at
 from public.gym_coowner_invites i left join public.profiles p on p.id=i.redeemed_by
 where i.gym_id=p_gym_id order by i.created_at desc;
end $$;
revoke all on function public.list_coowner_codes(uuid) from public,anon;
grant execute on function public.list_coowner_codes(uuid) to authenticated;

-- OWNER ONLY: revoke an unused code.
create or replace function public.revoke_coowner_code(p_code_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 update public.gym_coowner_invites i set revoked_at=now()
  where i.id=p_code_id and i.redeemed_at is null and i.revoked_at is null
    and exists(select 1 from public.gyms g where g.id=i.gym_id and g.owner_id=auth.uid());
 if not found then raise exception 'coowner_code_not_found'; end if;
end $$;
revoke all on function public.revoke_coowner_code(uuid) from public,anon;
grant execute on function public.revoke_coowner_code(uuid) to authenticated;

-- New return-valued RPC persists failed-attempt counters instead of raising,
-- since a raised exception would roll back the rate-limit write.
create or replace function public.redeem_coowner_code(p_code text)
returns text language plpgsql security definer set search_path=public,extensions
as $$
declare v_uid uuid:=auth.uid(); v_code text; v_hash text; v_invite public.gym_coowner_invites%rowtype; v_count integer;
begin
 if v_uid is null then return 'not_authenticated'; end if;
 v_code:=upper(btrim(coalesce(p_code,'')));
 perform pg_advisory_xact_lock(hashtextextended(v_uid::text,0));
 if v_code='' then insert into public.gym_coowner_join_attempts(user_id) values(v_uid); return 'invalid_code'; end if;
 delete from public.gym_coowner_join_attempts a where a.user_id=v_uid and a.attempted_at<now()-interval '1 hour';
 select count(*) into v_count from public.gym_coowner_join_attempts a where a.user_id=v_uid;
 if v_count>=10 then return 'code_rate_limited'; end if;
 v_hash:=encode(sha256(v_code::bytea),'hex');
 select i.* into v_invite from public.gym_coowner_invites i where i.code_hash=v_hash and i.redeemed_at is null and i.revoked_at is null and i.expires_at>now() for update;
 if not found then insert into public.gym_coowner_join_attempts(user_id) values(v_uid); return 'invalid_code'; end if;
 perform 1 from public.gyms g where g.id=v_invite.gym_id and g.status<>'closed' for update;
 if not found or not public.gym_is_active(v_invite.gym_id) then return 'gym_paused'; end if;
 if exists(select 1 from public.gyms g where g.id=v_invite.gym_id and g.owner_id=v_uid) then return 'cannot_be_owner'; end if;
 if exists(select 1 from public.gym_members m where m.gym_id=v_invite.gym_id and m.user_id=v_uid and m.status='active') or exists(select 1 from public.promo_redemptions r where r.gym_id=v_invite.gym_id and r.user_id=v_uid and r.membership_until>now()) then return 'already_member'; end if;
 if exists(select 1 from public.gym_co_owners c where c.gym_id=v_invite.gym_id and c.user_id=v_uid) then return 'already_coowner'; end if;
 update public.gym_coowner_invites i set redeemed_by=v_uid,redeemed_at=now() where i.id=v_invite.id and i.redeemed_at is null;
 if not found then return 'invalid_code'; end if;
 insert into public.gym_co_owners(gym_id,user_id,invited_by) values(v_invite.gym_id,v_uid,v_invite.created_by);
 return 'redeemed';
end $$;
revoke all on function public.redeem_coowner_code(text) from public,anon;
grant execute on function public.redeem_coowner_code(text) to authenticated;

-- Compatibility alias; same atomic, result-based redemption behavior.
drop function if exists public.redeem_coowner_invite(text);
create or replace function public.redeem_coowner_invite(p_code text)
returns text language sql security definer set search_path=public,extensions
as $$ select public.redeem_coowner_code(p_code); $$;
revoke all on function public.redeem_coowner_invite(text) from public,anon;
grant execute on function public.redeem_coowner_invite(text) to authenticated;

-- OWNER ONLY: remove one specified co-owner.
create or replace function public.remove_coowner(p_gym_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then raise exception 'not_gym_owner'; end if;
 delete from public.gym_co_owners c where c.gym_id=p_gym_id and c.user_id=p_user_id;
 if not found then raise exception 'not_coowner'; end if;
end $$;
revoke all on function public.remove_coowner(uuid,uuid) from public,anon;
grant execute on function public.remove_coowner(uuid,uuid) to authenticated;

-- Legacy one-argument RPC: owner-only and removes at most one row.
create or replace function public.remove_coowner(p_gym_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
declare v_user uuid;
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then raise exception 'not_gym_owner'; end if;
 select c.user_id into v_user from public.gym_co_owners c where c.gym_id=p_gym_id order by c.created_at limit 1;
 if v_user is not null then delete from public.gym_co_owners c where c.gym_id=p_gym_id and c.user_id=v_user; end if;
end $$;
revoke all on function public.remove_coowner(uuid) from public,anon;
grant execute on function public.remove_coowner(uuid) to authenticated;

-- CO-OWNER ONLY: leave one gym.
create or replace function public.leave_as_coowner(p_gym_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 delete from public.gym_co_owners c
 where c.gym_id=p_gym_id and c.user_id=auth.uid();
 if not found then raise exception 'not_coowner'; end if;
end $$;
revoke all on function public.leave_as_coowner(uuid) from public,anon;
grant execute on function public.leave_as_coowner(uuid) to authenticated;

create or replace function public.gym_privacy_list_owned()
returns table(gym_id uuid,gym_name text,gym_status text,billing_status text,
 current_period_end timestamptz,cancel_at_cycle_end boolean,last_payment_status text,
 join_code text,member_count bigint)
language plpgsql security definer set search_path=public
as $$
begin
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 return query select g.id as gym_id,g.name as gym_name,
   case when public.gym_is_active(g.id) or g.status='pending_payment' then g.status else 'paused' end,
   case when g.owner_id=auth.uid() then b.status else null end,
   case when g.owner_id=auth.uid() then b.current_period_end else null end,
   case when g.owner_id=auth.uid() then b.cancel_at_cycle_end else null end,
   case when g.owner_id=auth.uid() then b.last_payment_status else null end,
   case when g.owner_id=auth.uid() and public.gym_is_active(g.id) then g.join_code else null end,
   case when public.gym_is_active(g.id) then (select count(*) from public.gym_members gm where gm.gym_id=g.id and gm.status='active') else null::bigint end
 from public.gyms g join public.gym_billing b on b.gym_id=g.id
 where public.is_gym_admin(g.id,auth.uid()) order by g.created_at desc;
end $$;
revoke all on function public.gym_privacy_list_owned() from public,anon;
grant execute on function public.gym_privacy_list_owned() to authenticated;

create or replace function public.rotate_join_code(p_gym_id uuid)
returns text language plpgsql security definer set search_path=public
as $$
declare v_uid uuid:=auth.uid(); v_code text;
begin
 if v_uid is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=v_uid) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 loop
  v_code:='G-'||upper(replace(gen_random_uuid()::text,'-',''));
  exit when not exists(select 1 from public.gyms g where g.join_code=v_code);
 end loop;
 update public.gyms g set join_code=v_code,join_code_rotated_at=now() where g.id=p_gym_id;
 return v_code;
end $$;
revoke all on function public.rotate_join_code(uuid) from public,anon;
grant execute on function public.rotate_join_code(uuid) to authenticated;
