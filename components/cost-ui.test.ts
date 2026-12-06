import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/shell", () => ({ Shell: ({ children }: { children: ReactNode }) => children }));

const { CostCard } = await import("@/components/cost-card");
const { DebriefScreen } = await import("@/components/debrief-screen");
const { MonthCost } = await import("@/components/progress-screen");
const { measurementDebrief } = await import("@/lib/debrief/local");
const { costHeadline, costRows, formatUsd, monthCostHeadline } = await import("@/lib/cost/format");
const { monthCostTotal } = await import("@/lib/cost/month");
import type { AnswerDraft, SessionCost } from "@/lib/types";

const liveCost: SessionCost = {
  totalUsd: 1.64,
  voice: { usd: 1.6, status: "charged" },
  coaching: { usd: 0.04, status: "charged" },
  transcription: { usd: 0, status: "included" },
  estimate: true,
  computedAt: "2026-11-20T12:00:00Z",
};
const drillCost: SessionCost = {
  totalUsd: 0.0175,
  voice: { usd: 0, status: "unused" },
  coaching: { usd: 0.015, status: "charged" },
  transcription: { usd: 0.0025, status: "charged" },
  estimate: true,
  computedAt: "2026-11-20T12:00:00Z",
};

const answer: AnswerDraft = {
  position: 1,
  question: "Tell me about a time you had to give difficult feedback.",
  transcript: "I sat down with the technician and walked through the numbers.",
  durationMs: 95_000,
  wordCount: 11,
  wpm: 130,
  fillerCount: 0,
  fillerBreakdown: {},
  longPauses: 0,
  pauseMs: [],
  volumeSteadiness: 0.8,
  pitchSteadiness: 0.8,
};

const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
const JARGON = /token|API|xAI|grok|STT|TTS|realtime/i;

describe("cost formatting", () => {
  it("reads in plain dollars", () => {
    expect(formatUsd(1.6)).toBe("$1.60");
    expect(formatUsd(0.0175)).toBe("$0.02");
    expect(formatUsd(0.001)).toBe("under $0.01");
    expect(formatUsd(0)).toBe("$0.00");
    expect(costHeadline(drillCost)).toBe("About $0.02 this session");
    expect(costHeadline({ ...drillCost, totalUsd: 0.003 })).toBe("Under $0.01 this session");
    expect(monthCostHeadline(3.4)).toBe("About $3.40");
    expect(monthCostHeadline(null)).toBe("—");
  });

  it("marks transcription as included in Live and voice as unused in Practice", () => {
    expect(costRows(liveCost, "live").find((row) => row.name === "transcription")).toMatchObject({ amount: "Included" });
    expect(costRows(drillCost, "drill").find((row) => row.name === "voice")).toMatchObject({ amount: "$0.00" });
  });

  it("adds up only sessions that have an estimate", () => {
    expect(monthCostTotal([liveCost, null, drillCost, undefined])).toEqual({ totalUsd: 1.6575, sessions: 2 });
    expect(monthCostTotal([])).toEqual({ totalUsd: 0, sessions: 0 });
  });
});

describe("CostCard", () => {
  it("shows the estimate collapsed by default", () => {
    const out = html(createElement(CostCard, { cost: drillCost, mode: "drill" }));
    expect(out).toContain("About $0.02 this session");
    expect(out).toContain("ESTIMATE");
    expect(out).toContain("Tap for a breakdown");
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("Transcription");
  });

  it("breaks down voice, coaching, and transcription when open, in plain English", () => {
    const out = html(createElement(CostCard, { cost: liveCost, mode: "live", defaultOpen: true }));
    for (const text of ["Voice", "$1.60", "Coaching", "$0.04", "Transcription", "Included", "estimate", "differ a little"]) {
      expect(out).toContain(text);
    }
    expect(out.replace(/<[^>]+>/g, " ")).not.toMatch(JARGON);
  });

  it("says so when an older session has no estimate", () => {
    expect(html(createElement(CostCard, { cost: null, mode: "question" }))).toContain("No cost estimate for this session.");
    expect(html(createElement(CostCard, { cost: undefined, mode: "drill", pending: true }))).toContain("once this session syncs");
  });
});

