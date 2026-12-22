create extension if not exists pg_cron with schema pg_catalog;

-- Additive gym billing lifecycle functions. Existing gym RPCs and policies
-- keep their current behavior until the approved transition migration.
-- Rollback: unschedule gym-billing-sweep; drop the new RPCs, event table,
-- and helper function. Do not drop or alter existing gym/billing data.

create table if not exists public.gym_billing_events (
  event_id text primary key,
  gym_id uuid not null references public.gyms(id) on delete cascade,
  razorpay_subscription_id text not null,
  event_type text not null,
  received_at timestamptz not null default now()
);
alter table public.gym_billing add column if not exists last_event_at timestamptz;
alter table public.gym_billing add column if not exists last_event_type text;
alter table public.gym_billing_events enable row level security;
revoke all on public.gym_billing_events from public, anon, authenticated;
grant all on public.gym_billing_events to service_role;

create or replace function public.gym_is_active(p_gym_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.gym_billing b
     where b.gym_id = p_gym_id
       and b.status in ('active', 'cancelled')
       and b.current_period_end > now() - interval '24 hours'
  );
$$;
revoke all on function public.gym_is_active(uuid) from public;
grant execute on function public.gym_is_active(uuid) to authenticated, service_role;

create or replace function public.create_gym_pending(p_owner uuid, p_name text)
returns table(gym_id uuid, gym_name text)
language plpgsql security definer set search_path = public
as $$
declare v_name text := btrim(p_name); v_id uuid;
begin
  if p_owner is null then raise exception 'invalid_owner'; end if;
  if v_name is null or length(v_name) not between 1 and 120 then raise exception 'invalid_name'; end if;
  if not exists (select 1 from auth.users u where u.id = p_owner) then raise exception 'invalid_owner'; end if;
  select g.id into v_id from public.gyms g
   where g.owner_id = p_owner and g.status = 'pending_payment'
   order by g.created_at desc limit 1 for update;
  if v_id is not null then
    update public.gyms g set name = v_name where g.id = v_id;
  else
    insert into public.gyms(name, owner_email, owner_id, status)
      select v_name, u.email, p_owner, 'pending_payment' from auth.users u where u.id = p_owner
      returning id into v_id;
    insert into public.gym_owners(gym_id, user_id, role) values (v_id, p_owner, 'creator')
      on conflict (gym_id, user_id) do nothing;
  end if;
  return query select g.id, g.name from public.gyms g where g.id = v_id;
end;
$$;
revoke all on function public.create_gym_pending(uuid,text) from public, anon, authenticated;
grant execute on function public.create_gym_pending(uuid,text) to service_role;

create or replace function public.attach_gym_subscription(
  p_gym_id uuid, p_subscription_id text, p_plan_id text
) returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_subscription_id is null or btrim(p_subscription_id) = '' then raise exception 'invalid_subscription'; end if;
  if exists (select 1 from public.gym_billing b where b.razorpay_subscription_id = p_subscription_id and b.gym_id <> p_gym_id) then raise exception 'duplicate_subscription'; end if;
  update public.gym_billing b set razorpay_subscription_id = p_subscription_id,
    razorpay_plan_id = p_plan_id, status = 'created', current_period_end = null,
    cancel_at_cycle_end = false, last_payment_status = 'created', updated_at = now()
   where b.gym_id = p_gym_id and exists (select 1 from public.gyms g where g.id=p_gym_id and g.status in ('pending_payment','paused'));
  if not found then
    if not exists (select 1 from public.gyms g where g.id=p_gym_id and g.status in ('pending_payment','paused')) then raise exception 'gym_not_billable'; end if;
    insert into public.gym_billing(gym_id,razorpay_subscription_id,razorpay_plan_id,status,last_payment_status)
      values(p_gym_id,p_subscription_id,p_plan_id,'created','created');
  end if;
end;
$$;
revoke all on function public.attach_gym_subscription(uuid,text,text) from public, anon, authenticated;
grant execute on function public.attach_gym_subscription(uuid,text,text) to service_role;

create or replace function public.apply_gym_billing_event(
  p_event_id text, p_subscription_id text, p_event_type text,
  p_period_end timestamptz, p_plan_id text default null,
  p_event_at timestamptz default now()
) returns text language plpgsql security definer set search_path = public
as $$
declare v_gym_id uuid; v_old_status text; v_last_at timestamptz; v_last_type text;
  v_incoming_rank int; v_last_rank int;
