import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => null }));

const { coachDayStart, consumeCoachUse, releaseCoachUse } = await import("@/lib/usage/enforce");
const { COACH_LIMITS, DAILY_SESSIONS } = await import("@/lib/usage/limits");

const KEY = "6f9d1c8e-3b2a-4c1d-9e8f-0a1b2c3d4e5f";

/** Fake coach_usage: counts by filter, remembers the "since" the daily count used. */
function fakeUser(opts: { sessionCount?: number; dayCount?: number; firstAt?: string | null; insertError?: { code: string } }) {
  const seen = { since: [] as string[], inserted: [] as unknown[] };
  const from = () => {
    const filters: Record<string, unknown> = {};
    let head = false;
    let inserting: unknown = null;
    const builder = {
      select: (_cols: string, options?: { head?: boolean }) => {
        head = Boolean(options?.head);
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      gte: (column: string, value: string) => {
        filters[column] = value;
        seen.since.push(value);
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      insert: (row: unknown) => {
        inserting = row;
        return builder;
      },
      single: async () => {
        seen.inserted.push(inserting);
        return opts.insertError ? { data: null, error: opts.insertError } : { data: { id: 42 }, error: null };
      },
      then: (resolve: (value: unknown) => void) => {
        if (head) {
          const count = "created_at" in filters ? (opts.dayCount ?? 0) : (opts.sessionCount ?? 0);
          return resolve({ count, error: null });
        }
        return resolve({ data: opts.firstAt ? [{ created_at: opts.firstAt }] : [], error: null });
      },
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, seen };
}

function fakeAdmin() {
  const deleted: Array<Record<string, unknown>> = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = { table };
    const builder = {
      delete: () => builder,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      then: (resolve: (value: unknown) => void) => {
        deleted.push(filters);
        return resolve({ error: null });
      },
    };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient, deleted };
}

describe("daily cap", () => {
  it("allows 30 coach sessions a day", () => {
    expect(DAILY_SESSIONS).toBe(30);
    expect(COACH_LIMITS.voice_token.day).toBe(30);
    expect(COACH_LIMITS.debrief.day).toBe(30);
    expect(COACH_LIMITS.turn.day).toBeGreaterThanOrEqual(30 * COACH_LIMITS.debrief.session);
  });

  it("starts the day at midnight in New York, not UTC", () => {
    // 9 PM EST Nov 20 is already Nov 21 in UTC; the day still began at Nov 20 05:00 UTC.
    expect(coachDayStart(new Date("2026-11-21T02:00:00Z")).toISOString()).toBe("2026-11-20T05:00:00.000Z");
    // Summer: midnight EDT is 04:00 UTC.
    expect(coachDayStart(new Date("2026-07-04T03:30:00Z")).toISOString()).toBe("2026-07-03T04:00:00.000Z");
  });

  it("handles the days the clocks change", () => {
    expect(coachDayStart(new Date("2026-03-08T12:00:00Z")).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(coachDayStart(new Date("2026-03-09T03:59:00Z")).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(coachDayStart(new Date("2026-03-09T04:00:00Z")).toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(coachDayStart(new Date("2026-11-01T12:00:00Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(coachDayStart(new Date("2026-11-02T04:59:00Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });

  it("counts the daily cap from New York midnight and reserves a row", async () => {
    const user = fakeUser({ dayCount: 3 });
    const gate = await consumeCoachUse(user.client, { kind: "debrief", practiceId: KEY, lengthMinutes: 20 }, new Date("2026-11-21T02:00:00Z"));
    expect(gate).toEqual({ ok: true, usageId: 42 });
    expect(user.seen.since).toEqual(["2026-11-20T05:00:00.000Z"]);
    expect(user.seen.inserted).toEqual([{ session_key: KEY, kind: "debrief" }]);
  });

  it("refuses the 31st session of the day and says it's the daily limit", async () => {
    const user = fakeUser({ dayCount: 30 });
    const gate = await consumeCoachUse(user.client, { kind: "voice_token", practiceId: KEY, lengthMinutes: 20 });
    expect(gate).toMatchObject({ ok: false, status: 429, limit: "daily" });
    expect(user.seen.inserted).toEqual([]);
  });

  it("lets a Live review through more than 12 minutes after the voice line opened", async () => {
    const now = new Date("2026-11-23T05:00:00Z");
    const user = fakeUser({ dayCount: 1, firstAt: "2026-11-23T04:20:00Z" });
    const gate = await consumeCoachUse(user.client, { kind: "debrief", practiceId: KEY, lengthMinutes: 10 }, now);
    expect(gate).toEqual({ ok: true, usageId: 42 });
    // A live turn that late is still refused.
    const turn = await consumeCoachUse(fakeUser({ firstAt: "2026-11-23T04:20:00Z" }).client, { kind: "turn", practiceId: KEY, lengthMinutes: 10 }, now);
    expect(turn).toMatchObject({ ok: false, limit: "elapsed" });
  });

  it("says when it's the per-session limit instead", async () => {
    const gate = await consumeCoachUse(fakeUser({ sessionCount: 2 }).client, { kind: "debrief", practiceId: KEY, lengthMinutes: 20 });
    expect(gate).toMatchObject({ ok: false, limit: "session" });
  });

  it("is unavailable when the reservation can't be written", async () => {
    const gate = await consumeCoachUse(fakeUser({ insertError: { code: "42501" } }).client, { kind: "turn", practiceId: KEY, lengthMinutes: 20 });
    expect(gate).toMatchObject({ ok: false, status: 503 });
  });
});

describe("failed calls don't count", () => {
  it("removes exactly the reserved row for this user", async () => {
    const admin = fakeAdmin();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await releaseCoachUse({ ok: true, usageId: 42 }, "user-1", admin.client);
    expect(admin.deleted).toEqual([{ table: "coach_usage", id: 42, user_id: "user-1" }]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does nothing for a refused gate, a missing row id, or no service key", async () => {
    const admin = fakeAdmin();
    await releaseCoachUse({ ok: false, status: 429, message: "x" }, "user-1", admin.client);
    await releaseCoachUse({ ok: true, usageId: null }, "user-1", admin.client);
    await releaseCoachUse({ ok: true, usageId: 42 }, "user-1", null);
    expect(admin.deleted).toEqual([]);
  });
});
