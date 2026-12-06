import { describe, expect, it } from "vitest";
import { liveAnswersToSave, PENDING_OPEN_MS, shouldOpenAnswerFromTranscript, shouldOpenFromPending, TRANSCRIPT_LAG_MS } from "@/lib/voice/live-answer";
import type { AnswerDraft } from "@/lib/types";

const base = { answerOpen: false, assistantSpeaking: false, closedIndex: null, text: "So on the night shift" };

describe("opening an answer without the speech-started event", () => {
  it("opens on his first words", () => {
    expect(shouldOpenAnswerFromTranscript(base)).toBe(true);
  });

  it("doesn't open twice, while the interviewer talks, for late words, or for blank text", () => {
    expect(shouldOpenAnswerFromTranscript({ ...base, answerOpen: true })).toBe(false);
    expect(shouldOpenAnswerFromTranscript({ ...base, assistantSpeaking: true })).toBe(false);
    expect(shouldOpenAnswerFromTranscript({ ...base, closedIndex: 2 })).toBe(false);
    expect(shouldOpenAnswerFromTranscript({ ...base, text: "   " })).toBe(false);
  });

  it("backdates the start a little", () => {
    expect(TRANSCRIPT_LAG_MS).toBeGreaterThan(0);
    expect(TRANSCRIPT_LAG_MS).toBeLessThanOrEqual(2000);
  });
});

describe("a speech signal with no words", () => {
  it("doesn't open an answer by itself", () => {
    expect(shouldOpenFromPending({ answerOpen: false, pendingSince: 1_000, now: 1_000 + PENDING_OPEN_MS - 1 })).toBe(false);
    expect(shouldOpenFromPending({ answerOpen: false, pendingSince: null, now: 99_999 })).toBe(false);
  });

  it("opens on his first words, even if he talks over the interviewer", () => {
    expect(shouldOpenAnswerFromTranscript({ ...base, assistantSpeaking: true, pendingSpeech: true })).toBe(true);
    expect(shouldOpenAnswerFromTranscript({ ...base, text: " ", pendingSpeech: true })).toBe(false);
  });

  it("opens after a few seconds of sound, so timing works if words are slow", () => {
    expect(shouldOpenFromPending({ answerOpen: false, pendingSince: 1_000, now: 1_000 + PENDING_OPEN_MS })).toBe(true);
    expect(shouldOpenFromPending({ answerOpen: true, pendingSince: 1_000, now: 99_999 })).toBe(false);
  });
});

describe("what a Live interview saves", () => {
  const answer = (question: string, transcript: string, durationMs: number): AnswerDraft => ({
    position: 1,
    question,
    transcript,
    durationMs,
    wordCount: transcript ? transcript.split(" ").length : 0,
    wpm: 0,
    fillerCount: 0,
    fillerBreakdown: {},
    longPauses: 0,
    pauseMs: [],
    volumeSteadiness: 1,
    pitchSteadiness: 1,
  });

  it("drops noise-only pieces and empty blips, keeps real answers", () => {
    const answers = [
      answer("Q1", "I took the crew aside", 9_000),
      answer("Q2", "", 2_500), // only ever a speech signal
      answer("Q2", "", 300), // a blip
      answer("Q3", "We fixed the jam", 6_000),
    ];
    const saved = liveAnswersToSave(answers, new Set([1]));
    expect(saved.map((item) => [item.position, item.question])).toEqual([
      [1, "Q1"],
      [2, "Q3"],
    ]);
  });

  it("keeps a signal-only piece if its words arrived late", () => {
    const saved = liveAnswersToSave([answer("Q1", "late words", 2_000)], new Set([0]));
    expect(saved).toHaveLength(1);
  });
});
