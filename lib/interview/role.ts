/** Longest target role Rehearse keeps. Matches the database check in migration 0006. */
export const MAX_ROLE_LENGTH = 240;

/** Tidy a typed role: no control characters, single spaces, trimmed, length-limited. Null if empty. */
export function cleanRole(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ROLE_LENGTH)
    .trim();
  return cleaned ? cleaned : null;
}
