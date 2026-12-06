-- Tighten defaults flagged in the 2026-11-20 security re-check.

-- Pin the trigger function's search path.
alter function public.stamp_coach_usage() set search_path = '';
create or replace function public.stamp_coach_usage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  new.user_id := auth.uid();
  new.created_at := now();
  return new;
end;
$$;

-- Drop table privileges the app never needs.
revoke truncate, references, trigger on public.sessions, public.answers, public.profiles, public.coach_usage, public.auth_rate_limits from anon, authenticated;

-- Make row security apply even to table owners.
alter table public.sessions force row level security;
alter table public.answers force row level security;
alter table public.profiles force row level security;
alter table public.coach_usage force row level security;
alter table public.auth_rate_limits force row level security;
