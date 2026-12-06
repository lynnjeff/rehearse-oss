import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/usage/enforce", () => ({ consumeCoachUse: vi.fn(), releaseCoachUse: vi.fn(async () => undefined) }));
vi.mock("@/lib/cost/record", () => ({ recordCost: vi.fn(async () => undefined) }));
vi.mock("@/lib/xai/server", () => ({ transcribeAudio: vi.fn(), xaiConfigured: vi.fn(() => true) }));

const { requireUser } = await import("@/lib/auth/require-user");
const { consumeCoachUse } = await import("@/lib/usage/enforce");
const { transcribeAudio } = await import("@/lib/xai/server");
const { POST } = await import("@/app/api/practice/transcribe/route");

const SECRET = "the night shift story only he should see";
const PRACTICE_ID = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const USER_ID = "u-123-secret";

function request(audioBytes = 3000) {
  const form = new FormData();
  form.append("practiceId", PRACTICE_ID);
  form.append("durationMs", "67000");
  form.append("audio", new Blob([new Uint8Array(audioBytes)], { type: "audio/mp4" }), "answer.m4a");
  return new Request("http://localhost/api/practice/transcribe", { method: "POST", body: form });
}

function lines(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call) => call.join(" ")).filter((line) => line.startsWith("[transcribe]"));
}

beforeEach(() => {
  vi.mocked(requireUser).mockResolvedValue({ user: { id: USER_ID, email: "j@x" }, supabase: {} } as never);
  vi.mocked(consumeCoachUse).mockResolvedValue({ ok: true } as never);
});

describe("POST /api/practice/transcribe log line", () => {
  it("logs status, outcome, size, type, length and time once, never the words or IDs", async () => {
    vi.mocked(transcribeAudio).mockResolvedValueOnce({ ok: true, text: SECRET, durationSec: 67, status: 200 } as never);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const response = await POST(request());
    expect(response.status).toBe(200);
    const logged = lines(info);
    expect(logged).toHaveLength(1);
    const parsed = JSON.parse(logged[0]!.replace("[transcribe] result ", ""));
    expect(parsed).toMatchObject({ status: 200, outcome: "ok", bytes: 3000, mime: "audio/mp4", durationMs: 67000 });
    expect(typeof parsed.ms).toBe("number");
    expect(logged[0]).not.toContain("night shift");
    expect(logged[0]).not.toContain(PRACTICE_ID);
    expect(logged[0]).not.toContain(USER_ID);
    info.mockRestore();
  });

  it("logs a signed-out request and a refused one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(requireUser).mockResolvedValueOnce({ user: null, supabase: null, reason: "unauthorized" } as never);
    expect((await POST(request())).status).toBe(401);
    vi.mocked(consumeCoachUse).mockResolvedValueOnce({ ok: false, status: 429, message: "Daily limit" } as never);
    expect((await POST(request())).status).toBe(429);
    const logged = lines(warn).map((line) => JSON.parse(line.replace("[transcribe] result ", "")));
    expect(logged.map((line) => [line.status, line.outcome])).toEqual([
      [401, "unauthorized"],
      [429, "limit"],
    ]);
    warn.mockRestore();
  });

  it("logs speech-to-text failures as a code", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(transcribeAudio).mockResolvedValueOnce({ ok: false, reason: "http_error", status: 500 } as never);
    expect((await POST(request())).status).toBe(502);
    vi.mocked(transcribeAudio).mockResolvedValueOnce({ ok: false, reason: "no_speech", status: 200 } as never);
    expect((await POST(request())).status).toBe(422);
    const logged = lines(warn).map((line) => JSON.parse(line.replace("[transcribe] result ", "")).outcome);
    expect(logged).toEqual(["stt_error", "no_speech"]);
    warn.mockRestore();
  });
});
