import type { StoredSession } from "@/lib/types";

/**
 * What to do with a queued session after one save attempt.
 * - synced: saved; drop it from the queue.
 * - retry: the network or the server had a problem; try again later, waiting longer each time.
 * - signed_out: sign-in expired; stop for now and try again after he signs back in.
 * - rejected: the server said this save will never work (bad data, not allowed); park it.
 */
export type SyncOutcome = "synced" | "retry" | "signed_out" | "rejected";

/** status is the HTTP status, or null when the request never got an answer (offline, timeout). */
export function classifySyncResponse(status: number | null): SyncOutcome {
  if (status == null) return "retry";
  if (status >= 200 && status < 300) return "synced";
  if (status === 401) return "signed_out";
  // Timeouts and "slow down" are temporary.
  if (status === 408 || status === 425 || status === 429) return "retry";
  if (status >= 400 && status < 500) return "rejected";
  return "retry";
}

const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;

/** Wait before the next try: 30 s, 1 min, 2 min, … up to an hour. */
export function retryDelayMs(attempts: number): number {
  const n = Math.max(1, Math.floor(attempts));
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (n - 1));
}

export function isDue(session: Pick<StoredSession, "nextSyncAt">, now: number): boolean {
  return session.nextSyncAt == null || session.nextSyncAt <= now;
}

/**
 * Sessions saved on the server, plus the ones still on this phone that haven't made it there.
 * A phone copy is hidden once the server has the same session (same id or same practice id).
 */
export function mergeUnsynced(server: StoredSession[], local: StoredSession[]): StoredSession[] {
  const ids = new Set(server.map((session) => session.id));
  const practiceIds = new Set(server.map((session) => session.practiceId).filter((id): id is string => Boolean(id)));
  const extra = local.filter((session) => {
    if (!session.pendingSync && !session.syncRejected) return false;
    if (ids.has(session.id)) return false;
    if (session.practiceId && practiceIds.has(session.practiceId)) return false;
    return true;
  });
  const seen = new Set<string>();
  const unique = extra.filter((session) => {
    if (seen.has(session.id)) return false;
    seen.add(session.id);
    return true;
  });
  return [...server, ...unique].sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
}

/** The tag for a session that isn't on the server yet. */
export function syncTag(session: Pick<StoredSession, "pendingSync" | "syncRejected">): string | null {
  if (session.syncRejected) return "Couldn't sync";
  if (session.pendingSync) return "Not synced";
  return null;
}

/**
 * Bump this when a release fixes a reason the server used to turn saves down. Sessions parked
 * before then get exactly one more try; if the server still says no, they're parked for good.
 * 1: Live interviews with more than 40 answer pieces (Nov 2026).
 * 2: one more try for sessions re-parked after try 1 (late Live reviews, Nov 2026).
 */
export const PARKED_RETRY_VERSION = 2;

/** A "Couldn't sync" session that should get its one retry after this release. */
export function shouldRetryParked(
  session: Pick<StoredSession, "syncRejected" | "syncRejectedStatus" | "parkedRetryVersion">,
  version = PARKED_RETRY_VERSION,
): boolean {
  if (!session.syncRejected) return false;
  if ((session.parkedRetryVersion ?? 0) >= version) return false;
  // Older copies don't say why they were parked, so they get the retry. Newer copies only
  // when the reason was a 400 ("didn't look right"), the kind a fix can change.
  return session.syncRejectedStatus == null || session.syncRejectedStatus === 400;
}
