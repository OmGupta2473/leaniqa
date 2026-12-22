-- Privacy-scoped reads for approval-based gym memberships.
-- All owner reads are mediated by these SECURITY DEFINER RPCs. Existing
-- promo-era RPCs remain available for legacy routes until the transition.
-- Rollback: drop gym_privacy_list_members(uuid), gym_privacy_member_detail(uuid,uuid),
-- gym_privacy_member_meals(uuid,uuid,timestamptz,timestamptz), and
-- gym_privacy_member_reports(uuid,uuid,date,date), gym_privacy_list_owned(),
-- gym_privacy_my_state(), and gym_current_user_can_join().
-- No data is changed.

create or replace function public.gym_privacy_list_owned()
returns table(gym_id uuid, gym_name text, gym_status text, billing_status text,
  current_period_end timestamptz, cancel_at_cycle_end boolean,
  last_payment_status text, join_code text, member_count bigint)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return query
  select g.id,g.name,case when public.gym_is_active(g.id) or g.status='pending_payment' then g.status else 'paused' end,b.status,b.current_period_end,b.cancel_at_cycle_end,
         b.last_payment_status,case when public.gym_is_active(g.id) then g.join_code else null end,
         case when public.gym_is_active(g.id) then (select count(*) from public.gym_members gm where gm.gym_id=g.id and gm.status='active') else null::bigint end
    from public.gyms g
    join public.gym_billing b on b.gym_id=g.id
   where public.is_gym_admin(g.id,auth.uid())
   order by g.created_at desc;
end;
$$;
revoke all on function public.gym_privacy_list_owned() from public, anon;
grant execute on function public.gym_privacy_list_owned() to authenticated;

create or replace function public.gym_current_user_can_join()
returns boolean language sql stable security definer set search_path = public
as $$ select auth.uid() is not null and public.gym_user_has_paid_tier(auth.uid()); $$;
revoke all on function public.gym_current_user_can_join() from public, anon;
grant execute on function public.gym_current_user_can_join() to authenticated;

create or replace function public.gym_privacy_my_state()
returns table(gym_id uuid,gym_name text,membership_status text,request_status text,
  request_id uuid,joined_at timestamptz,share_name boolean,share_meals boolean,
  share_reports boolean,share_body_stats boolean,gym_paused boolean,requested_at timestamptz)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  return query
  select g.id,g.name,gm.status,null::text,null::uuid,gm.joined_at,
         gm.share_name,gm.share_meals,gm.share_reports,gm.share_body_stats,
         not public.gym_is_active(g.id),null::timestamptz
    from public.gym_members gm join public.gyms g on g.id=gm.gym_id
   where gm.user_id=auth.uid() and gm.status='active'
  union all
  select g.id,g.name,null::text,jr.status,jr.id,null::timestamptz,
         jr.share_name,jr.share_meals,jr.share_reports,jr.share_body_stats,
         not public.gym_is_active(g.id),jr.requested_at
    from public.gym_join_requests jr join public.gyms g on g.id=jr.gym_id
   where jr.user_id=auth.uid() and jr.status='pending';
end;
$$;
revoke all on function public.gym_privacy_my_state() from public, anon;
grant execute on function public.gym_privacy_my_state() to authenticated;

create or replace function public.gym_privacy_list_members(p_gym_id uuid)
returns table(user_id uuid, display_name text, joined_at timestamptz,
  share_name boolean, share_meals boolean, share_reports boolean,
  share_body_stats boolean, plan_active boolean)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  return query
  select gm.user_id,
         case when gm.share_name and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id))
              then coalesce(nullif(btrim(p.name), ''), 'Member') else 'Member' end::text,
         gm.joined_at, gm.share_name, gm.share_meals, gm.share_reports,
         gm.share_body_stats,
         (gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id)
    from public.gym_members gm
    left join public.profiles p on p.id = gm.user_id
   where gm.gym_id = p_gym_id and gm.status = 'active'
   order by gm.joined_at desc;
end;
$$;
revoke all on function public.gym_privacy_list_members(uuid) from public, anon;
grant execute on function public.gym_privacy_list_members(uuid) to authenticated;

create or replace function public.gym_privacy_member_detail(p_gym_id uuid, p_member_user_id uuid)
returns table(user_id uuid, display_name text, joined_at timestamptz,
  share_name boolean, share_meals boolean, share_reports boolean,
  share_body_stats boolean, plan_active boolean, age integer,
  height numeric, weight numeric)
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  if not exists (select 1 from public.gym_members gm where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active') then
    raise exception 'member_not_found';
  end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  values(p_gym_id,auth.uid(),p_member_user_id,'member_viewed',1);
  return query
  select gm.user_id,
         case when gm.share_name and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id))
              then coalesce(nullif(btrim(p.name), ''), 'Member') else 'Member' end::text,
         gm.joined_at, gm.share_name, gm.share_meals, gm.share_reports,
         gm.share_body_stats,
         (gm.legacy and gm.legacy_membership_until > now()) or public.gym_user_has_paid_tier(gm.user_id),
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.age end,
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.height::numeric end,
         case when gm.share_body_stats and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id)) then p.weight::numeric end
    from public.gym_members gm
    left join public.profiles p on p.id=gm.user_id
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active';
end;
$$;
revoke all on function public.gym_privacy_member_detail(uuid,uuid) from public, anon;
grant execute on function public.gym_privacy_member_detail(uuid,uuid) to authenticated;

