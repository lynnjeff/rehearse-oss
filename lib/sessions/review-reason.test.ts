import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerDraft, StoredSession } from "@/lib/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
vi.mock("@/lib/xai/server", () => ({ xaiConfigured: vi.fn(() => true), completeText: vi.fn(), REVIEW_TIMEOUT_MS: 150_000 }));
vi.mock("@/lib/usage/enforce", () => ({
  consumeCoachUse: vi.fn(async () => ({ ok: true, usageId: 9 })),
  releaseCoachUse: vi.fn(async () => undefined),
}));
vi.mock("@/lib/cost/record", () => ({
  recordCost: vi.fn(async () => undefined),
  finalizeSessionCost: vi.fn(async () => null),
  readStoredCost: () => null,
}));

const xai = await import("@/lib/xai/server");
const enforce = await import("@/lib/usage/enforce");
const { buildDebrief, insertSession } = await import("@/lib/sessions/save");
const { reviewBanner, REVIEW_SKIPPED_MESSAGE } = await import("@/lib/debrief/review-skipped");

const completeText = vi.mocked(xai.completeText);
const configured = vi.mocked(xai.xaiConfigured);
const consume = vi.mocked(enforce.consumeCoachUse);
const release = vi.mocked(enforce.releaseCoachUse);
const db = {} as SupabaseClient;

function answer(words: number): AnswerDraft {
  return {
    position: 1,
    question: "Tell me about a hard shift.",
    transcript: words ? "word ".repeat(words).trim() : "",
    durationMs: 30_000,
    wordCount: words,
    wpm: words * 2,
    fillerCount: 0,
    fillerBreakdown: {},
    longPauses: 0,
    pauseMs: [],
    volumeSteadiness: 80,
    pitchSteadiness: 80,
  };
}

function session(answers: AnswerDraft[]): StoredSession {
  return {
    id: "local-1",
    practiceId: "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f",
    mode: "drill",
    targetRole: "Target role",
    lengthMinutes: 10,
    attitude: "neutral",
    startedAt: "2026-11-20T12:00:00Z",
    answers,
  } as StoredSession;
}

beforeEach(() => {
  vi.clearAllMocks();
  configured.mockReturnValue(true);
  consume.mockResolvedValue({ ok: true, usageId: 9 });
});

describe("why the written review didn't run", () => {
  it("no answer at all", async () => {
    expect((await buildDebrief(db, session([]), "u1")).reviewSkippedReason).toBe("no_answer");
    expect(consume).not.toHaveBeenCalled();
  });

  it("answers with no words picked up", async () => {
    expect((await buildDebrief(db, session([answer(0)]), "u1")).reviewSkippedReason).toBe("no_answer");
    expect(consume).not.toHaveBeenCalled();
  });

  it("coach not set up", async () => {
    configured.mockReturnValue(false);
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("coach_off");
  });

  it("daily limit", async () => {
    consume.mockResolvedValue({ ok: false, status: 429, message: "x", limit: "daily" });
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("daily_limit");
    expect(completeText).not.toHaveBeenCalled();
  });

  it("per-session limit", async () => {
    consume.mockResolvedValue({ ok: false, status: 429, message: "x", limit: "session" });
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("session_limit");
  });

  it("the session-clock and length limits get their own reasons, not coach_failed", async () => {
    consume.mockResolvedValue({ ok: false, status: 429, message: "x", limit: "elapsed" });
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("elapsed_limit");
    consume.mockResolvedValue({ ok: false, status: 400, message: "x", limit: "length" });
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("length_limit");
    expect(completeText).not.toHaveBeenCalled();
    expect(REVIEW_SKIPPED_MESSAGE.elapsed_limit).not.toBe(REVIEW_SKIPPED_MESSAGE.coach_failed);
    expect(REVIEW_SKIPPED_MESSAGE.length_limit).not.toBe(REVIEW_SKIPPED_MESSAGE.coach_failed);
  });

  it("coach unavailable counts as the coach failing", async () => {
    consume.mockResolvedValue({ ok: false, status: 503, message: "x" });
    expect((await buildDebrief(db, session([answer(40)]), "u1")).reviewSkippedReason).toBe("coach_failed");
  });

  it("coach call failed: gives the cap back", async () => {
    completeText.mockResolvedValue({ text: null, cost: null });
    const debrief = await buildDebrief(db, session([answer(40)]), "u1");
    expect(debrief.reviewSkippedReason).toBe("coach_failed");
    expect(release).toHaveBeenCalledWith({ ok: true, usageId: 9 }, "u1");
  });

  it("coach replied with something unreadable: still counted, reason given", async () => {
    completeText.mockResolvedValue({
      text: "not json",
      cost: { source: "chat", usd: 0.001, basis: "usage", units: { prompt_tokens: 1, cached_tokens: 0, completion_tokens: 1, reasoning_tokens: 0 } },
    } as never);
    const debrief = await buildDebrief(db, session([answer(40)]), "u1");
    expect(debrief.reviewSkippedReason).toBe("coach_failed");
    expect(release).not.toHaveBeenCalled();
  });
});

