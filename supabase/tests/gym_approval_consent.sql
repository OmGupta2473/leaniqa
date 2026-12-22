begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid(); v_gym uuid;
 v_req uuid; v_code text; v_state record;
begin
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@owner.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_member,v_member||'@member.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target)
 values(v_owner,v_owner||'@owner.test','Owner',30,'male',175,75,'moderate',2400,140),
       (v_member,v_member||'@member.test','Member',30,'male',175,75,'moderate',2400,140);
 perform public.provision_subscription(p_user_id:=v_member,p_source:='manual',p_plan:='discipline',p_status:='active',p_access_type:='subscription',p_current_period_end:=now()+interval '30 days');
 insert into public.gyms(name,owner_email,owner_id,status,join_code)
 values('Approval test',v_owner||'@owner.test',v_owner,'active','G-APPROVE1') returning id into v_gym;
 insert into public.gym_owners(gym_id,user_id,role) values(v_gym,v_owner,'creator');
 insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id)
 values(v_gym,'active',now()+interval '30 days','sub_approval_test');
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 v_req:=public.submit_join_request('G-APPROVE1',true,false,true,false);
 if not exists(select 1 from public.gym_join_requests jr where jr.id=v_req and jr.status='pending' and jr.share_reports and not jr.share_meals) then raise exception 'request consent snapshot incorrect'; end if;
 begin
  perform public.submit_join_request('G-APPROVE1',true,false,false,false);
  raise exception 'duplicate pending request accepted';
 exception when others then if sqlerrm not like '%request_pending%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 if not exists(select 1 from public.list_join_requests(v_gym) r where r.request_id=v_req and r.requester_name='Member') then raise exception 'owner request list missing requester'; end if;
 if public.decide_join_request(v_req,true)<>'approved' then raise exception 'approval failed'; end if;
 if not exists(select 1 from public.gym_members gm where gm.gym_id=v_gym and gm.user_id=v_member and gm.status='active' and gm.share_reports and not gm.share_body_stats) then raise exception 'membership/consents not created'; end if;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 perform public.update_my_sharing(false,false,false,true);
 if not exists(select 1 from public.gym_consent_events e where e.user_id=v_member and e.source='member_update' and e.share_body_stats and not e.share_name) then raise exception 'consent event not appended'; end if;
 select * into v_state from public.get_my_approval_gym_state() limit 1;
 if v_state.gym_id<>v_gym or v_state.membership_status<>'active' then raise exception 'member self state missing'; end if;
 perform public.leave_gym();
 if exists(select 1 from public.gym_members gm where gm.user_id=v_member and gm.status='active') then raise exception 'leave did not end membership'; end if;
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 v_code:=public.rotate_join_code(v_gym);
 if v_code='G-APPROVE1' or (select g.join_code from public.gyms g where g.id=v_gym)<>v_code then raise exception 'code rotation failed'; end if;
end $$;
rollback;
