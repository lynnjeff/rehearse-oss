-- Save the target role on the account, and stop a retried save from making a duplicate session.
-- Apply after 0005_service_role_grants.sql. Safe to run more than once.

-- 1) profiles.target_role: the role last typed on the home screen.
alter table public.profiles add column if not exists target_role text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_target_role_length' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_target_role_length
      check (target_role is null or char_length(target_role) between 1 and 240);
  end if;
end;
$$;

-- Signed-in users may change only target_role on their own row (profiles_update policy:
-- id = auth.uid()), and create their row with only id and display_name. The server route
-- PATCH /api/me tidies and length-limits the value first. No service-role access needed.
revoke update on public.profiles from authenticated;
grant update (target_role) on public.profiles to authenticated;
revoke insert on public.profiles from authenticated;
grant insert (id, display_name) on public.profiles to authenticated;

-- 2) sessions.practice_id: the phone's id for one practice, so the same save twice returns
-- the first copy. One saved session per practice id per user.
alter table public.sessions add column if not exists practice_id uuid;
create unique index if not exists sessions_user_practice_id_key
  on public.sessions (user_id, practice_id)
  where practice_id is not null;

-- The column-level insert grant from 0004 lists columns; add practice_id to it.
grant insert (practice_id) on public.sessions to authenticated;

alter table public.profiles force row level security;
alter table public.sessions force row level security;

-- Rollback:
-- revoke insert (practice_id) on public.sessions from authenticated;
-- drop index if exists public.sessions_user_practice_id_key;
-- alter table public.sessions drop column if exists practice_id;
-- revoke insert (id, display_name) on public.profiles from authenticated;
-- grant insert on public.profiles to authenticated;
-- revoke update (target_role) on public.profiles from authenticated;
-- grant update on public.profiles to authenticated;
-- alter table public.profiles drop constraint if exists profiles_target_role_length;
-- alter table public.profiles drop column if exists target_role;
