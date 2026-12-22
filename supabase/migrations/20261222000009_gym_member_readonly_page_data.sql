-- Read models used by the real Meals and Weekly Report pages in gym-owner
-- viewer mode. All access remains behind active membership, billing, plan and
-- per-category consent checks. No direct table grants are added.
-- Rollback: DROP the seven gym_privacy_member_* functions declared below.

create or replace function public.gym_privacy_member_meal_page_items(
  p_gym_id uuid, p_member_user_id uuid, p_since timestamptz, p_until timestamptz
) returns table(
  id uuid, user_id uuid, meal_text text, calories numeric, protein numeric,
  fat numeric, carbs numeric, fiber numeric, meal_time timestamptz, tip text,
  meal_slot text, meal_source text
) language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_meals
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'meal_logs',count(*)::integer
    from public.meal_logs ml where ml.user_id=p_member_user_id
      and ml.meal_time>=greatest(v_joined,coalesce(p_since,v_joined)) and ml.meal_time<coalesce(p_until,now());
  return query
  select ml.id,ml.user_id,ml.meal_text,ml.calories::numeric,ml.protein::numeric,
         ml.fat::numeric,ml.carbs::numeric,coalesce(ml.fiber,0)::numeric,
         ml.meal_time,ml.tip,ml.meal_slot,ml.meal_source
    from public.meal_logs ml
   where ml.user_id=p_member_user_id
     and ml.meal_time>=greatest(v_joined,coalesce(p_since,v_joined))
     and ml.meal_time<coalesce(p_until,now())
   order by ml.meal_time;
end;
$$;
revoke all on function public.gym_privacy_member_meal_page_items(uuid,uuid,timestamptz,timestamptz) from public,anon;
grant execute on function public.gym_privacy_member_meal_page_items(uuid,uuid,timestamptz,timestamptz) to authenticated;

create or replace function public.gym_privacy_member_meal_context(
  p_gym_id uuid, p_member_user_id uuid
) returns table(
  joined_at timestamptz, goal_type text, target_kcal numeric,
  protein_target numeric, carbs_target numeric, fat_target numeric,
  first_meal_date date
) language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_meals
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  values(p_gym_id,auth.uid(),p_member_user_id,'meal_logs',1);
  return query
  select v_joined,g.goal_type::text,p.target_kcal::numeric,p.protein_target::numeric,
         p.carbs_target::numeric,p.fat_target::numeric,
         (select min(ml.meal_time at time zone 'Asia/Kolkata')::date
            from public.meal_logs ml
           where ml.user_id=p_member_user_id and ml.meal_time>=v_joined)
    from public.profiles p
    left join public.goals g on g.user_id=p_member_user_id
   where p.id=p_member_user_id;
end;
$$;
revoke all on function public.gym_privacy_member_meal_context(uuid,uuid) from public,anon;
grant execute on function public.gym_privacy_member_meal_context(uuid,uuid) to authenticated;

create or replace function public.gym_privacy_member_daily_metrics(
  p_gym_id uuid, p_member_user_id uuid, p_since date, p_until date
) returns table(
  user_id uuid, date date, target_calories numeric, actual_calories numeric,
  target_protein numeric, actual_protein numeric, score integer, goal_type text
) language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz; v_first_date date;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_meals
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  v_first_date := (v_joined at time zone 'Asia/Kolkata')::date;
  return query
  select p_member_user_id,(ml.meal_time at time zone 'Asia/Kolkata')::date,
         coalesce(p.target_kcal,0)::numeric,sum(ml.calories)::numeric,
         coalesce(p.protein_target,0)::numeric,sum(ml.protein)::numeric,
         0::integer,g.goal_type::text
    from public.meal_logs ml
    join public.profiles p on p.id=ml.user_id
    left join public.goals g on g.user_id=p_member_user_id
   where ml.user_id=p_member_user_id
     and ml.meal_time>=greatest(v_joined,coalesce(p_since,v_first_date)::timestamp at time zone 'Asia/Kolkata')
     and ml.meal_time<(coalesce(p_until,current_date)+1)::timestamp at time zone 'Asia/Kolkata'
   group by (ml.meal_time at time zone 'Asia/Kolkata')::date,p.target_kcal,p.protein_target,g.goal_type
   order by (ml.meal_time at time zone 'Asia/Kolkata')::date;
end;
$$;
revoke all on function public.gym_privacy_member_daily_metrics(uuid,uuid,date,date) from public,anon;
grant execute on function public.gym_privacy_member_daily_metrics(uuid,uuid,date,date) to authenticated;

create or replace function public.gym_privacy_member_weight_logs(
  p_gym_id uuid, p_member_user_id uuid, p_since date, p_until date
) returns table(date date, weight numeric, body_fat numeric)
language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_reports and gm.share_body_stats
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'weekly_reports',count(*)::integer
    from public.weight_logs wl where wl.user_id=p_member_user_id
      and wl.date>=greatest((v_joined at time zone 'Asia/Kolkata')::date,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date))
      and wl.date<=coalesce(p_until,current_date);
  return query
  select wl.date,wl.weight,wl.body_fat from public.weight_logs wl
   where wl.user_id=p_member_user_id
     and wl.date>=greatest((v_joined at time zone 'Asia/Kolkata')::date,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date))
     and wl.date<=coalesce(p_until,current_date)
   order by wl.date;
end;
$$;
revoke all on function public.gym_privacy_member_weight_logs(uuid,uuid,date,date) from public,anon;
grant execute on function public.gym_privacy_member_weight_logs(uuid,uuid,date,date) to authenticated;

