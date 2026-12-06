-- Tighten privileges and add a server-side cap on paid coach calls.
-- Apply after 0001_init.sql. Safe to run more than once.

-- Sessions and answers are written once. Drop the update and extra delete paths.
drop policy if exists sessions_update on public.sessions;
drop policy if exists answers_update on public.answers;
drop policy if exists answers_delete on public.answers;

revoke update on public.sessions from authenticated;
revoke update, delete on public.answers from authenticated;
revoke delete on public.profiles from authenticated;

-- The signed-in user can add and read their own usage rows, not change or remove them.
create table if not exists public.coach_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  session_key uuid not null,
  kind text not null check (kind in ('voice_token', 'debrief', 'turn')),
  created_at timestamptz not null default now()
);

create index if not exists coach_usage_user_kind_created_idx
  on public.coach_usage (user_id, kind, created_at desc);
create index if not exists coach_usage_session_kind_idx
  on public.coach_usage (session_key, kind);

alter table public.coach_usage enable row level security;

revoke all on public.coach_usage from anon;
revoke all on public.coach_usage from authenticated;
grant select, insert on public.coach_usage to authenticated;
grant usage, select on sequence public.coach_usage_id_seq to authenticated;

drop policy if exists coach_usage_select on public.coach_usage;
create policy coach_usage_select on public.coach_usage
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists coach_usage_insert on public.coach_usage;
create policy coach_usage_insert on public.coach_usage
  for insert to authenticated
  with check (user_id = auth.uid());

create or replace function public.stamp_coach_usage()
returns trigger
language plpgsql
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

drop trigger if exists coach_usage_stamp on public.coach_usage;
create trigger coach_usage_stamp
  before insert on public.coach_usage
  for each row
  execute function public.stamp_coach_usage();

revoke all on function public.stamp_coach_usage() from public, anon;
grant execute on function public.stamp_coach_usage() to authenticated;

-- Rollback:
-- drop trigger if exists coach_usage_stamp on public.coach_usage;
-- drop function if exists public.stamp_coach_usage();
-- drop table if exists public.coach_usage;
-- grant update on public.sessions to authenticated;
-- grant update, delete on public.answers to authenticated;
-- grant delete on public.profiles to authenticated;
-- create policy sessions_update on public.sessions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- create policy answers_update on public.answers for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- create policy answers_delete on public.answers for delete to authenticated using (user_id = auth.uid());
