-- A resumed gym starts a new Razorpay subscription event timeline.
-- Rollback: restore attach_gym_subscription from 20261222000001; no data
-- migration is needed because event ordering metadata is subscription-scoped.

create or replace function public.attach_gym_subscription(
  p_gym_id uuid, p_subscription_id text, p_plan_id text
) returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_subscription_id is null or btrim(p_subscription_id) = '' then
    raise exception 'invalid_subscription';
  end if;
  if exists (
    select 1 from public.gym_billing b
     where b.razorpay_subscription_id = p_subscription_id and b.gym_id <> p_gym_id
  ) then
    raise exception 'duplicate_subscription';
  end if;

  update public.gym_billing b
     set razorpay_subscription_id = p_subscription_id,
         razorpay_plan_id = p_plan_id,
         status = 'created',
         current_period_end = null,
         cancel_at_cycle_end = false,
         last_payment_status = 'created',
         last_event_id = null,
         last_event_at = null,
         last_event_type = null,
         updated_at = now()
   where b.gym_id = p_gym_id
     and exists (
       select 1 from public.gyms g
        where g.id = p_gym_id and g.status in ('pending_payment', 'paused')
     );

  if not found then
    if not exists (
      select 1 from public.gyms g
       where g.id = p_gym_id and g.status in ('pending_payment', 'paused')
    ) then
      raise exception 'gym_not_billable';
    end if;
    insert into public.gym_billing(
      gym_id, razorpay_subscription_id, razorpay_plan_id, status, last_payment_status
    ) values (p_gym_id, p_subscription_id, p_plan_id, 'created', 'created');
  end if;
end;
$$;
revoke all on function public.attach_gym_subscription(uuid,text,text) from public, anon, authenticated;
grant execute on function public.attach_gym_subscription(uuid,text,text) to service_role;
