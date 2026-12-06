import { normalizeAnswers } from "@/lib/sessions/answers";
import type { AnswerDraft } from "@/lib/types";

/**
 * xAI's live API says "speech started" whenever it hears sound, including road noise and
 * coughs. That signal only marks speech as pending; the answer opens when his first words
 * arrive, or once the sound has gone on for PENDING_OPEN_MS (so timing still works if the
 * words are slow to come). A short sound that never produces words never opens an answer.
 */
export const PENDING_OPEN_MS = 3_000;

/** Words usually arrive about a second after he starts talking; start the clock that much earlier. */
export const TRANSCRIPT_LAG_MS = 1000;

export function shouldOpenAnswerFromTranscript(input: {
  answerOpen: boolean;
  assistantSpeaking: boolean;
  /** Set when the words belong to an answer that already closed (a late transcript). */
  closedIndex: number | null;
  text: string;
  /** "Speech started" came and is waiting for words. He may be talking over the interviewer. */
  pendingSpeech?: boolean;
}): boolean {
  if (input.answerOpen) return false;
  if (input.closedIndex != null) return false;
  if (!input.text.trim()) return false;
  if (input.pendingSpeech) return true;
  return !input.assistantSpeaking;
}

/** Pending sound with no words yet: open the answer once it has gone on long enough. */
export function shouldOpenFromPending(input: { answerOpen: boolean; pendingSince: number | null; now: number }): boolean {
  if (input.answerOpen || input.pendingSince == null) return false;
  return input.now - input.pendingSince >= PENDING_OPEN_MS;
}

/**
 * The answers to save from a Live interview. Pieces that were only ever a speech signal
 * (no words came, even late) are dropped, as are empty blips; the rest are tidied the same
 * way the server does it.
 */
export function liveAnswersToSave(answers: readonly AnswerDraft[], signalOnly: ReadonlySet<number>): AnswerDraft[] {
  const real = answers.filter((answer, index) => !(signalOnly.has(index) && answer.wordCount === 0 && !answer.transcript.trim()));
  return normalizeAnswers(real);
}
