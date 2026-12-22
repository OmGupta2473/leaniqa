-- Keep cancelled/pending/halted gyms active through the paid period plus the
-- approved 24-hour grace, and only pause terminal subscriptions after expiry.
-- Remove payment.failed from gym event handling: Razorpay subscription
-- failures are represented by subscription.pending, which includes the
-- subscription entity and its notes.
-- Rollback: restore gym_is_active, apply_gym_billing_event and sweep_gym_billing_lifecycle
-- from 20261222000001_gym_lifecycle_functions.sql. No data rollback required.

create or replace function public.gym_is_active(p_gym_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.gym_billing b
     where b.gym_id = p_gym_id
       and b.status in ('active','cancelled','pending','halted','expired','completed')
       and b.current_period_end > now() - interval '24 hours'
  );
$$;
revoke all on function public.gym_is_active(uuid) from public;
grant execute on function public.gym_is_active(uuid) to authenticated, service_role;

create or replace function public.apply_gym_billing_event(
  p_event_id text, p_subscription_id text, p_event_type text,
  p_period_end timestamptz, p_plan_id text default null,
  p_event_at timestamptz default now()
) returns text language plpgsql security definer set search_path = public
as $$
declare
  v_gym_id uuid;
  v_old_status text;
  v_last_at timestamptz;
  v_last_type text;
  v_incoming_rank int;
  v_last_rank int;
begin
  select b.gym_id,b.status,b.last_event_at,b.last_event_type
    into v_gym_id,v_old_status,v_last_at,v_last_type
    from public.gym_billing b
   where b.razorpay_subscription_id=p_subscription_id
   for update;
  if v_gym_id is null then return 'superseded'; end if;
  if exists(select 1 from public.gym_billing_events e where e.event_id=p_event_id) then return 'duplicate'; end if;

  v_incoming_rank := case
    when p_event_type in ('subscription.cancelled','subscription.halted','subscription.expired','subscription.completed') then 3
    when p_event_type in ('subscription.activated','subscription.charged') then 2
    else 1 end;
  v_last_rank := case
    when v_last_type in ('subscription.cancelled','subscription.halted','subscription.expired','subscription.completed') then 3
    when v_last_type in ('subscription.activated','subscription.charged') then 2
    when v_last_type is not null then 1 else 0 end;
  if v_last_at is not null and
     (p_event_at < v_last_at or (p_event_at = v_last_at and v_incoming_rank < v_last_rank)) then
    return 'out_of_order';
  end if;

  if p_event_type in ('subscription.activated','subscription.charged') then
    if v_old_status in ('halted','expired','completed') then return 'stale'; end if;
    update public.gym_billing b
       set status='active',current_period_end=coalesce(p_period_end,now()+interval '30 days'),
           razorpay_plan_id=coalesce(p_plan_id,b.razorpay_plan_id),last_payment_status='paid',
           cancel_at_cycle_end=false,updated_at=now(),last_event_id=p_event_id,
           last_event_at=p_event_at,last_event_type=p_event_type
     where b.gym_id=v_gym_id;
    update public.gyms g set status='active',paused_at=null where g.id=v_gym_id;
  elsif p_event_type='subscription.cancelled' then
    update public.gym_billing b
       set status='cancelled',current_period_end=coalesce(p_period_end,b.current_period_end),
           cancel_at_cycle_end=true,last_payment_status='cancelled',updated_at=now(),
           last_event_id=p_event_id,last_event_at=p_event_at,last_event_type=p_event_type
     where b.gym_id=v_gym_id;
  elsif p_event_type in ('subscription.halted','subscription.expired','subscription.completed') then
    update public.gym_billing b
       set status=split_part(p_event_type,'.',2),
           current_period_end=coalesce(p_period_end,b.current_period_end),
           last_payment_status=split_part(p_event_type,'.',2),updated_at=now(),
           last_event_id=p_event_id,last_event_at=p_event_at,last_event_type=p_event_type
     where b.gym_id=v_gym_id;
    update public.gyms g
       set status='paused',paused_at=coalesce(g.paused_at,now())
     where g.id=v_gym_id
       and exists(select 1 from public.gym_billing b where b.gym_id=g.id and b.current_period_end<=now()-interval '24 hours');
  elsif p_event_type='subscription.pending' then
    update public.gym_billing b
       set status='pending',last_payment_status='failed',updated_at=now(),
           last_event_id=p_event_id,last_event_at=p_event_at,last_event_type=p_event_type
     where b.gym_id=v_gym_id;
  else
    return 'ignored';
  end if;

  insert into public.gym_billing_events(event_id,gym_id,razorpay_subscription_id,event_type,received_at)
  values(p_event_id,v_gym_id,p_subscription_id,p_event_type,p_event_at);
  return 'applied';
end;
$$;
revoke all on function public.apply_gym_billing_event(text,text,text,timestamptz,text,timestamptz) from public,anon,authenticated;
grant execute on function public.apply_gym_billing_event(text,text,text,timestamptz,text,timestamptz) to service_role;
