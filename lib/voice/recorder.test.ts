import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerRecorder, RECORDER_STOP_TIMEOUT_MS, TRANSCRIBE_RETRY_DELAY_MS, transcribeOnServer, type TranscribeDeps } from "@/lib/voice/recorder";

type Mode = "normal" | "never_stops" | "silent_never_stops" | "empty";
let calls: string[] = [];
let mode: Mode = "normal";
let supported: (type: string) => boolean = (type) => type === "audio/mp4";

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = (type: string) => supported(type);
  state: "inactive" | "recording" | "paused" = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "";
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  pause() {
    this.state = "paused";
  }
  resume() {
    this.state = "recording";
  }
  requestData() {
    calls.push("requestData");
    if (mode === "normal" || mode === "never_stops") this.ondataavailable?.({ data: new Blob(["head"]) });
  }
  stop() {
    calls.push("stop");
    this.state = "inactive";
    if (mode === "never_stops" || mode === "silent_never_stops") return;
    setTimeout(() => {
      if (mode === "normal") this.ondataavailable?.({ data: new Blob(["tail"]) });
      this.onstop?.();
    }, 20);
  }
}

function fakeStream() {
  const listeners: Record<string, () => void> = {};
  const track = { addEventListener: (name: string, fn: () => void) => (listeners[name] = fn) };
  return { stream: { getAudioTracks: () => [track] } as unknown as MediaStream, end: () => listeners.ended?.() };
}

function recorder() {
  return new AnswerRecorder(FakeRecorder as never);
}

afterEach(() => {
  calls = [];
  mode = "normal";
  supported = (type) => type === "audio/mp4";
  FakeRecorder.instances = [];
  vi.unstubAllGlobals();
});

describe("AnswerRecorder.finish", () => {
  it("asks for the data before stopping, then waits for the final chunk", async () => {
    const rec = recorder();
    expect(rec.start(fakeStream().stream)).toBe(true);
    const result = await rec.finish();
    expect(calls).toEqual(["requestData", "stop"]);
    expect(result.reason).toBeUndefined();
    expect(await result.blob.text()).toBe("headtail");
    expect(result.blob.type).toBe("audio/mp4");
  });

  it("waits up to 10 seconds by default", () => {
    expect(RECORDER_STOP_TIMEOUT_MS).toBe(10_000);
  });

  it("keeps the flushed audio when the phone never sends 'stop'", async () => {
    mode = "never_stops";
    const rec = recorder();
    rec.start(fakeStream().stream);
    const result = await rec.finish(50);
    expect(result.reason).toBeUndefined();
    expect(await result.blob.text()).toBe("head");
  });

  it("says stop_timeout when nothing came and 'stop' never fired", async () => {
    mode = "silent_never_stops";
    const rec = recorder();
    rec.start(fakeStream().stream);
    const result = await rec.finish(50);
    expect(result.reason).toBe("stop_timeout");
    expect(result.blob.size).toBe(0);
  });

  it("says empty_recording when the recorder stopped with nothing", async () => {
    mode = "empty";
    const rec = recorder();
    rec.start(fakeStream().stream);
    const result = await rec.finish(5_000);
    expect(result.reason).toBe("empty_recording");
  });

  it("handles a recorder iOS already stopped (no second stop, uses what it handed over)", async () => {
    const stream = fakeStream();
    const rec = recorder();
    rec.start(stream.stream);
    const fake = FakeRecorder.instances[0]!;
    fake.ondataavailable?.({ data: new Blob(["all"]) });
    fake.state = "inactive";
    fake.onstop?.();
    stream.end();
    expect(rec.interrupted).toBe(true);
    const result = await rec.finish(5_000);
    expect(calls).toEqual([]);
    expect(await result.blob.text()).toBe("all");
  });

  it("says recorder_unavailable when it never started", async () => {
    expect((await recorder().finish(10)).reason).toBe("recorder_unavailable");
    expect((await new AnswerRecorder(undefined).finish(10)).reason).toBe("recorder_unavailable");
    expect(new AnswerRecorder(undefined).start(fakeStream().stream)).toBe(false);
  });

  it("labels the audio as mp4 on an iPhone when the recorder reports no type", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", maxTouchPoints: 5, onLine: true });
    supported = () => false;
    const rec = recorder();
    rec.start(fakeStream().stream);
    const result = await rec.finish();
    expect(FakeRecorder.instances[0]!.mimeType).toBe("");
    expect(result.blob.type).toBe("audio/mp4");
  });
});

