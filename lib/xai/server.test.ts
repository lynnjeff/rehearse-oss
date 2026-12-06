import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { completeText, transcribeAudio, STT_MODEL } = await import("@/lib/xai/server");

const iosAudio = new Uint8Array(readFileSync(path.join(__dirname, "..", "voice", "fixtures", "answer-ios.m4a")));
const PLACEHOLDER = "placeholder-value";

describe("transcribeAudio", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.stubEnv("XAI_API_KEY", PLACEHOLDER);
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    warn.mockRestore();
  });

  it("sends an iPhone mp4 as answer.m4a with an mp4 type, file last", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: " Hello there. " }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await transcribeAudio(iosAudio, "audio/mp4");
    expect(result).toEqual({ ok: true, text: "Hello there." });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.x.ai/v1/stt");
    const form = init.body as FormData;
    expect(form.get("model")).toBe(STT_MODEL);
    const file = form.get("file") as File;
    expect(file.name).toBe("answer.m4a");
    expect(file.type).toBe("audio/mp4");
    expect(file.size).toBe(iosAudio.byteLength);
    expect([...form.keys()].at(-1)).toBe("file");
  });

  it("uses the real container even when the browser labels it webm", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await transcribeAudio(iosAudio, "audio/webm");
    const form = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect((form.get("file") as File).name).toBe("answer.m4a");
  });

  it("reports and logs an HTTP failure with the status, never the key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad", { status: 400 })));
    const result = await transcribeAudio(iosAudio, "audio/mp4");
    expect(result).toEqual({ ok: false, reason: "http_error", status: 400 });
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("400");
    expect(logged).toContain("http_error");
    expect(logged).not.toContain(PLACEHOLDER);
  });

  it("reports a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    expect(await transcribeAudio(iosAudio, "audio/mp4")).toEqual({ ok: false, reason: "network" });
  });

  it("treats an empty transcript as no speech", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "" }), { status: 200 })));
    expect(await transcribeAudio(iosAudio, "audio/mp4")).toEqual({ ok: false, reason: "no_speech", status: 200 });
  });

  it("refuses empty or unrecognised audio without calling xAI", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await transcribeAudio(new Uint8Array(0), "audio/mp4")).toEqual({ ok: false, reason: "empty_audio" });
    expect(await transcribeAudio(new Uint8Array(40), "")).toEqual({ ok: false, reason: "unknown_format" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports not configured without a key", async () => {
    vi.stubEnv("XAI_API_KEY", "");
    expect(await transcribeAudio(iosAudio, "audio/mp4")).toEqual({ ok: false, reason: "not_configured" });
  });
});

describe("transcribeAudio duration", () => {
  beforeEach(() => vi.stubEnv("XAI_API_KEY", PLACEHOLDER));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("passes on xAI's reported audio length for the cost estimate", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "Hi", duration: 12.5 }), { status: 200 })));
    expect(await transcribeAudio(iosAudio, "audio/mp4")).toEqual({ ok: true, text: "Hi", durationSec: 12.5 });
  });

  it("keeps the length when no words came back, since that audio was still processed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "", duration: 4 }), { status: 200 })));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await transcribeAudio(iosAudio, "audio/mp4")).toEqual({ ok: false, reason: "no_speech", status: 200, durationSec: 4 });
  });
});

describe("completeText", () => {
  beforeEach(() => vi.stubEnv("XAI_API_KEY", PLACEHOLDER));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("returns the reply and its cost from xAI's usage, reasoning billed as output", async () => {
    const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1400, completion_tokens_details: { reasoning_tokens: 300 } };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: " Next question? " } }], usage }), { status: 200 })),
    );
    const result = await completeText("system", "user");
    expect(result.text).toBe("Next question?");
    expect(result.cost).toMatchObject({ source: "chat", basis: "usage", units: { prompt_tokens: 1000, completion_tokens: 100, reasoning_tokens: 300 } });
    expect(result.cost!.usd).toBeCloseTo((1000 * 2 + 400 * 6) / 1_000_000, 9);
  });

  it("estimates the cost when xAI sends no usage", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 })));
    const result = await completeText("s".repeat(400), "u".repeat(400));
    expect(result.cost).toMatchObject({ basis: "estimated", units: { prompt_tokens: 200 } });
  });

  it("records no cost when the call fails or there is no key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    expect(await completeText("s", "u")).toEqual({ text: null, cost: null });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await completeText("s", "u")).toEqual({ text: null, cost: null });
    vi.stubEnv("XAI_API_KEY", "");
    expect(await completeText("s", "u")).toEqual({ text: null, cost: null });
  });
});
