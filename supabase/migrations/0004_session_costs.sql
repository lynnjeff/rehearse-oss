-- Estimated xAI cost per session.
-- Apply after 0003_tighten_privileges.sql. Safe to run more than once.
--
-- coach_costs: one row per paid xAI call (speech-to-text, coaching text, interviewer voice).
--   Written only by the server with the service role. Signed-in users can read their own rows
--   and cannot add, change, or remove any.
-- sessions.cost: the server's summary for that session (total plus transcription, coaching, voice).
--   Signed-in users can no longer write this column; the server fills it in after saving.

create table if not exists public.coach_costs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_key uuid not null,
  source text not null check (source in ('stt', 'chat', 'tts', 'realtime')),
  part text not null check (part in ('transcription', 'coaching', 'voice')),
  usd numeric(12, 6) not null check (usd >= 0 and usd < 100),
  basis text not null default 'usage' check (basis in ('usage', 'duration', 'client_duration', 'bytes', 'chars', 'estimated')),
  units jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists coach_costs_user_created_idx
  on public.coach_costs (user_id, created_at desc);
create index if not exists coach_costs_user_session_idx
  on public.coach_costs (user_id, session_key);

alter table public.coach_costs enable row level security;
alter table public.coach_costs force row level security;

revoke all on public.coach_costs from anon, authenticated;
grant select on public.coach_costs to authenticated;

drop policy if exists coach_costs_select on public.coach_costs;
create policy coach_costs_select on public.coach_costs
  for select to authenticated
  using (user_id = auth.uid());

alter table public.sessions add column if not exists cost jsonb;

-- Signed-in users may insert sessions, but not the cost column. Update was already revoked in 0002.
revoke insert on public.sessions from authenticated;
grant insert (id, user_id, mode, target_role, length_minutes, attitude, status, started_at, ended_at, overall_score, debrief, created_at)
  on public.sessions to authenticated;

-- Rollback:
-- revoke insert on public.sessions from authenticated;
-- grant insert on public.sessions to authenticated;
-- alter table public.sessions drop column if exists cost;
-- drop policy if exists coach_costs_select on public.coach_costs;
-- drop table if exists public.coach_costs;
