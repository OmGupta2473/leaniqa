-- Co-owner permission hardening.
-- Owner-only: create/revoke co-owner codes, remove co-owner, member codes,
-- gym settings/name, gym deletion, billing, payments, subscriptions, and removal of regular members.
-- Owner and co-owner: join requests, member list/detail, privacy read RPCs,
-- and read-only meal/weekly report views.

create or replace function public.generate_promo_code(
  p_gym_id uuid,p_duration_days int default 30,p_max_redemptions int default 5,p_custom_code text default null
) returns table(promo_code_id uuid,code text)
language plpgsql security definer set search_path=public
as $$
declare v_uid uuid:=auth.uid(); v_code text; v_id uuid; v_live integer;
begin
 -- OWNER ONLY
 if v_uid is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=v_uid) then raise exception 'not_gym_owner'; end if;
 if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;
 if coalesce(p_duration_days,30)<>30 then raise exception 'invalid_duration_v1'; end if;
 if coalesce(p_max_redemptions,5)<>5 then raise exception 'invalid_max_redemptions_v1'; end if;
 if p_custom_code is not null then raise exception 'custom_code_not_allowed_v1'; end if;
 select count(*) into v_live from public.promo_codes pc
 where pc.gym_id=p_gym_id and pc.active=true
   and (pc.max_redemptions is null or pc.current_redemptions<pc.max_redemptions);
 if v_live>=2 then raise exception 'max_active_codes'; end if;
 loop
  v_code:='G-'||upper(substr(md5(random()::text||clock_timestamp()::text||gen_random_uuid()::text),1,8));
  exit when not exists(select 1 from public.promo_codes pc where upper(pc.code)=v_code);
 end loop;
 insert into public.promo_codes(gym_id,code,duration_days,max_redemptions)
 values(p_gym_id,v_code,30,5) returning id into v_id;
 return query select v_id,v_code;
end $$;
revoke all on function public.generate_promo_code(uuid,int,int,text) from public,anon;
grant execute on function public.generate_promo_code(uuid,int,int,text) to authenticated;

create or replace function public.toggle_promo_code(p_code_id uuid,p_active boolean)
returns public.promo_codes language plpgsql security definer set search_path=public
as $$
declare v_gym_id uuid; v_code public.promo_codes;
begin
 -- OWNER ONLY
 select pc.gym_id into v_gym_id from public.promo_codes pc where pc.id=p_code_id;
 if v_gym_id is null or not exists(select 1 from public.gyms g where g.id=v_gym_id and g.owner_id=auth.uid()) then
  raise exception 'not_gym_owner' using errcode='42501';
 end if;
 if not public.gym_owner_has_active_plan(v_gym_id) then raise exception 'subscription_required'; end if;
 update public.promo_codes pc set active=p_active where pc.id=p_code_id returning * into v_code;
 return v_code;
end $$;
revoke all on function public.toggle_promo_code(uuid,boolean) from public,anon;
grant execute on function public.toggle_promo_code(uuid,boolean) to authenticated;

create or replace function public.update_gym_settings(p_gym_id uuid,p_name text,p_max_members integer)
returns public.gyms language plpgsql security definer set search_path=public
as $$
declare v_gym public.gyms;
begin
 -- OWNER ONLY
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then
  raise exception 'not_gym_owner' using errcode='42501';
 end if;
 if not public.gym_owner_has_active_plan(p_gym_id) then raise exception 'subscription_required'; end if;
 if p_name is null or length(btrim(p_name))=0 then raise exception 'invalid_name'; end if;
 if p_max_members is not null and p_max_members<1 then raise exception 'invalid_capacity'; end if;
 if p_max_members is not null and p_max_members<(select count(*) from public.promo_redemptions pr where pr.gym_id=p_gym_id and pr.membership_until>now()) then
  raise exception 'capacity_below_current';
 end if;
 update public.gyms g set name=btrim(p_name),max_members=p_max_members where g.id=p_gym_id returning * into v_gym;
 return v_gym;
end $$;
revoke all on function public.update_gym_settings(uuid,text,integer) from public,anon;
grant execute on function public.update_gym_settings(uuid,text,integer) to authenticated;

create or replace function public.remove_member(p_gym_id uuid,p_member_user_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
begin
 -- OWNER ONLY
 if auth.uid() is null then raise exception 'not_authenticated'; end if;
 if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then raise exception 'not_gym_owner'; end if;
 if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
 update public.gym_members gm set status='removed',left_at=now(),removed_by=auth.uid()
 where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active';
 if not found then raise exception 'member_not_found'; end if;
end $$;
revoke all on function public.remove_member(uuid,uuid) from public,anon;
grant execute on function public.remove_member(uuid,uuid) to authenticated;

-- OWNER AND CO-OWNER comments for the audited approval/read RPCs.
comment on function public.list_join_requests(uuid) is 'OWNER AND CO-OWNER: list pending join requests for an active gym.';
comment on function public.decide_join_request(uuid,boolean) is 'OWNER AND CO-OWNER: approve or reject join requests for an active gym.';
comment on function public.gym_privacy_list_members(uuid) is 'OWNER AND CO-OWNER: list active gym members with consent rules.';
comment on function public.gym_privacy_member_detail(uuid,uuid) is 'OWNER AND CO-OWNER: read one member detail with consent rules.';
comment on function public.gym_privacy_member_meals(uuid,uuid,timestamptz,timestamptz) is 'OWNER AND CO-OWNER: read-only member meal data.';
comment on function public.gym_privacy_member_reports(uuid,uuid,date,date) is 'OWNER AND CO-OWNER: read-only member weekly reports.';
comment on function public.gym_privacy_member_meal_page_items(uuid,uuid,timestamptz,timestamptz) is 'OWNER AND CO-OWNER: read-only member meal page items.';
comment on function public.gym_privacy_member_report_rows(uuid,uuid,date,date) is 'OWNER AND CO-OWNER: read-only member weekly report rows.';

-- RLS for these tables is owner-only. Co-owner data access stays in audited SECURITY DEFINER RPCs.
drop policy if exists promo_codes_owner_select on public.promo_codes;
create policy promo_codes_owner_select on public.promo_codes
for select to authenticated
using (exists(select 1 from public.gyms g where g.id=gym_id and g.owner_id=auth.uid()));

drop policy if exists gyms_owner_select on public.gyms;
create policy gyms_owner_select on public.gyms
for select to authenticated
using (owner_id=auth.uid());