begin
  select b.gym_id, b.status, b.last_event_at, b.last_event_type
    into v_gym_id, v_old_status, v_last_at, v_last_type from public.gym_billing b
   where b.razorpay_subscription_id=p_subscription_id for update;
  if v_gym_id is null then return 'superseded'; end if;
  if exists (select 1 from public.gym_billing_events e where e.event_id=p_event_id) then return 'duplicate'; end if;
  v_incoming_rank := case when p_event_type in ('subscription.cancelled','subscription.halted','subscription.expired','subscription.completed') then 3
    when p_event_type in ('subscription.activated','subscription.charged') then 2 else 1 end;
  v_last_rank := case when v_last_type in ('subscription.cancelled','subscription.halted','subscription.expired','subscription.completed') then 3
    when v_last_type in ('subscription.activated','subscription.charged') then 2 when v_last_type is not null then 1 else 0 end;
  if v_last_at is not null and (p_event_at < v_last_at or (p_event_at = v_last_at and v_incoming_rank < v_last_rank)) then return 'out_of_order'; end if;
  if p_event_type in ('subscription.activated','subscription.charged') then
    if v_old_status in ('halted','expired','completed') then return 'stale'; end if;
    update public.gym_billing b set status='active', current_period_end=coalesce(p_period_end,now()+interval '30 days'),
      razorpay_plan_id=coalesce(p_plan_id,b.razorpay_plan_id), last_payment_status='paid',
      cancel_at_cycle_end=false, updated_at=now(), last_event_id=p_event_id,
      last_event_at=p_event_at,last_event_type=p_event_type where b.gym_id=v_gym_id;
    update public.gyms g set status='active', paused_at=null where g.id=v_gym_id;
  elsif p_event_type='subscription.cancelled' then
    update public.gym_billing b set status='cancelled',current_period_end=coalesce(p_period_end,b.current_period_end),
      cancel_at_cycle_end=true,last_payment_status='cancelled',updated_at=now(),last_event_id=p_event_id,
      last_event_at=p_event_at,last_event_type=p_event_type where b.gym_id=v_gym_id;
  elsif p_event_type in ('subscription.halted','subscription.expired','subscription.completed') then
    update public.gym_billing b set status=split_part(p_event_type,'.',2),
      current_period_end=coalesce(p_period_end,b.current_period_end),last_payment_status=split_part(p_event_type,'.',2),
      updated_at=now(),last_event_id=p_event_id,last_event_at=p_event_at,last_event_type=p_event_type where b.gym_id=v_gym_id;
    update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now()) where g.id=v_gym_id;
  elsif p_event_type in ('subscription.pending','payment.failed') then
    update public.gym_billing b set last_payment_status='failed',updated_at=now(),last_event_id=p_event_id,
      last_event_at=p_event_at,last_event_type=p_event_type where b.gym_id=v_gym_id;
  else return 'ignored'; end if;
  -- Event and state changes are in one transaction. A failed insert rolls the
  -- update back, allowing Razorpay's retry to apply the event again.
  insert into public.gym_billing_events(event_id,gym_id,razorpay_subscription_id,event_type,received_at)
    values(p_event_id,v_gym_id,p_subscription_id,p_event_type,p_event_at);
  return 'applied';
end;
$$;
revoke all on function public.apply_gym_billing_event(text,text,text,timestamptz,text,timestamptz) from public, anon, authenticated;
grant execute on function public.apply_gym_billing_event(text,text,text,timestamptz,text,timestamptz) to service_role;

create or replace function public.sweep_gym_billing_lifecycle()
returns void language plpgsql security definer set search_path = public
as $$
begin
  update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now())
   where g.status='active' and exists (select 1 from public.gym_billing b where b.gym_id=g.id and b.current_period_end <= now()-interval '24 hours');
  update public.gyms g set status='paused',paused_at=coalesce(g.paused_at,now())
   where g.status='pending_payment' and g.created_at < now()-interval '24 hours';
end;
$$;
revoke all on function public.sweep_gym_billing_lifecycle() from public, anon, authenticated;
grant execute on function public.sweep_gym_billing_lifecycle() to service_role;

do $$ begin
  if exists(select 1 from pg_extension e where e.extname='pg_cron') then
    perform cron.schedule('gym-billing-sweep','*/15 * * * *','select public.sweep_gym_billing_lifecycle()');
  end if;
exception when unique_violation then null;
end $$;
