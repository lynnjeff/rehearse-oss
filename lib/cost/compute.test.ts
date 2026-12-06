import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  chatCostUsd,
  chatEntry,
  liveVoiceSeconds,
  parseChatUsage,
  realtimeCostUsd,
  realtimeEntry,
  sttCostUsd,
  sttEntry,
  summarizeSessionCost,
  ttsCostUsd,
  ttsEntry,
} = await import("@/lib/cost/compute");
const { XAI_RATES } = await import("@/lib/cost/rates");

describe("rates", () => {
  it("match the published xAI list prices this estimate was built on", () => {
    expect(XAI_RATES.sttRestPerHour).toBe(0.1);
    expect(XAI_RATES.chat).toMatchObject({ model: "grok-4.7", inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 6 });
    expect(XAI_RATES.realtimePerMinute).toBe(0.08);
    expect(XAI_RATES.ttsPerMillionChars).toBe(15);
  });
});

describe("chat cost", () => {
  it("bills fresh input, cached input, and output at their own rates", () => {
    const usage = parseChatUsage({
      prompt_tokens: 100_000,
      completion_tokens: 100_000,
      total_tokens: 200_000,
      prompt_tokens_details: { cached_tokens: 40_000 },
    })!;
    // 60k fresh × $2/M + 40k cached × $0.50/M + 100k out × $6/M
    expect(chatCostUsd(usage)).toBeCloseTo(0.12 + 0.02 + 0.6, 9);
  });

  it("counts reasoning tokens as output when they are reported separately", () => {
    const usage = parseChatUsage({
      prompt_tokens: 1000,
      completion_tokens: 200,
      total_tokens: 1700,
      completion_tokens_details: { reasoning_tokens: 500 },
    })!;
    expect(usage.extraReasoningTokens).toBe(500);
    expect(chatCostUsd(usage)).toBeCloseTo((1000 * 2 + 700 * 6) / 1_000_000, 9);
  });

  it("does not double-count reasoning already inside completion tokens", () => {
    const usage = parseChatUsage({
      prompt_tokens: 1000,
      completion_tokens: 700,
      total_tokens: 1700,
      completion_tokens_details: { reasoning_tokens: 500 },
    })!;
    expect(usage.extraReasoningTokens).toBe(0);
    expect(chatCostUsd(usage)).toBeCloseTo((1000 * 2 + 700 * 6) / 1_000_000, 9);
  });

  it("adds reasoning when total_tokens is missing", () => {
    const usage = parseChatUsage({ prompt_tokens: 100, completion_tokens: 10, completion_tokens_details: { reasoning_tokens: 90 } })!;
    expect(chatCostUsd(usage)).toBeCloseTo((100 * 2 + 100 * 6) / 1_000_000, 9);
  });

  it("never lets cached tokens exceed the prompt", () => {
    const usage = parseChatUsage({ prompt_tokens: 100, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 500 } })!;
    expect(usage.cachedTokens).toBe(100);
    expect(chatCostUsd(usage)).toBeCloseTo((100 * 0.5) / 1_000_000, 9);
  });

  it("uses long-context rates at 200k prompt tokens", () => {
    const usage = parseChatUsage({ prompt_tokens: 200_000, completion_tokens: 1000, total_tokens: 201_000 })!;
    expect(chatCostUsd(usage)).toBeCloseTo((200_000 * 4 + 1000 * 12) / 1_000_000, 9);
  });

  it("treats empty or missing usage as no usage", () => {
    expect(parseChatUsage(undefined)).toBeNull();
    expect(parseChatUsage(null)).toBeNull();
    expect(parseChatUsage({})).toBeNull();
    expect(parseChatUsage({ prompt_tokens: "abc", completion_tokens: -5 })).toBeNull();
  });

  it("estimates from text length when xAI sends no usage", () => {
    const entry = chatEntry(undefined, { promptChars: 4000, outputChars: 400 });
    expect(entry.basis).toBe("estimated");
    expect(entry.units).toMatchObject({ prompt_tokens: 1000, completion_tokens: 100, reasoning_tokens: 0 });
    expect(entry.usd).toBeCloseTo((1000 * 2 + 100 * 6) / 1_000_000, 9);
  });

  it("marks real usage as usage", () => {
    const entry = chatEntry({ prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 }, { promptChars: 1, outputChars: 1 });
    expect(entry.basis).toBe("usage");
  });
});

describe("speech-to-text cost", () => {
  it("bills $0.10 an hour", () => {
    expect(sttCostUsd(3600)).toBeCloseTo(0.1, 9);
    expect(sttCostUsd(90)).toBeCloseTo(0.0025, 9);
    expect(sttCostUsd(0)).toBe(0);
    expect(sttCostUsd(Number.NaN)).toBe(0);
  });

  it("prefers xAI's duration, then the phone's timer, then the file size", () => {
    expect(sttEntry({ reportedSec: 30, clientMs: 60_000, bytes: 999 })).toMatchObject({ basis: "duration", units: { seconds: 30 } });
    expect(sttEntry({ reportedSec: null, clientMs: 60_000, bytes: 999 })).toMatchObject({ basis: "client_duration", units: { seconds: 60 } });
    expect(sttEntry({ bytes: 80_000 })).toMatchObject({ basis: "bytes", units: { seconds: 10 } });
    expect(sttEntry({ bytes: 0 })).toMatchObject({ usd: 0, units: { seconds: 0 } });
  });

  it("caps one answer at 10 minutes", () => {
    expect(sttEntry({ clientMs: 5 * 60 * 60_000, bytes: 0 }).units.seconds).toBe(600);
  });
});

