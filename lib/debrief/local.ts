import { countFillers, fillerSummary } from "@/lib/metrics/fillers";
import { lengthVerdict, formatClock } from "@/lib/metrics/length";
import { toneFromSteadiness } from "@/lib/metrics/signal";
import { countWords, wordsPerMinute } from "@/lib/metrics/wpm";
import { captureNotice, type CaptureIssue } from "@/lib/voice/capture";
import type { AnswerDraft, Debrief, DebriefAnswer } from "@/lib/types";
import { clamp } from "@/lib/utils";

export function finalizeAnswer(input: {
  position: number;
  question: string;
  transcript: string;
  durationMs: number;
  longPauses: number;
  pauseMs: number[];
  volumeSteadiness: number;
  pitchSteadiness: number;
}): AnswerDraft {
  const transcript = input.transcript.trim();
  const wordCount = countWords(transcript);
  const fillers = countFillers(transcript);
  return {
    position: input.position,
    question: input.question,
    transcript,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    wordCount,
    wpm: wordsPerMinute(wordCount, input.durationMs),
    fillerCount: fillers.total,
    fillerBreakdown: fillers.breakdown,
    longPauses: input.longPauses,
    pauseMs: input.pauseMs,
    volumeSteadiness: input.volumeSteadiness,
    pitchSteadiness: input.pitchSteadiness,
  };
}

export function measurementScore(answers: AnswerDraft[]): number {
  if (answers.length === 0) return 0;
  let score = 78;
  for (const answer of answers) {
    if (answer.durationMs > 120_000) score -= 8;
    else if (answer.durationMs < 20_000 && answer.wordCount < 25) score -= 4;
    if (answer.wpm > 170) score -= 3;
    if (answer.wpm > 0 && answer.wpm < 110) score -= 2;
    if (answer.fillerCount > 6) score -= 3;
    else if (answer.fillerCount > 3) score -= 1;
    if (answer.longPauses > 3) score -= 2;
  }
  return clamp(Math.round(score), 35, 92);
}

function shortLabel(question: string, position: number): string {
  const cleaned = question.replace(/^tell me about a time you /i, "").replace(/^describe a time /i, "");
  const clipped = cleaned.length > 42 ? `${cleaned.slice(0, 40).trim()}…` : cleaned;
  return clipped || `Question ${position}`;
}

export const NOT_SCORED_NO_WORDS = "Not scored — no words were written out for this answer";

export function measurementDebrief(answers: AnswerDraft[], kind: Debrief["kind"], captureIssue?: CaptureIssue): Debrief {
  const wordless = answers.filter((answer) => answer.wordCount === 0).length;
  const notice = captureNotice(captureIssue, wordless, answers.length);
  const long = answers.filter((answer) => lengthVerdict(answer.durationMs).overTarget);
  const lengthHeadline =
    answers.length === 0
      ? "No answer was captured"
      : long.length === 0
        ? answers.length === 1
          ? `You ran ${formatClock(answers[0].durationMs)} — under the 2:00 target`
          : "Every answer stayed under 2:00"
        : answers.length === 1
          ? `You ran ${formatClock(answers[0].durationMs)} — aim for under 2:00`
          : `${long.length === 1 ? "One answer ran long" : `${long.length} answers ran long`} — ${long
              .map((answer) => `Q${answer.position}`)
              .join(" and ")}`;

  const paceValues = answers.map((answer) => answer.wpm).filter((wpm) => wpm > 0);
  const paceWpm = paceValues.length
    ? Math.round(paceValues.reduce((sum, wpm) => sum + wpm, 0) / paceValues.length)
    : 0;
  const longPauses = answers.reduce((sum, answer) => sum + answer.longPauses, 0);
  const fillerBreakdown: Record<string, number> = {};
  for (const answer of answers) {
    for (const [word, count] of Object.entries(answer.fillerBreakdown)) {
      fillerBreakdown[word] = (fillerBreakdown[word] ?? 0) + count;
    }
  }
  const fillerTotal = Object.values(fillerBreakdown).reduce((sum, count) => sum + count, 0);
  const volume =
    answers.reduce((sum, answer) => sum + answer.volumeSteadiness, 0) / Math.max(1, answers.length);
  const pitch = answers.reduce((sum, answer) => sum + answer.pitchSteadiness, 0) / Math.max(1, answers.length);
  const tone = toneFromSteadiness(volume, pitch);

  const debriefAnswers: DebriefAnswer[] = answers.map((answer) => {
    const verdict = lengthVerdict(answer.durationMs);
    return {
      position: answer.position,
      label: shortLabel(answer.question, answer.position),
      durationMs: answer.durationMs,
      verdict: verdict.label,
      starSummary: answer.wordCount === 0 ? NOT_SCORED_NO_WORDS : "Not scored — no written review this time",
      starBadge: "THIN",
      parts: [
        { name: "Situation", note: "Not scored yet", level: "thin" },
        { name: "Task", note: "Not scored yet", level: "thin" },
        { name: "Action", note: "Not scored yet", level: "thin" },
        { name: "Result", note: "Not scored yet", level: "thin" },
      ],
    };
  });

  const fixes = [
    long.length
      ? "At 1:30, jump to the result. The setup is where the long answers drifted."
      : "Keep the ending you used. Say the result in one sentence before you stop.",
    fillerTotal > 4
      ? "When a filler shows up, pause instead of filling the gap."
      : "The filler count is already low. Keep the short pause instead of a filler.",
    longPauses > 3
      ? "A pause at the start of a story is fine. A pause in the middle of the action is the one to close."
      : "Stay with one story per question so the follow-up adds something new.",
  ];

  return {
    kind,
    coachConnected: false,
    overallScore: measurementScore(answers),
    lengthHeadline,
    summary: notice
      ? "These notes are from the timer and the microphone on this phone."
      : "These notes are from the timer, pace, and filler count on this phone. There's no written STAR review this time.",
    followUpHandling: "Follow-up handling comes with the written review, which didn't run this time.",
    paceWpm,
    paceNote: paceWpm === 0 ? "No words captured" : paceWpm > 160 ? "A little quick" : paceWpm < 120 ? "A little slow" : "In a natural range",
    longPauses,
    pauseNote: longPauses === 1 ? "One gap over 2 seconds" : `${longPauses} gaps over 2 seconds`,
    toneLabel: tone.label,
    toneNote: tone.note,
    fillerTotal,
    fillerBreakdown,
    answers: debriefAnswers,
    topFixes: fixes,
    ...(notice ? { notice } : {}),
  };
}

export function fillerLine(breakdown: Record<string, number>): string {
  return fillerSummary(breakdown as Record<string, number>);
}
