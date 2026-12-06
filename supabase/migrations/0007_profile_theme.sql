-- Save the Theme setting (System, Light, Dark) on the account so it follows the user to other devices.
-- Apply after 0006_target_role_and_session_dedupe.sql. Safe to run more than once.
--
-- No other change is needed for this release: the Practice questions are worked out from saved
-- sessions (read-only, existing row security), and the session history reuses the existing
-- sessions read. No service-role rights are added.

-- profiles.theme: null until one is picked, so a new device keeps its own default (System).
alter table public.profiles add column if not exists theme text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_theme_value' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_theme_value
      check (theme is null or theme in ('system', 'light', 'dark'));
  end if;
end;
$$;

-- Signed-in users may update this one column on their own row (profiles_update policy:
-- id = auth.uid()). Reading it is covered by the existing select grant and profiles_select
-- policy. The update grant on target_role from 0006 is unchanged.
grant update (theme) on public.profiles to authenticated;

alter table public.profiles enable row level security;
alter table public.profiles force row level security;

-- Rollback:
-- revoke update (theme) on public.profiles from authenticated;
-- alter table public.profiles drop constraint if exists profiles_theme_value;
-- alter table public.profiles drop column if exists theme;
