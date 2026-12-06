import { questionByText } from "@/lib/interview/content";
import type { AnsweredQuestion } from "@/lib/practice/rotation";
import type { StoredSession } from "@/lib/types";

/** A saved practice counts as answering its question if he said something or talked for a few seconds. */
export function countsAsAnswered(answer: { wordCount?: number | null; durationMs?: number | null }): boolean {
  return (answer.wordCount ?? 0) > 0 || (answer.durationMs ?? 0) >= 5_000;
}

/** Saved practice questions (mode "drill") from sessions held on this phone. */
export function answeredFromSessions(sessions: readonly StoredSession[]): AnsweredQuestion[] {
  const out: AnsweredQuestion[] = [];
  for (const session of sessions) {
    if (session.mode !== "drill" || session.syncRejected) continue;
    const answer = session.answers[0];
    if (!answer || !countsAsAnswered(answer)) continue;
    const question = questionByText(answer.question);
    if (!question) continue;
    out.push({ questionId: question.id, at: session.startedAt, key: session.practiceId ?? session.id });
  }
  return out;
}

export type DrillSessionRow = { id: string; started_at: string; practice_id?: string | null };
export type DrillAnswerRow = { session_id: string; question_text: string; word_count?: number | null; duration_ms?: number | null };

/** The same, from database rows (the server's copy of every saved practice). */
export function answeredFromRows(sessions: readonly DrillSessionRow[], answers: readonly DrillAnswerRow[]): AnsweredQuestion[] {
  const bySession = new Map<string, DrillAnswerRow>();
  for (const answer of answers) if (!bySession.has(answer.session_id)) bySession.set(answer.session_id, answer);
  const out: AnsweredQuestion[] = [];
  for (const session of sessions) {
    const answer = bySession.get(session.id);
    if (!answer || !countsAsAnswered({ wordCount: answer.word_count, durationMs: answer.duration_ms })) continue;
    const question = questionByText(answer.question_text);
    if (!question) continue;
    out.push({ questionId: question.id, at: session.started_at, key: session.practice_id ?? session.id });
  }
  return out;
}
