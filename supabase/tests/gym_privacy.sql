begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_other_owner uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid();
 v_gym uuid; v_other_gym uuid; v_paused uuid; v_joined timestamptz:=now()-interval '3 days';
 v_before integer; v_after integer; v_rows integer;
begin
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@privacy.test','',now(),now(),now(),'authenticated','authenticated'),
 (v_other_owner,v_other_owner||'@privacy.test','',now(),now(),now(),'authenticated','authenticated'),
 (v_member,v_member||'@privacy.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target)
 values(v_owner,v_owner||'@privacy.test','Owner',30,'male',175,75,'moderate',2400,140),
 (v_other_owner,v_other_owner||'@privacy.test','Other Owner',30,'male',175,75,'moderate',2400,140),
 (v_member,v_member||'@privacy.test','Private Member',27,'female',165,62,'moderate',1900,110);
 perform public.provision_subscription(p_user_id:=v_member,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Privacy active',v_owner||'@privacy.test',v_owner,'active','G-PRIVACY1') returning id into v_gym;
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Privacy other',v_other_owner||'@privacy.test',v_other_owner,'active','G-PRIVACY2') returning id into v_other_gym;
 insert into public.gyms(name,owner_email,owner_id,status)
 values('Privacy paused',v_owner||'@privacy.test',v_owner,'paused') returning id into v_paused;
 insert into public.gym_owners(gym_id,user_id,role) values(v_gym,v_owner,'creator'),(v_other_gym,v_other_owner,'creator'),(v_paused,v_owner,'creator');
 insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id)
 values(v_gym,'active',now()+interval '30 days','sub_privacy_1'),(v_other_gym,'active',now()+interval '30 days','sub_privacy_2'),(v_paused,'expired',now()-interval '2 days','sub_privacy_3');
 insert into public.gym_members(gym_id,user_id,status,joined_at,share_name,share_meals,share_reports,share_body_stats,consent_updated_at)
 values(v_gym,v_member,'active',v_joined,true,true,true,true,now());
 insert into public.meal_logs(user_id,meal_text,calories,protein,fat,carbs,meal_time)
 values(v_member,'Before approval',500,20,10,60,v_joined-interval '1 day'),
 (v_member,'After approval',600,30,12,70,v_joined+interval '1 day');
 insert into public.weekly_reports(user_id,week_start,week_end)
 values(v_member,(v_joined at time zone 'Asia/Kolkata')::date-7,(v_joined at time zone 'Asia/Kolkata')::date-1),
 (v_member,(v_joined at time zone 'Asia/Kolkata')::date,(v_joined at time zone 'Asia/Kolkata')::date+6);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 if not exists(select 1 from public.gym_privacy_list_members(v_gym) m where m.user_id=v_member and m.display_name='Private Member') then raise exception 'consented name missing'; end if;
 select count(*) into v_rows from public.gym_privacy_member_meals(v_gym,v_member,now()-interval '10 days',now());
 if v_rows<>1 then raise exception 'meal window did not clamp at joined_at'; end if;
 select count(*) into v_rows from public.gym_privacy_member_reports(v_gym,v_member,current_date-30,current_date);
 if v_rows<>1 then raise exception 'report week before IST join date leaked'; end if;
 if not exists(select 1 from public.gym_privacy_member_detail(v_gym,v_member) d where d.age=27 and d.height=165 and d.weight=62) then raise exception 'consented body stats missing'; end if;
 perform set_config('request.jwt.claim.sub',v_other_owner::text,true);
 begin perform * from public.gym_privacy_list_members(v_gym); raise exception 'another gym owner read member list';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform public.update_my_sharing(false,false,false,false);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 if not exists(select 1 from public.gym_privacy_list_members(v_gym) m where m.user_id=v_member and m.display_name='Member' and not m.share_name) then raise exception 'name consent revocation not applied'; end if;
 begin perform * from public.gym_privacy_member_meals(v_gym,v_member,now()-interval '10 days',now()); raise exception 'revoked meal consent still allowed';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_reports(v_gym,v_member,current_date-30,current_date); raise exception 'revoked report consent still allowed';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 if not exists(select 1 from public.gym_privacy_member_detail(v_gym,v_member) d where d.age is null and d.height is null and d.weight is null) then raise exception 'revoked body consent still exposed'; end if;
 update public.gym_members gm set status='removed',left_at=now() where gm.gym_id=v_gym and gm.user_id=v_member;
 begin perform * from public.gym_privacy_member_detail(v_gym,v_member); raise exception 'removed member detail still available';
 exception when others then if sqlerrm not like '%member_not_found%' then raise; end if; end;
 begin perform * from public.gym_privacy_list_members(v_paused); raise exception 'paused gym list was available';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
 insert into public.gym_members(gym_id,user_id,status,joined_at,share_name,share_meals,share_reports,share_body_stats)
 values(v_gym,v_member,'active',now(),true,true,true,true);
 perform public.provision_subscription(p_user_id:=v_member,p_source:='manual',p_plan:='discipline',p_status:='expired',p_access_type:='subscription',p_current_period_end:=now()-interval '1 day');
 if public.gym_user_has_paid_tier(v_member) then raise exception 'expired member plan remained eligible'; end if;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 if not exists(select 1 from public.gym_privacy_list_members(v_gym) m where m.user_id=v_member and m.display_name='Member' and not m.plan_active) then raise exception 'lapsed member name or eligibility was not locked'; end if;
 if not exists(select 1 from public.gym_privacy_member_detail(v_gym,v_member) d where d.age is null and d.height is null and d.weight is null) then raise exception 'lapsed member body stats remained exposed'; end if;
 begin perform * from public.gym_privacy_member_meals(v_gym,v_member,now()-interval '10 days',now()); raise exception 'lapsed member meals remained shared';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 update public.gym_billing b set status='expired',current_period_end=now()-interval '25 hours' where b.gym_id=v_gym;
 update public.gyms g set status='paused' where g.id=v_gym;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 if not exists(select 1 from public.get_my_approval_gym_state() s where s.gym_id=v_gym and s.gym_paused) then raise exception 'member paused notice state missing'; end if;
end $$;
rollback;
