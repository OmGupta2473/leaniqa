begin;
do $$
begin
 if has_function_privilege('authenticated','public.redeem_promo_code(text,boolean,boolean)','execute') then
   raise exception 'new promo redemptions remain executable';
 end if;
 if has_function_privilege('authenticated','public.get_gym_member_activity(uuid,uuid,timestamptz,timestamptz)','execute') then
   raise exception 'legacy activity RPC can bypass privacy layer';
 end if;
 if has_function_privilege('authenticated','public.get_gym_member_weekly_reports(uuid,uuid,date,date)','execute') then
   raise exception 'legacy weekly report RPC can bypass privacy layer';
 end if;
 if has_function_privilege('authenticated','public.gym_owner_has_active_plan(uuid)','execute') is false then
   raise exception 'billing gate wrapper is not callable';
 end if;
end $$;
rollback;
