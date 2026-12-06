-- 0008: "Get written review". Lets the signed-in owner fill in a missing written review on one of his own saved sessions. Apply after 0007. Safe to re-run. Each statement is on one line for the Supabase SQL editor.
-- Grants only update on the two columns the review writes (debrief, overall_score); cost keeps using the server's update(cost) grant from 0005. No service_role rights added.
-- The policy only allows his own rows (user_id = auth.uid()) that do NOT already have a coach review, so a finished review can't be rewritten and two taps can't both write one.
grant update (debrief, overall_score) on public.sessions to authenticated;
drop policy if exists sessions_review_update on public.sessions;
create policy sessions_review_update on public.sessions for update to authenticated using (user_id = (select auth.uid()) and (debrief ->> 'coachConnected') is distinct from 'true') with check (user_id = (select auth.uid()));
alter table public.sessions enable row level security;
alter table public.sessions force row level security;
-- Rollback (run both lines):
-- drop policy if exists sessions_review_update on public.sessions;
-- revoke update (debrief, overall_score) on public.sessions from authenticated;
