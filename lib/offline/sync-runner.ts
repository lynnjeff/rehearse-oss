import { completeQueued, parkRejected, readQueue, rescheduleQueued, retryParkedOnce } from "@/lib/offline/store";
import { classifySyncResponse, isDue, retryDelayMs, type SyncOutcome } from "@/lib/offline/sync-policy";
import type { StoredSession } from "@/lib/types";

/** Fired on window when a phone-only session is saved on the server, so an open debrief can swap in place. */
export const SESSION_SYNCED_EVENT = "rehearse:session-synced";
export type SessionSyncedDetail = { oldId: string; newId: string; session: StoredSession };

/** What happened to one queued session. "not_queued": it wasn't in the queue (already synced or parked). */
export type FlushOutcome = SyncOutcome | "offline" | "not_queued";
export type FlushResult = { outcome: FlushOutcome; session?: StoredSession };

export type SyncStore = {
  retryParkedOnce: () => Promise<number>;
  readQueue: () => Promise<StoredSession[]>;
  completeQueued: (localId: string, saved: StoredSession) => Promise<void>;
  parkRejected: (session: StoredSession, status?: number) => Promise<void>;
  rescheduleQueued: (session: StoredSession, attempts: number, nextSyncAt: number) => Promise<void>;
};

export type SyncDeps = {
  fetch: typeof fetch;
  online: () => boolean;
  now: () => number;
  store: SyncStore;
  emit: (detail: SessionSyncedDetail) => void;
};

/** Tell any open page that this phone copy now lives on the server under newId. */
export function announceSynced(oldId: string, session: StoredSession): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<SessionSyncedDetail>(SESSION_SYNCED_EVENT, { detail: { oldId, newId: session.id, session } }));
}

/**
 * Call onSwap with the server copy when the session shown (by id, read fresh each time) gets synced.
 * Returns the unsubscribe.
 */
export function watchSynced(shownId: () => string, onSwap: (session: StoredSession) => void, target: EventTarget = window): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<SessionSyncedDetail>).detail;
    if (detail && detail.session && detail.oldId === shownId()) onSwap(detail.session);
  };
  target.addEventListener(SESSION_SYNCED_EVENT, listener);
  return () => target.removeEventListener(SESSION_SYNCED_EVENT, listener);
}

function browserDeps(): SyncDeps {
  return {
    fetch: (...args) => fetch(...args),
    online: () => navigator.onLine,
    now: () => Date.now(),
    store: { retryParkedOnce, readQueue, completeQueued, parkRejected, rescheduleQueued },
    emit: (detail) => announceSynced(detail.oldId, detail.session),
  };
}

/**
 * Send queued sessions to the server. Saving is idempotent on the server (same practice id hands back
 * the first copy), so a retry never makes a duplicate or a second review.
 * - force: ignore the retry back-off (a debrief just opened, or he tapped Pull review).
 * - onlyId: send just this one session and report what happened to it.
 */
export async function runFlush(deps: SyncDeps, options: { force?: boolean; onlyId?: string } = {}): Promise<FlushResult> {
  if (!deps.online()) return { outcome: "offline" };
  let queued: StoredSession[];
  try {
    // Sessions parked before a fix get one more try (each only once).
    if (!options.onlyId) await deps.store.retryParkedOnce().catch(() => 0);
    queued = await deps.store.readQueue();
  } catch {
    return { outcome: "retry" };
  }
  if (options.onlyId) queued = queued.filter((session) => session.id === options.onlyId);
  if (options.onlyId && queued.length === 0) return { outcome: "not_queued" };
  let last: FlushResult = { outcome: "not_queued" };
  for (const session of queued) {
    if (!options.force && !isDue(session, deps.now())) continue;
    let status: number | null = null;
    let saved: StoredSession | undefined;
    try {
      const response = await deps.fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(session),
      });
      status = response.status;
      if (response.ok) saved = ((await response.json().catch(() => null)) as { session?: StoredSession } | null)?.session;
    } catch {
      status = null;
    }
    const outcome = classifySyncResponse(status);
    if (outcome === "synced") {
      const copy = saved ?? { ...session, pendingSync: false, syncAttempts: undefined, nextSyncAt: undefined };
      await deps.store.completeQueued(session.id, copy).catch(() => undefined);
      deps.emit({ oldId: session.id, newId: copy.id, session: copy });
      last = { outcome, session: copy };
      continue;
    }
    if (outcome === "rejected") {
      await deps.store.parkRejected(session, status ?? undefined).catch(() => undefined);
      last = { outcome };
      continue;
    }
    if (outcome === "signed_out") return { outcome };
    const attempts = (session.syncAttempts ?? 0) + 1;
    await deps.store.rescheduleQueued(session, attempts, deps.now() + retryDelayMs(attempts)).catch(() => undefined);
    last = { outcome };
    // Offline again: stop and wait for the next "online" event.
    if (status == null && !deps.online()) return { outcome: "offline" };
  }
  return last;
}

let current: Promise<FlushResult> | null = null;

/**
 * The phone's one sync runner. A routine flush while one is running just waits for it; a forced one
 * (Pull review, a debrief opening) runs right after, so the same session is never sent twice at once.
 */
export function flushQueue(options: { force?: boolean; onlyId?: string } = {}, deps?: SyncDeps): Promise<FlushResult> {
  if (current && !options.force) return current;
  const previous = current ?? Promise.resolve<FlushResult>({ outcome: "not_queued" });
  const run = previous
    .catch(() => undefined)
    .then(async () => runFlush(deps ?? browserDeps(), options));
  current = run;
  void run.finally(() => {
    if (current === run) current = null;
  }).catch(() => undefined);
  return run;
}
