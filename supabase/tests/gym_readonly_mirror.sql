begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_other uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid();
 v_gym uuid; v_other_gym uuid; v_paused uuid; v_joined timestamptz:=now()-interval '4 days';
 v_rows integer; v_context record;
begin
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@mirror.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_other,v_other||'@mirror.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_member,v_member||'@mirror.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target,target_kcal,carbs_target,fat_target)
 values(v_owner,v_owner||'@mirror.test','Owner',30,'male',175,75,'moderate',2400,140,2000,200,60),
       (v_other,v_other||'@mirror.test','Other',30,'male',175,75,'moderate',2400,140,2000,200,60),
       (v_member,v_member||'@mirror.test','Member name',27,'female',165,62,'moderate',1900,110,1800,190,55);
 insert into public.goals(user_id,current_bf,target_bf,strategy,target_date,goal_type)
 values(v_member,25,20,'steady',current_date+90,'cut');
 perform public.provision_subscription(p_user_id:=v_member,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Mirror active',v_owner||'@mirror.test',v_owner,'active','G-MIRROR1') returning id into v_gym;
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Mirror other',v_other||'@mirror.test',v_other,'active','G-MIRROR2') returning id into v_other_gym;
 insert into public.gyms(name,owner_email,owner_id,status)
 values('Mirror paused',v_owner||'@mirror.test',v_owner,'paused') returning id into v_paused;
 insert into public.gym_owners(gym_id,user_id,role) values(v_gym,v_owner,'creator'),(v_other_gym,v_other,'creator'),(v_paused,v_owner,'creator');
 insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id)
 values(v_gym,'active',now()+interval '30 days','sub_mirror_1'),(v_other_gym,'active',now()+interval '30 days','sub_mirror_2'),(v_paused,'expired',now()-interval '2 days','sub_mirror_3');
 insert into public.gym_members(gym_id,user_id,status,joined_at,share_name,share_meals,share_reports,share_body_stats,consent_updated_at)
 values(v_gym,v_member,'active',v_joined,true,true,true,true,now());
 insert into public.meal_logs(user_id,meal_text,calories,protein,fat,carbs,meal_time)
 values(v_member,'Before join',500,20,10,60,v_joined-interval '1 day'),(v_member,'After join',600,30,12,70,v_joined+interval '1 day');
 insert into public.weight_logs(user_id,weight,date)
 values(v_member,62,(v_joined at time zone 'Asia/Kolkata')::date-1),(v_member,61,current_date);
 insert into public.weekly_reports(user_id,week_start,week_end)
 values(v_member,(v_joined at time zone 'Asia/Kolkata')::date-7,(v_joined at time zone 'Asia/Kolkata')::date-1),
       (v_member,(v_joined at time zone 'Asia/Kolkata')::date,(v_joined at time zone 'Asia/Kolkata')::date+6);

 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 select * into v_context from public.gym_privacy_member_meal_context(v_gym,v_member);
 if v_context.target_kcal<>1800 or v_context.protein_target<>110 or v_context.goal_type<>'cut' then raise exception 'meal context targets were not returned'; end if;
 select count(*) into v_rows from public.gym_privacy_member_meal_page_items(v_gym,v_member,v_joined-interval '30 days',now());
 if v_rows<>1 then raise exception 'meal page items did not clamp before joined_at: %',v_rows; end if;
 if not exists(select 1 from public.gym_privacy_member_meal_page_items(v_gym,v_member,v_joined-interval '30 days',now()) x where x.meal_text='After join') then raise exception 'post-join meal was missing from meal page items'; end if;
 select count(*) into v_rows from public.gym_privacy_member_daily_metrics(v_gym,v_member,current_date-30,current_date);
 if v_rows<>1 then raise exception 'daily metrics did not clamp before joined_at: %',v_rows; end if;
 select count(*) into v_rows from public.gym_privacy_member_weight_logs(v_gym,v_member,current_date-30,current_date);
 if v_rows<>1 then raise exception 'weight history did not clamp before joined_at: %',v_rows; end if;
 select * into v_context from public.gym_privacy_member_report_context(v_gym,v_member);
 if v_context.target_kcal<>1800 or v_context.protein_target<>110 then raise exception 'report context did not return member targets'; end if;
 select count(*) into v_rows from public.gym_privacy_member_report_daily_data(v_gym,v_member,current_date-30,current_date);
 if v_rows<>1 then raise exception 'daily report aggregates did not clamp before joined_at: %',v_rows; end if;
 select count(*) into v_rows from public.gym_privacy_member_report_rows(v_gym,v_member,current_date-30,current_date);
 if v_rows<>1 then raise exception 'weekly report rows did not clamp before joined_at: %',v_rows; end if;

 perform set_config('request.jwt.claim.sub',v_other::text,true);
 begin perform * from public.gym_privacy_member_meal_context(v_other_gym,v_member); raise exception 'another gym owner received member meal context';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_context(v_other_gym,v_member); raise exception 'another gym owner received member report context';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;

 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform public.update_my_sharing(false,false,false,false);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 begin perform * from public.gym_privacy_member_meal_page_items(v_gym,v_member,v_joined,now()); raise exception 'meal page items ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_meal_context(v_gym,v_member); raise exception 'meal context ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_daily_metrics(v_gym,v_member,current_date-30,current_date); raise exception 'daily metrics ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_weight_logs(v_gym,v_member,current_date-30,current_date); raise exception 'weight logs ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_context(v_gym,v_member); raise exception 'report context ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_daily_data(v_gym,v_member,current_date-30,current_date); raise exception 'report aggregates ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_rows(v_gym,v_member,current_date-30,current_date); raise exception 'weekly report rows ignored revoked consent';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;

 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform public.update_my_sharing(true,true,true,true);
 update public.gym_members gm set status='removed',left_at=now() where gm.gym_id=v_gym and gm.user_id=v_member;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 begin perform * from public.gym_privacy_member_meal_context(v_gym,v_member); raise exception 'removed member context remained available';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_daily_metrics(v_gym,v_member,current_date-30,current_date); raise exception 'removed member metrics remained available';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_rows(v_gym,v_member,current_date-30,current_date); raise exception 'removed member weekly reports remained available';
 exception when others then if sqlerrm not like '%member_not_sharing%' then raise; end if; end;

 insert into public.gym_members(gym_id,user_id,status,joined_at,share_name,share_meals,share_reports,share_body_stats)
 values(v_paused,v_member,'active',v_joined,true,true,true,true);
 begin perform * from public.gym_privacy_member_meal_context(v_paused,v_member); raise exception 'paused gym meal context remained available';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_meal_page_items(v_paused,v_member,v_joined,now()); raise exception 'paused gym meal items remained available';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_weight_logs(v_paused,v_member,current_date-30,current_date); raise exception 'paused gym weight data remained available';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
 begin perform * from public.gym_privacy_member_report_rows(v_paused,v_member,current_date-30,current_date); raise exception 'paused gym report rows remained available';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
end $$;
rollback;
