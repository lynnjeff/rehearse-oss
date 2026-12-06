import { describe, expect, it } from "vitest";
import { formatEt, historyRows } from "@/lib/progress/history";
import type { StoredSession } from "@/lib/types";

function s(id: string, startedAt: string, extra: Partial<StoredSession> = {}): StoredSession {
  return {
    id,
    mode: "drill",
    targetRole: "Production supervisor",
    lengthMinutes: 10,
    attitude: "neutral",
    startedAt,
    endedAt: null,
    overallScore: 72,
    debrief: null,
    answers: [],
    ...extra,
  } as StoredSession;
}

describe("times in the history list", () => {
  it("shows New York time in winter and summer, labeled ET", () => {
    // 2:30 AM UTC on Nov 22 is still Nov 21 in New York.
    expect(formatEt("2026-11-22T02:30:00Z")).toBe("Sat, Nov 21, 9:30 PM ET");
    expect(formatEt("2026-07-04T16:05:00Z")).toBe("Sat, Jul 4, 12:05 PM ET");
  });

  it("handles the hour the clocks go back", () => {
    expect(formatEt("2026-11-01T05:30:00Z")).toBe("Sun, Nov 1, 1:30 AM ET");
    expect(formatEt("2026-11-01T06:30:00Z")).toBe("Sun, Nov 1, 1:30 AM ET");
    expect(formatEt("nope")).toBe("Unknown time");
  });
});

describe("history rows", () => {
  const sessions = [
    s("a1", "2026-11-20T15:00:00Z", { mode: "live", overallScore: 81, cost: { totalUsd: 1.64 } as never }),
    s("a2", "2026-11-21T15:00:00Z", { overallScore: null }),
    s("local-x", "2026-11-22T15:00:00Z", { pendingSync: true }),
    s("a3", "2026-11-19T15:00:00Z", { syncRejected: true }),
  ];

  it("lists only sessions saved to his account, newest first", () => {
    expect(historyRows(sessions).map((row) => row.id)).toEqual(["a2", "a1"]);
  });

  it("shows date, mode, role, score, and cost, and opens the saved debrief", () => {
    const [newest, older] = historyRows(sessions);
    expect(older).toEqual({
      id: "a1",
      href: "/debrief/a1",
      when: "Fri, Nov 20, 10:00 AM ET",
      mode: "Live interview",
      role: "Production supervisor",
      score: "81",
      cost: "$1.64",
    });
    expect(newest?.score).toBe("No score");
    expect(newest?.cost).toBe("—");
  });

  it("is empty with nothing saved", () => {
    expect(historyRows([])).toEqual([]);
  });
});
