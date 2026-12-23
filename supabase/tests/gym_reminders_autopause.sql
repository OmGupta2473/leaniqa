begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_coowner uuid:=gen_random_uuid(); v_member uuid:=gen_random_uuid();
 v_gym uuid; v_count integer; v_result text;
 v_order text:='order-'||replace(gen_random_uuid()::text,'-','');
begin
 -- auth.users: id primary key and auth fields supplied.
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@renew.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_coowner,v_coowner||'@renew.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_member,v_member||'@renew.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target)
 values(v_coowner,v_coowner||'@renew.test','Paused Co-owner',30,'other',170,70,'moderate',2200,120),
       (v_member,v_member||'@renew.test','Paused Member',30,'other',170,70,'moderate',2200,120);
 -- gyms: name/owner/status valid.
 insert into public.gyms(name,owner_email,owner_id,status)
 values('Renewal test',v_owner||'@renew.test',v_owner,'active') returning id into v_gym;
 -- gym_billing: gym FK, status check active, period_end 7 days for one-time reminder.
 insert into public.gym_billing(gym_id,status,current_period_end,last_payment_status)
 values(v_gym,'active',now()+interval '7 days','one_time_paid');

 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 perform public.create_gym_renewal_reminders();
 perform public.create_gym_renewal_reminders();
 select count(*) into v_count
 from public.gym_reminder_sends
 where gym_id=v_gym and kind='7_days';
 if v_count<>1 then raise exception '7-day reminder was not deduplicated'; end if;
 select count(*) into v_count
 from public.gym_in_app_notifications
 where gym_id=v_gym and owner_id=v_owner and kind='7_days';
 if v_count<>1 then raise exception 'owner did not receive exactly one 7-day reminder'; end if;

 -- Past period and no active subscription: lazy read pauses, with no data deletion.
 update public.gym_billing b set current_period_end=now()-interval '1 minute'
 where b.gym_id=v_gym;
 if public.gym_is_active(v_gym) then raise exception 'expired gym read as active'; end if;
 if (select g.status from public.gyms g where g.id=v_gym)<> 'paused' then raise exception 'lazy pause did not set paused'; end;

 -- Co-owner/member fixture rows: composite PK, invited_by FK and member status constraints are valid.
 insert into public.gym_co_owners(gym_id,user_id,invited_by)
 values(v_gym,v_coowner,v_owner);
 insert into public.gym_members(gym_id,user_id,status,joined_at,share_name)
 values(v_gym,v_member,'active',now(),true);
 perform set_config('request.jwt.claim.sub',v_coowner::text,true);
 begin perform public.gym_privacy_list_members(v_gym); raise exception 'co-owner saw members while paused';
 exception when others then if sqlerrm not like '%gym_paused%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',v_member::text,true);
 if exists(select 1 from public.gym_privacy_my_state s where s.gym_id=v_gym and s.gym_paused=false) then raise exception 'member did not see paused state'; end if;

 -- One-time order: amount/check, gym/owner FK, unique receipt/order, status created.
 insert into public.gym_one_time_orders(order_id,receipt,gym_id,owner_user_id,amount_paise,status)
 values(v_order,'renew-'||replace(gen_random_uuid()::text,'-',''),v_gym,v_owner,14900,'created');
 v_result:=public.apply_gym_one_time_payment(v_order,'pay-'||replace(gen_random_uuid()::text,'-',''),14900);
 if v_result<>'applied' then raise exception 'one-time repayment did not reopen gym: %',v_result; end if;
 if (select g.status from public.gyms g where g.id=v_gym)<>'active' then raise exception 'payment did not reopen gym'; end if;
 if not exists(select 1 from public.gym_billing_history h where h.gym_id=v_gym and h.payment_type='one_time') then raise exception 'reopen payment was not recorded'; end if;
end $$;
rollback;