create or replace function public.gym_privacy_member_meals(
  p_gym_id uuid, p_member_user_id uuid, p_since timestamptz, p_until timestamptz
)
returns table(member_user_id uuid, meal_id uuid, meal_time timestamptz,
  meal_text text, calories numeric, protein numeric, fat numeric, carbs numeric,
  fiber numeric, meal_slot text, target_kcal numeric, protein_target numeric,
  carbs_target numeric, fat_target numeric)
language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_meals and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'meal_logs',count(*)::integer
    from public.meal_logs ml
   where ml.user_id=p_member_user_id and ml.meal_time>=greatest(v_joined,coalesce(p_since,v_joined))
     and ml.meal_time<coalesce(p_until,now());
  return query
  select ml.user_id,ml.id,ml.meal_time,ml.meal_text,ml.calories::numeric,
         ml.protein::numeric,ml.fat::numeric,ml.carbs::numeric,coalesce(ml.fiber,0)::numeric,
         ml.meal_slot,coalesce(p.target_kcal,round((p.maintenance_kcal-coalesce(g.deficit_kcal,0))/10.0)*10)::numeric,
         p.protein_target::numeric,p.carbs_target::numeric,p.fat_target::numeric
    from public.meal_logs ml
    left join public.profiles p on p.id=ml.user_id
    left join public.goals g on g.user_id=ml.user_id
   where ml.user_id=p_member_user_id and ml.meal_time>=greatest(v_joined,coalesce(p_since,v_joined))
     and ml.meal_time<coalesce(p_until,now())
   order by ml.meal_time;
end;
$$;
revoke all on function public.gym_privacy_member_meals(uuid,uuid,timestamptz,timestamptz) from public, anon;
grant execute on function public.gym_privacy_member_meals(uuid,uuid,timestamptz,timestamptz) to authenticated;

create or replace function public.gym_privacy_member_reports(
  p_gym_id uuid, p_member_user_id uuid, p_since_date date, p_until_date date
)
returns table(member_user_id uuid, week_start date, week_end date, days_with_meals integer,
  total_calories numeric, avg_calories numeric, total_protein_g numeric,
  avg_protein_g numeric, total_carbs_g numeric, avg_carbs_g numeric,
  total_fat_g numeric, avg_fat_g numeric, weekly_score integer, confidence text)
language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz; v_first_week date;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id, auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_reports and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  v_first_week := (v_joined at time zone 'Asia/Kolkata')::date;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'weekly_reports',count(*)::integer
    from public.weekly_reports wr where wr.user_id=p_member_user_id
      and wr.week_start>=greatest(v_first_week,coalesce(p_since_date,v_first_week))
      and wr.week_start<=coalesce(p_until_date,current_date);
  return query
  select wr.user_id,wr.week_start,wr.week_end,wr.days_with_meals,
         wr.total_calories::numeric,wr.avg_calories::numeric,
         wr.total_protein_g::numeric,wr.avg_protein_g::numeric,
         coalesce(mc.total_carbs,0)::numeric,
         case when wr.days_with_meals>0 then (coalesce(mc.total_carbs,0)/wr.days_with_meals)::numeric else 0::numeric end,
         coalesce(mc.total_fat,0)::numeric,
         case when wr.days_with_meals>0 then (coalesce(mc.total_fat,0)/wr.days_with_meals)::numeric else 0::numeric end,
         wr.weekly_score,wr.confidence
    from public.weekly_reports wr
    left join lateral (
      select sum(ml.carbs)::numeric total_carbs,sum(ml.fat)::numeric total_fat
        from public.meal_logs ml where ml.user_id=wr.user_id
          and ml.meal_time >= (wr.week_start::timestamp at time zone 'Asia/Kolkata')
          and ml.meal_time < ((wr.week_end+1)::timestamp at time zone 'Asia/Kolkata')
    ) mc on true
   where wr.user_id=p_member_user_id
     and wr.week_start>=greatest(v_first_week,coalesce(p_since_date,v_first_week))
     and wr.week_start<=coalesce(p_until_date,current_date)
   order by wr.week_start desc;
end;
$$;
revoke all on function public.gym_privacy_member_reports(uuid,uuid,date,date) from public, anon;
grant execute on function public.gym_privacy_member_reports(uuid,uuid,date,date) to authenticated;
