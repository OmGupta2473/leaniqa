-- Fix: get_gym_member_detail returned 42501 (permission denied) for authenticated
-- because its EXECUTE privilege was revoked without a matching grant.
-- Idempotent. Safe to re-run.

grant execute on function public.get_gym_member_detail(uuid, uuid) to authenticated;
grant execute on function public.get_gym_member_detail(uuid, uuid) to service_role;

-- Belt-and-braces: if the workout mirror RPC has the same gap, this fixes it too.
-- (No-op if already granted.)
grant execute on function public.get_member_workouts(uuid, uuid, date, date) to authenticated;