"use client";

import { LengthChart, MiniChart } from "@/components/charts";
import { EstimatePill } from "@/components/cost-card";
import { Shell } from "@/components/shell";
import { monthCostHeadline } from "@/lib/cost/format";
import { formatClock } from "@/lib/metrics/length";
import { pointsFromSessions, progressSummary } from "@/lib/progress/trends";
import { syncTag } from "@/lib/offline/sync-policy";
import { formatEt, historyRows, MODE_LABEL } from "@/lib/progress/history";
import Link from "next/link";
import type { AccountSnapshot, StoredSession } from "@/lib/types";

export function ProgressScreen({
  account,
  sessions,
  example = false,
  exampleSeries,
}: {
  account: AccountSnapshot | null;
  sessions: StoredSession[];
  example?: boolean;
  exampleSeries?: {
    lengths: number[];
    scores: number[];
    fillers: number[];
    pace: number[];
    summary: string;
    monthLabel: string;
    avgLabel: string;
  };
}) {
  const points = pointsFromSessions(sessions);
  const lengths = exampleSeries?.lengths ?? points.map((point) => point.lastDurationMs);
  const scores = exampleSeries?.scores ?? points.map((point) => point.score ?? 0);
  const fillers = exampleSeries?.fillers ?? points.map((point) => point.fillerCount);
  const pace = exampleSeries?.pace ?? points.map((point) => point.avgWpm);
  const summary = exampleSeries?.summary ?? progressSummary(points);
  const lastLength = lengths[lengths.length - 1] ?? 0;
  const firstScore = scores[0] ?? 0;
  const lastScore = scores[scores.length - 1] ?? 0;
  const firstFillers = fillers[0] ?? 0;
  const lowFillers = fillers.length ? Math.min(...fillers) : 0;
  const lastFillers = fillers[fillers.length - 1] ?? 0;
  const avg = lengths.length ? Math.round(lengths.reduce((sum, value) => sum + value, 0) / lengths.length) : 0;

  return (
    <Shell tab="progress" example={example} initials={account?.initials ?? "·"} email={example ? undefined : account?.email}>
      <main className="px-5 pt-2">
        <div className="flex items-end justify-between">
          <h1 className="font-serif text-4xl tracking-tight">Progress</h1>
          <p className="text-xs font-semibold text-muted">{example ? "Last 8 interviews" : `Last ${Math.max(points.length, 0)} sessions`}</p>
        </div>
        <p className="mt-3 text-[15px] leading-relaxed">{summary}</p>

        {example ? null : <UnsyncedList sessions={sessions} />}

        {example ? null : <MonthCost usd={account?.monthCostUsd} sessions={account?.monthCostSessions ?? 0} />}

        <section className="mt-4 rounded-[22px] border border-line bg-card p-4">
          <div className="flex items-baseline justify-between">
            <h2 className="font-bold">Answer length</h2>
          </div>
          <p className="text-xs text-muted">Dashed line is the 2:00 target{lastLength ? ` · last answer ${formatClock(lastLength)}` : ""}</p>
          <LengthChart valuesMs={lengths} />
        </section>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <section className="rounded-[22px] border border-line bg-card p-3">
            <h2 className="text-sm font-bold">Overall score</h2>
            <p className="text-xs text-muted">
              {scores.length > 1 ? `${firstScore} → ${lastScore} last time` : "Shows up after a session"}
            </p>
            <MiniChart values={scores} tone="teal" />
          </section>
          <section className="rounded-[22px] border border-line bg-card p-3">
            <h2 className="text-sm font-bold">Filler words</h2>
            <p className="text-xs text-muted">
              {fillers.length > 1 ? `${firstFillers} down to ${lowFillers}, then ${lastFillers}` : "Counted on this phone"}
            </p>
            <MiniChart values={fillers} tone="amber" />
          </section>
        </div>

        <section className="mt-3 rounded-[22px] border border-line bg-card p-4">
          <h2 className="font-bold">Pace (words per minute)</h2>
          <p className="text-xs text-muted">Settling toward a natural 130–150 range</p>
          <MiniChart values={pace} tone="teal" />
        </section>

        <div className="mt-3 grid grid-cols-3 gap-2 pb-4">
          <Stat label="STREAK" value={example ? "5 days" : account?.streak ? `${account.streak} days` : "—"} note={example ? "Best was 7" : account?.bestStreak ? `Best was ${account.bestStreak}` : "Keep a day going"} />
          <Stat label="THIS MONTH" value={exampleSeries ? "4" : String(account?.monthSessions ?? 0)} note={exampleSeries?.monthLabel ?? "sessions"} />
          <Stat label="AVG LENGTH" value={exampleSeries?.avgLabel ?? (avg ? formatClock(avg) : "—")} note="target under 2:00" />
        </div>

        {example ? null : <SessionHistory sessions={sessions} />}
      </main>
    </Shell>
  );
}


