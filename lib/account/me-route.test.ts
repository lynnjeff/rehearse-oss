import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Query = { table: string; columns: string; filters: string[] };
type Result = { data: unknown; error: { code?: string; message?: string } | null };

const state = {
  queries: [] as Query[],
  upserts: 0,
  answer: ((() => ({ data: null, error: null })) as (q: Query) => Result),
};

function fakeSupabase() {
  return {
    from(table: string) {
      const q: Query = { table, columns: "", filters: [] };
      const builder = {
        upsert: () => {
          state.upserts += 1;
          return Promise.resolve({ error: null });
        },
        select(columns: string) {
          q.columns = columns;
          state.queries.push(q);
          return builder;
        },
        eq: (column: string) => (q.filters.push(`eq:${column}`), builder),
        order: () => builder,
        limit: (n: number) => (q.filters.push(`limit:${n}`), builder),
        gte: (column: string) => (q.filters.push(`gte:${column}`), builder),
        maybeSingle: async () => state.answer(q),
        then: (resolve: (value: Result) => void) => resolve(state.answer(q)),
      };
      return builder;
    },
  };
}

vi.mock("@/lib/auth/require-user", () => ({
  requireUser: vi.fn(async () => ({ user: { id: "u1", email: "user@example.com" }, supabase: fakeSupabase() })),
}));
vi.mock("@/lib/xai/server", () => ({ xaiConfigured: () => true }));

const { requireUser } = await import("@/lib/auth/require-user");
const { GET } = await import("@/app/api/me/route");

const now = new Date();
const thisMonth = (daysAgo: number) => new Date(Math.max(now.getTime() - daysAgo * 86_400_000, new Date(now.getFullYear(), now.getMonth(), 2).getTime())).toISOString();
const part = { usd: 0, status: "unused" };
const cost = (usd: number) => ({ totalUsd: usd, transcription: part, coaching: part, voice: part });

beforeEach(() => {
  state.queries = [];
  state.upserts = 0;
  state.answer = () => ({ data: null, error: null });
});

describe("GET /api/me", () => {
  it("reads the profile once and the sessions once, and keeps the same reply", async () => {
    state.answer = (q) => {
      if (q.table === "profiles") return { data: { display_name: "Sam", target_role: "Plant manager", theme: "dark" }, error: null };
      return {
        data: [
          { started_at: thisMonth(0), mode: "drill", cost: cost(0.02) },
          { started_at: thisMonth(0), mode: "live", cost: cost(0.5) },
          { started_at: "2020-01-01T12:00:00Z", mode: "question", cost: cost(9) },
        ],
        error: null,
      };
    };
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(
      ["bestStreak", "coachConnected", "defaultRole", "email", "initials", "monthCostSessions", "monthCostUsd", "monthPractice", "monthSessions", "name", "streak", "theme"].sort(),
    );
    expect(body).toMatchObject({ defaultRole: "Plant manager", theme: "dark", monthSessions: 2, monthPractice: 1, monthCostSessions: 2 });
    expect(body.monthCostUsd).toBeCloseTo(0.52);
    expect(state.upserts).toBe(1);
    expect(state.queries.filter((q) => q.table === "profiles")).toHaveLength(1);
    const sessions = state.queries.filter((q) => q.table === "sessions");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.columns).toBe("started_at, mode, cost");
    expect(sessions[0]!.filters).toContain("eq:user_id");
  });

  it("falls back to older profile columns only when one is missing", async () => {
    state.answer = (q) => {
      if (q.table === "profiles" && q.columns.includes("theme")) return { data: null, error: { code: "42703", message: "column profiles.theme does not exist" } };
      if (q.table === "profiles") return { data: { display_name: "Sam", target_role: null }, error: null };
      return { data: [], error: null };
    };
    const body = await (await GET()).json();
    expect(body.theme).toBeUndefined();
    expect(state.queries.filter((q) => q.table === "profiles")).toHaveLength(2);
  });

  it("doesn't retry the profile on other errors", async () => {
    state.answer = (q) => (q.table === "profiles" ? { data: null, error: { code: "57014", message: "timeout" } } : { data: [], error: null });
    const body = await (await GET()).json();
    expect(body.name).toBe("You");
    expect(state.queries.filter((q) => q.table === "profiles")).toHaveLength(1);
  });

  it("reads the month's costs on their own when 400 recent sessions don't cover the month", async () => {
    const rows = Array.from({ length: 400 }, () => ({ started_at: now.toISOString(), mode: "drill", cost: cost(0.01) }));
    state.answer = (q) => {
      if (q.table === "profiles") return { data: { display_name: "Sam" }, error: null };
      if (q.columns === "cost") return { data: Array.from({ length: 450 }, () => ({ cost: cost(0.01) })), error: null };
      return { data: rows, error: null };
    };
    const body = await (await GET()).json();
    expect(body.monthCostSessions).toBe(450);
    const sessions = state.queries.filter((q) => q.table === "sessions");
    expect(sessions.map((q) => q.columns)).toEqual(["started_at, mode, cost", "cost"]);
    expect(sessions[1]!.filters).toEqual(expect.arrayContaining(["eq:user_id", "gte:started_at"]));
  });

  it("still answers when the cost column can't be read", async () => {
    state.answer = (q) => {
      if (q.table === "profiles") return { data: { display_name: "Sam" }, error: null };
      if (q.columns.includes("cost")) return { data: null, error: { code: "42703", message: "column sessions.cost does not exist" } };
      return { data: [{ started_at: now.toISOString(), mode: "drill" }], error: null };
    };
    const body = await (await GET()).json();
    expect(body).toMatchObject({ monthSessions: 1, monthCostUsd: null, monthCostSessions: 0 });
  });

  it("still turns away a signed-out request", async () => {
    vi.mocked(requireUser).mockResolvedValueOnce({ user: null, supabase: null, reason: "unauthorized" } as never);
    expect((await GET()).status).toBe(401);
    expect(state.queries).toEqual([]);
  });

  it("uses the signed-in user's client (RLS), never the service role", () => {
    const source = readFileSync(path.join(process.cwd(), "app/api/me/route.ts"), "utf8");
    expect(source).toContain("requireUser");
    expect(source).not.toMatch(/createAdminSupabase|SERVICE_ROLE/);
  });
});

describe("client bundles", () => {
  it("sign-in and the app shell load the Supabase library only when used", () => {
    for (const file of ["components/login-screen.tsx", "components/shell.tsx"]) {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      expect(source, file).not.toMatch(/^import .*@\/lib\/supabase\/browser/m);
      expect(source, file).toContain('import("@/lib/supabase/browser")');
    }
  });
});

describe("cached account on the phone", () => {
  it("reads a saved account and ignores a broken one", async () => {
    const { parseCachedAccount } = await import("@/lib/offline/store");
    expect(parseCachedAccount(JSON.stringify({ name: "Sam", streak: 3 }))).toMatchObject({ name: "Sam", streak: 3 });
    expect(parseCachedAccount("{broken")).toBeNull();
    expect(parseCachedAccount("null")).toBeNull();
    expect(parseCachedAccount(null)).toBeNull();
  });
});
