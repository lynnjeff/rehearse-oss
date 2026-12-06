import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn(async () => ({ user: { id: "u1", email: "j@x" }, supabase: {} })) }));
vi.mock("@/lib/sessions/save", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sessions/save")>();
  return {
    ...actual,
    saveSession: vi.fn(async (_db: unknown, _user: string, session: unknown) => ({ session: { ...(session as object), id: "s-new" }, existing: false })),
  };
});
vi.mock("@/lib/sessions/review", () => ({ rebuildReview: vi.fn() }));

const save = await import("@/lib/sessions/save");
const review = await import("@/lib/sessions/review");
const insert = vi.mocked(save.saveSession);
const rebuild = vi.mocked(review.rebuildReview);
const { POST } = await import("@/app/api/sessions/route");

const SECRET_WORDS = "my private story about the night shift";
const base = {
  mode: "live",
  attitude: "neutral",
  lengthMinutes: 10,
  targetRole: "Target role",
  practiceId: "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f",
};
const post = (body: unknown) =>
  POST(new Request("http://localhost/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  insert.mockClear();
  rebuild.mockReset();
});

describe("POST /api/sessions", () => {
  it("saves a Live interview with 41+ answer pieces (it used to be turned down)", async () => {
    const answers = Array.from({ length: 48 }, (_, i) => ({
      question: `Question ${Math.floor(i / 4)}`,
      transcript: i % 4 === 3 ? "" : `${SECRET_WORDS} ${i}`,
      durationMs: i % 4 === 3 ? 200 : 3_000,
      wordCount: i % 4 === 3 ? 0 : 8,
    }));
    const response = await post({ ...base, answers });
    expect(response.status).toBe(200);
    const saved = insert.mock.calls[0]![2];
    expect(saved.answers).toHaveLength(12);
    expect(saved.practiceId).toBe(base.practiceId);
  });

  it("logs a short reason code on every 400, never his words", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const cases: Array<[unknown, string]> = [
      ["{not json", "bad_json"],
      [{ ...base, mode: "chat", answers: [{ question: "Q", transcript: SECRET_WORDS }] }, "bad_mode"],
      [{ ...base, answers: SECRET_WORDS }, "bad_answers"],
      [{ ...base, targetRole: "", answers: [] }, "bad_role"],
    ];
    for (const [body, reason] of cases) {
      warn.mockClear();
      expect((await post(body)).status).toBe(400);
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = warn.mock.calls[0]!.join(" ");
      expect(logged).toBe(`[sessions] save rejected ${JSON.stringify({ status: 400, reason })}`);
      expect(logged).not.toContain("night shift");
    }
    expect(insert).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a retried save of a session already on the server with no written review tries the review again", async () => {
    const existing = {
      id: "11111111-2222-4333-8444-555555555555",
      mode: "live",
      debrief: { coachConnected: false, reviewSkippedReason: "elapsed_limit" },
      answers: [{ transcript: "words", wordCount: 1 }],
    };
    insert.mockResolvedValueOnce({ session: existing as never, existing: true });
    rebuild.mockResolvedValueOnce({ status: "done", session: { ...existing, debrief: { coachConnected: true } } as never });
    const response = await post({ ...base, answers: [{ question: "Q", transcript: "words", durationMs: 3_000, wordCount: 1 }] });
    expect(response.status).toBe(200);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild.mock.calls[0]![2]).toBe(existing.id);
    expect(((await response.json()) as { session: { debrief: { coachConnected: boolean } } }).session.debrief.coachConnected).toBe(true);
  });

  it("doesn't retry the review on a fresh save, or on a copy that already has one", async () => {
    await post({ ...base, answers: [{ question: "Q", transcript: "words", durationMs: 3_000, wordCount: 1 }] });
    insert.mockResolvedValueOnce({
      session: { id: "11111111-2222-4333-8444-555555555555", debrief: { coachConnected: true }, answers: [{ transcript: "w", wordCount: 1 }] } as never,
      existing: true,
    });
    await post({ ...base, answers: [{ question: "Q", transcript: "words", durationMs: 3_000, wordCount: 1 }] });
    expect(rebuild).not.toHaveBeenCalled();
  });

  it("a copy of the same session that's still being reviewed gets a retryable 425, never a saved limit", async () => {
    insert.mockResolvedValueOnce({ session: null, existing: false, inFlight: true });
    const response = await post({ ...base, answers: [{ question: "Q", transcript: "words", durationMs: 3_000, wordCount: 1 }] });
    expect(response.status).toBe(425);
    expect(rebuild).not.toHaveBeenCalled();
    const { classifySyncResponse } = await import("@/lib/offline/sync-policy");
    expect(classifySyncResponse(response.status)).toBe("retry");
  });

  it("gives the save and the review up to 300 s on Vercel", async () => {
    const sessions = await import("@/app/api/sessions/route");
    const review = await import("@/app/api/sessions/[id]/review/route");
    expect(sessions.maxDuration).toBe(300);
    expect(review.maxDuration).toBe(300);
  });
});

describe("POST /api/sessions capture reason", () => {
  it("adds the short reason code to the save log line, never his words", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const response = await post({
      ...base,
      mode: "drill",
      captureIssue: "no_recording",
      captureReason: "empty_recording",
      answers: [{ question: "Q", transcript: "", durationMs: 67_000 }],
    });
    expect(response.status).toBe(200);
    expect(insert.mock.calls.at(-1)![2].captureReason).toBe("empty_recording");
    const line = info.mock.calls.map((call) => call.join(" ")).find((text) => text.startsWith("[sessions] save"))!;
    expect(JSON.parse(line.replace("[sessions] save ", ""))).toMatchObject({ status: 200, outcome: "new", mode: "drill", capture: "empty_recording" });
    expect(line).not.toContain(base.practiceId);
    info.mockRestore();
  });

  it("drops a reason code it doesn't know", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await post({ ...base, captureReason: SECRET_WORDS, answers: [{ question: "Q", transcript: "" }] });
    expect(insert.mock.calls.at(-1)![2].captureReason).toBeUndefined();
    const line = info.mock.calls.map((call) => call.join(" ")).find((text) => text.startsWith("[sessions] save"))!;
    expect(line).not.toContain("night shift");
    expect(line).not.toContain("capture");
    info.mockRestore();
  });
});
