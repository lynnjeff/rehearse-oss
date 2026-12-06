import { classifySyncResponse } from "@/lib/offline/sync-policy";
import type { StoredSession } from "@/lib/types";

/** How long to wait before the one retry of a finished session's save. */
export const SAVE_RETRY_DELAY_MS = 4_000;

export type SaveDeps = {
  fetch: typeof fetch;
  wait: (ms: number) => Promise<void>;
  online: () => boolean;
};

const browser: SaveDeps = {
  fetch: (...args) => fetch(...args),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  online: () => typeof navigator === "undefined" || navigator.onLine,
};

/**
 * Save a finished session, trying once more a few seconds later before the caller falls back to
 * the phone copy. The retry sends the same session (same practice id), so if the first try did save,
 * the server hands that copy back: no duplicate, no second review, no extra charge.
 * Returns the server's copy, or null when it should be kept on the phone and queued.
 */
export async function postSessionWithRetry(session: StoredSession, deps: SaveDeps = browser, delayMs = SAVE_RETRY_DELAY_MS): Promise<StoredSession | null> {
  // Without a practice id the server can't tell a retry from a new session, so only try once.
  const tries = session.practiceId ? 2 : 1;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) {
      await deps.wait(delayMs);
      if (!deps.online()) return null;
    }
    let status: number | null = null;
    try {
      const response = await deps.fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(session),
      });
      status = response.status;
      if (response.ok) {
        const body = (await response.json().catch(() => null)) as { session?: StoredSession } | null;
        if (body?.session) return body.session;
        status = null;
      }
    } catch {
      status = null;
    }
    // Signed out or turned down for good: a retry can't help. The queue handles those.
    const outcome = classifySyncResponse(status);
    if (outcome === "rejected" || outcome === "signed_out") return null;
  }
  return null;
}
