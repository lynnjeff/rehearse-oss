import "server-only";

import { measurementDebrief } from "@/lib/debrief/local";
import { mergeModelDebrief } from "@/lib/debrief/merge";
import { debriefInstructions, debriefUserMessage } from "@/lib/interview/prompts";
import type { AnswerDraft, AttitudeId, Debrief, ReviewSkippedReason, SessionMode, StoredSession } from "@/lib/types";
import { ATTITUDE_IDS, LENGTH_OPTIONS } from "@/lib/types";
import { completeText, REVIEW_TIMEOUT_MS, xaiConfigured } from "@/lib/xai/server";
import { consumeCoachUse, releaseCoachUse } from "@/lib/usage/enforce";
import { isPracticeId } from "@/lib/interview/practice-id";
import { isCaptureIssue, isCaptureReason } from "@/lib/voice/capture";
import { normalizeAnswers } from "@/lib/sessions/answers";
import { finalizeSessionCost, readStoredCost, recordCost } from "@/lib/cost/record";
import type { SupabaseClient } from "@supabase/supabase-js";
import { missingColumn, type DbError } from "@/lib/db/missing-column";

const MODES: SessionMode[] = ["live", "question", "drill"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

/** Why a save was turned down. Short codes only, safe to log: never any of his words. */
export type SessionRejectReason =
  | "not_object"
  | "bad_mode"
  | "bad_attitude"
  | "bad_length"
  | "bad_role"
  | "bad_answers";

/** Raw pieces read from one request before tidying; anything past this is ignored. */
const MAX_RAW_ANSWERS = 1_000;

export function parseSessionPayloadWithReason(body: unknown): { session: StoredSession } | { reason: SessionRejectReason } {
  if (!isRecord(body)) return { reason: "not_object" };
  const mode = body.mode;
  const attitude = body.attitude;
  const length = Number(body.lengthMinutes);
  const role = typeof body.targetRole === "string" ? body.targetRole.trim() : "";
  if (!MODES.includes(mode as SessionMode)) return { reason: "bad_mode" };
  if (!ATTITUDE_IDS.includes(attitude as AttitudeId)) return { reason: "bad_attitude" };
  if (!LENGTH_OPTIONS.includes(length as (typeof LENGTH_OPTIONS)[number])) return { reason: "bad_length" };
  if (!role || role.length > 240) return { reason: "bad_role" };
  // Live can send many small pieces (road noise, talking over the interviewer). They're tidied
  // below rather than turning the whole session down.
  if (!Array.isArray(body.answers)) return { reason: "bad_answers" };
  const practiceId = typeof body.practiceId === "string" && isPracticeId(body.practiceId) ? body.practiceId : undefined;
  // The phone's timer for the live voice line. Any cost the phone sends is ignored; the server works it out.
  const voiceMs = Number(body.voiceMs);
  const voiceTextInputs = Number(body.voiceTextInputs);

  const raw: AnswerDraft[] = [];
  for (const item of body.answers.slice(0, MAX_RAW_ANSWERS)) {
    // A malformed piece is skipped, not a reason to lose the session.
    if (!isRecord(item)) continue;
    const question = (typeof item.question === "string" ? item.question.trim().slice(0, 2000) : "") || "Follow-up";
    const transcript = typeof item.transcript === "string" ? item.transcript.slice(0, 20_000) : "";
    const breakdown = isRecord(item.fillerBreakdown) ? item.fillerBreakdown : {};
    const fillerBreakdown: Record<string, number> = {};
    for (const [word, count] of Object.entries(breakdown)) {
      if (typeof count === "number" && Number.isFinite(count)) fillerBreakdown[word.slice(0, 40)] = Math.max(0, Math.round(count));
    }
    raw.push({
      position: Math.max(1, Math.round(Number(item.position) || raw.length + 1)),
      question,
      transcript,
      durationMs: Math.max(0, Math.round(Number(item.durationMs) || 0)),
      wordCount: Math.max(0, Math.round(Number(item.wordCount) || 0)),
      wpm: Math.max(0, Math.round(Number(item.wpm) || 0)),
      fillerCount: Math.max(0, Math.round(Number(item.fillerCount) || 0)),
      fillerBreakdown,
      longPauses: Math.max(0, Math.round(Number(item.longPauses) || 0)),
      pauseMs: Array.isArray(item.pauseMs) ? item.pauseMs.filter((n) => typeof n === "number").slice(0, 40) : [],
      volumeSteadiness: Math.min(1, Math.max(0, Number(item.volumeSteadiness) || 0)),
      pitchSteadiness: Math.min(1, Math.max(0, Number(item.pitchSteadiness) || 0)),
    });
  }
  const answers = normalizeAnswers(raw);

  return {
    session: {
      id: typeof body.id === "string" ? body.id : "",
      mode: mode as SessionMode,
      targetRole: role,
      lengthMinutes: length,
      attitude: attitude as AttitudeId,
      startedAt: typeof body.startedAt === "string" ? body.startedAt : new Date().toISOString(),
      endedAt: typeof body.endedAt === "string" ? body.endedAt : new Date().toISOString(),
      overallScore: null,
      debrief: null,
      answers,
      practiceId,
      ...(isCaptureIssue(body.captureIssue) ? { captureIssue: body.captureIssue } : {}),
      ...(isCaptureReason(body.captureReason) ? { captureReason: body.captureReason } : {}),
      ...(mode === "live" && Number.isFinite(voiceMs) && voiceMs > 0 ? { voiceMs: Math.round(Math.min(voiceMs, 3 * 60 * 60_000)) } : {}),
      ...(mode === "live" && Number.isFinite(voiceTextInputs) && voiceTextInputs > 0
        ? { voiceTextInputs: Math.min(60, Math.round(voiceTextInputs)) }
        : {}),
    },
  };
}

export function parseSessionPayload(body: unknown): StoredSession | null {
  const result = parseSessionPayloadWithReason(body);
  return "session" in result ? result.session : null;
}

type SessionRow = {
  id: string;
  mode: SessionMode;
  target_role: string;
  length_minutes: number;
  attitude: AttitudeId;
  started_at: string;
  ended_at: string | null;
  overall_score: number | null;
  debrief: Debrief | null;
  cost?: unknown;
  practice_id?: string | null;
};

/**
 * Columns the app reads back. "cost" needs migration 0004 and "practice_id" needs 0006;
 * SESSION_COLUMN_SETS lists what to try, newest first, so the app works before either is applied.
 */
export const SESSION_COLUMNS_BASIC = "id, mode, target_role, length_minutes, attitude, started_at, ended_at, overall_score, debrief";
export const SESSION_COLUMNS_WITH_COST = `${SESSION_COLUMNS_BASIC}, cost`;
export const SESSION_COLUMNS = `${SESSION_COLUMNS_WITH_COST}, practice_id`;
export const SESSION_COLUMN_SETS = [SESSION_COLUMNS, SESSION_COLUMNS_WITH_COST, SESSION_COLUMNS_BASIC] as const;
export const ANSWER_COLUMNS =
  "session_id, position, question_text, transcript, duration_ms, word_count, wpm, filler_count, filler_breakdown, long_pause_count, pause_ms, volume_steadiness, pitch_steadiness";

export { missingColumn };
export const missingCostColumn = missingColumn;

/** Run a select with the newest column set the database supports. */
export async function selectWithFallback<T>(
  load: (columns: string) => PromiseLike<{ data: T | null; error: DbError }>,
): Promise<{ data: T | null; error: DbError }> {
  let result: { data: T | null; error: DbError } = { data: null, error: null };
  for (const columns of SESSION_COLUMN_SETS) {
    result = await load(columns);
    if (!missingColumn(result.error)) return result;
  }
  return result;
}

type AnswerRow = {
  session_id: string;
  position: number;
  question_text: string;
  transcript: string;
  duration_ms: number;
  word_count: number;
  wpm: number | null;
  filler_count: number;
  filler_breakdown: Record<string, number> | null;
  long_pause_count: number;
  pause_ms: number[] | null;
  volume_steadiness: number | null;
  pitch_steadiness: number | null;
};

export function toStored(session: SessionRow, answers: AnswerRow[]): StoredSession {
  return {
    id: session.id,
    mode: session.mode,
    targetRole: session.target_role,
    lengthMinutes: session.length_minutes,
    attitude: session.attitude,
    startedAt: session.started_at,
    endedAt: session.ended_at,
    overallScore: session.overall_score,
    debrief: session.debrief,
    cost: readStoredCost(session.cost),
    ...(session.practice_id ? { practiceId: session.practice_id } : {}),
    answers: answers
      .filter((answer) => answer.session_id === session.id)
      .sort((a, b) => a.position - b.position)
      .map((answer) => ({
        position: answer.position,
        question: answer.question_text,
        transcript: answer.transcript,
        durationMs: answer.duration_ms,
        wordCount: answer.word_count,
        wpm: Number(answer.wpm ?? 0),
        fillerCount: answer.filler_count,
        fillerBreakdown: answer.filler_breakdown ?? {},
        longPauses: answer.long_pause_count,
        pauseMs: answer.pause_ms ?? [],
        volumeSteadiness: Number(answer.volume_steadiness ?? 0),
        pitchSteadiness: Number(answer.pitch_steadiness ?? 0),
      })),
  };
}

function skipped(measured: Debrief, reason: ReviewSkippedReason): Debrief {
  return { ...measured, reviewSkippedReason: reason };
}

/**
 * The written review for a saved session, or the phone's measurements plus the reason the
 * review didn't run (no words, a coach limit, the coach call failing, or no coach set up).
 */
export async function buildDebrief(supabase: SupabaseClient, session: StoredSession, userId?: string): Promise<Debrief> {
  return (await reviewSession(supabase, session, userId, false)) as Debrief;
}

/** Returned instead of a debrief when another save of this same session is already being reviewed. */
export const REVIEW_IN_FLIGHT = Symbol("review-in-flight");

/** A review reservation newer than this may still be running (the sessions route's maxDuration). */
export const REVIEW_IN_FLIGHT_MS = 300_000;

/** Ids of this session's review reservations that may still be running, oldest first. null if unreadable. */
async function recentReviewReservations(supabase: SupabaseClient, practiceId: string, now: Date): Promise<number[] | null> {
  try {
    const { data, error } = await supabase
      .from("coach_usage")
      .select("id")
      .eq("session_key", practiceId)
      .eq("kind", "debrief")
      .gte("created_at", new Date(now.getTime() - REVIEW_IN_FLIGHT_MS).toISOString())
      .order("id", { ascending: true });
    if (error) return null;
    return ((data ?? []) as Array<{ id: unknown }>).map((row) => Number(row.id)).filter((id) => Number.isFinite(id));
  } catch {
    return null;
  }
}

function reasonForGate(limit: string | undefined): ReviewSkippedReason {
  if (limit === "daily") return "daily_limit";
  if (limit === "session") return "session_limit";
  if (limit === "elapsed") return "elapsed_limit";
  if (limit === "length") return "length_limit";
  return "coach_failed";
}

/**
 * The review itself. With dedupe on (a first save from the phone), a second copy of the same
 * session that arrives while the first is still with the coach gets REVIEW_IN_FLIGHT instead of
 * reserving another slot: no second bill, and never a "session limit" for a duplicate.
 * Two copies that reserve at the same moment: the older reservation wins, the newer gives its back.
 */
export async function reviewSession(
  supabase: SupabaseClient,
  session: StoredSession,
  userId: string | undefined,
  dedupe: boolean,
  now: () => Date = () => new Date(),
): Promise<Debrief | typeof REVIEW_IN_FLIGHT> {
  const kind = session.mode === "drill" || session.answers.length <= 1 ? "single" : "session";
  const measured = measurementDebrief(session.answers, kind, session.captureIssue);
  if (session.answers.length === 0) return skipped(measured, "no_answer");
  // Without any words there is nothing for the written coach to review.
  if (session.answers.every((answer) => answer.wordCount === 0)) return skipped(measured, "no_answer");
  if (!xaiConfigured()) return skipped(measured, "coach_off");
  const key = session.practiceId && isPracticeId(session.practiceId) ? session.practiceId : null;
  if (dedupe && key) {
    const running = await recentReviewReservations(supabase, key, now());
    if (running && running.length > 0) return REVIEW_IN_FLIGHT;
  }
  const gate = await consumeCoachUse(supabase, {
    kind: "debrief",
    practiceId: session.practiceId ?? null,
    lengthMinutes: session.lengthMinutes,
  });
  if (!gate.ok) {
    // Copies that arrived together can fill the per-session allowance between them. A copy that
    // is refused for that while another copy is still with the coach is a duplicate: never save
    // it as "session limit".
    if (dedupe && key && gate.limit === "session") {
      const running = await recentReviewReservations(supabase, key, now());
      if (running && running.length > 0) return REVIEW_IN_FLIGHT;
    }
    return skipped(measured, reasonForGate(gate.limit));
  }
  if (dedupe && key && gate.usageId != null) {
    const running = await recentReviewReservations(supabase, key, now());
    if (running && running.length > 0 && running[0] !== gate.usageId) {
      if (userId) await releaseCoachUse(gate, userId);
      return REVIEW_IN_FLIGHT;
    }
  }
  const message = debriefUserMessage({
    role: session.targetRole,
    attitude: session.attitude,
    mode: session.mode,
    answers: session.answers,
  });
  const startedAt = Date.now();
  const { text, cost, timedOut } = await completeText(debriefInstructions(), message, { timeoutMs: REVIEW_TIMEOUT_MS });
  // Sizes and timing only: never any of his words.
  console.info(
    "[review] coach",
    JSON.stringify({
      ok: Boolean(text),
      ms: Date.now() - startedAt,
      answers: session.answers.length,
      transcriptChars: session.answers.reduce((sum, answer) => sum + (answer.transcript?.length ?? 0), 0),
      promptChars: message.length,
      ...(timedOut ? { timedOut: true } : {}),
    }),
  );
  if (!cost && userId) {
    // The call never went through, so it doesn't count against the caps.
    await releaseCoachUse(gate, userId);
  }
  if (userId) await recordCost(userId, session.practiceId, cost);
  if (!text) return skipped(measured, timedOut ? "coach_timeout" : "coach_failed");
  return mergeModelDebrief(text, session.answers, kind, session.captureIssue) ?? skipped(measured, "coach_failed");
}

/** The session already saved under this practice id, if any (so a retried save returns it). */
export async function findSaved(supabase: SupabaseClient, userId: string, practiceId: string | undefined): Promise<StoredSession | null> {
  if (!practiceId) return null;
  const { data, error } = await supabase
    .from("sessions")
    .select(SESSION_COLUMNS)
    .eq("user_id", userId)
    .eq("practice_id", practiceId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  // Before migration 0006 there's no practice_id column, so there's nothing to match.
  if (error || !data) return null;
  const row = data as unknown as SessionRow;
  const { data: answers } = await supabase.from("answers").select(ANSWER_COLUMNS).eq("session_id", row.id);
  return toStored(row, (answers ?? []) as unknown as AnswerRow[]);
}

/**
 * Save a finished session. Saving the same session twice (a retry from the phone's queue)
 * returns the first copy instead of making a duplicate or running the coach again.
 */
export async function insertSession(supabase: SupabaseClient, userId: string, session: StoredSession): Promise<StoredSession | null> {
  return (await saveSession(supabase, userId, session)).session;
}

/** Like insertSession, but also says whether this was an earlier copy handed back (a retried save). */
export async function saveSession(
  supabase: SupabaseClient,
  userId: string,
  session: StoredSession,
  wait: { tries: number; everyMs: number } = SAVE_WAIT,
): Promise<{ session: StoredSession | null; existing: boolean; inFlight?: boolean }> {
  const existing = await findSaved(supabase, userId, session.practiceId);
  if (existing) return { session: existing, existing: true };
  const saved = await insertNew(supabase, userId, session);
  if (saved === RACE_LOST) return { session: await findSaved(supabase, userId, session.practiceId), existing: true };
  if (saved === REVIEW_IN_FLIGHT) {
    // The same session is already with the coach in another request: wait a little for its copy.
    for (let attempt = 0; attempt < wait.tries; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, wait.everyMs));
      const copy = await findSaved(supabase, userId, session.practiceId);
      if (copy) return { session: copy, existing: true };
    }
    return { session: null, existing: false, inFlight: true };
  }
  return { session: saved, existing: false };
}

