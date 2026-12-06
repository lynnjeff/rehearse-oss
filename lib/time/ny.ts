/**
 * Calendar days for Rehearse are counted in America/New_York, on the
 * phone and on the server alike, so a late-evening session never lands on "tomorrow".
 */
export const APP_TIME_ZONE = "America/New_York";

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

export function zonedParts(date: Date): Parts {
  const out: Record<string, number> = {};
  for (const part of partsFormat.formatToParts(date)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

/** Minutes New York is ahead of UTC at this instant (-300 in winter, -240 in summer). */
export function zoneOffsetMinutes(date: Date): number {
  const p = zonedParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** The instant a New York wall-clock time happens. */
export function zonedTimeToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Two passes settle the offset even on the day the clocks change.
  let instant = guess - zoneOffsetMinutes(new Date(guess)) * 60_000;
  instant = guess - zoneOffsetMinutes(new Date(instant)) * 60_000;
  return new Date(instant);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** "YYYY-MM-DD" for the New York calendar day this instant falls on. */
export function nyDayKey(date: Date): string {
  const p = zonedParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** "YYYY-MM" for the New York month this instant falls on. */
export function nyMonthKey(date: Date): string {
  const p = zonedParts(date);
  return `${p.year}-${pad(p.month)}`;
}

/** Midnight in New York at the start of this instant's day. */
export function nyStartOfDay(date: Date): Date {
  const p = zonedParts(date);
  return zonedTimeToUtc(p.year, p.month, p.day);
}

/** Midnight in New York on the 1st of this instant's month. */
export function nyStartOfMonth(date: Date): Date {
  const p = zonedParts(date);
  return zonedTimeToUtc(p.year, p.month, 1);
}

/** Move a "YYYY-MM-DD" key by whole calendar days (no clock-change surprises). */
export function shiftDayKey(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/** Whole calendar days from key a to key b. */
export function dayKeyGap(a: string, b: string): number {
  const toUtc = (key: string) => {
    const [year, month, day] = key.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}
