import type { AnswerDraft, Debrief } from "@/lib/types";

/** True when at least one answer has words the written coach can read. */
export function hasWords(answers: readonly Pick<AnswerDraft, "transcript" | "wordCount">[]): boolean {
  return answers.some((answer) => (answer.wordCount ?? 0) > 0 || Boolean(answer.transcript?.trim()));
}

/**
 * A saved session that has words but no written review yet, for any reason (the coach failed,
 * it synced late, a limit, an older copy with no reason). The server gate still decides whether
 * a review can run now; this only says whether asking makes sense.
 */
export function canRecoverReview(session: { id: string; debrief?: Debrief | null; answers: readonly Pick<AnswerDraft, "transcript" | "wordCount">[] }): boolean {
  if (session.id.startsWith("local-")) return false;
  if (session.debrief?.coachConnected) return false;
  return hasWords(session.answers);
}
