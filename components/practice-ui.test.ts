import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }) }));
vi.mock("@/components/shell", () => ({
  Shell: ({ children }: { children: ReactNode }) => children,
  PrimaryButton: ({ children }: { children: ReactNode }) => createElement("button", null, children),
}));

const { PracticeScreen } = await import("@/components/practice-screen");
const { replayRotation } = await import("@/lib/practice/rotation");
const { questionById } = await import("@/lib/interview/content");

describe("Practice screen", () => {
  const html = renderToStaticMarkup(createElement(PracticeScreen, { account: null, example: true }));

  it("shows exactly three questions", () => {
    expect(html.match(/aria-pressed=/g)).toHaveLength(3);
    for (const id of replayRotation([]).slots) expect(html).toContain(questionById(id)!.text.replace(/'/g, "&#x27;"));
  });

  it("has no way to swap questions without answering", () => {
    expect(html).not.toMatch(/reroll|shuffle|skip|new questions|refresh|another/i);
    // Only the three questions and the start button are buttons; no category tabs.
    expect(html.match(/<button/g)).toHaveLength(4);
  });

  it("explains how questions change", () => {
    expect(html).toContain("Answer one and it");
  });
});

describe("history list", () => {
  it("renders saved sessions with ET times and links to their debriefs", async () => {
    const { SessionHistory } = await import("@/components/progress-screen");
    const html = renderToStaticMarkup(
      createElement(SessionHistory, {
        sessions: [
          { id: "s1", mode: "live", targetRole: "Production supervisor", lengthMinutes: 20, attitude: "neutral", startedAt: "2026-11-22T02:30:00Z", endedAt: null, overallScore: 77, debrief: null, answers: [], cost: { totalUsd: 1.2 } as never },
          { id: "local-1", mode: "drill", targetRole: "Production supervisor", lengthMinutes: 10, attitude: "neutral", startedAt: "2026-11-22T03:30:00Z", endedAt: null, overallScore: null, debrief: null, answers: [], pendingSync: true },
        ],
      }),
    );
    expect(html).toContain('id="history"');
    expect(html).toContain("/debrief/s1");
    expect(html).toContain("Sat, Nov 21, 9:30 PM ET");
    expect(html).toContain("Live interview");
    expect(html).toContain("$1.20 est.");
    expect(html).not.toContain("local-1");
  });

  it("says where sessions will appear when there are none", async () => {
    const { SessionHistory } = await import("@/components/progress-screen");
    expect(renderToStaticMarkup(createElement(SessionHistory, { sessions: [] }))).toContain("Your saved sessions show up here.");
  });
});
