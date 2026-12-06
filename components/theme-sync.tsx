"use client";

import { useEffect } from "react";
import { readLocalTheme } from "@/lib/theme-client";

/**
 * A page saved for offline use keeps the theme it was saved with. Once the app is running,
 * put back the theme chosen on this phone. Normal loads already match, so nothing changes.
 */
export function ThemeSync() {
  useEffect(() => {
    let saved = false;
    try {
      saved = Boolean(localStorage.getItem("rehearse-theme"));
    } catch {
      saved = false;
    }
    const theme = readLocalTheme();
    if (saved && document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
  }, []);
  return null;
}
