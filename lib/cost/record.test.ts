import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));

const { finalizeSessionCost, readStoredCost, recordCost } = await import("@/lib/cost/record");
import type { StoredSession } from "@/lib/types";

const USER = "11111111-1111-4111-8111-111111111111";
const KEY = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";
type Row = Record<string, unknown>;

/** Just enough of the Supabase query builder for these tests. */
function fakeAdmin(tables: Record<string, Row[]>, failOn?: string) {
  const updates: Array<{ table: string; payload: Row; filters: Array<[string, unknown]> }> = [];
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let update: Row | null = null;
    const builder = {
      select: () => builder,
      order: () => builder,
      limit: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      insert: async (row: Row) => {
        if (failOn === `insert:${table}`) return { error: { code: "42P01" } };
        tables[table] = [...(tables[table] ?? []), row];
        return { error: null };
      },
      update: (payload: Row) => {
        update = payload;
        return builder;
      },
      then: (resolve: (value: unknown) => void) => {
        if (failOn === `read:${table}`) return resolve({ data: null, error: { code: "42P01" } });
        if (update) {
          if (failOn === `update:${table}`) return resolve({ data: null, error: { code: "42703" } });
          updates.push({ table, payload: update, filters });
          return resolve({ data: null, error: null });
        }
        const rows = (tables[table] ?? []).filter((row) => filters.every(([column, value]) => row[column] === value));
        return resolve({ data: rows, error: null });
      },
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, tables, updates };
}

function session(extra: Partial<StoredSession> = {}): StoredSession {
  return {
    id: "",
    mode: "drill",
    targetRole: "Target role",
    lengthMinutes: 10,
    attitude: "neutral",
    startedAt: "2026-11-20T12:00:00Z",
    endedAt: "2026-11-20T12:02:00Z",
    overallScore: null,
    debrief: null,
    answers: [],
    practiceId: KEY,
    ...extra,
  };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe("recordCost", () => {
  it("writes one row with the part and numbers only", async () => {
    const admin = fakeAdmin({});
    await recordCost(USER, KEY, { source: "stt", usd: 0.0025, basis: "duration", units: { seconds: 90 } }, admin.client);
    expect(admin.tables.coach_costs).toEqual([
      { user_id: USER, session_key: KEY, source: "stt", part: "transcription", usd: 0.0025, basis: "duration", units: { seconds: 90 } },
    ]);
  });

  it("skips quietly without a service key, a valid session key, or an entry", async () => {
    const admin = fakeAdmin({});
    await recordCost(USER, KEY, { source: "chat", usd: 1, basis: "usage", units: {} }, null);
    await recordCost(USER, "not-a-uuid", { source: "chat", usd: 1, basis: "usage", units: {} }, admin.client);
    await recordCost(USER, null, { source: "chat", usd: 1, basis: "usage", units: {} }, admin.client);
    await recordCost(USER, KEY, null, admin.client);
    expect(admin.tables.coach_costs).toBeUndefined();
  });

  it("does not throw when the table is missing", async () => {
    const admin = fakeAdmin({}, "insert:coach_costs");
    await expect(recordCost(USER, KEY, { source: "chat", usd: 1, basis: "usage", units: {} }, admin.client)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[cost] not recorded", JSON.stringify({ code: "42P01" }));
  });
});

describe("finalizeSessionCost", () => {
  const now = new Date("2026-11-20T12:10:00Z");

  it("sums a Practice answer's rows and saves the summary on the session", async () => {
    const admin = fakeAdmin({
      coach_costs: [
        { user_id: USER, session_key: KEY, source: "stt", usd: 0.0025 },
        { user_id: USER, session_key: KEY, source: "chat", usd: 0.015 },
        { user_id: "someone-else", session_key: KEY, source: "chat", usd: 9 },
      ],
    });
    const cost = await finalizeSessionCost(USER, "session-1", session(), now, admin.client);
    expect(cost?.totalUsd).toBeCloseTo(0.0175, 9);
    expect(cost?.voice.status).toBe("unused");
    expect(admin.updates).toHaveLength(1);
    expect(admin.updates[0]!.filters).toEqual([
      ["id", "session-1"],
      ["user_id", USER],
    ]);
    expect(admin.updates[0]!.payload.cost).toEqual(cost);
  });

  it("adds the live voice line once, capped by the server's clock", async () => {
    const admin = fakeAdmin({
      coach_usage: [{ user_id: USER, session_key: KEY, kind: "voice_token", created_at: "2026-11-20T12:00:00Z" }],
      coach_costs: [{ user_id: USER, session_key: KEY, source: "chat", usd: 0.04 }],
    });
    // The phone claims an hour; the server only saw 10 minutes.
    const live = session({ mode: "live", lengthMinutes: 20, voiceMs: 60 * 60_000, voiceTextInputs: 1 });
    const cost = await finalizeSessionCost(USER, "s-live", live, now, admin.client);
    const voiceRows = admin.tables.coach_costs!.filter((row) => row.source === "realtime");
    expect(voiceRows).toHaveLength(1);
    expect(voiceRows[0]!.units).toEqual({ seconds: 600, text_inputs: 1 });
    expect(cost?.voice.usd).toBeCloseTo(0.8 + 0.004, 9);
    expect(cost?.transcription.status).toBe("included");

    // A retried save doesn't bill the voice line twice.
    await finalizeSessionCost(USER, "s-live", live, now, admin.client);
    expect(admin.tables.coach_costs!.filter((row) => row.source === "realtime")).toHaveLength(1);
  });

  it("adds no voice when the line never opened", async () => {
    const admin = fakeAdmin({ coach_costs: [] });
    const cost = await finalizeSessionCost(USER, "s", session({ mode: "live", voiceMs: 60_000 }), now, admin.client);
    expect(cost?.voice).toEqual({ usd: 0, status: "unused" });
    expect(cost?.transcription.status).toBe("unused");
  });

  it("returns null without a practice id, a service key, or the migration", async () => {
    expect(await finalizeSessionCost(USER, "s", session({ practiceId: undefined }), now, fakeAdmin({}).client)).toBeNull();
    expect(await finalizeSessionCost(USER, "s", session(), now, null)).toBeNull();
    expect(await finalizeSessionCost(USER, "s", session(), now, fakeAdmin({}, "read:coach_costs").client)).toBeNull();
    expect(await finalizeSessionCost(USER, "s", session(), now, fakeAdmin({}, "update:sessions").client)).toBeNull();
  });
});

describe("readStoredCost", () => {
  it("accepts a well-formed estimate", () => {
    const cost = {
      totalUsd: 0.02,
      transcription: { usd: 0.005, status: "charged" },
      coaching: { usd: 0.015, status: "charged" },
      voice: { usd: 0, status: "unused" },
      estimate: true,
      computedAt: "2026-11-20T12:00:00Z",
    };
    expect(readStoredCost(cost)).toEqual(cost);
  });

  it("returns null for old sessions and malformed values", () => {
    expect(readStoredCost(null)).toBeNull();
    expect(readStoredCost(undefined)).toBeNull();
    expect(readStoredCost({ totalUsd: 1 })).toBeNull();
    expect(
      readStoredCost({
        totalUsd: -1,
        transcription: { usd: 0, status: "charged" },
        coaching: { usd: 0, status: "charged" },
        voice: { usd: 0, status: "charged" },
      }),
    ).toBeNull();
    expect(
      readStoredCost({
        totalUsd: 1,
        transcription: { usd: 0, status: "free" },
        coaching: { usd: 0, status: "charged" },
        voice: { usd: 0, status: "charged" },
      }),
    ).toBeNull();
  });
});
