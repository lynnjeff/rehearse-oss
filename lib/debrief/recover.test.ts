import { describe, expect, it } from "vitest";
import { canRecoverReview } from "@/lib/debrief/recover";

const words = [{ transcript: "I led the shift.", wordCount: 4 }];

describe("which saved sessions can ask for a written review", () => {
  it("any saved session with words and no coach review, whatever the reason", () => {
    for (const reason of ["coach_failed", "elapsed_limit", "length_limit", "daily_limit", "session_limit", "coach_off", undefined] as const) {
      expect(canRecoverReview({ id: "srv-1", debrief: { coachConnected: false, reviewSkippedReason: reason } as never, answers: words })).toBe(true);
    }
    expect(canRecoverReview({ id: "srv-old", debrief: null, answers: words })).toBe(true);
  });

  it("not once it has a review, not with no words, and not a phone-only copy", () => {
    expect(canRecoverReview({ id: "srv-1", debrief: { coachConnected: true } as never, answers: words })).toBe(false);
    expect(canRecoverReview({ id: "srv-1", debrief: { coachConnected: false } as never, answers: [{ transcript: "", wordCount: 0 }] })).toBe(false);
    expect(canRecoverReview({ id: "local-1", debrief: { coachConnected: false } as never, answers: words })).toBe(false);
  });
});
