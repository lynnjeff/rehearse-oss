import { describe, expect, it } from "vitest";
import { LiveTranscripts } from "@/lib/voice/live-transcript";

describe("LiveTranscripts", () => {
  it("joins several speech items into one answer, keeping the latest text per item", () => {
    const t = new LiveTranscripts();
    t.update("a", "I ran");
    t.update("a", "I ran the night shift.");
    t.update("b", "We hit rate.");
    expect(t.currentText()).toBe("I ran the night shift. We hit rate.");
    expect(t.close(0)).toBe("I ran the night shift. We hit rate.");
    expect(t.currentText()).toBe("");
  });

  it("routes a late transcript back to the answer it belongs to", () => {
    const t = new LiveTranscripts();
    t.update("a", "First part");
    t.close(0);
    expect(t.update("a", "First part, finished.")).toBe(0);
    expect(t.textFor(0)).toBe("First part, finished.");
    expect(t.update("b", "Second answer")).toBeNull();
  });

  it("drops noise heard before the answer started", () => {
    const t = new LiveTranscripts();
    t.update("x", "cough");
    t.resetCurrent();
    t.update("y", "Real answer");
    expect(t.currentText()).toBe("Real answer");
  });

  it("words that only arrive after the interviewer starts replying still land on that answer (known item)", () => {
    const t = new LiveTranscripts();
    t.claim("item-1"); // speech started / committed, no words yet
    expect(t.close(0)).toBe("");
    expect(t.update("item-1", "I owned the changeover.")).toBe(0);
    expect(t.textFor(0)).toBe("I owned the changeover.");
  });

  it("while the interviewer replies, words for an item it never announced go to the answer that just closed", () => {
    const t = new LiveTranscripts();
    t.close(0);
    t.holdForLate(0);
    expect(t.update("late", "We cut scrap in half.")).toBe(0);
    expect(t.textFor(0)).toBe("We cut scrap in half.");
    // Once he starts a new answer (or the interviewer stops), new words are his next answer.
    t.endLate();
    expect(t.update("next", "Next answer")).toBeNull();
    t.holdForLate(0);
    t.resetCurrent();
    expect(t.update("after-reset", "Fresh start")).toBeNull();
  });
});

