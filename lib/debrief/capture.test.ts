import { describe, expect, it } from "vitest";
import { finalizeAnswer, measurementDebrief, NOT_SCORED_NO_WORDS } from "@/lib/debrief/local";
import { mergeModelDebrief } from "@/lib/debrief/merge";

function answer(transcript: string, position = 1) {
  return finalizeAnswer({
    position,
    question: "Tell me about a time you improved a process.",
    transcript,
    durationMs: 87_000,
    longPauses: 1,
    pauseMs: [2400],
    volumeSteadiness: 0.8,
    pitchSteadiness: 0.7,
  });
}

describe("answers without words", () => {
  it("explains an offline practice question instead of scoring it as missing", () => {
    const debrief = measurementDebrief([answer("")], "single", "offline");
    expect(debrief.notice).toMatch(/offline/);
    expect(debrief.notice).toMatch(/aren't scored/);
    expect(debrief.answers[0]!.starSummary).toBe(NOT_SCORED_NO_WORDS);
    expect(debrief.answers[0]!.starBadge).not.toBe("MISSING");
  });

  it("explains a failed transcription", () => {
    expect(measurementDebrief([answer("")], "single", "failed").notice).toMatch(/couldn't write out the words for this answer/);
  });

  it("adds no notice when the words came through", () => {
    expect(measurementDebrief([answer("I mapped the line and cut changeover time.")], "single").notice).toBeUndefined();
  });

  it("never lets the written coach mark a wordless answer MISSING", () => {
    const model = JSON.stringify({
      answers: [
        { position: 1, starBadge: "MISSING", starSummary: "Nothing said", situation: "missing", task: "missing", action: "missing", result: "missing" },
        { position: 2, starBadge: "STRONG", starSummary: "Clear story", situation: "strong", task: "strong", action: "strong", result: "strong" },
      ],
    });
    const merged = mergeModelDebrief(model, [answer("", 1), answer("I rebuilt the schedule and we hit rate.", 2)], "session", "failed");
    expect(merged).not.toBeNull();
    expect(merged!.answers[0]!.starBadge).toBe("THIN");
    expect(merged!.answers[0]!.starSummary).toBe(NOT_SCORED_NO_WORDS);
    expect(merged!.answers[0]!.parts).toBeUndefined();
    expect(merged!.answers[1]!.starBadge).toBe("STRONG");
    expect(merged!.notice).toMatch(/one answer/);
  });
});