/** Sessions that are only on this phone so far, each tagged so it's clear they haven't saved yet. */
export function UnsyncedList({ sessions }: { sessions: StoredSession[] }) {
  const waiting = sessions.filter((session) => syncTag(session));
  if (waiting.length === 0) return null;
  const rejected = waiting.some((session) => session.syncRejected);
  return (
    <section className="mt-4 rounded-[22px] border border-line bg-card px-4 py-3" aria-label="Not synced yet">
      <p className="text-[11px] font-bold tracking-[0.14em] text-muted">ON THIS PHONE ONLY</p>
      <ul className="mt-1 divide-y divide-line">
        {waiting.map((session) => (
          <li key={session.id}>
            <Link href={`/debrief/${session.id}`} className="flex items-center gap-3 py-2">
              <span className="flex-1">
                <span className="block text-sm font-semibold">{MODE_LABEL[session.mode]}</span>
                <span className="block text-xs text-muted">
                  {formatEt(session.startedAt)}
                </span>
              </span>
              <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[10px] font-bold tracking-wide text-amber">{syncTag(session)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        {rejected
          ? "Sessions marked \u201cCouldn\u2019t sync\u201d stay on this phone. Their notes are still here."
          : "These save to your account the next time you're online."}
      </p>
    </section>
  );
}

export function MonthCost({ usd, sessions }: { usd: number | null | undefined; sessions: number }) {
  const known = usd != null && Number.isFinite(usd);
  return (
    <section className="mt-4 rounded-[22px] border border-line bg-card px-4 py-3" aria-label="This month's cost">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold tracking-[0.14em] text-muted">THIS MONTH&apos;S COST</p>
          <p className="mt-0.5 font-serif text-2xl leading-snug">{known ? monthCostHeadline(usd) : "Not available yet"}</p>
        </div>
        <EstimatePill />
      </div>
      <p className="text-xs text-muted">
        {known
          ? sessions > 0
            ? `${sessions} ${sessions === 1 ? "session" : "sessions"} with an estimate. The actual bill can differ a little.`
            : "No sessions with an estimate yet this month."
          : "Shows up once costs are being saved."}
      </p>
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-[18px] border border-line bg-card px-2 py-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.12em] text-muted">{label}</p>
      <p className="mt-1 font-serif text-2xl leading-none">{value}</p>
      <p className="mt-1 text-[11px] text-muted">{note}</p>
    </div>
  );
}

/** Every saved session, newest first. Tap one to open its debrief again. */
export function SessionHistory({ sessions }: { sessions: StoredSession[] }) {
  const rows = historyRows(sessions);
  return (
    <section id="history" className="mb-4 scroll-mt-4 rounded-[22px] border border-line bg-card px-4 py-3" aria-label="Past sessions">
      <p className="text-[11px] font-bold tracking-[0.14em] text-muted">PAST SESSIONS</p>
      {rows.length === 0 ? (
        <p className="mt-1 py-2 text-sm text-muted">Your saved sessions show up here.</p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={row.href} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{row.mode}</span>
                  <span className="block text-xs text-muted">{row.when}</span>
                  <span className="block truncate text-xs text-muted">{row.role}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-serif text-xl leading-none">{row.score}</span>
                  <span className="mt-1 block text-[11px] text-muted">{row.cost === "—" ? "No cost yet" : `${row.cost} est.`}</span>
                </span>
                <span aria-hidden className="text-muted">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