describe("DebriefScreen with cost", () => {
  const debrief = measurementDebrief([answer], "single");
  const props = { debrief, role: "Target role", lengthMinutes: 10, attitude: "neutral" as const };

  it("renders the cost card above Done / Practice again", () => {
    const out = html(createElement(DebriefScreen, { ...props, cost: drillCost, mode: "drill" }));
    expect(out).toContain("About $0.02 this session");
    expect(out.indexOf("About $0.02")).toBeLessThan(out.indexOf("Practice again"));
    // The score is still there and unchanged by the cost.
    expect(out).toContain(`>${debrief.overallScore}<`);
  });

  it("still renders and grades an old session with no cost", () => {
    const out = html(createElement(DebriefScreen, { ...props, cost: undefined, mode: "drill" }));
    expect(out).toContain("No cost estimate for this session.");
    expect(out).toContain(`>${debrief.overallScore}<`);
    expect(out).toContain("Practice again");
  });

  it("hides the card when no mode is given (example screens)", () => {
    expect(html(createElement(DebriefScreen, props))).not.toContain("COST");
  });
});

describe("Progress month cost", () => {
  it("shows this month's estimate", () => {
    const out = html(createElement(MonthCost, { usd: 3.4, sessions: 10 }));
    expect(out).toContain("THIS MONTH&#x27;S COST");
    expect(out).toContain("About $3.40");
    expect(out).toContain("ESTIMATE");
    expect(out).toContain("10 sessions with an estimate");
  });

  it("copes with no data", () => {
    expect(html(createElement(MonthCost, { usd: null, sessions: 0 }))).toContain("Not available yet");
    expect(html(createElement(MonthCost, { usd: 0, sessions: 0 }))).toContain("No sessions with an estimate yet this month.");
  });
});

describe("sessions not synced yet", () => {
  it("lists them with a plain tag", async () => {
    const { UnsyncedList } = await import("@/components/progress-screen");
    const html = renderToStaticMarkup(
      createElement(UnsyncedList, {
        sessions: [
          { id: "local-1", mode: "drill", targetRole: "Target role", lengthMinutes: 10, attitude: "neutral", startedAt: "2026-11-20T12:00:00Z", endedAt: null, overallScore: null, debrief: null, answers: [], pendingSync: true },
          { id: "srv-1", mode: "live", targetRole: "Target role", lengthMinutes: 20, attitude: "neutral", startedAt: "2026-11-19T12:00:00Z", endedAt: null, overallScore: null, debrief: null, answers: [] },
        ],
      }),
    );
    expect(html).toContain("ON THIS PHONE ONLY");
    expect(html).toContain("Not synced");
    expect(html).toContain("/debrief/local-1");
    expect(html).not.toContain("srv-1");
    expect(html).toContain("next time you");
  });

  it("explains sessions the server turned down", async () => {
    const { UnsyncedList } = await import("@/components/progress-screen");
    const html = renderToStaticMarkup(
      createElement(UnsyncedList, {
        sessions: [{ id: "local-2", mode: "drill", targetRole: "Target role", lengthMinutes: 10, attitude: "neutral", startedAt: "2026-11-20T12:00:00Z", endedAt: null, overallScore: null, debrief: null, answers: [], syncRejected: true }],
      }),
    );
    expect(html).toContain("Couldn");
    expect(html).toContain("stay on this phone");
  });

  it("shows nothing when everything synced", async () => {
    const { UnsyncedList } = await import("@/components/progress-screen");
    expect(renderToStaticMarkup(createElement(UnsyncedList, { sessions: [] }))).toBe("");
  });
});
