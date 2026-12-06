import { nyDayKey, nyStartOfDay, shiftDayKey, zonedTimeToUtc } from "@/lib/time/ny";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function splitRole(role: string): { title: string; subtitle: string } {
  const parts = role.split("—").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { title: parts[0], subtitle: parts.slice(1).join(" — ") };
  }
  return { title: role.trim() || "Target role", subtitle: "Edit this to match the interview" };
}

/** New York calendar day, "YYYY-MM-DD". Days in Rehearse are counted in New York time. */
export function dayKey(date: Date): string {
  return nyDayKey(date);
}

/** Midnight in New York at the start of this instant's day. */
export function startOfDay(date: Date): Date {
  return nyStartOfDay(date);
}

/** The same New York wall-clock day moved by whole days (stays on midnight across clock changes). */
export function addDays(date: Date, days: number): Date {
  const [year, month, day] = shiftDayKey(nyDayKey(date), days).split("-").map(Number);
  return zonedTimeToUtc(year, month, day);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
