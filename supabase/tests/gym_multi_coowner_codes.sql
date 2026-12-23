begin;
do $$
declare
 v_owner uuid:=gen_random_uuid(); v_a uuid:=gen_random_uuid(); v_b uuid:=gen_random_uuid();
 v_gym uuid; v_code text; v_code_id uuid; v_result text; v_count integer; v_request uuid;
begin
 -- Constraint trace:
 -- auth.users: id, email, encrypted_password, timestamps, aud and role supplied.
 -- profiles: id FK; required profile fields supplied.
 -- gyms: name, owner_email, owner_id and status supplied; join_code nullable.
 -- gym_billing: gym_id FK; status check active; period end supplied.
 insert into auth.users(id,email,encrypted_password,email_confirmed_at,created_at,updated_at,aud,role)
 values(v_owner,v_owner||'@co.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_a,v_a||'@co.test','',now(),now(),now(),'authenticated','authenticated'),
       (v_b,v_b||'@co.test','',now(),now(),now(),'authenticated','authenticated');
 insert into public.profiles(id,email,name,age,gender,height,weight,activity_level,maintenance_kcal,protein_target)
 values(v_a,v_a||'@co.test','Co Owner A',30,'other',170,70,'moderate',2200,120),
       (v_b,v_b||'@co.test','Co Owner B',29,'other',168,65,'moderate',2100,110);
 insert into public.gyms(name,owner_email,owner_id,status)
 values('Co-owner capacity test',v_owner||'@co.test',v_owner,'active') returning id into v_gym;
 insert into public.gym_billing(gym_id,status,current_period_end)
 values(v_gym,'active',now()+interval '30 days');

 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 for i in 1..5 loop perform public.create_coowner_code(v_gym); end loop;
 begin perform public.create_coowner_code(v_gym); raise exception 'sixth unused co-owner code was allowed';
 exception when others then if sqlerrm not like '%coowner_code_limit%' then raise; end if; end;

 select i.id,i.code into v_code_id,v_code
 from public.gym_coowner_invites i
 where i.gym_id=v_gym and i.redeemed_at is null and i.revoked_at is null
 order by i.created_at limit 1;
 perform public.revoke_coowner_code(v_code_id);
 v_result:=public.redeem_coowner_code(v_code);
 if v_result<> 'invalid_code' then raise exception 'revoked code was not generic invalid'; end if;

 perform public.create_coowner_code(v_gym);
 select i.code into v_code
 from public.gym_coowner_invites i
 where i.gym_id=v_gym and i.redeemed_at is null and i.revoked_at is null
 order by i.created_at desc limit 1;

 v_result:=public.redeem_coowner_code(v_code);
 if v_result<>'cannot_be_owner' then raise exception 'owner redemption was not rejected: %',v_result; end if;
 if exists(select 1 from public.gym_coowner_invites i where i.code=v_code and i.redeemed_at is not null) then raise exception 'owner consumed co-owner code'; end if;

 perform set_config('request.jwt.claim.sub',v_a::text,true);
 v_result:=public.redeem_coowner_code('   '||lower(v_code)||'   ');
 if v_result<>'redeemed' then raise exception 'trimmed, case-insensitive co-owner code failed: %',v_result; end if;
 if not public.is_gym_admin(v_gym,v_a) then raise exception 'redeemed co-owner did not receive admin permissions'; end if;

 v_result:=public.redeem_coowner_code(v_code);
 if v_result<>'invalid_code' then raise exception 'used code was not generic invalid'; end if;
 perform set_config('request.jwt.claim.sub',v_b::text,true);
 v_result:=public.redeem_coowner_code(v_code);
 if v_result<>'invalid_code' then raise exception 'second redemption was not generic invalid'; end if;

 perform set_config('request.jwt.claim.sub',v_b::text,true);
 for i in 1..10 loop v_result:=public.redeem_coowner_code('wrong-'||i); end loop;
 if public.redeem_coowner_code('wrong-11')<>'code_rate_limited' then raise exception 'global failed attempt limit did not engage'; end if;

 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 select count(*) into v_count
 from public.list_coowner_codes(v_gym) c
 where c.status='used' and c.redeemed_by_name='Co Owner A' and c.redeemed_by_user_id=v_a;
 if v_count<>1 then raise exception 'owner could not see code status and redeemer'; end if;

 perform set_config('request.jwt.claim.sub',v_a::text,true);
 begin perform public.list_coowner_codes(v_gym); raise exception 'co-owner read owner-only code list';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.create_coowner_code(v_gym); raise exception 'co-owner created a co-owner code';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.revoke_coowner_code(gen_random_uuid()); raise exception 'co-owner revoked a co-owner code';
 exception when others then if sqlerrm not like '%coowner_code_not_found%' and sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.remove_coowner(v_gym,v_a); raise exception 'co-owner removed itself through owner-only RPC';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.update_gym_settings(v_gym,'Changed',10); raise exception 'co-owner changed gym settings';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.generate_promo_code(v_gym); raise exception 'co-owner generated a member code';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.toggle_promo_code(gen_random_uuid(),false); raise exception 'co-owner toggled a member code';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform * from public.gym_owner_billing_history(v_gym); raise exception 'co-owner read billing history';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.rotate_join_code(v_gym); raise exception 'co-owner rotated member code';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;
 begin perform public.remove_member(v_gym,v_b); raise exception 'co-owner removed a member';
 exception when others then if sqlerrm not like '%not_gym_owner%' then raise; end if; end;

 -- gym_join_requests: gym_id/user_id/status/share_name valid; status CHECK valid;
 -- share flags supplied; unique pending-per-user allows this one request.
 insert into public.gym_join_requests(gym_id,user_id,status,share_name,share_meals,share_reports,share_body_stats)
 values(v_gym,v_b,'pending',true,false,false,false) returning id into v_request;
 perform public.list_join_requests(v_gym);
 if public.decide_join_request(v_request,false)<> 'rejected' then raise exception 'co-owner could not reject request'; end if;
 perform public.gym_privacy_list_members(v_gym);
 perform public.gym_privacy_my_state();

 perform set_config('request.jwt.claim.sub',v_b::text,true);
 v_result:=public.redeem_coowner_code('invalid-gym-code');
 if v_result<>'invalid_code' then raise exception 'invalid code result revealed existence'; end if;

 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 v_code:=public.create_coowner_code(v_gym);
 update public.gyms g set status='paused',paused_at=now() where g.id=v_gym;
 perform set_config('request.jwt.claim.sub',v_b::text,true);
 v_result:=public.redeem_coowner_code(v_code);
 if v_result<>'gym_paused' then raise exception 'paused gym redemption was not blocked: %',v_result; end if;

 perform set_config('request.jwt.claim.sub',v_a::text,true);
 perform public.leave_as_coowner(v_gym);
 perform set_config('request.jwt.claim.sub',v_owner::text,true);
 begin perform public.leave_as_coowner(v_gym); raise exception 'owner called co-owner leave';
 exception when others then if sqlerrm not like '%not_coowner%' then raise; end if; end;
end $$;
rollback;
