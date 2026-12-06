import { describe, expect, it } from "vitest";
import { isEmptyAnswer, MAX_SESSION_ANSWERS, normalizeAnswers } from "@/lib/sessions/answers";
import type { AnswerDraft } from "@/lib/types";

function a(question: string, transcript: string, durationMs: number, extra: Partial<AnswerDraft> = {}): AnswerDraft {
  const words = transcript.trim() ? transcript.trim().split(/\s+/).length : 0;
  return {
    position: 1,
    question,
    transcript,
    durationMs,
    wordCount: words,
    wpm: 0,
    fillerCount: 0,
    fillerBreakdown: {},
    longPauses: 0,
    pauseMs: [],
    volumeSteadiness: 0.8,
    pitchSteadiness: 0.6,
    ...extra,
  };
}

describe("tidying answers before saving", () => {
  it("drops pieces with no words that are under a second", () => {
    expect(isEmptyAnswer(a("Q", "", 400))).toBe(true);
    expect(isEmptyAnswer(a("Q", "", 1_500))).toBe(false);
    expect(isEmptyAnswer(a("Q", "yes", 300))).toBe(false);
    expect(normalizeAnswers([a("Q1", "", 200), a("Q2", "I led the crew", 8_000), a("Q3", " ", 900)]).map((x) => x.question)).toEqual(["Q2"]);
  });

  it("joins back-to-back pieces under the same question", () => {
    const merged = normalizeAnswers([
      a("Tell me about a hard shift.", "So the line went down", 4_000, { longPauses: 1, pauseMs: [2500], volumeSteadiness: 1 }),
      a("Tell me about a hard shift.", "um and I moved two techs over", 6_000, { longPauses: 1, pauseMs: [3000], volumeSteadiness: 0.5 }),
      a("What happened next?", "We hit the number", 3_000),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      position: 1,
      transcript: "So the line went down um and I moved two techs over",
      durationMs: 10_000,
      wordCount: 12,
      longPauses: 2,
      pauseMs: [2500, 3000],
      // "So" and "um".
      fillerCount: 2,
    });
    expect(merged[0]!.wpm).toBe(72);
    expect(merged[0]!.volumeSteadiness).toBeCloseTo(0.7);
    expect(merged[1]).toMatchObject({ position: 2, question: "What happened next?" });
  });

  it("joins pieces even when an empty blip sat between them", () => {
    const merged = normalizeAnswers([a("Q1", "first part", 3_000), a("Q1", "", 100), a("Q1", "second part", 3_000)]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.transcript).toBe("first part second part");
  });

  it("keeps at most 60 answers and numbers them 1, 2, 3…", () => {
    const many = Array.from({ length: 90 }, (_, i) => a(`Question ${i}`, "some words here", 5_000, { position: 99 }));
    const kept = normalizeAnswers(many);
    expect(kept).toHaveLength(MAX_SESSION_ANSWERS);
    expect(kept.map((x) => x.position)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    expect(kept[0]!.question).toBe("Question 0");
  });

  it("leaves a single real answer as it was", () => {
    const one = a("Q", "I sat down with the technician", 30_000, { wpm: 130, fillerCount: 2, fillerBreakdown: { um: 2 } });
    expect(normalizeAnswers([one])).toEqual([one]);
  });

  it("keeps a long wordless answer (words couldn't be written out, but he talked)", () => {
    expect(normalizeAnswers([a("Q", "", 40_000)])).toHaveLength(1);
  });
});
