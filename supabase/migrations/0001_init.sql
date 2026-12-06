-- Rehearse schema. Apply with the Supabase CLI or the SQL editor.
--   supabase db push
-- Or paste this file into the Supabase SQL editor and run it.
-- Do not run this from the app. The app expects the tables to exist already.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'You',
  created_at timestamptz not null default now()
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  mode text not null check (mode in ('live', 'question', 'drill')),
  target_role text not null,
  length_minutes integer not null check (length_minutes in (10, 20, 30)),
  attitude text not null check (attitude in ('friendly', 'neutral', 'skeptical', 'tough', 'rushed')),
  status text not null default 'complete' check (status in ('active', 'complete')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  overall_score integer check (overall_score is null or overall_score between 0 and 100),
  debrief jsonb,
  created_at timestamptz not null default now()
);

create table public.answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  position integer not null check (position > 0),
  question_text text not null,
  transcript text not null default '',
  duration_ms integer not null default 0 check (duration_ms >= 0),
  word_count integer not null default 0 check (word_count >= 0),
  wpm numeric,
  filler_count integer not null default 0 check (filler_count >= 0),
  filler_breakdown jsonb not null default '{}'::jsonb,
  long_pause_count integer not null default 0 check (long_pause_count >= 0),
  pause_ms jsonb not null default '[]'::jsonb,
  volume_steadiness numeric,
  pitch_steadiness numeric,
  created_at timestamptz not null default now()
);

-- Service-role only. No policies: signed-in users cannot read sign-in attempt rows.
create table public.auth_rate_limits (
  id bigint generated always as identity primary key,
  email text not null,
  ip_hash text,
  created_at timestamptz not null default now()
);

create index sessions_user_started_idx on public.sessions (user_id, started_at desc);
create index answers_session_idx on public.answers (session_id, position);
create index auth_rate_limits_email_created_idx on public.auth_rate_limits (email, created_at desc);

alter table public.profiles enable row level security;
alter table public.sessions enable row level security;
alter table public.answers enable row level security;
alter table public.auth_rate_limits enable row level security;

revoke all on public.profiles from anon;
revoke all on public.sessions from anon;
revoke all on public.answers from anon;
revoke all on public.auth_rate_limits from anon, authenticated;

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.sessions to authenticated;
grant select, insert, update, delete on public.answers to authenticated;

create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid());

create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy sessions_select on public.sessions
  for select to authenticated
  using (user_id = auth.uid());

create policy sessions_insert on public.sessions
  for insert to authenticated
  with check (user_id = auth.uid());

create policy sessions_update on public.sessions
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy sessions_delete on public.sessions
  for delete to authenticated
  using (user_id = auth.uid());

create policy answers_select on public.answers
  for select to authenticated
  using (user_id = auth.uid());

create policy answers_insert on public.answers
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.sessions
      where sessions.id = answers.session_id
        and sessions.user_id = auth.uid()
    )
  );

create policy answers_update on public.answers
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy answers_delete on public.answers
  for delete to authenticated
  using (user_id = auth.uid());

-- Rollback:
-- drop policy if exists answers_delete on public.answers;
-- drop policy if exists answers_update on public.answers;
-- drop policy if exists answers_insert on public.answers;
-- drop policy if exists answers_select on public.answers;
-- drop policy if exists sessions_delete on public.sessions;
-- drop policy if exists sessions_update on public.sessions;
-- drop policy if exists sessions_insert on public.sessions;
-- drop policy if exists sessions_select on public.sessions;
-- drop policy if exists profiles_update on public.profiles;
-- drop policy if exists profiles_insert on public.profiles;
-- drop policy if exists profiles_select on public.profiles;
-- drop table if exists public.auth_rate_limits;
-- drop table if exists public.answers;
-- drop table if exists public.sessions;
-- drop table if exists public.profiles;
