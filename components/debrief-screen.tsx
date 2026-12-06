"use client";

import Link from "next/link";
import { CostCard } from "@/components/cost-card";
import { PILL_BASE, PILL_OFF } from "@/components/pill-group";
import { Shell } from "@/components/shell";
import { reviewBanner } from "@/lib/debrief/review-skipped";
import { storyReuseNote } from "@/lib/debrief/story-reuse";
import { fillerSummary } from "@/lib/metrics/fillers";
import { formatClock } from "@/lib/metrics/length";
import { attitudeTitle } from "@/lib/interview/content";
import type { AttitudeId, Debrief, SessionCost, SessionMode } from "@/lib/types";
import { cx, splitRole } from "@/lib/utils";

const BADGE_STYLE: Record<string, string> = {
  COMPLETE: "bg-green-soft text-green",
  STRONG: "bg-green-soft text-green",
  THIN: "bg-amber-soft text-amber",
  SHALLOW: "bg-coral-soft text-coral",
  MISSING: "bg-coral-soft text-coral",
  "ON TIME": "bg-green-soft text-green",
  LONG: "bg-coral-soft text-coral",
};

export function DebriefScreen({
  debrief,
  role,
  lengthMinutes,
  attitude,
  example = false,
  againHref = "/",
  retryHref,
  initials = "·",
  email,
  cost,
  mode,
  costPending = false,
  review,
  pull,
}: {
  debrief: Debrief;
  role: string;
  lengthMinutes: number;
  attitude: AttitudeId;
  example?: boolean;
  againHref?: string;
  /** Set when no recording came through: a one-tap "Try again". */
  retryHref?: string;
  initials?: string;
  email?: string;
  /** Server-computed estimate. Leave mode unset to hide the cost card (e.g. example screens). */
  cost?: SessionCost | null;
  mode?: SessionMode;
  costPending?: boolean;
  /** Shown when a saved session has words but no written review yet. */
  review?: { onGet: () => void; busy: boolean; message?: string | null };
  /** Shown on a phone-only copy or a session with no written review: fetch the server's copy in place. */
  pull?: { onPull: () => void; busy: boolean; message?: string | null };
}) {
  const title = debrief.kind === "single" ? "Feedback" : "Debrief";
  const parts = debrief.answers[0]?.parts;
  const banner = reviewBanner(debrief, costPending);
  const showParts = debrief.kind === "single" && parts && debrief.coachConnected;
  const reuse = storyReuseNote(debrief);

  return (
    <Shell example={example} night={false} nav={false} initials={initials} email={email}>
      <main className="px-5 pt-4 pb-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Link href={debrief.kind === "single" ? "/practice" : "/"} className="text-sm font-bold text-teal">
              ‹ {title}
            </Link>
            <p className="mt-2 text-sm text-muted">
              {debrief.kind === "single"
                ? "One question"
                : `${lengthMinutes}-min interview · ${splitRole(role).title}`}
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-card px-2.5 py-1 text-[10px] font-bold tracking-wide whitespace-nowrap text-muted">
            {attitudeTitle(attitude).toUpperCase()}
          </span>
        </div>

        {pull ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={pull.onPull}
              disabled={pull.busy}
              aria-busy={pull.busy}
              className={cx("h-9 px-4 text-teal disabled:opacity-60", PILL_BASE, PILL_OFF)}
            >
              {pull.busy ? "Pulling…" : "Pull review"}
            </button>
            {pull.message ? (
              <p className="text-sm text-muted" role="status">
                {pull.message}
              </p>
            ) : null}
          </div>
        ) : null}

        {banner ? (
          <p className="mt-4 rounded-2xl bg-amber-soft px-4 py-3 text-sm" role="status">
            {banner}
          </p>
        ) : null}

        {retryHref ? (
          <div className="mt-3">
            <Link href={retryHref} className={cx("inline-flex h-9 items-center px-4 text-teal", PILL_BASE, PILL_OFF)}>
              Try again
            </Link>
          </div>
        ) : null}

        {review ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={review.onGet}
              disabled={review.busy}
              className="grid h-12 w-full place-items-center rounded-2xl bg-teal font-bold text-white disabled:opacity-60"
            >
              {review.busy ? "Writing your review…" : "Get written review"}
            </button>
            {review.message ? (
              <p className="mt-2 text-sm text-muted" role="status">
                {review.message}
              </p>
            ) : null}
          </div>
        ) : null}

        <section className={cx("mt-4 rounded-[22px] px-4 py-4", debrief.answers.some((answer) => answer.verdict === "LONG") ? "bg-coral-soft" : "bg-teal-soft")}>
          <p className="text-[11px] font-bold tracking-[0.14em] text-coral">ANSWER LENGTH</p>
          <div className="mt-1 flex items-end justify-between gap-3">
            <h1 className="text-xl font-bold leading-snug">{debrief.lengthHeadline}</h1>
            <p className="text-right">
              <span className="font-serif text-5xl leading-none">{debrief.overallScore}</span>
              <span className="block text-xs text-muted">out of 100</span>
            </p>
          </div>
          <p className="mt-2 text-sm leading-relaxed">{debrief.summary}</p>
        </section>

        {debrief.kind === "session" ? (
          <section className="mt-4">
            <h2 className="text-[11px] font-bold tracking-[0.14em] text-muted">ANSWER LENGTHS</h2>
            <ul className="mt-2 divide-y divide-line rounded-[22px] border border-line bg-card">
              {debrief.answers.map((answer) => (
                <li key={answer.position} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 text-sm font-bold text-muted">Q{answer.position}</span>
                  <span className="flex-1 text-sm font-semibold">{answer.label}</span>
                  <span className="font-serif text-lg">{formatClock(answer.durationMs)}</span>
                  <Badge value={answer.verdict} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mt-5">
          <h2 className="text-[11px] font-bold tracking-[0.14em] text-muted">{showParts ? "STAR BREAKDOWN" : "STAR BY ANSWER"}</h2>
          {showParts ? (
            <ul className="mt-2 space-y-2">
              {parts.map((part) => (
                <li key={part.name} className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
                  <span className="w-20 text-sm font-bold">{part.name}</span>
                  <span className="flex-1 text-sm text-muted">{part.note}</span>
                  <Badge value={part.level === "strong" ? "STRONG" : part.level === "missing" ? "MISSING" : "THIN"} />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="mt-2 space-y-2">
              {debrief.answers.map((answer) => (
                <li key={answer.position} className="flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
                  <span className="w-8 text-sm font-bold text-muted">Q{answer.position}</span>
                  <span className="flex-1 text-sm">{answer.starSummary}</span>
                  <Badge value={answer.starBadge} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {debrief.kind === "session" ? (
          <section className="mt-4 rounded-[22px] bg-card px-4 py-3">
            <h2 className="text-[11px] font-bold tracking-[0.14em] text-muted">FOLLOW-UP HANDLING</h2>
            <p className="mt-1 text-sm leading-relaxed">{debrief.followUpHandling}</p>
          </section>
        ) : null}

        {reuse ? (
          <section className="mt-3 rounded-[22px] bg-card px-4 py-3">
            <h2 className="text-[11px] font-bold tracking-[0.14em] text-muted">STORY REUSE</h2>
            {reuse.lines.map((line, index) => (
              <p key={index} className="mt-1 text-sm leading-relaxed">
                {line}
              </p>
            ))}
            {reuse.tip ? <p className="mt-2 text-sm leading-relaxed text-muted">{reuse.tip}</p> : null}
          </section>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <Metric label="PACE" value={`${debrief.paceWpm}`} unit="words / min" note={debrief.paceNote} />
          <Metric label="PAUSES" value={String(debrief.longPauses)} unit="long pauses" note={debrief.pauseNote} />
          <Metric label="TONE" value={debrief.toneLabel} note={debrief.toneNote} />
          <Metric
            label="FILLER WORDS"
            value={String(debrief.fillerTotal)}
            unit="total"
            note={fillerSummary(debrief.fillerBreakdown as never) || "None caught"}
          />
        </div>

        <section className="mt-5">
          <h2 className="text-[11px] font-bold tracking-[0.14em] text-muted">{debrief.kind === "single" ? "COACHING TIPS" : "TOP 3 FIXES"}</h2>
          <ol className="mt-2 space-y-2">
            {debrief.topFixes.map((fix, index) => (
              <li key={fix} className="flex gap-3 rounded-2xl bg-card px-4 py-3 text-sm leading-relaxed">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-teal text-xs font-bold text-white">{index + 1}</span>
                <span>{fix}</span>
              </li>
            ))}
          </ol>
        </section>

        {mode ? <CostCard cost={cost} mode={mode} pending={costPending} /> : null}

        <div className={cx(mode ? "mt-3" : "mt-6", "grid grid-cols-2 gap-3")}>
          <Link href="/" className="grid h-12 place-items-center rounded-2xl border border-line bg-card font-bold">
            Done
          </Link>
          <Link href={againHref} className="grid h-12 place-items-center rounded-2xl bg-teal font-bold text-white">
            Practice again
          </Link>
        </div>
      </main>
    </Shell>
  );
}

function Badge({ value }: { value: string }) {
  return <span className={cx("rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide", BADGE_STYLE[value] ?? "bg-card text-muted")}>{value}</span>;
}

function Metric({ label, value, unit, note }: { label: string; value: string; unit?: string; note: string }) {
  return (
    <section className="rounded-[20px] bg-card px-3 py-3">
      <p className="text-[10px] font-bold tracking-[0.12em] text-muted">{label}</p>
      <p className="mt-1 font-serif text-2xl leading-none">
        {value} {unit ? <span className="font-sans text-xs font-semibold text-muted">{unit}</span> : null}
      </p>
      <p className="mt-1 text-xs text-muted">{note}</p>
    </section>
  );
}
