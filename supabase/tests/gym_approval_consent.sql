begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid(); v_coowner uuid:=gen_random_uuid();
 v_free uuid:=gen_random_uuid(); v_expired uuid:=gen_random_uuid(); v_beta uuid:=gen_random_uuid(); v_gym uuid;
 v_req uuid; v_code text; v_state record;
begin
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@owner.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_member,v_member||'@member.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_coowner,v_coowner||'@coowner.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_free,v_free||'@free.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_expired,v_expired||'@expired.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_beta,v_beta||'@beta.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target)
 values(v_owner,v_owner||'@owner.test','Owner',30,'male',175,75,'moderate',2400,140),
       (v_member,v_member||'@member.test','Member',30,'male',175,75,'moderate',2400,140);
 perform public.provision_subscription(p_user_id:=v_member,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 perform public.provision_subscription(p_user_id:=v_owner,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 perform public.provision_subscription(p_user_id:=v_coowner,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 perform public.provision_subscription(p_user_id:=v_free,p_source:='manual',p_plan:='free',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 perform public.provision_subscription(p_user_id:=v_expired,p_source:='manual',p_plan:='discipline',p_status:='expired',p_access_type:='subscription',p_current_period_end:=now()-interval '1 day');
 perform public.provision_subscription(p_user_id:=v_beta,p_source:='beta',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days',p_beta_expires_at:=now()+interval '30 days');
 if not public.gym_user_has_paid_tier(v_member) then raise exception 'active Discipline subscription was not eligible'; end if;
 if not public.gym_user_has_paid_tier(v_owner) then raise exception 'active owner Discipline subscription was not eligible'; end if;
 if not public.gym_user_has_paid_tier(v_coowner) then raise exception 'active co-owner Discipline subscription was not eligible'; end if;
 if public.gym_user_has_paid_tier(v_free) then raise exception 'free subscription was eligible'; end if;
 if public.gym_user_has_paid_tier(v_expired) then raise exception 'expired Discipline subscription was eligible'; end if;
 if public.gym_user_has_paid_tier(v_beta) then raise exception 'beta subscription was eligible'; end if;
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Approval test',v_owner||'@owner.test',v_owner,'active','G-APPROVE1') returning id into v_gym;
 insert into public.gym_owners(gym_id,user_id,role) values(v_gym,v_owner,'creator');
 insert into public.gym_co_owners(gym_id,user_id,invited_by) values(v_gym,v_coowner,v_owner);
 insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id)
 values(v_gym,'active',now()+interval '30 days','sub_approval_test');
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 begin
  perform public.submit_join_request('G-APPROVE1',true,false,false,false);
  raise exception 'owner requested own gym';
 exception when others then if sqlerrm not like '%cannot_join_own_gym%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_coowner::text,true);
 begin
  perform public.submit_join_request('G-APPROVE1',true,false,false,false);
  raise exception 'co-owner requested own gym';
 exception when others then if sqlerrm not like '%cannot_join_own_gym%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 v_req:=public.submit_join_request('  g-approve1  ',true,false,true,false);
 if not exists(select 1 from public.gym_join_requests jr where jr.id=v_req and jr.status='pending' and jr.share_reports and not jr.share_meals) then raise exception 'request consent snapshot incorrect'; end if;
 begin
  perform public.submit_join_request('G-APPROVE1',true,false,false,false);
  raise exception 'duplicate pending request accepted';
 exception when others then if sqlerrm not like '%request_pending%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_free::text,true);
 begin
  perform public.decide_join_request(v_req,true);
  raise exception 'non-owner decided a join request';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin
  perform public.remove_member(v_gym,v_member);
  raise exception 'non-owner removed a member';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 if not exists(select 1 from public.list_join_requests(v_gym) r where r.request_id=v_req and r.requester_name='Member') then raise exception 'owner request list missing requester'; end if;
 if public.decide_join_request(v_req,true)<>'approved' then raise exception 'approval failed'; end if;
 begin
  perform public.decide_join_request(v_req,true);
  raise exception 'approved request was approved twice';
 exception when others then if sqlerrm not like '%request_not_pending%' then raise; end if; end;
 if not exists(select 1 from public.gym_members gm where gm.gym_id=v_gym and gm.user_id=v_member and gm.status='active' and gm.share_reports and not gm.share_body_stats) then raise exception 'membership/consents not created'; end if;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform public.update_my_sharing(false,false,false,true);
 if not exists(select 1 from public.gym_consent_events e where e.user_id=v_member and e.source='member_update' and e.share_body_stats and not e.share_name) then raise exception 'consent event not appended'; end if;
 begin
  update public.gym_consent_events e set share_name=true where e.user_id=v_member and e.source='member_update';
  raise exception 'consent event update was allowed';
 exception when others then if sqlerrm not like '%gym_consent_events_append_only%' then raise; end if; end;
 select * into v_state from public.get_my_approval_gym_state() limit 1;
 if v_state.gym_id<>v_gym or v_state.membership_status<>'active' then raise exception 'member self state missing'; end if;
 perform public.leave_gym();
 if exists(select 1 from public.gym_members gm where gm.user_id=v_member and gm.status='active') then raise exception 'leave did not end membership'; end if;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 v_code:=public.rotate_join_code(v_gym);
 if v_code='G-APPROVE1' or length(v_code)<>34 or v_code !~ '^G-[0-9A-F]{32}$'
    or (select g.join_code from public.gyms g where g.id=v_gym)<>v_code then raise exception 'code rotation failed'; end if;

 with rate_users as (
  insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
  select gen_random_uuid(),gen_random_uuid()||'@rate.test','',now(),now(),now(),'authenticated','authenticated'
   from generate_series(1,500)
  returning id
 )
 insert into public.gym_join_attempts(user_id) select ru.id from rate_users ru;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 begin
  perform public.submit_join_request('NOT-A-CODE',true,false,false,false);
  raise exception 'global failed-attempt cap was not enforced';
 exception when others then if sqlerrm not like '%code_rate_limited%' then raise; end if; end;
end $$;
rollback;