/** A save that didn't reach the database. The error code and which table only: never his words or the row. */
function logInsertFailed(step: "session" | "answers", error: DbError) {
  console.error("[sessions] insert failed", JSON.stringify({ step, code: error?.code ?? (error ? "unknown" : "no_row") }));
}

/** How long a duplicate save waits for the first copy before telling the phone to try again later. */
const SAVE_WAIT = { tries: 6, everyMs: 2_000 };

const RACE_LOST = Symbol("race-lost");

async function insertNew(
  supabase: SupabaseClient,
  userId: string,
  session: StoredSession,
): Promise<StoredSession | null | typeof RACE_LOST | typeof REVIEW_IN_FLIGHT> {
  const debrief = await reviewSession(supabase, session, userId, true);
  if (debrief === REVIEW_IN_FLIGHT) return REVIEW_IN_FLIGHT;
  const row = {
    user_id: userId,
    mode: session.mode,
    target_role: session.targetRole,
    length_minutes: session.lengthMinutes,
    attitude: session.attitude,
    status: "complete",
    started_at: session.startedAt,
    ended_at: session.endedAt ?? new Date().toISOString(),
    overall_score: debrief.overallScore,
    // Kept in the review's JSON so a missing-words session says why. No new column needed.
    debrief: session.captureReason ? { ...debrief, captureReason: session.captureReason } : debrief,
  };
  const insert = (values: Record<string, unknown>) => supabase.from("sessions").insert(values).select(SESSION_COLUMNS_BASIC).single();
  let { data, error } = session.practiceId ? await insert({ ...row, practice_id: session.practiceId }) : await insert(row);
  // Before migration 0006 there's no practice_id column: save without it.
  if (session.practiceId && missingColumn(error)) ({ data, error } = await insert(row));
  // Another save of this same session won the race: hand back that one.
  if (error?.code === "23505") return RACE_LOST;

  if (error || !data) {
    logInsertFailed("session", error);
    return null;
  }
  const savedRow = data as unknown as SessionRow;

  if (session.answers.length > 0) {
    const { error: answerError } = await supabase.from("answers").insert(
      session.answers.map((answer) => ({
        session_id: savedRow.id,
        user_id: userId,
        position: answer.position,
        question_text: answer.question,
        transcript: answer.transcript,
        duration_ms: answer.durationMs,
        word_count: answer.wordCount,
        wpm: answer.wpm,
        filler_count: answer.fillerCount,
        filler_breakdown: answer.fillerBreakdown,
        long_pause_count: answer.longPauses,
        pause_ms: answer.pauseMs,
        volume_steadiness: answer.volumeSteadiness,
        pitch_steadiness: answer.pitchSteadiness,
      })),
    );
    if (answerError) {
      logInsertFailed("answers", answerError);
      await supabase.from("sessions").delete().eq("id", savedRow.id);
      return null;
    }
  }

  const cost = await finalizeSessionCost(userId, savedRow.id, session);
  return toStored(
    { ...savedRow, cost, practice_id: session.practiceId ?? null },
    session.answers.map((answer) => ({
      session_id: savedRow.id,
      position: answer.position,
      question_text: answer.question,
      transcript: answer.transcript,
      duration_ms: answer.durationMs,
      word_count: answer.wordCount,
      wpm: answer.wpm,
      filler_count: answer.fillerCount,
      filler_breakdown: answer.fillerBreakdown,
      long_pause_count: answer.longPauses,
      pause_ms: answer.pauseMs,
      volume_steadiness: answer.volumeSteadiness,
      pitch_steadiness: answer.pitchSteadiness,
    })),
  );
}
