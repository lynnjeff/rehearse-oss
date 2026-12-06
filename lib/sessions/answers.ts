import { countFillers } from "@/lib/metrics/fillers";
import { countWords, wordsPerMinute } from "@/lib/metrics/wpm";
import type { AnswerDraft } from "@/lib/types";

/** Most answers one saved session keeps. A 30-minute interview has far fewer real answers. */
export const MAX_SESSION_ANSWERS = 60;
/** A piece with no words that is shorter than this is noise (a cough, road noise, a barge-in). */
export const EMPTY_ANSWER_MS = 1_000;
const MAX_TRANSCRIPT = 20_000;
const MAX_PAUSES = 40;

/** No words and under a second: nothing he said. */
export function isEmptyAnswer(answer: Pick<AnswerDraft, "transcript" | "wordCount" | "durationMs">): boolean {
  return !answer.transcript.trim() && (answer.wordCount ?? 0) === 0 && (answer.durationMs ?? 0) < EMPTY_ANSWER_MS;
}

function sameQuestion(a: string, b: string): boolean {
  return a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
}

function weighted(a: number, aMs: number, b: number, bMs: number): number {
  const total = aMs + bMs;
  if (total <= 0) return (a + b) / 2;
  return (a * aMs + b * bMs) / total;
}

/** Join two back-to-back pieces of one answer to the same question. */
function mergePair(a: AnswerDraft, b: AnswerDraft): AnswerDraft {
  const transcript = [a.transcript.trim(), b.transcript.trim()].filter(Boolean).join(" ").slice(0, MAX_TRANSCRIPT);
  const durationMs = a.durationMs + b.durationMs;
  const wordCount = transcript ? countWords(transcript) : a.wordCount + b.wordCount;
  let fillerCount = a.fillerCount + b.fillerCount;
  let fillerBreakdown: Record<string, number> = { ...a.fillerBreakdown };
  for (const [word, count] of Object.entries(b.fillerBreakdown)) fillerBreakdown[word] = (fillerBreakdown[word] ?? 0) + count;
  if (transcript) {
    const fillers = countFillers(transcript);
    fillerCount = fillers.total;
    fillerBreakdown = fillers.breakdown;
  }
  return {
    position: a.position,
    question: a.question,
    transcript,
    durationMs,
    wordCount,
    wpm: wordsPerMinute(wordCount, durationMs),
    fillerCount,
    fillerBreakdown,
    longPauses: a.longPauses + b.longPauses,
    pauseMs: [...a.pauseMs, ...b.pauseMs].slice(0, MAX_PAUSES),
    volumeSteadiness: weighted(a.volumeSteadiness, a.durationMs, b.volumeSteadiness, b.durationMs),
    pitchSteadiness: weighted(a.pitchSteadiness, a.durationMs, b.pitchSteadiness, b.durationMs),
  };
}

/**
 * Tidy a session's answers before saving: drop empty pieces, join back-to-back pieces that
 * answer the same question, keep at most MAX_SESSION_ANSWERS, and number them 1, 2, 3…
 * A single real answer comes back unchanged apart from its position.
 */
export function normalizeAnswers(answers: readonly AnswerDraft[], max = MAX_SESSION_ANSWERS): AnswerDraft[] {
  const kept: AnswerDraft[] = [];
  for (const answer of answers) {
    if (isEmptyAnswer(answer)) continue;
    const last = kept[kept.length - 1];
    if (last && sameQuestion(last.question, answer.question)) kept[kept.length - 1] = mergePair(last, answer);
    else kept.push(answer);
  }
  return kept.slice(0, max).map((answer, index) => (answer.position === index + 1 ? answer : { ...answer, position: index + 1 }));
}
