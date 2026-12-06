import { describe, expect, it } from "vitest";
import { averageDuration, bestStreak, inThisMonth, sessionsThisMonth, streakDays } from "@/lib/progress/trends";

/** Noon in New York on that day. */
const ny = (day: string) => new Date(`${day}T12:00:00-05:00`);

describe("streak", () => {
  const today = ny("2026-11-20");

  it("counts today backward through consecutive days", () => {
    const dates = [ny("2026-11-20"), ny("2026-11-19"), ny("2026-11-18")];
    expect(streakDays(dates, today)).toBe(3);
  });

  it("still counts if today is empty and yesterday is not", () => {
    expect(streakDays([ny("2026-11-19"), ny("2026-11-18")], today)).toBe(2);
  });

  it("stops at a gap and is zero with no recent day", () => {
    expect(streakDays([ny("2026-11-20"), ny("2026-11-18")], today)).toBe(1);
    expect(streakDays([ny("2026-11-01")], today)).toBe(0);
    expect(bestStreak([ny("2026-11-01"), ny("2026-11-02"), ny("2026-11-04")])).toBe(2);
  });

  it("counts this month and averages answer length", () => {
    expect(sessionsThisMonth([ny("2026-11-02"), ny("2026-10-30"), ny("2026-11-20")], today)).toBe(2);
    expect(averageDuration([{ durationMs: 60_000 }, { durationMs: 120_000 }])).toBe(90_000);
    expect(averageDuration([])).toBe(0);
  });
});

describe("New York day boundaries", () => {
  it("puts 11:30 PM in New York on that day, not the next UTC day", () => {
    // 11:30 PM EST on Nov 19 is 04:30 UTC on Nov 20.
    const late = new Date("2026-11-20T04:30:00Z");
    const today = new Date("2026-11-20T15:00:00Z");
    expect(streakDays([late, ny("2026-11-18")], today)).toBe(2);
    expect(streakDays([new Date("2026-11-20T04:30:00Z")], new Date("2026-11-21T15:00:00Z"))).toBe(0);
  });

  it("keeps counting across the March and November clock changes", () => {
    // 11:30 PM each night, using that night's real New York offset.
    const real = [new Date("2026-03-07T23:30:00-05:00"), new Date("2026-03-08T23:30:00-04:00"), new Date("2026-03-09T23:30:00-04:00")];
    expect(bestStreak(real)).toBe(3);
    expect(streakDays(real, new Date("2026-03-10T12:00:00-04:00"))).toBe(3);
    const nov = [new Date("2026-10-31T23:59:00-04:00"), new Date("2026-11-01T00:30:00-04:00"), new Date("2026-11-01T23:30:00-05:00"), new Date("2026-11-02T08:00:00-05:00")];
    expect(bestStreak(nov)).toBe(3);
  });

  it("counts the month in New York time", () => {
    const today = new Date("2026-11-15T12:00:00-05:00");
    // 8 PM EDT Oct 31 is already Nov 1 in UTC, but still October in New York.
    expect(inThisMonth(new Date("2026-11-01T00:30:00Z"), today)).toBe(false);
    expect(inThisMonth(new Date("2026-11-01T04:30:00Z"), today)).toBe(true);
    expect(sessionsThisMonth([new Date("2026-11-01T00:30:00Z"), new Date("2026-12-01T03:00:00Z")], today)).toBe(1);
  });
});
