import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; ops: Array<[string, ...unknown[]]> };
const calls: Call[] = [];
const tables: Record<string, unknown[]> = {};

function fakeSupabase() {
  return {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "eq", "in", "order", "limit"]) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown) => void) => resolve({ data: tables[table] ?? [], error: null });
      return builder;
    },
  };
}

vi.mock("@/lib/auth/require-user", () => ({
  requireUser: vi.fn(async () => ({ user: { id: "u1", email: "j@x" }, supabase: fakeSupabase() })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));

const { GET: questions } = await import("@/app/api/practice/questions/route");
const { GET: sessions } = await import("@/app/api/sessions/route");
const { answeredFromRows, answeredFromSessions } = await import("@/lib/practice/answered");

beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(tables)) delete tables[key];
});

describe("answered practice questions from the server", () => {
  it("reads only his own practice sessions and answers", async () => {
    tables.sessions = [{ id: "s1", started_at: "2026-11-20T15:00:00Z", practice_id: "p1" }];
    tables.answers = [{ session_id: "s1", question_text: "Why do you want this position?", word_count: 40, duration_ms: 30_000 }];
    const body = await (await questions()).json();
    expect(body.answered).toEqual([{ questionId: "lead-01", at: "2026-11-20T15:00:00Z", key: "p1" }]);
    const sessionCall = calls.find((call) => call.table === "sessions")!;
    expect(sessionCall.ops).toContainEqual(["eq", "user_id", "u1"]);
    expect(sessionCall.ops).toContainEqual(["eq", "mode", "drill"]);
    const answerCall = calls.find((call) => call.table === "answers")!;
    expect(answerCall.ops).toContainEqual(["eq", "user_id", "u1"]);
    expect(answerCall.ops).toContainEqual(["in", "session_id", ["s1"]]);
  });

  it("skips empty recordings and questions that aren't in the pool", () => {
    const rows = answeredFromRows(
      [
        { id: "s1", started_at: "2026-11-20T15:00:00Z" },
        { id: "s2", started_at: "2026-11-20T16:00:00Z" },
        { id: "s3", started_at: "2026-11-20T17:00:00Z" },
      ],
      [
        { session_id: "s1", question_text: "Why do you want this position?", word_count: 0, duration_ms: 1_000 },
        { session_id: "s2", question_text: "A question that was retired", word_count: 50, duration_ms: 40_000 },
        { session_id: "s3", question_text: "Why do you want this position?", word_count: 0, duration_ms: 20_000 },
      ],
    );
    // s3: spoken offline with no words written out still counts.
    expect(rows).toEqual([{ questionId: "lead-01", at: "2026-11-20T17:00:00Z", key: "s3" }]);
  });

  it("counts practices still on the phone (offline), but not ones the server turned down", () => {
    const answer = { position: 1, question: "Why do you want this position?", transcript: "", durationMs: 30_000, wordCount: 0 };
    const local = [
      { id: "local-1", practiceId: "p9", mode: "drill", startedAt: "2026-11-21T15:00:00Z", answers: [answer], pendingSync: true },
      { id: "local-2", mode: "drill", startedAt: "2026-11-21T16:00:00Z", answers: [answer], syncRejected: true },
      { id: "local-3", mode: "live", startedAt: "2026-11-21T17:00:00Z", answers: [answer] },
    ];
    expect(answeredFromSessions(local as never)).toEqual([{ questionId: "lead-01", at: "2026-11-21T15:00:00Z", key: "p9" }]);
  });
});

describe("session history from the server", () => {
  it("reads only his own sessions", async () => {
    tables.sessions = [];
    const response = await sessions();
    expect(response.status).toBe(200);
    const sessionCall = calls.find((call) => call.table === "sessions")!;
    expect(sessionCall.ops).toContainEqual(["eq", "user_id", "u1"]);
    expect(sessionCall.ops).toContainEqual(["order", "started_at", { ascending: false }]);
  });
});
