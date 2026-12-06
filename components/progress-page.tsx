"use client";

import { useEffect, useState } from "react";
import { ProgressScreen } from "@/components/progress-screen";
import { Shell } from "@/components/shell";
import { useAccount } from "@/components/use-account";
import { cacheSessions, listLocalSessions, readCachedSessions, readQueue } from "@/lib/offline/store";
import { mergeUnsynced } from "@/lib/offline/sync-policy";
import type { StoredSession } from "@/lib/types";

export function ProgressPage() {
  const { account, ready } = useAccount();
  const [sessions, setSessions] = useState<StoredSession[]>([]);

  useEffect(() => {
    let cancel = false;
    /** Sessions still on this phone: queued for sync, or turned down by the server. */
    const phoneOnly = async (): Promise<StoredSession[]> => {
      const [queued, local] = await Promise.all([readQueue().catch(() => []), listLocalSessions().catch(() => [])]);
      return [
        ...queued.map((session) => ({ ...session, pendingSync: true })),
        ...local.filter((session) => session.pendingSync || session.syncRejected),
      ];
    };
    const load = async () => {
      await Promise.resolve();
      const cached = readCachedSessions();
      if (!cancel && cached.length) setSessions(mergeUnsynced(cached, await phoneOnly()));
      try {
        const response = await fetch("/api/sessions");
        if (response.ok) {
          const body = (await response.json()) as { sessions: StoredSession[] };
          cacheSessions(body.sessions);
          const merged = mergeUnsynced(body.sessions, await phoneOnly());
          if (!cancel) setSessions(merged);
          return;
        }
      } catch {
        // Use the phone's copy.
      }
      try {
        const local = await listLocalSessions();
        if (!cancel && local.length) setSessions(mergeUnsynced(local.filter((session) => !session.pendingSync && !session.syncRejected), await phoneOnly()));
      } catch {
        // Cache already shown.
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, []);

  if (!ready && !account) {
    return (
      <Shell tab="progress" initials="·">
        <p className="appear-late px-5 pt-8 text-muted">Opening progress…</p>
      </Shell>
    );
  }
  return <ProgressScreen account={account} sessions={sessions} />;
}
