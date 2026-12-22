begin;
do $$ declare v_owner uuid:=gen_random_uuid(); v_gym uuid; v_gym2 uuid; v_result text; v_before timestamptz:=now(); begin
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@gym.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.gyms(name,owner_email,owner_id,status) values('Lifecycle test',v_owner||'@gym.test',v_owner,'pending_payment') returning id into v_gym;
 insert into public.gym_owners(gym_id,user_id,role) values(v_gym,v_owner,'creator');
 insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id) values(v_gym,'active',now()-interval '12 hours','sub_lifecycle_test');
 if not public.gym_is_active(v_gym) then raise exception '24h grace should allow active gym'; end if;
 update public.gym_billing set current_period_end=now()-interval '25 hours' where gym_id=v_gym;
 if public.gym_is_active(v_gym) then raise exception 'expired grace should block gym'; end if;
 update public.gym_billing set status='active',current_period_end=now()+interval '30 days' where gym_id=v_gym;
 update public.gyms set status='active' where id=v_gym;
 v_result:=public.apply_gym_billing_event('evt_term','sub_lifecycle_test','subscription.halted',now()+interval '30 days',null,v_before+interval '2 minutes');
 if v_result<>'applied' then raise exception 'terminal event not applied: %',v_result; end if;
 if not public.gym_is_active(v_gym) or (select g.status from public.gyms g where g.id=v_gym)<>'active' then raise exception 'terminal event paused before paid period ended'; end if;
 v_result:=public.apply_gym_billing_event('evt_old','sub_lifecycle_test','subscription.activated',now()+interval '30 days',null,v_before);
 if v_result<>'out_of_order' then raise exception 'older activation not ignored: %',v_result; end if;
 v_result:=public.apply_gym_billing_event('evt_equal','sub_lifecycle_test','subscription.activated',now()+interval '30 days',null,v_before+interval '2 minutes');
 if v_result<>'out_of_order' then raise exception 'equal-time activation overrode terminal state: %',v_result; end if;
 v_result:=public.apply_gym_billing_event('evt_term','sub_lifecycle_test','subscription.halted',null,null,v_before+interval '2 minutes');
 if v_result<>'duplicate' then raise exception 'duplicate event not ignored: %',v_result; end if;
 update public.gyms set status='paused' where id=v_gym;
 update public.gym_billing set status='expired' where gym_id=v_gym;
 perform public.attach_gym_subscription(v_gym,'sub_lifecycle_resume','plan_test');
 if not exists(select 1 from public.gym_billing b where b.gym_id=v_gym and b.razorpay_subscription_id='sub_lifecycle_resume') then raise exception 'resume did not attach new subscription'; end if;
 insert into public.gyms(name,owner_email,owner_id,status) values('Lifecycle test two',v_owner||'@gym.test',v_owner,'paused') returning id into v_gym2;
 insert into public.gym_billing(gym_id,status) values(v_gym2,'expired');
 begin
   perform public.attach_gym_subscription(v_gym2,'sub_lifecycle_resume','plan_test');
 exception when others then
   if sqlerrm not like '%duplicate_subscription%' then raise; end if;
 end;
 v_result:=public.apply_gym_billing_event('evt_new','sub_lifecycle_resume','subscription.activated',now()+interval '30 days','plan_test',now());
 if v_result<>'applied' or not public.gym_is_active(v_gym) then raise exception 'paused gym did not resume'; end if;
 v_result:=public.apply_gym_billing_event('evt_superseded','sub_lifecycle_test','subscription.halted',null,null,now());
 if v_result<>'superseded' then raise exception 'superseded subscription accepted'; end if;
 v_result:=public.apply_gym_billing_event('evt_payment_failed','sub_lifecycle_resume','payment.failed',null,null,now()+interval '30 seconds');
 if v_result<>'ignored' then raise exception 'unmapped payment.failed event was handled: %',v_result; end if;
 v_result:=public.apply_gym_billing_event('evt_cancel','sub_lifecycle_resume','subscription.cancelled',now()+interval '20 days',null,now()+interval '1 minute');
 if v_result<>'applied' or not (select b.cancel_at_cycle_end from public.gym_billing b where b.gym_id=v_gym) then raise exception 'cancel at cycle end not recorded'; end if;
 update public.gyms set status='pending_payment',created_at=now()-interval '25 hours' where id=v_gym;
 perform public.sweep_gym_billing_lifecycle();
 if (select g.status from public.gyms g where g.id=v_gym)<>'paused' then raise exception 'stale pending gym not expired'; end if;
end $$;
rollback;
