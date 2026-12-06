-- Give the server's service role exactly the table rights the app's server code uses.
-- Apply after 0004_session_costs.sql. Safe to run more than once.
--
-- Why: Supabase stopped granting service_role on new tables automatically (Oct 30 2026), so
-- cost rows from lib/cost/record.ts failed with 42501 permission denied. service_role bypasses
-- row security but still needs ordinary table grants. Row security stays enabled and forced.
--
-- Every service-role use in the code (createAdminSupabase):
--   lib/cost/record.ts       coach_costs: insert, select (source, usd, id by user_id/session_key)
--                            coach_usage: select (created_at by user_id/session_key/kind)
--                            sessions:    update cost where id and user_id match
--   lib/usage/enforce.ts     coach_usage: delete one row by id and user_id (a failed coach call
--                            gives back its reservation so it doesn't count against the caps)
--   lib/auth/rate-limit.ts   auth_rate_limits: select (count by email, created_at), insert
--   app/api/auth/request-code  auth.admin API only (no public tables)
-- Profiles (target role) are written with the signed-in user's own rights, not the service role.
--
-- Safe to run more than once.

grant select, insert on public.coach_costs to service_role;

grant select, delete on public.coach_usage to service_role;

-- UPDATE ... WHERE id = .. AND user_id = .. needs SELECT on the filter columns too.
grant select (id, user_id) on public.sessions to service_role;
grant update (cost) on public.sessions to service_role;

grant select, insert on public.auth_rate_limits to service_role;

-- No sequence grants: coach_costs and auth_rate_limits use identity columns, which need only
-- INSERT on the table (checked on a scratch Postgres 17).

-- Row security stays on and forced (as set in 0003/0004).
alter table public.sessions force row level security;
alter table public.coach_usage force row level security;
alter table public.coach_costs force row level security;
alter table public.auth_rate_limits force row level security;

-- Rollback:
-- revoke select, insert on public.auth_rate_limits from service_role;
-- revoke update (cost) on public.sessions from service_role;
-- revoke select (id, user_id) on public.sessions from service_role;
-- revoke select, delete on public.coach_usage from service_role;
-- revoke select, insert on public.coach_costs from service_role;
-- Note: if service_role already had broader table-level rights from before the Oct 30 2026
-- change, those were not touched by this file and are not touched by this rollback.
