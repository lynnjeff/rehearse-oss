import type { CostPartName, SessionCost, SessionMode } from "@/lib/types";

/** Dollars for the screen. Tiny non-zero amounts read as "under $0.01" instead of $0.00. */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.005) return "under $0.01";
  return `$${usd.toFixed(2)}`;
}

export function costHeadline(cost: SessionCost): string {
  if (!Number.isFinite(cost.totalUsd) || cost.totalUsd <= 0) return "About $0.00 this session";
  if (cost.totalUsd < 0.005) return "Under $0.01 this session";
  return `About ${formatUsd(cost.totalUsd)} this session`;
}

export type CostRow = { name: CostPartName; label: string; note: string; amount: string };

const LABEL: Record<CostPartName, string> = { voice: "Voice", coaching: "Coaching", transcription: "Transcription" };

function noteFor(name: CostPartName, mode: SessionMode, status: SessionCost["voice"]["status"]): string {
  if (status === "included") return "Included in the live voice rate";
  if (status === "unused") {
    if (name === "voice") return mode === "drill" ? "No spoken interviewer in practice" : "Not used this session";
    return "Not used this session";
  }
  if (name === "voice") return mode === "live" ? "Live interviewer" : "Interviewer reading questions aloud";
  if (name === "coaching") {
    if (mode === "question") return "Follow-up questions and written feedback";
    return mode === "live" ? "Written debrief" : "Written feedback";
  }
  return mode === "drill" ? "Writing out your answer" : "Writing out your answers";
}

/** The three breakdown lines, in the order the debrief shows them. */
export function costRows(cost: SessionCost, mode: SessionMode): CostRow[] {
  return (["voice", "coaching", "transcription"] as const).map((name) => {
    const part = cost[name];
    return {
      name,
      label: LABEL[name],
      note: noteFor(name, mode, part.status),
      amount: part.status === "included" ? "Included" : formatUsd(part.usd),
    };
  });
}

export function monthCostHeadline(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd)) return "—";
  if (usd > 0 && usd < 0.005) return "Under $0.01";
  return `About ${formatUsd(usd)}`;
}
