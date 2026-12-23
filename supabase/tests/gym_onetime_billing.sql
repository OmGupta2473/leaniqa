begin;
do $$
declare
  v_owner uuid:=gen_random_uuid();
  v_other uuid:=gen_random_uuid();
  v_active uuid; v_paused uuid; v_subscribed uuid;
  v_before timestamptz:=now()+interval '15 days';
  v_result text; v_end timestamptz; v_count integer;
begin
  insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
  values(v_owner,v_owner||'@onetime.test','',now(),now(),now(),'authenticated','authenticated'),
        (v_other,v_other||'@onetime.test','',now(),now(),now(),'authenticated','authenticated');
  insert into public.gyms(name,owner_email,owner_id,status) values('One-time active',v_owner||'@onetime.test',v_owner,'active') returning id into v_active;
  insert into public.gyms(name,owner_email,owner_id,status) values('One-time paused',v_owner||'@onetime.test',v_owner,'paused') returning id into v_paused;
  insert into public.gyms(name,owner_email,owner_id,status) values('One-time subscription',v_owner||'@onetime.test',v_owner,'active') returning id into v_subscribed;
  insert into public.gym_billing(gym_id,status,current_period_end) values(v_active,'active',v_before),(v_paused,'expired',now()-interval '2 days');
  insert into public.gym_billing(gym_id,status,current_period_end,razorpay_subscription_id) values(v_subscribed,'active',now()+interval '30 days','sub_mixed_active');

  perform public.register_gym_one_time_order(v_owner,v_active,'order_active','receipt_active',14900);
  v_result:=public.apply_gym_one_time_payment('order_active','pay_active',14900,'evt_active');
  if v_result<>'applied' then raise exception 'active gym payment did not apply: %',v_result; end if;
  select b.current_period_end into v_end from public.gym_billing b where b.gym_id=v_active;
  if abs(extract(epoch from (v_end-(v_before+interval '30 days'))))>2 then raise exception 'active one-time payment did not extend the real period end by 30 days: %',v_end; end if;
  v_result:=public.apply_gym_one_time_payment('order_active','pay_active',14900,'evt_active_duplicate');
  if v_result<>'duplicate' then raise exception 'duplicate verification was not idempotent: %',v_result; end if;
  select b.current_period_end into v_end from public.gym_billing b where b.gym_id=v_active;
  if abs(extract(epoch from (v_end-(v_before+interval '30 days'))))>2 then raise exception 'duplicate payment extended period twice'; end if;
  select count(*) into v_count from public.gym_billing_history h where h.gym_id=v_active and h.razorpay_payment_id='pay_active';
  if v_count<>1 then raise exception 'one-time payment history is not unique'; end if;

  perform public.register_gym_one_time_order(v_owner,v_paused,'order_paused','receipt_paused',14900);
  v_result:=public.apply_gym_one_time_payment('order_paused','pay_paused',14900,null);
  if v_result<>'applied' then raise exception 'paused gym did not resume: %',v_result; end if;
  if (select g.status from public.gyms g where g.id=v_paused)<>'active' or not public.gym_is_active(v_paused) then raise exception 'one-time payment did not reopen paused gym'; end if;

  begin perform public.register_gym_one_time_order(v_owner,v_subscribed,'order_sub','receipt_sub',14900); raise exception 'active subscription allowed one-time order';
  exception when others then if sqlerrm not like '%active_subscription_exists%' then raise; end if; end;
  v_result:=public.record_gym_subscription_payment('sub_mixed_active','pay_sub',14900,now()-interval '1 day',now()+interval '29 days','evt_sub_paid');
  if v_result<>'recorded' then raise exception 'subscription payment history was not recorded: %',v_result; end if;
  v_result:=public.record_gym_subscription_payment('sub_mixed_active','pay_sub',14900,now()-interval '1 day',now()+interval '29 days','evt_sub_retry');
  if v_result<>'duplicate' then raise exception 'subscription payment history was not idempotent: %',v_result; end if;
  begin perform public.attach_gym_subscription(v_active,'sub_after_one_time','plan_test'); raise exception 'subscription attached during one-time paid period';
  exception when others then if sqlerrm not like '%one_time_period_active%' then raise; end if; end;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  if not public.gym_is_creator(v_active) then raise exception 'owner not recognized as creator'; end if;
  select count(*) into v_count from public.gym_owner_billing_history(v_active);
  if v_count<>1 then raise exception 'creator billing history unexpectedly changed'; end if;
  perform set_config('request.jwt.claim.sub',v_other::text,true);
  if public.gym_is_creator(v_active) then raise exception 'non-owner recognized as creator'; end if;
  begin perform * from public.gym_owner_billing_history(v_active); raise exception 'non-owner read billing history';
  exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
end $$;
rollback;
