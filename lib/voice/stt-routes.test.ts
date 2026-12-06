import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-user", () => ({
  requireUser: vi.fn(async () => ({ user: { id: "u1" }, supabase: {} })),
}));
vi.mock("@/lib/usage/enforce", () => ({
  consumeCoachUse: vi.fn(async () => ({ ok: true, usageId: 7 })),
  releaseCoachUse: vi.fn(async () => undefined),
}));
vi.mock("@/lib/xai/server", () => ({
  xaiConfigured: () => true,
  transcribeAudio: vi.fn(),
  completeText: vi.fn(async () => ({
    text: "Tell me about a time you led a team.",
    cost: { source: "chat", usd: 0.001, basis: "usage", units: { prompt_tokens: 300, cached_tokens: 0, completion_tokens: 20, reasoning_tokens: 40 } },
  })),
  speakText: vi.fn(async () => null),
}));
vi.mock("@/lib/cost/record", () => ({ recordCost: vi.fn(async () => undefined) }));

const xai = await import("@/lib/xai/server");
const transcribe = vi.mocked(xai.transcribeAudio);
const completeText = vi.mocked(xai.completeText);
const speakText = vi.mocked(xai.speakText);
const { recordCost } = await import("@/lib/cost/record");
const recorded = vi.mocked(recordCost);
const enforce = await import("@/lib/usage/enforce");
const released = vi.mocked(enforce.releaseCoachUse);
const { POST: practiceTranscribe } = await import("@/app/api/practice/transcribe/route");
const { POST: turn } = await import("@/app/api/interview/turn/route");

const iosAudio = readFileSync(path.join(__dirname, "fixtures", "answer-ios.m4a"));
const PRACTICE_ID = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";

function practiceRequest(durationMs?: number) {
  const form = new FormData();
  form.append("practiceId", PRACTICE_ID);
  if (durationMs) form.append("durationMs", String(durationMs));
  form.append("audio", new Blob([iosAudio], { type: "audio/mp4" }), "answer.m4a");
  return new Request("http://localhost/api/practice/transcribe", { method: "POST", body: form });
}

function turnRequest(extra: Record<string, unknown>) {
  return new Request("http://localhost/api/interview/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ practiceId: PRACTICE_ID, lengthMinutes: 20, history: [], ...extra }),
  });
}

beforeEach(() => {
  transcribe.mockReset();
  completeText.mockClear();
  recorded.mockClear();
  released.mockClear();
});
afterEach(() => vi.clearAllMocks());

describe("POST /api/practice/transcribe", () => {
  it("returns the words for an iPhone recording", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "I led the night shift." });
    const response = await practiceTranscribe(practiceRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, transcript: "I led the night shift." });
    const [bytes, mime] = transcribe.mock.calls[0]!;
    expect(bytes.byteLength).toBe(iosAudio.byteLength);
    expect(mime).toBe("audio/mp4");
  });

  it("records the transcription cost from xAI's reported length", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "I led the night shift.", durationSec: 90 });
    await practiceTranscribe(practiceRequest(87_000));
    expect(recorded).toHaveBeenCalledTimes(1);
    const [userId, key, entry] = recorded.mock.calls[0]!;
    expect(userId).toBe("u1");
    expect(key).toBe(PRACTICE_ID);
    expect(entry).toMatchObject({ source: "stt", basis: "duration", units: { seconds: 90 } });
    expect(entry!.usd).toBeCloseTo((90 / 3600) * 0.1, 6);
  });

  it("falls back to the phone's timer when xAI sends no length", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "I led the night shift." });
    await practiceTranscribe(practiceRequest(87_000));
    expect(recorded.mock.calls[0]![2]).toMatchObject({ source: "stt", basis: "client_duration", units: { seconds: 87 } });
  });

  it("records nothing and gives the cap back when the speech service call failed", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "http_error", status: 500 });
    await practiceTranscribe(practiceRequest(87_000));
    expect(recorded).not.toHaveBeenCalled();
    expect(released).toHaveBeenCalledTimes(1);
    expect(released.mock.calls[0]).toEqual([{ ok: true, usageId: 7 }, "u1"]);
  });

  it("keeps the call counted when xAI processed the audio but heard no words", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "no_speech", status: 200, durationSec: 3 });
    await practiceTranscribe(practiceRequest());
    expect(released).not.toHaveBeenCalled();
  });

  it("keeps a successful call counted", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "words" });
    await practiceTranscribe(practiceRequest());
    expect(released).not.toHaveBeenCalled();
  });

  it("says plainly when speech-to-text fails", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "http_error", status: 400 });
    const response = await practiceTranscribe(practiceRequest());
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.issue).toBe("failed");
    expect(body.message).toMatch(/couldn't write out your words/);
  });

  it("says plainly when no words were heard", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "no_speech", status: 200 });
    const body = await (await practiceTranscribe(practiceRequest())).json();
    expect(body.issue).toBe("no_speech");
    expect(body.message).toMatch(/didn't hear any words/);
  });
});

describe("POST /api/interview/turn", () => {
  it("uses the server transcript when speech-to-text works", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "We cut downtime by a third." });
    const response = await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), audioMime: "audio/mp4" }));
    const body = await response.json();
    expect(body.connected).toBe(true);
    expect(body.transcript).toBe("We cut downtime by a third.");
    expect(body.captureIssue).toBeNull();
  });

  it("records transcription, coaching, and the spoken question", async () => {
    transcribe.mockResolvedValue({ ok: true, text: "We cut downtime by a third.", durationSec: 60 });
    speakText.mockResolvedValueOnce({ audioBase64: "AAAA", contentType: "audio/mpeg" });
    await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), audioMime: "audio/mp4", audioMs: 61_000 }));
    const sources = recorded.mock.calls.map((call) => call[2]?.source);
    expect(sources).toEqual(["stt", "chat", "tts"]);
    const tts = recorded.mock.calls[2]![2]!;
    expect(tts.units.chars).toBe("Tell me about a time you led a team.".length);
    expect(recorded.mock.calls.every((call) => call[1] === PRACTICE_ID)).toBe(true);
  });

  it("gives the cap back when every paid call in the turn failed", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "network" });
    completeText.mockResolvedValueOnce({ text: null, cost: null });
    const body = await (await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), transcript: "" }))).json();
    expect(body.connected).toBe(true);
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("keeps the turn counted when the coaching reply went through", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "network" });
    await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), transcript: "" }));
    expect(released).not.toHaveBeenCalled();
  });

  it("flags the lost answer instead of silently scoring it empty", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "http_error", status: 500 });
    const response = await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), audioMime: "audio/mp4", transcript: "" }));
    const body = await response.json();
    expect(body.connected).toBe(true);
    expect(body.question).toBeTruthy();
    expect(body.transcript).toBe("");
    expect(body.captureIssue).toBe("failed");
    expect(body.notice).toMatch(/couldn't write out your words/);
    const prompt = completeText.mock.calls[0]![1];
    expect(prompt).toMatch(/couldn't be written out/);
  });

  it("keeps the browser's words when speech-to-text fails but the browser heard them", async () => {
    transcribe.mockResolvedValue({ ok: false, reason: "network" });
    const body = await (await turn(turnRequest({ audioBase64: iosAudio.toString("base64"), transcript: "from the browser" }))).json();
    expect(body.transcript).toBe("from the browser");
    expect(body.captureIssue).toBeNull();
  });
});
