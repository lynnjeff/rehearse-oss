import { describe, expect, it } from "vitest";
import { dayKeyGap, nyDayKey, nyMonthKey, nyStartOfDay, nyStartOfMonth, shiftDayKey, zoneOffsetMinutes, zonedTimeToUtc } from "@/lib/time/ny";
import { addDays, dayKey, startOfDay } from "@/lib/utils";

describe("New York time helpers", () => {
  it("knows the winter and summer offsets", () => {
    expect(zoneOffsetMinutes(new Date("2026-01-15T12:00:00Z"))).toBe(-300);
    expect(zoneOffsetMinutes(new Date("2026-07-15T12:00:00Z"))).toBe(-240);
  });

  it("finds New York midnight in UTC", () => {
    expect(nyStartOfDay(new Date("2026-11-20T03:00:00Z")).toISOString()).toBe("2026-11-19T05:00:00.000Z");
    expect(nyStartOfDay(new Date("2026-07-04T15:00:00Z")).toISOString()).toBe("2026-07-04T04:00:00.000Z");
    expect(startOfDay(new Date("2026-11-20T15:00:00Z")).toISOString()).toBe("2026-11-20T05:00:00.000Z");
  });

  it("handles the days the clocks change", () => {
    // Mar 8 2026 starts in EST; Nov 1 2026 starts in EDT.
    expect(zonedTimeToUtc(2026, 3, 8).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(zonedTimeToUtc(2026, 3, 9).toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(zonedTimeToUtc(2026, 11, 1).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(zonedTimeToUtc(2026, 11, 2).toISOString()).toBe("2026-11-02T05:00:00.000Z");
    expect(addDays(new Date("2026-03-08T12:00:00-05:00"), 1).toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });

  it("keys days and months by the New York calendar", () => {
    expect(nyDayKey(new Date("2026-11-20T04:59:00Z"))).toBe("2026-11-19");
    expect(dayKey(new Date("2026-11-20T05:00:00Z"))).toBe("2026-11-20");
    expect(nyMonthKey(new Date("2026-12-01T04:00:00Z"))).toBe("2026-11");
    expect(nyStartOfMonth(new Date("2026-11-20T12:00:00Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(nyStartOfMonth(new Date("2026-12-01T03:00:00Z")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });

  it("moves day keys by calendar days", () => {
    expect(shiftDayKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayKeyGap("2026-03-07", "2026-03-09")).toBe(2);
  });
});
