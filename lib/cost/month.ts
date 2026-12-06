import type { SessionCost } from "@/lib/types";

/** Sum this month's stored session estimates. Sessions without one (older ones) are skipped. */
export function monthCostTotal(costs: Array<SessionCost | null | undefined>): { totalUsd: number; sessions: number } {
  let total = 0;
  let sessions = 0;
  for (const cost of costs) {
    if (!cost || !Number.isFinite(cost.totalUsd) || cost.totalUsd < 0) continue;
    total += cost.totalUsd;
    sessions += 1;
  }
  return { totalUsd: Math.round(total * 1_000_000) / 1_000_000, sessions };
}
