"use client";

import { parseTheme, themeCookie, type Theme } from "@/lib/theme";

const LOCAL_KEY = "rehearse-theme";
/** Set while a change hasn't reached the account yet (offline), so the server copy doesn't undo it. */
const PENDING_KEY = "rehearse-theme-pending";

export function readLocalTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(LOCAL_KEY));
  } catch {
    return "system";
  }
}

/** Show the theme now and remember it on this phone (cookie for first paint, plus local storage). */
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.cookie = themeCookie(theme, location.protocol === "https:");
  try {
    localStorage.setItem(LOCAL_KEY, theme);
  } catch {
    // Private mode: the cookie still works.
  }
}

async function sendToAccount(theme: Theme): Promise<boolean> {
  try {
    const response = await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** He picked a theme: show it, keep it here, and save it to his account when possible. */
export async function chooseTheme(theme: Theme): Promise<void> {
  applyTheme(theme);
  try {
    localStorage.setItem(PENDING_KEY, "1");
  } catch {
    // Ignore.
  }
  if (await sendToAccount(theme)) {
    try {
      localStorage.removeItem(PENDING_KEY);
    } catch {
      // Ignore.
    }
  }
}

/**
 * The account's theme arrived from the server. Use it, unless a change made on this phone
 * hasn't been saved yet, in which case send that change instead.
 */
export async function syncThemeFromAccount(accountTheme: unknown): Promise<void> {
  let pending = false;
  try {
    pending = localStorage.getItem(PENDING_KEY) === "1";
  } catch {
    pending = false;
  }
  if (pending) {
    await chooseTheme(readLocalTheme());
    return;
  }
  if (accountTheme == null) return;
  const theme = parseTheme(accountTheme);
  if (theme !== readLocalTheme() || document.documentElement.dataset.theme !== theme) applyTheme(theme);
}
