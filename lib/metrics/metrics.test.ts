import { describe, expect, it } from "vitest";
import { countFillers } from "@/lib/metrics/fillers";
import { formatClock, lengthBand, lengthVerdict } from "@/lib/metrics/length";
import { countLongPauses, pausesBetween } from "@/lib/metrics/pauses";
import { estimatePitchHz, rms, steadiness } from "@/lib/metrics/signal";
import { countWords, wordsPerMinute } from "@/lib/metrics/wpm";

describe("words per minute", () => {
  it("divides words by the full answer length", () => {
    expect(wordsPerMinute(150, 60_000)).toBe(150);
    expect(wordsPerMinute(75, 30_000)).toBe(150);
    expect(wordsPerMinute(90, 60_000)).toBe(90);
  });

  it("is zero when there is no time or no words", () => {
    expect(wordsPerMinute(40, 0)).toBe(0);
    expect(wordsPerMinute(0, 60_000)).toBe(0);
    expect(wordsPerMinute(-5, 60_000)).toBe(0);
    expect(wordsPerMinute(10, Number.NaN)).toBe(0);
  });

  it("counts words without treating punctuation as words", () => {
    expect(countWords("I didn't stop. The crew did.")).toBe(6);
    expect(countWords("   ")).toBe(0);
  });
});

describe("filler counting", () => {
  it("counts the listed fillers and keeps you know as one", () => {
    const result = countFillers("Um, uh, you know, like, so basically, actually.");
    expect(result.breakdown.um).toBe(1);
    expect(result.breakdown.uh).toBe(1);
    expect(result.breakdown["you know"]).toBe(1);
    expect(result.breakdown.like).toBe(1);
    expect(result.breakdown.so).toBe(1);
    expect(result.breakdown.basically).toBe(1);
    expect(result.breakdown.actually).toBe(1);
    expect(result.total).toBe(7);
  });

  it("does not count words that only contain a filler", () => {
    const result = countFillers("I would likely also solve something. Umm, uhh.");
    expect(result.breakdown.like).toBe(0);
    expect(result.breakdown.so).toBe(0);
    expect(result.breakdown.um).toBe(1);
    expect(result.breakdown.uh).toBe(1);
    expect(result.total).toBe(2);
  });

  it("is case insensitive and counts repeated fillers", () => {
    const result = countFillers("YOU KNOW you know. Like, like.");
    expect(result.breakdown["you know"]).toBe(2);
    expect(result.breakdown.like).toBe(2);
    expect(result.total).toBe(4);
  });
});

describe("pause detection", () => {
  it("counts a gap only when it is longer than 2 seconds", () => {
    expect(pausesBetween([{ startMs: 0, endMs: 1000 }, { startMs: 3000, endMs: 4000 }])).toEqual([]);
    expect(pausesBetween([{ startMs: 0, endMs: 1000 }, { startMs: 3001, endMs: 4500 }])).toEqual([2001]);
  });

  it("sorts spans and ignores invalid ones", () => {
    const gaps = pausesBetween([
      { startMs: 8000, endMs: 9000 },
      { startMs: 0, endMs: 1000 },
      { startMs: 5000, endMs: 4000 },
    ]);
    expect(gaps).toEqual([7000]);
  });

  it("counts silence durations the same way", () => {
    expect(countLongPauses([2000, 2001, 500, 4000])).toBe(2);
    expect(countLongPauses([])).toBe(0);
  });
});

describe("length verdict", () => {
  it("stays green through 1:30, amber through 2:00, and red after", () => {
    expect(lengthBand(0)).toBe("green");
    expect(lengthBand(90_000)).toBe("green");
    expect(lengthBand(90_001)).toBe("amber");
    expect(lengthBand(120_000)).toBe("amber");
    expect(lengthBand(120_001)).toBe("red");
  });

  it("flags long only after the 2:00 target", () => {
    expect(lengthVerdict(120_000)).toMatchObject({ label: "ON TIME", overTarget: false, band: "amber" });
    expect(lengthVerdict(120_001)).toMatchObject({ label: "LONG", overTarget: true, band: "red" });
    expect(lengthVerdict(78_000)).toMatchObject({ label: "ON TIME", band: "green" });
  });

  it("formats clocks the way the timer shows them", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(134_000)).toBe("2:14");
    expect(formatClock(90_400)).toBe("1:30");
  });
});

describe("steadiness signal", () => {
  it("scores a flat signal as steady and a jumpy one as less steady", () => {
    expect(steadiness([0.2, 0.2, 0.2, 0.2])).toBe(1);
    expect(steadiness([0.05, 0.4, 0.08, 0.5])).toBeLessThan(0.5);
    expect(steadiness([])).toBe(1);
  });

  it("estimates a simple voiced pitch", () => {
    const sampleRate = 16_000;
    const frequency = 160;
    const samples = Array.from({ length: 1600 }, (_, index) => Math.sin((2 * Math.PI * frequency * index) / sampleRate));
    const pitch = estimatePitchHz(samples, sampleRate);
    expect(pitch).not.toBeNull();
    expect(pitch!).toBeGreaterThan(150);
    expect(pitch!).toBeLessThan(170);
    expect(rms(samples)).toBeGreaterThan(0.5);
  });
});
