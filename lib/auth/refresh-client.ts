"use client";

let inFlight: Promise<boolean> | null = null;

/**
 * Ask the server to refresh the sign-in once. Calls made while one is running share it, so the
 * app never sends two refreshes at the same time (two at once is what signed him out).
 */
export function refreshSessionOnce(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!inFlight) {
    inFlight = fetchImpl("/api/auth/refresh", { method: "POST", cache: "no-store", credentials: "same-origin" })
      .then(
        (response) => response.ok,
        () => false,
      )
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}
