import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerDraft, StoredSession } from "@/lib/types";

/**
 * The written review of a long Live interview: the real xAI call path (completeText) with a coach
 * reply that takes longer than 60 s, and the real coach gate (consumeCoachUse) behind 2-3 copies
 * of the same session posted at once. Only the network and the database are stand-ins.
 */

vi.mock("server-only", () => ({}));
const store = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => store.admin }));
vi.mock("@/lib/cost/record", () => ({
  recordCost: vi.fn(async () => undefined),
  finalizeSessionCost: vi.fn(async () => null),
  readStoredCost: () => null,
}));

const { buildDebrief, saveSession } = await import("@/lib/sessions/save");
const { REVIEW_TIMEOUT_MS, CHAT_TIMEOUT_MS, completeText } = await import("@/lib/xai/server");
const { REVIEW_TRANSCRIPT_CHARS } = await import("@/lib/interview/prompts");

const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const USER = "aaaaaaaa-0000-4000-8000-000000000001";
const COACH_TEXT = JSON.stringify({ overallScore: 74, summary: "Clear stories.", answers: [{ position: 1, starSummary: "Good", starBadge: "STRONG" }], topFixes: ["Say the result."] });

/** A 30-minute Live: 30 answers of about 160 words each (~4,800 words, ~28,000 characters). */
function thirtyMinuteLive(): StoredSession {
  const sentence = "On the night shift I pulled the team together, checked the torque data, and we restarted the line safely. ";
  const answers: AnswerDraft[] = Array.from({ length: 30 }, (_, i) => {
    const transcript = sentence.repeat(9).trim();
    return {
      position: i + 1,
      question: `Question ${i + 1}`,
      transcript,
      durationMs: 55_000,
      wordCount: transcript.split(/\s+/).length,
      wpm: 150,
      fillerCount: 2,
      fillerBreakdown: { um: 2 },
      longPauses: 1,
      pauseMs: [2_100],
      volumeSteadiness: 0.8,
      pitchSteadiness: 0.7,
    };
  });
  return {
    id: "local-1",
    practiceId: PRACTICE,
    mode: "live",
    targetRole: "Production supervisor",
    lengthMinutes: 30,
    attitude: "neutral",
    startedAt: "2026-11-24T09:00:00Z",
    endedAt: "2026-11-24T09:30:00Z",
    answers,
  } as StoredSession;
}

/** xAI takes `delayMs` to answer, and honours the abort signal like real fetch does. */
function slowCoach(delayMs: number) {
  const calls: Array<{ body: { messages: Array<{ content: string }> } }> = [];
  const fetchMock = vi.fn((_url: string, init: RequestInit) => {
    calls.push({ body: JSON.parse(String(init.body)) });
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => {
        resolve(new Response(JSON.stringify({ choices: [{ message: { content: COACH_TEXT } }], usage: { prompt_tokens: 9000, completion_tokens: 900 } }), { status: 200 }));
      }, delayMs);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal!.reason);
      });
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

let timeouts: number[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("XAI_API_KEY", "placeholder-value");
  timeouts = [];
  // AbortSignal.timeout runs on Node's own clock; make it follow the test clock and record its length.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    timeouts.push(ms);
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), ms);
    return controller.signal;
  });
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/**
 * A stand-in for Postgres behind the signed-in client: coach_usage (the gate's reservations) and
 * sessions with a unique practice id, enough for the real consumeCoachUse and saveSession.
 */
function fakeDb() {
  const tables: Record<string, Array<Record<string, unknown>>> = { coach_usage: [], sessions: [], answers: [] };
  let nextId = 1;
  const from = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: "select" | "insert" | "delete" = "select";
    let headCount = false;
    let values: Record<string, unknown> | Array<Record<string, unknown>> | null = null;
    let order: { column: string; ascending: boolean } | null = null;
    let limit: number | null = null;
    const rows = () => {
      let out = tables[table]!.filter((row) => filters.every((f) => f(row)));
      if (order) {
        const { column, ascending } = order;
        out = [...out].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1));
        if (column === "id") out.sort((a, b) => (Number(a.id) - Number(b.id)) * (ascending ? 1 : -1));
      }
      return limit == null ? out : out.slice(0, limit);
    };
    const run = () => {
      if (mode === "insert") {
        const list = (Array.isArray(values) ? values : [values!]).map((v) => ({ ...v }));
        for (const row of list) {
          if (table === "sessions" && row.practice_id && tables.sessions!.some((s) => s.practice_id === row.practice_id)) {
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
        }
        for (const row of list) {
          if (table === "coach_usage") Object.assign(row, { id: nextId++, user_id: USER, created_at: new Date().toISOString() });
          if (table === "sessions") Object.assign(row, { id: `s-${nextId++}`, created_at: new Date().toISOString(), cost: null });
          tables[table]!.push(row);
        }
        return { data: Array.isArray(values) ? list : list[0], error: null };
      }
      if (mode === "delete") {
        const hit = rows();
        tables[table] = tables[table]!.filter((row) => !hit.includes(row));
        return { data: null, error: null };
      }
      if (headCount) return { data: null, count: rows().length, error: null };
      return { data: rows(), error: null };
    };
    const builder = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => {
        if (options?.head) headCount = true;
        return builder;
      },
      insert: (row: Record<string, unknown> | Array<Record<string, unknown>>) => {
        mode = "insert";
        values = row;
        return builder;
      },
      delete: () => {
        mode = "delete";
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return builder;
      },
      gte: (column: string, value: string) => {
        filters.push((row) => String(row[column]) >= value);
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        order = { column, ascending: options?.ascending !== false };
        return builder;
      },
      limit: (n: number) => {
        limit = n;
        return builder;
      },
      single: async () => {
        const result = run();
        return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data };
      },
      maybeSingle: async () => {
        const result = run();
        return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data };
      },
      then: (resolve: (value: unknown) => void, reject?: (error: unknown) => void) => Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  };
  const client = { from } as unknown as SupabaseClient;
  return { client, tables };
}

