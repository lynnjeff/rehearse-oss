import { canRecoverReview, hasWords } from "@/lib/debrief/recover";
import type { FlushResult } from "@/lib/offline/sync-runner";
import type { StoredSession } from "@/lib/types";

/**
 * What tapping Pull review found.
 * - swapped: the server's copy; show it in place (its id may differ from the phone's local- id).
 * - needs_review: saved on the server but with no written review yet; the caller may ask for one
 *   through the existing Get written review path (same caps, one charge).
 * - pending: not on the server yet; message says why in plain words.
 */
export type PullResult =
  | { kind: "swapped"; session: StoredSession }
  | { kind: "needs_review"; session: StoredSession }
  | { kind: "pending"; message: string };

export type PullDeps = {
  fetch: typeof fetch;
  online: () => boolean;
  /** Send this one queued session now (the background sync's runner). */
  flush: (localId: string) => Promise<FlushResult>;
  /** Swap the phone's temporary copy for the server's. */
  completeQueued: (localId: string, saved: StoredSession) => Promise<void>;
};

export const PULL_OFFLINE = "You're offline. Pull again when you have signal.";
export const PULL_NOT_YET = "Not synced yet. It keeps trying on its own, or pull again in a minute.";
export const PULL_REJECTED = "This session couldn't sync, so it stays on this phone.";
export const PULL_SIGNED_OUT = "Sign in again, then pull to sync this session.";

function settled(session: StoredSession): PullResult {
  return canRecoverReview(session) ? { kind: "needs_review", session } : { kind: "swapped", session };
}

async function readSession(deps: PullDeps, url: string): Promise<StoredSession | null> {
  try {
    const response = await deps.fetch(url);
    if (!response.ok) return null;
    return ((await response.json().catch(() => null)) as { session?: StoredSession } | null)?.session ?? null;
  } catch {
    return null;
  }
}

/**
 * Find the server's copy of what this debrief shows. Reads first: if the server already has the
 * session (and its review) this only fetches. Never runs the coach itself.
 */
export async function pullReview(current: StoredSession, deps: PullDeps): Promise<PullResult> {
  if (!deps.online()) return { kind: "pending", message: PULL_OFFLINE };

  if (!current.id.startsWith("local-")) {
    const fresh = await readSession(deps, `/api/sessions/${encodeURIComponent(current.id)}`);
    return settled(fresh ?? current);
  }

  // A phone copy: the server may already have it under its practice id (the save went through
  // but the phone never heard back).
  if (current.practiceId) {
    const found = await readSession(deps, `/api/sessions?practiceId=${encodeURIComponent(current.practiceId)}`);
    if (found) {
      await deps.completeQueued(current.id, found).catch(() => undefined);
      return settled(found);
    }
  }
  if (current.syncRejected) return { kind: "pending", message: PULL_REJECTED };

  // Not there yet: send it now, the same way the background sync would.
  const result = await deps.flush(current.id);
  if (result.outcome === "synced" && result.session) return settled(result.session);
  if (result.outcome === "not_queued" && current.practiceId) {
    // The background sync got there first: read the copy it saved.
    const found = await readSession(deps, `/api/sessions?practiceId=${encodeURIComponent(current.practiceId)}`);
    if (found) return settled(found);
  }
  if (result.outcome === "rejected") return { kind: "pending", message: PULL_REJECTED };
  if (result.outcome === "signed_out") return { kind: "pending", message: PULL_SIGNED_OUT };
  if (result.outcome === "offline") return { kind: "pending", message: PULL_OFFLINE };
  return { kind: "pending", message: PULL_NOT_YET };
}

/** Pull review shows on a phone-only copy, or on any session without a written review. */
export function showPull(session: Pick<StoredSession, "id" | "debrief" | "answers">): boolean {
  if (session.id.startsWith("local-")) return true;
  return !session.debrief?.coachConnected && hasWords(session.answers);
}
