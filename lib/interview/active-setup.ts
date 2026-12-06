import { readCachedAccount, readCachedSetup } from "@/lib/offline/store";
import { ATTITUDE_IDS, DEFAULT_ROLE, DEFAULT_SETUP, LENGTH_OPTIONS, type Setup } from "@/lib/types";

// The account's default role comes from /api/me (cached locally); bundles only carry a placeholder.
export function accountDefaultRole(): string {
  if (typeof window === "undefined") return DEFAULT_ROLE;
  const role = readCachedAccount()?.defaultRole;
  return typeof role === "string" && role.trim() ? role : DEFAULT_ROLE;
}

// The role from the last saved setup, else the account default.
export function currentRole(): string {
  if (typeof window === "undefined") return DEFAULT_ROLE;
  const saved = readCachedSetup<Partial<Setup>>();
  return typeof saved?.role === "string" && saved.role.trim() ? saved.role : accountDefaultRole();
}

/** No active setup in this tab: use the last role he saved, not the account default. */
export function fallbackSetup(): Setup {
  return { ...DEFAULT_SETUP, role: currentRole() };
}

export function readActiveSetup(): Setup {
  if (typeof window === "undefined") return DEFAULT_SETUP;
  const raw = sessionStorage.getItem("rehearse-active-setup");
  if (!raw) return fallbackSetup();
  try {
    const parsed = JSON.parse(raw) as Setup;
    if (
      typeof parsed.role === "string" &&
      LENGTH_OPTIONS.includes(parsed.lengthMinutes) &&
      ATTITUDE_IDS.includes(parsed.attitude) &&
      (parsed.mode === "live" || parsed.mode === "question")
    ) {
      return parsed;
    }
  } catch {
    // Fall through to the default role.
  }
  return fallbackSetup();
}
