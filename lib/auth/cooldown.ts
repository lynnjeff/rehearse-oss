export const CODE_COOLDOWN_MS = 60_000;

/** True when the last request is old enough that another code can be sent. */
export function isPastCooldown(lastRequestAt: number | null, now: number, cooldownMs = CODE_COOLDOWN_MS): boolean {
  if (lastRequestAt == null) return true;
  return now - lastRequestAt >= cooldownMs;
}