describe("the banner on the debrief", () => {
  const base = { reviewSkippedReason: undefined, coachConnected: false } as never;

  it("says each reason in plain words", () => {
    for (const reason of Object.keys(REVIEW_SKIPPED_MESSAGE) as Array<keyof typeof REVIEW_SKIPPED_MESSAGE>) {
      const text = reviewBanner({ coachConnected: false, reviewSkippedReason: reason } as never, false);
      expect(text).toBe(REVIEW_SKIPPED_MESSAGE[reason]);
      expect(text).not.toMatch(/xai|api|http|token|\b4\d\d\b|\b5\d\d\b/i);
    }
    expect(REVIEW_SKIPPED_MESSAGE.daily_limit).toMatch(/today's limit/);
  });

  it("shows nothing once the written review ran", () => {
    expect(reviewBanner({ coachConnected: true } as never, false)).toBeNull();
  });

  it("explains a session that hasn't synced yet, and old sessions with no reason", () => {
    expect(reviewBanner(base, true)).toMatch(/hasn't synced yet/);
    expect(reviewBanner(base, false)).toMatch(/no written review/);
  });
});

/** A fake Supabase that keeps one table of sessions keyed by practice id. */
function fakeDb(opts: { existing?: Record<string, unknown>; insertError?: { code: string; message?: string }[] } = {}) {
  const calls = { inserts: [] as Record<string, unknown>[] };
  let saved = opts.existing ?? null;
  const errors = [...(opts.insertError ?? [])];
  const from = (table: string) => {
    let mode: "select" | "insert" | "delete" = "select";
    let values: Record<string, unknown> | Record<string, unknown>[] | null = null;
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      delete: () => {
        mode = "delete";
        return builder;
      },
      insert: (row: Record<string, unknown> | Record<string, unknown>[]) => {
        mode = "insert";
        values = row;
        return builder;
      },
      maybeSingle: async () => ({ data: table === "sessions" ? saved : null, error: null }),
      single: async () => {
        const row = values as Record<string, unknown>;
        calls.inserts.push(row);
        const error = errors.shift();
        if (error) {
          if (error.code === "23505") saved = { ...row, id: "s-first", cost: null };
          return { data: null, error };
        }
        return { data: { ...row, id: "s-new" }, error: null };
      },
      then: (resolve: (value: unknown) => void) => resolve({ data: table === "answers" ? [] : null, error: null }),
    };
    void mode;
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, calls };
}

const savedRow = {
  id: "s-first",
  mode: "drill",
  target_role: "Target role",
  length_minutes: 10,
  attitude: "neutral",
  started_at: "2026-11-20T12:00:00Z",
  ended_at: null,
  overall_score: 70,
  debrief: null,
  cost: null,
  practice_id: "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f",
};

describe("saving the same session twice", () => {
  it("returns the copy already saved, without running the coach again", async () => {
    const fake = fakeDb({ existing: savedRow });
    const result = await insertSession(fake.client, "u1", session([answer(40)]));
    expect(result?.id).toBe("s-first");
    expect(fake.calls.inserts).toEqual([]);
    expect(consume).not.toHaveBeenCalled();
  });

  it("saves with the practice id the first time", async () => {
    completeText.mockResolvedValue({ text: null, cost: null });
    const fake = fakeDb();
    const result = await insertSession(fake.client, "u1", session([answer(40)]));
    expect(result?.id).toBe("s-new");
    expect(fake.calls.inserts[0]).toMatchObject({ practice_id: "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f" });
  });

  it("hands back the winner when two saves race", async () => {
    completeText.mockResolvedValue({ text: null, cost: null });
    const fake = fakeDb({ insertError: [{ code: "23505" }] });
    const result = await insertSession(fake.client, "u1", session([answer(40)]));
    expect(result?.id).toBe("s-first");
  });

  it("still saves before the practice id column exists", async () => {
    completeText.mockResolvedValue({ text: null, cost: null });
    const fake = fakeDb({ insertError: [{ code: "PGRST204", message: "Could not find the 'practice_id' column" }] });
    const result = await insertSession(fake.client, "u1", session([answer(40)]));
    expect(result?.id).toBe("s-new");
    expect(fake.calls.inserts).toHaveLength(2);
    expect(fake.calls.inserts[1]).not.toHaveProperty("practice_id");
  });
});

describe("the one-time retry of a parked Live interview", () => {
  it("doesn't save twice or run the coach again if it already saved", async () => {
    const { requeuedCopy } = await import("@/lib/offline/store");
    const retried = requeuedCopy({ ...session([answer(40)]), mode: "live", syncRejected: true } as StoredSession);
    const fake = fakeDb({ existing: savedRow });
    const result = await insertSession(fake.client, "u1", retried);
    expect(result?.id).toBe("s-first");
    expect(fake.calls.inserts).toEqual([]);
    expect(consume).not.toHaveBeenCalled();
    expect(completeText).not.toHaveBeenCalled();
  });
});
