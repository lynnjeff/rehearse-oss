import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { measurementDebrief } from "@/lib/debrief/local";
import { canRecoverReview, hasWords } from "@/lib/debrief/recover";
import { REVIEW_SKIPPED_MESSAGE } from "@/lib/debrief/review-skipped";
import { finalizeSessionCost } from "@/lib/cost/record";
import { ANSWER_COLUMNS, buildDebrief, selectWithFallback, toStored } from "@/lib/sessions/save";
import type { Debrief, ReviewSkippedReason, StoredSession } from "@/lib/types";
import { xaiConfigured } from "@/lib/xai/server";

/**
 * A claim older than this was left by a request that died; another request may take over.
 * It is longer than the review route's maxDuration (300 s), so a slow but live request is never
 * overtaken (which could bill the same review twice).
 */
export const REVIEW_CLAIM_MS = 310_000;

export type ReviewResult =
  | { status: "done" | "already"; session: StoredSession }
  | { status: "skipped"; reason: ReviewSkippedReason; session: StoredSession; message: string }
  | { status: "busy"; message: string }
  | { status: "no_words"; message: string }
  | { status: "missing" }
  | { status: "unavailable"; message: string };

const BUSY = "Your written review is being written. Check back in a minute.";
const UNAVAILABLE = "Written reviews for saved sessions aren't switched on yet.";

/** His own saved session, or null. The signed-in client's RLS hides anyone else's. */
export async function loadOwnSession(supabase: SupabaseClient, userId: string, id: string): Promise<StoredSession | null> {
  const load = (columns: string) => supabase.from("sessions").select(columns).eq("id", id).eq("user_id", userId).maybeSingle();
  const { data, error } = await selectWithFallback<unknown>(load as never);
  if (error || !data) return null;
  const { data: answers } = await supabase.from("answers").select(ANSWER_COLUMNS).eq("session_id", id);
  return toStored(data as never, (answers ?? []) as never);
}

function claimOf(debrief: Debrief | null | undefined): string | null {
  return typeof debrief?.reviewClaimAt === "string" && debrief.reviewClaimAt ? debrief.reviewClaimAt : null;
}

function withoutClaim(debrief: Debrief): Debrief {
  const copy = { ...debrief };
  delete copy.reviewClaimAt;
  return copy;
}

/**
 * Write the missing written review for one saved session from its stored answers.
 *
 * - A session that already has a coach review comes straight back: no coach call, no slot used.
 * - Otherwise the request first claims the row with a compare-and-set on debrief.reviewClaimAt
 *   (and migration 0008's RLS only lets him update rows with no coach review). Two taps at once:
 *   only one claim lands, so only one coach call and one bill. The other gets "busy".
 * - The claim holder goes through the normal coach gate (per-session and daily caps), then saves
 *   debrief, overall_score and the cost estimate. If the gate or coach says no, the claim is
 *   cleared and the reason saved, so he can try again later.
 */
export async function rebuildReview(
  supabase: SupabaseClient,
  userId: string,
  id: string,
  now: Date = new Date(),
  loaded?: StoredSession | null,
): Promise<ReviewResult> {
  const stored = loaded ?? (await loadOwnSession(supabase, userId, id));
  if (!stored) return { status: "missing" };
  if (stored.debrief?.coachConnected) return { status: "already", session: stored };
  if (!hasWords(stored.answers) || !canRecoverReview(stored)) {
    return { status: "no_words", message: "No words were picked up in this session, so there's nothing to review." };
  }
  if (!xaiConfigured()) return { status: "unavailable", message: UNAVAILABLE };

  const kind = stored.mode === "drill" || stored.answers.length <= 1 ? "single" : "session";
  const current = stored.debrief ?? measurementDebrief(stored.answers, kind);
  const observed = claimOf(current);
  if (observed && now.getTime() - Date.parse(observed) < REVIEW_CLAIM_MS) return { status: "busy", message: BUSY };

  // Claim: only succeeds if nobody changed the claim since we read it.
  const claimAt = now.toISOString();
  let claim = supabase
    .from("sessions")
    .update({ debrief: { ...current, reviewClaimAt: claimAt } })
    .eq("id", id)
    .eq("user_id", userId);
  claim = observed ? claim.eq("debrief->>reviewClaimAt", observed) : claim.is("debrief->>reviewClaimAt", null);
  const claimed = await claim.select("id");
  if (claimed.error) {
    console.warn("[review] claim failed", JSON.stringify({ code: claimed.error.code ?? "unknown" }));
    return { status: "unavailable", message: UNAVAILABLE };
  }
  if (!claimed.data || claimed.data.length === 0) {
    const fresh = await loadOwnSession(supabase, userId, id);
    if (fresh?.debrief?.coachConnected) return { status: "already", session: fresh };
    return { status: "busy", message: BUSY };
  }

  // Sessions saved before practice ids existed are keyed by their own id for the caps and cost.
  const keyed: StoredSession = { ...stored, practiceId: stored.practiceId ?? stored.id };
  const debrief = await buildDebrief(supabase, keyed, userId);
  const release = (values: Record<string, unknown>) =>
    supabase.from("sessions").update(values).eq("id", id).eq("user_id", userId).eq("debrief->>reviewClaimAt", claimAt).select("id");

  if (!debrief.coachConnected) {
    const reason = debrief.reviewSkippedReason ?? "coach_failed";
    const next = withoutClaim({ ...current, reviewSkippedReason: reason });
    await release({ debrief: next });
    return { status: "skipped", reason, session: { ...stored, debrief: next }, message: REVIEW_SKIPPED_MESSAGE[reason] };
  }

  const review = withoutClaim(debrief);
  const saved = await release({ debrief: review, overall_score: review.overallScore });
  if (saved.error || !saved.data || saved.data.length === 0) {
    console.warn("[review] save failed", JSON.stringify({ code: saved.error?.code ?? "claim_lost" }));
    return { status: "unavailable", message: "The written review was written but couldn't be saved. Try again." };
  }
  const cost = await finalizeSessionCost(userId, id, keyed, now);
  return {
    status: "done",
    session: { ...stored, debrief: review, overallScore: review.overallScore, ...(cost ? { cost } : {}) },
  };
}
