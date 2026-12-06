import type { AnswerDraft, StoredSession } from "@/lib/types";
import { dayKeyGap, nyDayKey, nyMonthKey, shiftDayKey } from "@/lib/time/ny";

export type ProgressPoint = {
  id: string;
  startedAt: string;
  mode: string;
  score: number | null;
  lastDurationMs: number;
  avgDurationMs: number;
  fillerCount: number;
  avgWpm: number;
};

/** Days in a row with practice, counted on New York calendar days, ending today or yesterday. */
export function streakDays(dates: Date[], today = new Date()): number {
  const keys = new Set(dates.map((date) => nyDayKey(date)));
  let cursor = nyDayKey(today);
  if (!keys.has(cursor)) {
    cursor = shiftDayKey(cursor, -1);
    if (!keys.has(cursor)) return 0;
  }
  let count = 0;
  while (keys.has(cursor)) {
    count += 1;
    cursor = shiftDayKey(cursor, -1);
  }
  return count;
}

export function bestStreak(dates: Date[]): number {
  if (dates.length === 0) return 0;
  const unique = [...new Set(dates.map((date) => nyDayKey(date)))].sort();
  let best = 1;
  let run = 1;
  for (let index = 1; index < unique.length; index += 1) {
    if (dayKeyGap(unique[index - 1], unique[index]) === 1) {
      run += 1;
      best = Math.max(best, run);
    } else {
      run = 1;
    }
  }
  return best;
}

/** True when the instant falls in the same New York month as today. */
export function inThisMonth(date: Date, today = new Date()): boolean {
  return nyMonthKey(date) === nyMonthKey(today);
}

export function sessionsThisMonth(dates: Date[], today = new Date()): number {
  return dates.filter((date) => inThisMonth(date, today)).length;
}

export function averageDuration(answers: Array<Pick<AnswerDraft, "durationMs">>): number {
  if (answers.length === 0) return 0;
  const total = answers.reduce((sum, answer) => sum + Math.max(0, answer.durationMs), 0);
  return Math.round(total / answers.length);
}

export function pointsFromSessions(sessions: StoredSession[]): ProgressPoint[] {
  return [...sessions]
    .sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())
    .map((session) => {
      const answers = session.answers;
      const last = answers[answers.length - 1];
      const wpmValues = answers.map((answer) => answer.wpm).filter((wpm) => wpm > 0);
      return {
        id: session.id,
        startedAt: session.startedAt,
        mode: session.mode,
        score: session.overallScore,
        lastDurationMs: last?.durationMs ?? 0,
        avgDurationMs: averageDuration(answers),
        fillerCount: answers.reduce((sum, answer) => sum + answer.fillerCount, 0),
        avgWpm: wpmValues.length
          ? Math.round(wpmValues.reduce((sum, wpm) => sum + wpm, 0) / wpmValues.length)
          : 0,
      };
    });
}

export function progressSummary(points: ProgressPoint[]): string {
  if (points.length === 0) {
    return "Your first session will land here. The dashed line on the chart is the 2:00 target.";
  }
  const last = points[points.length - 1];
  const long = last.lastDurationMs > 120_000;
  if (points.length < 2) {
    return long
      ? "First one is in. This answer went past 2:00 — next time, jump to the result around 1:30."
      : "First one is in. The answer stayed inside 2:00. Keep that ending.";
  }
  const previousFillers = points[points.length - 2]?.fillerCount ?? last.fillerCount;
  const fillersDropped = last.fillerCount < previousFillers;
  const lengthBit = long ? "This last one still went past 2:00." : "The last answer stayed under 2:00.";
  const fillerBit = fillersDropped ? "Fillers have dropped." : "Watch the fillers on the next one.";
  return `Answers over these sessions are on the chart. ${fillerBit} ${lengthBit}`;
}