create or replace function public.gym_privacy_member_report_context(
  p_gym_id uuid, p_member_user_id uuid
) returns table(joined_at timestamptz, target_kcal numeric, protein_target numeric, carbs_target numeric, fat_target numeric)
language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_reports
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  return query select v_joined,p.target_kcal::numeric,p.protein_target::numeric,p.carbs_target::numeric,p.fat_target::numeric
    from public.profiles p where p.id=p_member_user_id;
end;
$$;
revoke all on function public.gym_privacy_member_report_context(uuid,uuid) from public,anon;
grant execute on function public.gym_privacy_member_report_context(uuid,uuid) to authenticated;

-- Per-day aggregates let the report mirror calculate its live week and trend
-- charts without exposing meal names/items when share_meals is off.
create or replace function public.gym_privacy_member_report_daily_data(
  p_gym_id uuid, p_member_user_id uuid, p_since date, p_until date
) returns table(date date, calories numeric, protein_g numeric, carbs_g numeric, fat_g numeric, weight numeric, body_fat numeric)
language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz; v_body_consent boolean;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at,gm.share_body_stats into v_joined,v_body_consent from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_reports
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'weekly_reports',count(*)::integer
    from public.meal_logs ml where ml.user_id=p_member_user_id and ml.meal_time>=greatest(v_joined,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata')
      and ml.meal_time<(coalesce(p_until,current_date)+1)::timestamp at time zone 'Asia/Kolkata';
  return query
  with meal_days as (
    select (ml.meal_time at time zone 'Asia/Kolkata')::date as day_date,
           sum(ml.calories)::numeric as day_calories,sum(ml.protein)::numeric as day_protein,
           sum(ml.carbs)::numeric as day_carbs,sum(ml.fat)::numeric as day_fat
      from public.meal_logs ml
     where ml.user_id=p_member_user_id
       and ml.meal_time>=greatest(v_joined,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata')
       and ml.meal_time<(coalesce(p_until,current_date)+1)::timestamp at time zone 'Asia/Kolkata'
     group by (ml.meal_time at time zone 'Asia/Kolkata')::date
  )
  select md.day_date,md.day_calories,md.day_protein,md.day_carbs,md.day_fat,
         case when v_body_consent then max(wl.weight) else null::numeric end,
         case when v_body_consent then max(wl.body_fat) else null::numeric end
    from meal_days md
    left join public.weight_logs wl on wl.user_id=p_member_user_id and wl.date=md.day_date
      and wl.date>=(v_joined at time zone 'Asia/Kolkata')::date
   group by md.day_date,md.day_calories,md.day_protein,md.day_carbs,md.day_fat
   order by md.day_date;
end;
$$;
revoke all on function public.gym_privacy_member_report_daily_data(uuid,uuid,date,date) from public,anon;
grant execute on function public.gym_privacy_member_report_daily_data(uuid,uuid,date,date) to authenticated;

create or replace function public.gym_privacy_member_report_rows(
  p_gym_id uuid, p_member_user_id uuid, p_since date, p_until date
) returns table(
  id uuid,user_id uuid,week_start date,week_end date,status text,days_with_meals integer,days_with_weight integer,
  total_calories numeric,avg_calories numeric,target_calories numeric,total_protein_g numeric,avg_protein_g numeric,target_protein_g numeric,
  total_carbs_g numeric,avg_carbs_g numeric,target_carbs_g numeric,total_fat_g numeric,avg_fat_g numeric,target_fat_g numeric,
  weekly_score integer,confidence text,day_summaries jsonb,computed_at timestamptz,finalized_at timestamptz,created_at timestamptz,updated_at timestamptz
) language plpgsql security definer set search_path = public
as $$
declare v_joined timestamptz;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_gym_admin(p_gym_id,auth.uid()) then raise exception 'not_gym_owner'; end if;
  if not public.gym_is_active(p_gym_id) then raise exception 'gym_paused'; end if;
  select gm.joined_at into v_joined from public.gym_members gm
   where gm.gym_id=p_gym_id and gm.user_id=p_member_user_id and gm.status='active'
     and gm.share_reports
     and ((gm.legacy and gm.legacy_membership_until>now()) or public.gym_user_has_paid_tier(gm.user_id));
  if v_joined is null then raise exception 'member_not_sharing'; end if;
  insert into public.gym_member_access_log(gym_id,owner_id,member_user_id,resource_kind,row_count)
  select p_gym_id,auth.uid(),p_member_user_id,'weekly_reports',count(*)::integer
    from public.weekly_reports wr where wr.user_id=p_member_user_id
      and wr.week_start>=greatest((v_joined at time zone 'Asia/Kolkata')::date,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date))
      and wr.week_start<=coalesce(p_until,current_date);
  return query
  select wr.id,wr.user_id,wr.week_start,wr.week_end,wr.status,wr.days_with_meals,wr.days_with_weight,
         wr.total_calories,wr.avg_calories,wr.target_calories,wr.total_protein_g,wr.avg_protein_g,wr.target_protein_g,
         wr.total_carbs_g,wr.avg_carbs_g,wr.target_carbs_g,wr.total_fat_g,wr.avg_fat_g,wr.target_fat_g,
         wr.weekly_score,wr.confidence,wr.day_summaries,wr.computed_at,wr.finalized_at,wr.created_at,wr.updated_at
    from public.weekly_reports wr where wr.user_id=p_member_user_id
      and wr.week_start>=greatest((v_joined at time zone 'Asia/Kolkata')::date,coalesce(p_since,(v_joined at time zone 'Asia/Kolkata')::date))
      and wr.week_start<=coalesce(p_until,current_date)
   order by wr.week_start desc;
end;
$$;
revoke all on function public.gym_privacy_member_report_rows(uuid,uuid,date,date) from public,anon;
grant execute on function public.gym_privacy_member_report_rows(uuid,uuid,date,date) to authenticated;