describe("the written review of a long Live interview", () => {
  it("the review call waits 150 s, other chat calls still 60 s, and both fit inside the route's 300 s", () => {
    expect(REVIEW_TIMEOUT_MS).toBe(150_000);
    expect(CHAT_TIMEOUT_MS).toBe(60_000);
    expect(REVIEW_TIMEOUT_MS + 30_000).toBeLessThan(300_000);
  });

  it("a 30-minute Live whose coach takes 95 s still gets its written review", async () => {
    const db = fakeDb();
    store.admin = db.client;
    const { calls } = slowCoach(95_000);
    const pending = buildDebrief(db.client, thirtyMinuteLive(), USER);
    await vi.advanceTimersByTimeAsync(96_000);
    const debrief = await pending;

    expect(debrief.coachConnected).toBe(true);
    expect(debrief.reviewSkippedReason).toBeUndefined();
    expect(debrief.overallScore).toBe(74);
    // The review asked for its own 150 s budget, not the 60 s default.
    expect(timeouts).toEqual([REVIEW_TIMEOUT_MS]);
    // The whole interview went to the coach, inside the transcript cap.
    const prompt = calls[0]!.body.messages[1]!.content;
    const sent = [...prompt.matchAll(/^Transcript: (.*)$/gm)].map((m) => m[1]!);
    expect(sent).toHaveLength(30);
    expect(sent.join("").length).toBeLessThanOrEqual(REVIEW_TRANSCRIPT_CHARS);
    // The reservation is kept (it was a real, paid review).
    expect(db.tables.coach_usage).toHaveLength(1);
  });

  it("the same slow reply would have been lost at the old 60 s limit (reported as a timeout, slot given back)", async () => {
    slowCoach(95_000);
    const pending = completeText("system", "user");
    await vi.advanceTimersByTimeAsync(61_000);
    const result = await pending;
    expect(result).toMatchObject({ text: null, cost: null, timedOut: true });
    expect(timeouts).toEqual([CHAT_TIMEOUT_MS]);
  });

  it("a coach slower than 150 s is saved as a timeout and its slot given back", async () => {
    const db = fakeDb();
    store.admin = db.client;
    slowCoach(200_000);
    const pending = buildDebrief(db.client, thirtyMinuteLive(), USER);
    await vi.advanceTimersByTimeAsync(151_000);
    const debrief = await pending;
    expect(debrief.coachConnected).toBe(false);
    expect(debrief.reviewSkippedReason).toBe("coach_timeout");
    expect(db.tables.coach_usage).toHaveLength(0);
  });

  it.each([2, 3])("%i copies posted at once: one review, one slot, never 'session limit'", async (copies) => {
    const db = fakeDb();
    store.admin = db.client;
    const { fetchMock } = slowCoach(95_000);
    const posts = Array.from({ length: copies }, () => saveSession(db.client, USER, thirtyMinuteLive()));
    await vi.advanceTimersByTimeAsync(100_000);
    const results = await Promise.all(posts);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.tables.sessions).toHaveLength(1);
    expect((db.tables.sessions[0]!.debrief as { coachConnected: boolean }).coachConnected).toBe(true);
    expect(db.tables.coach_usage).toHaveLength(1);
    for (const result of results) {
      expect(result.session?.debrief?.reviewSkippedReason).not.toBe("session_limit");
      // Either the saved copy with its review, or "still saving, try again" (425): never a second row.
      if (!result.inFlight) expect(result.session?.debrief?.coachConnected).toBe(true);
    }
    expect(results.filter((r) => r.session && !r.inFlight && !r.existing)).toHaveLength(1);

    // The phone's retry of a copy that got 425 now gets the saved copy, with no new coach call.
    const retry = await saveSession(db.client, USER, thirtyMinuteLive());
    expect(retry.existing).toBe(true);
    expect(retry.session?.debrief?.coachConnected).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.tables.coach_usage).toHaveLength(1);
  });
});
