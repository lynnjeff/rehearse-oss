import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Debrief } from "@/lib/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
vi.mock("@/lib/xai/server", () => ({ xaiConfigured: vi.fn(() => true), completeText: vi.fn(), REVIEW_TIMEOUT_MS: 150_000 }));
vi.mock("@/lib/usage/enforce", () => ({
  consumeCoachUse: vi.fn(async () => ({ ok: true, usageId: 9 })),
  releaseCoachUse: vi.fn(async () => undefined),
}));
vi.mock("@/lib/cost/record", () => ({
  recordCost: vi.fn(async () => undefined),
  finalizeSessionCost: vi.fn(async () => ({ totalUsd: 0.02 })),
  readStoredCost: () => null,
}));

const xai = await import("@/lib/xai/server");
const enforce = await import("@/lib/usage/enforce");
const costs = await import("@/lib/cost/record");
const { rebuildReview, REVIEW_CLAIM_MS } = await import("@/lib/sessions/review");
const { measurementDebrief } = await import("@/lib/debrief/local");

const completeText = vi.mocked(xai.completeText);
const consume = vi.mocked(enforce.consumeCoachUse);
const finalize = vi.mocked(costs.finalizeSessionCost);

const JEFF = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000002";
const LIVE = "11111111-1111-4111-8111-111111111111";
const DRILL = "22222222-2222-4222-8222-222222222222";
const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const COACH_TEXT = JSON.stringify({ overallScore: 77, summary: "Clear stories.", answers: [{ position: 1, starSummary: "Good", starBadge: "STRONG" }], topFixes: ["Say the result."] });
const PAID = { source: "chat", usd: 0.01, basis: "usage", units: {} } as never;

type Row = { id: string; user_id: string; mode: string; target_role: string; length_minutes: number; attitude: string; started_at: string; ended_at: string; overall_score: number; debrief: Debrief | null; practice_id: string | null };

function answerRow(sessionId: string, position: number, words: number) {
  return {
    session_id: sessionId, position, question_text: `Question ${position}`, transcript: words ? "I led the night shift through a line stop.".slice(0, words * 5) : "",
    duration_ms: 40_000, word_count: words, wpm: 120, filler_count: 0, filler_breakdown: {}, long_pause_count: 0, pause_ms: [], volume_steadiness: 80, pitch_steadiness: 80,
  };
}

/**
 * A small stand-in for Postgres behind the signed-in client: row security shows only the
 * signed-in user's rows, and (like migration 0008) only lets him update rows with no coach review.
 */
function fakeDb(authUser: string, rows: Row[], answers: ReturnType<typeof answerRow>[]) {
  const writes: Array<{ id: string; values: Record<string, unknown> }> = [];
  const visible = (row: Row) => row.user_id === authUser;
  const field = (row: Row, column: string) => {
    if (column.startsWith("debrief->>")) {
      const value = (row.debrief as Record<string, unknown> | null)?.[column.slice("debrief->>".length)];
      return value == null ? null : String(value);
    }
    return (row as unknown as Record<string, unknown>)[column];
  };
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let update: Record<string, unknown> | null = null;
    const builder = {
      select: () => builder,
      update: (values: Record<string, unknown>) => {
        update = values;
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => field(row, column) === value);
        return builder;
      },
      is: (column: string, value: null) => {
        filters.push((row) => field(row, column) === value);
        return builder;
      },
      maybeSingle: async () => {
        const row = rows.find((r) => visible(r) && filters.every((f) => f(r)));
        return { data: row ? structuredClone(row) : null, error: null };
      },
      then: (resolve: (value: unknown) => void) => {
        if (table === "answers") {
          return resolve({ data: answers.filter((a) => rows.some((r) => r.id === a.session_id && visible(r)) && filters.every((f) => f({ ...a, id: a.session_id } as never))), error: null });
        }
        if (update) {
          const hit = rows.filter((r) => visible(r) && (r.debrief as Record<string, unknown> | null)?.coachConnected !== true && filters.every((f) => f(r)));
          for (const row of hit) {
            Object.assign(row, structuredClone(update));
            writes.push({ id: row.id, values: structuredClone(update) });
          }
          return resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
        }
        return resolve({ data: rows.filter((r) => visible(r) && filters.every((f) => f(r))), error: null });
      },
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, writes };
}

function row(id: string, mode: string, practiceId: string | null, reason: Debrief["reviewSkippedReason"] | undefined, words = 30): Row {
  const answerList = [answerRow(id, 1, words), answerRow(id, 2, words)].map((a) => ({
    position: a.position, question: a.question_text, transcript: a.transcript, durationMs: a.duration_ms, wordCount: a.word_count, wpm: a.wpm,
    fillerCount: 0, fillerBreakdown: {}, longPauses: 0, pauseMs: [], volumeSteadiness: 80, pitchSteadiness: 80,
  }));
  const debrief = { ...measurementDebrief(answerList, "session"), ...(reason ? { reviewSkippedReason: reason } : {}) };
  return { id, user_id: JEFF, mode, target_role: "Target role", length_minutes: 10, attitude: "neutral", started_at: "2026-11-23T03:00:00Z", ended_at: "2026-11-23T03:10:00Z", overall_score: debrief.overallScore, debrief, practice_id: practiceId };
}

