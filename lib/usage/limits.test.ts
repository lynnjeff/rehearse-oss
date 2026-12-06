import { describe, expect, it } from "vitest";
import { COACH_LIMITS, decideUsage } from "@/lib/usage/limits";
import { isPastCooldown } from "@/lib/auth/cooldown";

describe("coach usage caps", () => {
  it("allows a normal live interview", () => {
    expect(
      decideUsage({
        kind: "voice_token",
        lengthMinutes: 20,
        sessionCount: 0,
        dayCount: 0,
        elapsedMs: null,
      }).ok,
    ).toBe(true);
  });

  it("rejects a session longer than 30 minutes", () => {
    const result = decideUsage({
      kind: "turn",
      lengthMinutes: 45,
      sessionCount: 0,
      dayCount: 0,
      elapsedMs: null,
    });
    expect(result.ok).toBe(false);
  });

  it("stops extra voice connections in one session and across the day", () => {
    expect(
      decideUsage({
        kind: "voice_token",
        lengthMinutes: 20,
        sessionCount: COACH_LIMITS.voice_token.session,
        dayCount: 1,
        elapsedMs: 60_000,
      }).ok,
    ).toBe(false);
    expect(
      decideUsage({
        kind: "debrief",
        lengthMinutes: 20,
        sessionCount: 0,
        dayCount: COACH_LIMITS.debrief.day,
        elapsedMs: 60_000,
      }).ok,
    ).toBe(false);
  });

  it("stops paid calls after the chosen length plus a short grace", () => {
    const result = decideUsage({
      kind: "turn",
      lengthMinutes: 10,
      sessionCount: 1,
      dayCount: 1,
      elapsedMs: 10 * 60_000 + COACH_LIMITS.graceMs + 1,
    });
    expect(result.ok).toBe(false);
  });
});

describe("late written reviews", () => {
  const late = { lengthMinutes: 10, sessionCount: 0, dayCount: 1, elapsedMs: 45 * 60_000 };

  it("still writes the review when a Live session saves long after its voice line opened", () => {
    expect(decideUsage({ kind: "debrief", ...late }).ok).toBe(true);
    // Right at the end of a full-length interview, too.
    expect(decideUsage({ kind: "debrief", ...late, elapsedMs: 10 * 60_000 + COACH_LIMITS.graceMs + 1 }).ok).toBe(true);
  });

  it("keeps the per-session and daily caps on reviews", () => {
    expect(decideUsage({ kind: "debrief", ...late, sessionCount: COACH_LIMITS.debrief.session })).toMatchObject({ ok: false, limit: "session" });
    expect(decideUsage({ kind: "debrief", ...late, dayCount: COACH_LIMITS.debrief.day })).toMatchObject({ ok: false, limit: "daily" });
  });

  it("keeps the clock on live voice and turns", () => {
    expect(decideUsage({ kind: "voice_token", ...late })).toMatchObject({ ok: false, limit: "elapsed" });
    expect(decideUsage({ kind: "turn", ...late })).toMatchObject({ ok: false, limit: "elapsed" });
  });
});

describe("sign-in cooldown", () => {
  const now = 1_000_000;

  it("allows a request a minute after the last one", () => {
    expect(isPastCooldown(now - 60_000, now)).toBe(true);
    expect(isPastCooldown(null, now)).toBe(true);
  });

  it("asks him to wait a minute instead of locking the rest of the hour", () => {
    expect(isPastCooldown(now - 30_000, now)).toBe(false);
    const old = [now - 50 * 60_000, now - 40 * 60_000, now - 30 * 60_000, now - 20 * 60_000, now - 10 * 60_000];
    expect(old.every((stamp) => isPastCooldown(stamp, now))).toBe(true);
  });
});
