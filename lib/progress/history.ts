import { formatUsd } from "@/lib/cost/format";
import { APP_TIME_ZONE } from "@/lib/time/ny";
import type { StoredSession } from "@/lib/types";

export const MODE_LABEL: Record<StoredSession["mode"], string> = {
  live: "Live interview",
  question: "Question by question",
  drill: "Practice question",
};

const etFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Sun, Nov 22, 1:30 PM ET": always New York time, whatever the phone is set to. */
export function formatEt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return `${etFormat.format(date)} ET`;
}

export type HistoryRow = {
  id: string;
  href: string;
  when: string;
  mode: string;
  role: string;
  score: string;
  cost: string;
};

/** A session saved to his account (not one still waiting on this phone). */
export function isSaved(session: StoredSession): boolean {
  return !session.pendingSync && !session.syncRejected && !session.id.startsWith("local-");
}

/**
 * Past sessions for the history list: only ones saved to his account (the server returns his
 * own rows only), newest first. Sessions still on the phone are listed separately above.
 */
export function historyRows(sessions: readonly StoredSession[]): HistoryRow[] {
  return sessions
    .filter(isSaved)
    .slice()
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .map((session) => ({
      id: session.id,
      href: `/debrief/${encodeURIComponent(session.id)}`,
      when: formatEt(session.startedAt),
      mode: MODE_LABEL[session.mode] ?? "Session",
      role: session.targetRole?.trim() || "No role set",
      score: session.overallScore == null ? "No score" : `${session.overallScore}`,
      cost: session.cost && Number.isFinite(session.cost.totalUsd) ? formatUsd(session.cost.totalUsd) : "—",
    }));
}
