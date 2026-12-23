-- One-time monthly Gym payments and unified billing history.
-- Rollback note: remove the new RPCs, gym_billing_history and
-- gym_one_time_orders only after confirming no order or paid-period records
-- must be retained. Do not delete existing gyms or billing rows.

create table if not exists public.gym_one_time_orders (
  order_id text primary key,
  receipt text not null unique,
  gym_id uuid not null references public.gyms(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  amount_paise integer not null check (amount_paise = 14900),
  status text not null default 'created' check (status in ('created','paid')),
  payment_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists gym_one_time_orders_gym_created_idx
  on public.gym_one_time_orders(gym_id, created_at desc);
create unique index if not exists gym_one_time_orders_one_pending_per_gym
  on public.gym_one_time_orders(gym_id) where status='created';
alter table public.gym_one_time_orders enable row level security;
revoke all on public.gym_one_time_orders from public, anon, authenticated;
grant all on public.gym_one_time_orders to service_role;

create table if not exists public.gym_billing_history (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  payment_type text not null check (payment_type in ('subscription','one_time')),
  amount_paise integer not null check (amount_paise = 14900),
  currency text not null default 'INR' check (currency = 'INR'),
  razorpay_subscription_id text,
  razorpay_order_id text,
  razorpay_payment_id text not null unique,
  event_id text,
  period_start timestamptz not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  constraint gym_billing_history_period_check check (period_end > period_start)
);
create unique index if not exists gym_billing_history_event_id_key
  on public.gym_billing_history(event_id) where event_id is not null;
create index if not exists gym_billing_history_gym_created_idx
  on public.gym_billing_history(gym_id, created_at desc);
alter table public.gym_billing_history enable row level security;
revoke all on public.gym_billing_history from public, anon, authenticated;
grant all on public.gym_billing_history to service_role;

create or replace function public.register_gym_one_time_order(
  p_owner_user_id uuid, p_gym_id uuid, p_order_id text, p_receipt text, p_amount_paise integer
) returns void language plpgsql security definer set search_path = public
as $$
declare v_owner uuid; v_status text; v_period_end timestamptz; v_sub text;
begin
  if p_order_id is null or btrim(p_order_id) = '' or p_receipt is null or btrim(p_receipt) = '' then raise exception 'invalid_order'; end if;
  if p_amount_paise <> 14900 then raise exception 'invalid_amount'; end if;
  select g.owner_id into v_owner from public.gyms g where g.id=p_gym_id;
  if v_owner is null or v_owner <> p_owner_user_id then raise exception 'not_gym_owner'; end if;
  select b.status,b.current_period_end,b.razorpay_subscription_id
    into v_status,v_period_end,v_sub from public.gym_billing b where b.gym_id=p_gym_id for update;
  if v_sub is not null and v_status not in ('cancelled','halted','expired','completed') then raise exception 'active_subscription_exists'; end if;
  if exists(select 1 from public.gym_one_time_orders o where o.gym_id=p_gym_id and o.status='created') then raise exception 'one_time_order_pending'; end if;
  insert into public.gym_one_time_orders(order_id,receipt,gym_id,owner_user_id,amount_paise)
  values(p_order_id,p_receipt,p_gym_id,p_owner_user_id,p_amount_paise);
end;
$$;
revoke all on function public.register_gym_one_time_order(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.register_gym_one_time_order(uuid,uuid,text,text,integer) to service_role;

create or replace function public.apply_gym_one_time_payment(
  p_order_id text, p_payment_id text, p_amount_paise integer, p_event_id text default null
) returns text language plpgsql security definer set search_path = public
as $$
declare v_order public.gym_one_time_orders%rowtype; v_billing public.gym_billing%rowtype;
  v_period_days constant integer := 30;
  v_start timestamptz; v_end timestamptz;
begin
  if p_order_id is null or p_payment_id is null or p_amount_paise <> 14900 then raise exception 'payment_mismatch'; end if;
  select o.* into v_order from public.gym_one_time_orders o where o.order_id=p_order_id for update;
  if not found then return 'unmapped'; end if;
  if v_order.status='paid' then
    if v_order.payment_id=p_payment_id then return 'duplicate'; end if;
    raise exception 'order_already_paid';
  end if;
  if v_order.amount_paise<>p_amount_paise then raise exception 'payment_mismatch'; end if;
  select b.* into v_billing from public.gym_billing b where b.gym_id=v_order.gym_id for update;
  if v_billing.razorpay_subscription_id is not null and v_billing.status not in ('cancelled','halted','expired','completed') then
    raise exception 'active_subscription_exists';
  end if;
  v_start := case when public.gym_is_active(v_order.gym_id) and v_billing.current_period_end>now() then v_billing.current_period_end else now() end;
  v_end := v_start + make_interval(days => v_period_days);
  update public.gym_one_time_orders o set status='paid',payment_id=p_payment_id,paid_at=now() where o.order_id=p_order_id;
  update public.gym_billing b set status='active',current_period_end=v_end,last_payment_status='one_time_paid',updated_at=now()
   where b.gym_id=v_order.gym_id;
  update public.gyms g set status='active',paused_at=null where g.id=v_order.gym_id;
  insert into public.gym_billing_history(gym_id,owner_user_id,payment_type,amount_paise,razorpay_order_id,razorpay_payment_id,event_id,period_start,period_end)
  values(v_order.gym_id,v_order.owner_user_id,'one_time',14900,p_order_id,p_payment_id,p_event_id,v_start,v_end);
  return 'applied';
end;
$$;
revoke all on function public.apply_gym_one_time_payment(text,text,integer,text) from public,anon,authenticated;
grant execute on function public.apply_gym_one_time_payment(text,text,integer,text) to service_role;

create or replace function public.record_gym_subscription_payment(
  p_subscription_id text, p_payment_id text, p_amount_paise integer,
  p_period_start timestamptz, p_period_end timestamptz, p_event_id text
) returns text language plpgsql security definer set search_path = public
as $$
declare v_gym uuid; v_owner uuid; v_end timestamptz; v_start timestamptz;
begin
  select b.gym_id,g.owner_id,b.current_period_end into v_gym,v_owner,v_end
    from public.gym_billing b join public.gyms g on g.id=b.gym_id
   where b.razorpay_subscription_id=p_subscription_id for update of b;
  if v_gym is null then return 'superseded'; end if;
  if p_payment_id is null then return 'ignored'; end if;
  if p_amount_paise<>14900 then raise exception 'payment_mismatch'; end if;
  v_end := coalesce(p_period_end,v_end);
  v_start := coalesce(p_period_start, v_end-interval '30 days');
  insert into public.gym_billing_history(gym_id,owner_user_id,payment_type,amount_paise,razorpay_subscription_id,razorpay_payment_id,event_id,period_start,period_end)
  values(v_gym,v_owner,'subscription',14900,p_subscription_id,p_payment_id,p_event_id,v_start,v_end)
  on conflict (razorpay_payment_id) do nothing;
  return case when found then 'recorded' else 'duplicate' end;
end;
$$;
revoke all on function public.record_gym_subscription_payment(text,text,integer,timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.record_gym_subscription_payment(text,text,integer,timestamptz,timestamptz,text) to service_role;

create or replace function public.gym_owner_billing_history(p_gym_id uuid)
returns table(payment_type text,amount_paise integer,currency text,razorpay_subscription_id text,razorpay_order_id text,razorpay_payment_id text,period_start timestamptz,period_end timestamptz,created_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()) then raise exception 'not_gym_owner'; end if;
  return query select h.payment_type,h.amount_paise,h.currency,h.razorpay_subscription_id,h.razorpay_order_id,h.razorpay_payment_id,h.period_start,h.period_end,h.created_at
    from public.gym_billing_history h where h.gym_id=p_gym_id order by h.created_at desc;
end;
$$;
revoke all on function public.gym_owner_billing_history(uuid) from public,anon;
grant execute on function public.gym_owner_billing_history(uuid) to authenticated;

create or replace function public.gym_is_creator(p_gym_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null and exists(
    select 1 from public.gyms g where g.id=p_gym_id and g.owner_id=auth.uid()
  );
$$;
revoke all on function public.gym_is_creator(uuid) from public,anon;
grant execute on function public.gym_is_creator(uuid) to authenticated;

-- Prevent the subscription path from discarding a paid one-time period.
create or replace function public.attach_gym_subscription(
  p_gym_id uuid, p_subscription_id text, p_plan_id text
) returns void language plpgsql security definer set search_path = public
as $$
declare v_status text; v_period_end timestamptz;
begin
  if p_subscription_id is null or btrim(p_subscription_id) = '' then raise exception 'invalid_subscription'; end if;
  if exists(select 1 from public.gym_billing b where b.razorpay_subscription_id=p_subscription_id and b.gym_id<>p_gym_id) then raise exception 'duplicate_subscription'; end if;
  select b.status,b.current_period_end into v_status,v_period_end from public.gym_billing b where b.gym_id=p_gym_id for update;
  if exists(select 1 from public.gym_billing_history h where h.gym_id=p_gym_id and h.payment_type='one_time' and h.period_end>now()) then raise exception 'one_time_period_active'; end if;
  if exists(select 1 from public.gym_one_time_orders o where o.gym_id=p_gym_id and o.status='created') then raise exception 'one_time_order_pending'; end if;
  update public.gym_billing b set razorpay_subscription_id=p_subscription_id,razorpay_plan_id=p_plan_id,status='created',current_period_end=null,cancel_at_cycle_end=false,last_payment_status='created',last_event_id=null,last_event_at=null,last_event_type=null,updated_at=now()
   where b.gym_id=p_gym_id and exists(select 1 from public.gyms g where g.id=p_gym_id and g.status in ('pending_payment','paused'));
  if not found then
    if not exists(select 1 from public.gyms g where g.id=p_gym_id and g.status in ('pending_payment','paused')) then raise exception 'gym_not_billable'; end if;
    insert into public.gym_billing(gym_id,razorpay_subscription_id,razorpay_plan_id,status,last_payment_status) values(p_gym_id,p_subscription_id,p_plan_id,'created','created');
  end if;
end;
$$;
revoke all on function public.attach_gym_subscription(uuid,text,text) from public,anon,authenticated;
grant execute on function public.attach_gym_subscription(uuid,text,text) to service_role;
