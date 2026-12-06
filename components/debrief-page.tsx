"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DebriefScreen } from "@/components/debrief-screen";
import { useAccount } from "@/components/use-account";
import { pullReview, showPull, type PullDeps } from "@/lib/debrief/pull";
import { measurementDebrief } from "@/lib/debrief/local";
import { canRecoverReview } from "@/lib/debrief/recover";
import { tryAgainHref } from "@/lib/debrief/try-again";
import { completeQueued, readLocalSession, saveLocalSession } from "@/lib/offline/store";
import { flushQueue, watchSynced } from "@/lib/offline/sync-runner";
import type { StoredSession } from "@/lib/types";

const pullDeps: PullDeps = {
  fetch: (...args) => fetch(...args),
  online: () => navigator.onLine,
  flush: (localId) => flushQueue({ force: true, onlyId: localId }),
  completeQueued,
};

export function DebriefPage({ id }: { id: string }) {
  const { account } = useAccount();
  const [session, setSession] = useState<StoredSession | null>(null);
  const [missing, setMissing] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [pullBusy, setPullBusy] = useState(false);
  const [pullMessage, setPullMessage] = useState<string | null>(null);
  const autoTried = useRef(false);
  const syncKicked = useRef(false);
  // The id the page is showing now: starts as the URL's, becomes the server's after a sync.
  const shownId = useRef(id);

  /** Show the server's copy in place: same page, no navigation, address updated to the new id. */
  const swapIn = useCallback((next: StoredSession) => {
    const previous = shownId.current;
    shownId.current = next.id;
    setSession(next);
    setPullMessage(null);
    if (previous !== next.id) {
      void saveLocalSession(next).catch(() => undefined);
      try {
        window.history.replaceState(null, "", `/debrief/${encodeURIComponent(next.id)}`);
      } catch {
        // The view is already updated; only the address bar stays behind.
      }
    }
  }, []);

  const getReview = useCallback(async () => {
    if (reviewBusy) return;
    const target = shownId.current;
    if (target.startsWith("local-")) return;
    setReviewBusy(true);
    setReviewMessage(null);
    try {
      const response = await fetch(`/api/sessions/${target}/review`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { session?: StoredSession; message?: string };
      if (body.session) swapIn(body.session);
      if (body.message && !body.session) setReviewMessage(body.message);
      else if (!response.ok) setReviewMessage("The written review didn't come through. Try again in a bit.");
    } catch {
      setReviewMessage("You're offline. Try again when you have signal.");
    } finally {
      setReviewBusy(false);
    }
  }, [reviewBusy, swapIn]);

  const pull = useCallback(async () => {
    if (pullBusy || !session) return;
    setPullBusy(true);
    setPullMessage(null);
    try {
      const result = await pullReview(session, pullDeps);
      if (result.kind === "pending") {
        setPullMessage(result.message);
        return;
      }
      swapIn(result.session);
      // On the server with words but no written review: the existing Get written review path,
      // with its caps and its one-charge claim.
      if (result.kind === "needs_review") {
        autoTried.current = true;
        void getReview();
      }
    } finally {
      setPullBusy(false);
    }
  }, [pullBusy, session, swapIn, getReview]);

  useEffect(() => {
    const load = async () => {
      if (id.startsWith("local-")) {
        const local = await readLocalSession(id).catch(() => null);
        if (!local) setMissing(true);
        else setSession(local);
        return;
      }
      try {
        const response = await fetch(`/api/sessions/${id}`);
        if (response.ok) {
          const body = (await response.json()) as { session: StoredSession };
          setSession(body.session);
          return;
        }
      } catch {
        // Try the phone copy.
      }
      const local = await readLocalSession(id).catch(() => null);
      if (local) setSession(local);
      else setMissing(true);
    };
    void load();
  }, [id]);

  // The background sync saved the session this page is showing: swap to the server copy in place.
  useEffect(() => watchSynced(() => shownId.current, swapIn), [swapIn]);

  // A phone-only copy just opened: send it now instead of waiting for the next background try.
  useEffect(() => {
    if (!session || syncKicked.current || !session.id.startsWith("local-") || !session.pendingSync || !navigator.onLine) return;
    syncKicked.current = true;
    void flushQueue({ force: true, onlyId: session.id }).catch(() => undefined);
  }, [session]);

  // A saved session with his words but no written review: ask for it once on opening,
  // so he doesn't have to find the button. The server won't bill twice.
  const recoverable = session ? canRecoverReview(session) && !session.pendingSync : false;
  useEffect(() => {
    if (!recoverable || autoTried.current || !navigator.onLine) return;
    autoTried.current = true;
    void getReview();
  }, [recoverable, getReview]);

  if (missing) {
    return (
      <div className="mx-auto max-w-[430px] px-6 py-10">
        <p>That session isn&apos;t on this phone.</p>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="mx-auto max-w-[430px] px-6 py-10 text-muted">
        <p>Opening the debrief…</p>
      </div>
    );
  }
  const debrief = session.debrief ?? measurementDebrief(session.answers, session.mode === "drill" ? "single" : "session", session.captureIssue);
  return (
    <DebriefScreen
      debrief={debrief}
      role={session.targetRole}
      lengthMinutes={session.lengthMinutes}
      attitude={session.attitude}
      againHref={session.mode === "drill" ? "/practice" : "/"}
      retryHref={tryAgainHref(session)}
      initials={account?.initials}
      email={account?.email}
      cost={session.cost}
      mode={session.mode}
      costPending={Boolean(session.pendingSync) || (session.id.startsWith("local-") && !session.syncRejected)}
      review={recoverable ? { onGet: () => void getReview(), busy: reviewBusy, message: reviewMessage } : undefined}
      pull={showPull(session) ? { onPull: () => void pull(), busy: pullBusy || reviewBusy, message: pullMessage } : undefined}
    />
  );
}