describe("voice cost", () => {
  it("bills text to speech by character", () => {
    expect(ttsCostUsd(1_000_000)).toBeCloseTo(15, 9);
    expect(ttsEntry("Hello")).toMatchObject({ source: "tts", basis: "chars", units: { chars: 5 } });
  });

  it("bills the live voice line by the minute plus text inputs", () => {
    expect(realtimeCostUsd(20 * 60)).toBeCloseTo(1.6, 9);
    expect(realtimeCostUsd(60, 2)).toBeCloseTo(0.08 + 0.008, 9);
    expect(realtimeEntry({ seconds: 600, textInputs: 1000, basis: "client_duration" }).units.text_inputs).toBe(60);
  });

  it("never trusts the phone past what the server saw", () => {
    const minted = Date.parse("2026-11-20T12:00:00Z");
    const now = minted + 10 * 60_000;
    expect(liveVoiceSeconds({ clientMs: 9 * 60_000, mintedAtMs: minted, nowMs: now, lengthMinutes: 20 })).toEqual({ seconds: 540, basis: "client_duration" });
    expect(liveVoiceSeconds({ clientMs: 60 * 60_000, mintedAtMs: minted, nowMs: now, lengthMinutes: 20 }).seconds).toBe(600);
  });

  it("caps at the interview length plus a little slack", () => {
    const minted = Date.parse("2026-11-20T12:00:00Z");
    const now = minted + 3 * 60 * 60_000; // synced hours later
    expect(liveVoiceSeconds({ mintedAtMs: minted, nowMs: now, lengthMinutes: 10 }).seconds).toBe(15 * 60);
  });

  it("falls back to the session's start and end times when the phone sent no timer", () => {
    const minted = Date.parse("2026-11-20T12:00:00Z");
    const result = liveVoiceSeconds({
      startedAt: "2026-11-20T12:00:05Z",
      endedAt: "2026-11-20T12:08:05Z",
      mintedAtMs: minted,
      nowMs: minted + 9 * 60_000,
      lengthMinutes: 20,
    });
    expect(result).toEqual({ seconds: 480, basis: "duration" });
  });
});

describe("session summary", () => {
  const now = new Date("2026-11-20T12:00:00Z");

  it("splits a Live session into voice and coaching, with transcription included", () => {
    const cost = summarizeSessionCost("live", [
      { source: "realtime", usd: 1.6 },
      { source: "chat", usd: "0.04" },
    ], now);
    expect(cost.voice).toEqual({ usd: 1.6, status: "charged" });
    expect(cost.coaching).toEqual({ usd: 0.04, status: "charged" });
    expect(cost.transcription).toEqual({ usd: 0, status: "included" });
    expect(cost.totalUsd).toBeCloseTo(1.64, 9);
    expect(cost.estimate).toBe(true);
  });

  it("shows no voice for a Practice answer", () => {
    const cost = summarizeSessionCost("drill", [
      { source: "stt", usd: 0.0025 },
      { source: "chat", usd: 0.015 },
    ], now);
    expect(cost.voice).toEqual({ usd: 0, status: "unused" });
    expect(cost.transcription.status).toBe("charged");
    expect(cost.totalUsd).toBeCloseTo(0.0175, 9);
  });

  it("adds up every turn of a Question-by-question session", () => {
    const rows = [
      ...Array.from({ length: 5 }, () => ({ source: "stt", usd: 0.002 })),
      ...Array.from({ length: 6 }, () => ({ source: "chat", usd: 0.003 })),
      ...Array.from({ length: 6 }, () => ({ source: "tts", usd: 0.002 })),
    ];
    const cost = summarizeSessionCost("question", rows, now);
    expect(cost.transcription.usd).toBeCloseTo(0.01, 9);
    expect(cost.coaching.usd).toBeCloseTo(0.018, 9);
    expect(cost.voice.usd).toBeCloseTo(0.012, 9);
    expect(cost.totalUsd).toBeCloseTo(0.04, 9);
  });

  it("is all zero and unused with no rows, and ignores unknown or bad rows", () => {
    const cost = summarizeSessionCost("question", [{ source: "mystery", usd: 5 }, { source: "chat", usd: null }], now);
    expect(cost.totalUsd).toBe(0);
    expect(cost.voice.status).toBe("unused");
    expect(cost.transcription.status).toBe("unused");
    expect(cost.coaching).toEqual({ usd: 0, status: "charged" });
  });
});