function deps(responses: Array<Response | Error>, refreshOk = true, online = true) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  const wait = vi.fn(async () => undefined);
  const refresh = vi.fn(async () => refreshOk);
  return { fetch, wait, refresh, online: () => online } satisfies TranscribeDeps;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const audio = () => new Blob(["audio"], { type: "audio/mp4" });

describe("transcribeOnServer", () => {
  it("retries once after a dropped connection", async () => {
    const d = deps([new TypeError("network"), json(200, { ok: true, transcript: "hello" })]);
    expect(await transcribeOnServer(audio(), "p", 1000, d)).toEqual({ ok: true, transcript: "hello" });
    expect(d.fetch).toHaveBeenCalledTimes(2);
    expect(d.wait).toHaveBeenCalledWith(TRANSCRIBE_RETRY_DELAY_MS);
  });

  it("retries a 5xx only once", async () => {
    const d = deps([json(502, { ok: false, issue: "failed" }), json(502, { ok: false, issue: "failed" })]);
    const result = await transcribeOnServer(audio(), "p", 1000, d);
    expect(result).toMatchObject({ ok: false, issue: "failed", reason: "stt_error" });
    expect(d.fetch).toHaveBeenCalledTimes(2);
  });

  it("says network after two dropped connections", async () => {
    const d = deps([new TypeError("a"), new TypeError("b")]);
    expect(await transcribeOnServer(audio(), "p", 1000, d)).toMatchObject({ ok: false, reason: "network" });
    expect(d.fetch).toHaveBeenCalledTimes(2);
  });

  it("doesn't retry when the phone is offline", async () => {
    const d = deps([new TypeError("a")], true, false);
    expect(await transcribeOnServer(audio(), "p", 1000, d)).toMatchObject({ ok: false, issue: "offline", reason: "network" });
    expect(d.fetch).toHaveBeenCalledTimes(1);
  });

  it("refreshes the sign-in once after a 401 and sends again", async () => {
    const d = deps([json(401, { error: "Sign in again." }), json(200, { ok: true, transcript: "words" })]);
    expect(await transcribeOnServer(audio(), "p", 1000, d)).toEqual({ ok: true, transcript: "words" });
    expect(d.refresh).toHaveBeenCalledTimes(1);
    expect(d.fetch).toHaveBeenCalledTimes(2);
  });

  it("gives up with http_401 when the refresh fails or the retry is still 401", async () => {
    const failedRefresh = deps([json(401, {})], false);
    expect(await transcribeOnServer(audio(), "p", 1000, failedRefresh)).toMatchObject({ ok: false, reason: "http_401" });
    expect(failedRefresh.fetch).toHaveBeenCalledTimes(1);
    const stillOut = deps([json(401, {}), json(401, {})]);
    expect(await transcribeOnServer(audio(), "p", 1000, stillOut)).toMatchObject({ ok: false, reason: "http_401" });
    expect(stillOut.fetch).toHaveBeenCalledTimes(2);
    expect(stillOut.refresh).toHaveBeenCalledTimes(1);
  });

  it("doesn't retry a limit, no speech, or a too-long answer", async () => {
    const limit = deps([json(429, { ok: false, issue: "failed", limited: true, message: "Daily limit reached." })]);
    expect(await transcribeOnServer(audio(), "p", 1000, limit)).toMatchObject({ ok: false, reason: "limit", message: "Daily limit reached." });
    const quiet = deps([json(422, { ok: false, issue: "no_speech" })]);
    expect(await transcribeOnServer(audio(), "p", 1000, quiet)).toMatchObject({ ok: false, issue: "no_speech", reason: "no_speech" });
    const long = deps([json(413, { ok: false, issue: "too_long" })]);
    expect(await transcribeOnServer(audio(), "p", 1000, long)).toMatchObject({ ok: false, issue: "too_long", reason: "stt_error" });
    for (const d of [limit, quiet, long]) expect(d.fetch).toHaveBeenCalledTimes(1);
  });

  it("never sends an empty recording", async () => {
    const d = deps([]);
    expect(await transcribeOnServer(new Blob([]), "p", 1000, d)).toMatchObject({ ok: false, issue: "no_recording", reason: "empty_recording" });
    expect(d.fetch).not.toHaveBeenCalled();
  });
});
