-- Fix: "column reference gym_id is ambiguous" in create_gym_pending.
-- The RETURNS TABLE(gym_id, gym_name) OUT columns shadow the `as gym_id`
-- alias in the final `return query`, causing PL/pgSQL to reject the
-- statement. Replace `return query` with `return next` on the OUT vars.
create or replace function public.create_gym_pending(p_owner uuid, p_name text)
returns table(gym_id uuid, gym_name text)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_name   text := btrim(p_name);
  v_gym_id uuid;
begin
  if p_owner is null then
    raise exception 'invalid_owner';
  end if;
  if v_name is null or length(v_name) not between 1 and 120 then
    raise exception 'invalid_name';
  end if;
  if not exists (select 1 from auth.users as u where u.id = p_owner) then
    raise exception 'invalid_owner';
  end if;

  select g.id
    into v_gym_id
    from public.gyms as g
   where g.owner_id = p_owner
     and g.status = 'pending_payment'
   order by g.created_at desc
   limit 1
  for update;

  if v_gym_id is not null then
    update public.gyms as g
       set name = v_name
     where g.id = v_gym_id;
  else
    insert into public.gyms as g (name, owner_email, owner_id, status)
      select v_name, u.email, p_owner, 'pending_payment'
        from auth.users as u
       where u.id = p_owner
     returning g.id into v_gym_id;

    insert into public.gym_owners as go (gym_id, user_id, role)
      values (v_gym_id, p_owner, 'creator')
      on conflict do nothing;
  end if;

  gym_id := v_gym_id;
  gym_name := v_name;
  return next;
end;
$function$;