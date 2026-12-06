/** Appearance setting. "system" follows the phone. */
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = "system";
/** Read by the server so <html> has the right theme on first paint. Not a secret. */
export const THEME_COOKIE = "rehearse-theme";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export const THEME_LABEL: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/** Anything unknown or missing means System. */
export function parseTheme(value: unknown): Theme {
  return isTheme(value) ? value : DEFAULT_THEME;
}

export function themeCookie(theme: Theme, secure: boolean): string {
  return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