function setup(words = 30) {
  const rows = [row(LIVE, "live", PRACTICE, "elapsed_limit", words), row(DRILL, "drill", null, "coach_failed", words)];
  const answers = rows.flatMap((r) => [answerRow(r.id, 1, words), answerRow(r.id, 2, words)]);
  return { rows, answers };
}

beforeEach(() => {
  vi.clearAllMocks();
  consume.mockResolvedValue({ ok: true, usageId: 9 });
  completeText.mockResolvedValue({ text: COACH_TEXT, cost: PAID });
});

describe("Get written review", () => {
  it("writes the missing review from the stored answers and saves score and cost", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    const result = await rebuildReview(db.client, JEFF, LIVE);
    expect(result.status).toBe("done");
    expect(completeText).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledWith(db.client, { kind: "debrief", practiceId: PRACTICE, lengthMinutes: 10 });
    expect(rows[0]!.debrief?.coachConnected).toBe(true);
    expect(rows[0]!.debrief?.reviewClaimAt).toBeUndefined();
    expect(rows[0]!.overall_score).toBe(77);
    expect(finalize).toHaveBeenCalledWith(JEFF, LIVE, expect.objectContaining({ practiceId: PRACTICE }), expect.any(Date));
    if (result.status === "done") expect(result.session.cost).toEqual({ totalUsd: 0.02 });
  });

  it("works for every review-less session, not just one (a second session too, even one with no practice id)", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    expect((await rebuildReview(db.client, JEFF, LIVE)).status).toBe("done");
    expect((await rebuildReview(db.client, JEFF, DRILL)).status).toBe("done");
    expect(rows.every((r) => r.debrief?.coachConnected)).toBe(true);
    // Older sessions with no practice id are capped and costed under their own id.
    expect(consume).toHaveBeenLastCalledWith(db.client, { kind: "debrief", practiceId: DRILL, lengthMinutes: 10 });
  });

  it("is idempotent: a second tap returns the review without calling the coach or using a slot", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    await rebuildReview(db.client, JEFF, LIVE);
    vi.clearAllMocks();
    const again = await rebuildReview(db.client, JEFF, LIVE);
    expect(again.status).toBe("already");
    expect(completeText).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();
  });

  it("two taps at once: only one coach call and one bill", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    const [a, b] = await Promise.all([rebuildReview(db.client, JEFF, LIVE), rebuildReview(db.client, JEFF, LIVE)]);
    expect([a.status, b.status].sort()).toEqual(["busy", "done"]);
    expect(completeText).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(1);
  });

  it("is owner-only: someone else's session is simply not there, and nothing is billed", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(OTHER, rows, answers);
    expect(await rebuildReview(db.client, OTHER, LIVE)).toEqual({ status: "missing" });
    expect(consume).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
    expect(rows[0]!.debrief?.coachConnected).toBe(false);
  });

  it("a session with no words isn't sent to the coach", async () => {
    const { rows, answers } = setup(0);
    const db = fakeDb(JEFF, rows, answers);
    expect((await rebuildReview(db.client, JEFF, LIVE)).status).toBe("no_words");
    expect(consume).not.toHaveBeenCalled();
  });

  it("a refused gate saves the reason and clears the claim so he can try later", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    consume.mockResolvedValue({ ok: false, status: 429, message: "x", limit: "daily" });
    const result = await rebuildReview(db.client, JEFF, LIVE);
    expect(result).toMatchObject({ status: "skipped", reason: "daily_limit" });
    expect(rows[0]!.debrief?.reviewSkippedReason).toBe("daily_limit");
    expect(rows[0]!.debrief?.reviewClaimAt).toBeUndefined();
    expect(completeText).not.toHaveBeenCalled();
    consume.mockResolvedValue({ ok: true, usageId: 9 });
    expect((await rebuildReview(db.client, JEFF, LIVE)).status).toBe("done");
  });

  it("waits on a fresh claim, but takes over one left by a request that died", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    const now = new Date("2026-11-23T10:00:00Z");
    rows[0]!.debrief = { ...rows[0]!.debrief!, reviewClaimAt: new Date(now.getTime() - 30_000).toISOString() };
    expect((await rebuildReview(db.client, JEFF, LIVE, now)).status).toBe("busy");
    expect(completeText).not.toHaveBeenCalled();
    rows[0]!.debrief = { ...rows[0]!.debrief!, reviewClaimAt: new Date(now.getTime() - REVIEW_CLAIM_MS - 1).toISOString() };
    expect((await rebuildReview(db.client, JEFF, LIVE, now)).status).toBe("done");
  });

  it("without migration 0008 nothing is billed", async () => {
    const { rows, answers } = setup();
    const db = fakeDb(JEFF, rows, answers);
    const denied = {
      from: (table: string) => {
        const real = (db.client as unknown as { from: (t: string) => Record<string, unknown> }).from(table);
        return { ...real, update: () => ({ eq: () => ({ eq: () => ({ is: () => ({ select: async () => ({ data: null, error: { code: "42501" } }) }) }) }) }) };
      },
    } as unknown as SupabaseClient;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await rebuildReview(denied, JEFF, LIVE)).status).toBe("unavailable");
    expect(consume).not.toHaveBeenCalled();
    expect(completeText).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
