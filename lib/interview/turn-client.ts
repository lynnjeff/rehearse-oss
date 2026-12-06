"use client";

import { refreshSessionOnce } from "@/lib/auth/refresh-client";

export type TurnPost =
  | { kind: "response"; response: Response; refreshed: boolean }
  | { kind: "network" };

/**
 * POST one interview turn. On a 401, refresh the sign-in once and send it again.
 * No retry after a dropped connection or a 5xx: the turn may already have been written out,
 * answered and spoken (all billed), so a retry could pay twice and ask two questions.
 */
export async function postTurn(
  payload: unknown,
  deps: { fetch: typeof fetch; refresh: () => Promise<boolean> } = {
    fetch: (...args) => fetch(...args),
    refresh: () => refreshSessionOnce(),
  },
): Promise<TurnPost> {
  const send = () =>
    deps.fetch("/api/interview/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  try {
    const response = await send();
    if (response.status !== 401) return { kind: "response", response, refreshed: false };
    if (!(await deps.refresh())) return { kind: "response", response, refreshed: true };
    return { kind: "response", response: await send(), refreshed: true };
  } catch {
    return { kind: "network" };
  }
}
