export type UsageKind = "voice_token" | "debrief" | "turn";

/** Sessions a day the coach will run. Days are New York calendar days. */
export const DAILY_SESSIONS = 30;

export const COACH_LIMITS = {
  voice_token: { session: 3, day: DAILY_SESSIONS },
  debrief: { session: 2, day: DAILY_SESSIONS },
  // A question-by-question session uses up to 20 turns; a practice answer uses 1. Eight a session on average.
  turn: { session: 20, day: DAILY_SESSIONS * 8 },
  maxMinutes: 30,
  graceMs: 2 * 60_000,
} as const;

const KIND_LABEL: Record<UsageKind, string> = {
  voice_token: "live interview",
  debrief: "written review",
  turn: "question",
};

export type UsageLimit = "length" | "elapsed" | "session" | "daily";

export function decideUsage(input: {
  kind: UsageKind;
  lengthMinutes: number;
  sessionCount: number;
  dayCount: number;
  elapsedMs: number | null;
}): { ok: true } | { ok: false; limit: UsageLimit; message: string } {
  const limits = COACH_LIMITS[input.kind];
  if (!Number.isFinite(input.lengthMinutes) || input.lengthMinutes <= 0 || input.lengthMinutes > COACH_LIMITS.maxMinutes) {
    return {
      ok: false,
      limit: "length",
      message: "This interview is longer than Rehearse allows. Pick 10, 20, or 30 minutes.",
    };
  }
  // The written review runs once, after the interview, whenever the phone gets it to the server
  // (maybe much later, after losing signal). It is capped per session and per day, not by the clock.
  const timed = input.kind !== "debrief";
  if (timed && input.elapsedMs != null && input.elapsedMs > input.lengthMinutes * 60_000 + COACH_LIMITS.graceMs) {
    return {
      ok: false,
      limit: "elapsed",
      message: "This interview has reached its length. End it and read the notes. A practice question can still be timed on this phone.",
    };
  }
  if (input.sessionCount >= limits.session) {
    return {
      ok: false,
      limit: "session",
      message: `This session has used its ${KIND_LABEL[input.kind]} allowance. End it here. The timer on a practice question still works.`,
    };
  }
  if (input.dayCount >= limits.day) {
    return {
      ok: false,
      limit: "daily",
      message: "That's enough coach time for today. Tomorrow starts fresh. A practice question can still be timed on this phone.",
    };
  }
  return { ok: true };
}
