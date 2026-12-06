import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));
vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn(async () => ({ user: { id: "u1" }, supabase: fakeDb() })) }));
vi.mock("@/lib/xai/server", () => ({ xaiConfigured: vi.fn(() => false), completeText: vi.fn(), REVIEW_TIMEOUT_MS: 150_000 }));
vi.mock("@/lib/usage/enforce", () => ({ consumeCoachUse: vi.fn(async () => ({ ok: true, usageId: 1 })), releaseCoachUse: vi.fn() }));
vi.mock("@/lib/cost/record", () => ({ recordCost: vi.fn(), finalizeSessionCost: vi.fn(async () => null), readStoredCost: () => null }));
vi.mock("@/lib/sessions/review", () => ({ rebuildReview: vi.fn() }));

const SECRET = "my private story about the night shift";
const PRACTICE = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
const SERVER_ID = "11111111-2222-4333-8444-555555555555";

let db: { found: Record<string, unknown> | null; insertError: { code: string; message: string } | null; answerError: { code: string; message: string } | null };

function fakeDb() {
  const chain = (result: () => unknown) => {
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "eq", "order", "limit", "in", "gte"]) builder[name] = () => builder;
    builder.maybeSingle = async () => result();
    builder.single = async () => result();
    builder.then = (resolve: (value: unknown) => void) => resolve(result());
    return builder;
  };
  return {
    from: (table: string) => ({
      select: () => chain(() => (table === "sessions" ? { data: db.found, error: null } : { data: [{ session_id: SERVER_ID, position: 1, question_text: "Q", transcript: SECRET }], error: null })),
      insert: () =>
        table === "sessions"
          ? chain(() => (db.insertError ? { data: null, error: db.insertError } : { data: { id: SERVER_ID, mode: "drill" }, error: null }))
          : Promise.resolve({ error: db.answerError }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  };
}

const xai = await import("@/lib/xai/server");
const enforce = await import("@/lib/usage/enforce");
const { GET, POST } = await import("@/app/api/sessions/route");

const body = { mode: "drill", attitude: "neutral", lengthMinutes: 10, targetRole: "Target role", practiceId: PRACTICE, answers: [{ question: "Q", transcript: SECRET, durationMs: 3_000, wordCount: 8 }] };
const post = (value: unknown) => POST(new Request("http://localhost/api/sessions", { method: "POST", body: typeof value === "string" ? value : JSON.stringify(value) }));

let info: { mock: { calls: unknown[][] } };
let error: { mock: { calls: unknown[][] } };
beforeEach(() => {
  db = { found: null, insertError: null, answerError: null };
  vi.clearAllMocks();
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

function saveLines() {
  return info.mock.calls.map((call) => call.join(" ")).filter((line) => line.startsWith("[sessions] save "));
}

describe("POST /api/sessions logs one line per result", () => {
  it("new save: status, new, ms, mode; never his words", async () => {
    expect((await post(body)).status).toBe(200);
    const lines = saveLines();
    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!.replace("[sessions] save ", ""));
    expect(payload).toMatchObject({ status: 200, outcome: "new", mode: "drill" });
    expect(typeof payload.ms).toBe("number");
    expect(lines[0]).not.toContain("night shift");
    expect(lines[0]).not.toContain(SERVER_ID);
  });

  it("existing copy, bad request, and failed insert each log one line", async () => {
    db.found = { id: SERVER_ID, mode: "drill", target_role: "Target role", length_minutes: 10, attitude: "neutral", started_at: "x", ended_at: "x", overall_score: 70, debrief: { coachConnected: true } };
    await post(body);
    db.found = null;
    await post("{nope");
    db.insertError = { code: "42501", message: `permission denied: ${SECRET}` };
    expect((await post(body)).status).toBe(500);
    const outcomes = saveLines().map((line: string) => JSON.parse(line.replace("[sessions] save ", "")));
    expect(outcomes.map((line: { status: number; outcome: string }) => [line.status, line.outcome])).toEqual([
      [200, "existing"],
      [400, "rejected"],
      [500, "failed"],
    ]);
    for (const line of saveLines()) expect(line).not.toContain("night shift");
  });
});

describe("insert failures in lib/sessions/save.ts", () => {
  it("log the step and error code only", async () => {
    db.insertError = { code: "42501", message: `permission denied: ${SECRET}` };
    await post(body);
    db.insertError = null;
    db.answerError = { code: "23514", message: `check failed: ${SECRET}` };
    await post(body);
    const lines = error.mock.calls.map((call) => call.join(" "));
    expect(lines).toEqual([
      `[sessions] insert failed ${JSON.stringify({ step: "session", code: "42501" })}`,
      `[sessions] insert failed ${JSON.stringify({ step: "answers", code: "23514" })}`,
    ]);
    for (const line of lines) expect(line).not.toContain("night shift");
  });
});

describe("GET /api/sessions?practiceId= (Pull review)", () => {
  it("returns the saved copy without running the coach or using a slot", async () => {
    db.found = { id: SERVER_ID, mode: "drill", target_role: "Target role", length_minutes: 10, attitude: "neutral", started_at: "x", ended_at: "x", overall_score: 70, debrief: { coachConnected: true } };
    const response = await GET(new Request(`http://localhost/api/sessions?practiceId=${PRACTICE}`));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { session: { id: string } }).session.id).toBe(SERVER_ID);
    expect(vi.mocked(enforce.consumeCoachUse)).not.toHaveBeenCalled();
    expect(vi.mocked(xai.completeText)).not.toHaveBeenCalled();
  });

  it("404 when not saved or the id isn't a practice id", async () => {
    expect((await GET(new Request(`http://localhost/api/sessions?practiceId=${PRACTICE}`))).status).toBe(404);
    expect((await GET(new Request("http://localhost/api/sessions?practiceId=nope"))).status).toBe(404);
    expect(vi.mocked(enforce.consumeCoachUse)).not.toHaveBeenCalled();
  });
});
