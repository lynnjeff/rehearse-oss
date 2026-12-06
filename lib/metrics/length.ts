export const TARGET_MS = 120_000;
export const GREEN_UNTIL_MS = 90_000;

export type LengthBand = "green" | "amber" | "red";
export type LengthLabel = "ON TIME" | "LONG";

export function lengthBand(durationMs: number): LengthBand {
  const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  if (ms <= GREEN_UNTIL_MS) return "green";
  if (ms <= TARGET_MS) return "amber";
  return "red";
}

export function lengthVerdict(durationMs: number): {
  band: LengthBand;
  label: LengthLabel;
  overTarget: boolean;
} {
  const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const overTarget = ms > TARGET_MS;
  return {
    band: lengthBand(ms),
    label: overTarget ? "LONG" : "ON TIME",
    overTarget,
  };
}

export function formatClock(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.round(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function formatRemaining(ms: number): string {
  return formatClock(ms);
}

export function ringProgress(durationMs: number): number {
  const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  return Math.min(1, ms / TARGET_MS);
}
