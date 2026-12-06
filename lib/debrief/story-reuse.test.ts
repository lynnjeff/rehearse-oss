import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AnswerDraft, Debrief } from "@/lib/types";

vi.mock("server-only", () => ({}));
vi.mock("@/components/shell", () => ({ Shell: ({ children }: { children: ReactNode }) => children }));

const { DebriefScreen } = await import("@/components/debrief-screen");
const { cleanStoryReuse, mergeModelDebrief, STORY_REUSE_MAX } = await import("@/lib/debrief/merge");
const { NO_STORY_REUSE, STORY_BANK_TIP, storyReuseLine, storyReuseNote } = await import("@/lib/debrief/story-reuse");
const { debriefInstructions, followUpInstructions, interviewerInstructions, STORY_REUSE_LIVE_LINES } = await import("@/lib/interview/prompts");

function answer(position: number, transcript = "I stopped line 3 and walked the crew through the torque check."): AnswerDraft {
  return {
    position,
    question: `Question ${position}`,
    transcript,
    durationMs: 90_000,
    wordCount: transcript ? transcript.split(" ").length : 0,
    wpm: 130,
    fillerCount: 0,
    fillerBreakdown: {},
    longPauses: 0,
    pauseMs: [],
    volumeSteadiness: 0.8,
    pitchSteadiness: 0.8,
  };
}

const SIX = [1, 2, 3, 4, 5, 6].map((position) => answer(position));
const COACH = { overallScore: 70, summary: "Solid.", answers: [], topFixes: ["One.", "Two.", "Three."] };

function screen(debrief: Debrief) {
  return renderToStaticMarkup(createElement(DebriefScreen, { debrief, role: "Production Manager", lengthMinutes: 20, attitude: "neutral" }));
}

describe("live interviewer prompt", () => {
  const text = interviewerInstructions({ role: "Production Manager", lengthMinutes: 20, attitude: "tough" });

  it("keeps a running list of stories and asks once for a different example", () => {
    for (const line of STORY_REUSE_LIVE_LINES) expect(text).toContain(line);
    expect(text).toMatch(/running list of the stories/);
    expect(text).toContain("You mentioned the [short label] situation already. Can you give me a different example?");
    expect(text).toMatch(/only once per repeat/);
    expect(text).toMatch(/move on to the next question/);
    expect(text).toMatch(/Never read the list out/);
    expect(text).toMatch(/follow-up about the story he is telling is not a repeat/);
  });

  it("drops the old one-line rule and keeps the rest of the brief", () => {
    expect(text).not.toContain("If he retells a story he already used, ask for a different example.");
    expect(text).toContain("Do not coach him during the interview.");
    expect(text.trim().endsWith("Start now with the first question. No long greeting.")).toBe(true);
    expect(followUpInstructions({ role: "Production Manager", attitude: "neutral" }, false)).toContain(STORY_REUSE_LIVE_LINES[0]);
  });
});

describe("review prompt", () => {
  it("asks for repeated stories with question numbers in the same JSON", () => {
    const text = debriefInstructions();
    expect(text).toMatch(/storyReuse/);
    expect(text).toMatch(/more than one different question/);
    expect(text).toMatch(/follow-up that keeps telling the same story is not reuse/);
    expect(text).toContain('"storyReuse":[{"story":"Line 3 shutdown","questions":[2,5]}]');
    expect(text).toContain("topFixes must be exactly 3");
  });
});

describe("cleanStoryReuse", () => {
  it("is undefined when the coach sent no list", () => {
    expect(cleanStoryReuse(undefined, SIX)).toBeUndefined();
    expect(cleanStoryReuse("Line 3 twice", SIX)).toBeUndefined();
  });

  it("keeps real repeats only", () => {
    const answers = [...SIX.slice(0, 5), answer(6, "")];
    const list = cleanStoryReuse(
      [
        { story: "  Line 3\n shutdown ", questions: [5, 2, 2, "4"] },
        { story: "Only once", questions: [3] },
        { story: "", questions: [1, 2] },
        { story: "Silent answer", questions: [1, 6] },
        { story: "Made-up question", questions: [2, 99] },
        { story: "No list" },
        null,
        "text",
      ],
      answers,
    );
    expect(list).toEqual([{ story: "Line 3 shutdown", questions: [2, 4, 5] }]);
  });

  it("caps the list and the label length", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ story: `${"x".repeat(200)}${index}`, questions: [1, 2] }));
    const list = cleanStoryReuse(many, SIX)!;
    expect(list).toHaveLength(STORY_REUSE_MAX);
    expect(list[0]!.story.length).toBeLessThanOrEqual(80);
    expect(cleanStoryReuse([], SIX)).toEqual([]);
  });
});

describe("mergeModelDebrief story reuse", () => {
  it("keeps the list on session reviews", () => {
    const merged = mergeModelDebrief(JSON.stringify({ ...COACH, storyReuse: [{ story: "New hire training", questions: [1, 3, 6] }] }), SIX, "session");
    expect(merged?.storyReuse).toEqual([{ story: "New hire training", questions: [1, 3, 6] }]);
  });

  it("leaves it out for older replies and single-answer drills", () => {
    expect(mergeModelDebrief(JSON.stringify(COACH), SIX, "session")).not.toHaveProperty("storyReuse");
    const single = mergeModelDebrief(JSON.stringify({ ...COACH, storyReuse: [{ story: "X", questions: [1, 1] }] }), [answer(1)], "single");
    expect(single).not.toHaveProperty("storyReuse");
  });
});

describe("story reuse wording", () => {
  it("reads in plain words", () => {
    expect(storyReuseLine({ story: "Line 3 shutdown", questions: [2, 5] })).toBe('"Line 3 shutdown" came up for Q2 and Q5.');
    expect(storyReuseLine({ story: "Overtime fight", questions: [1, 3, 4] })).toBe('"Overtime fight" came up for Q1, Q3 and Q4.');
    expect(STORY_BANK_TIP).toMatch(/8-10 different stories/);
  });

  it("only shows on written session reviews that have the field", () => {
    const base = { kind: "session" as const, coachConnected: true };
    expect(storyReuseNote(base)).toBeNull();
    expect(storyReuseNote({ ...base, coachConnected: false, storyReuse: [] })).toBeNull();
    expect(storyReuseNote({ ...base, kind: "single", storyReuse: [] })).toBeNull();
    expect(storyReuseNote({ ...base, storyReuse: [] })).toEqual({ lines: [NO_STORY_REUSE], tip: null });
  });
});

describe("review screen", () => {
  const reviewed = mergeModelDebrief(JSON.stringify(COACH), SIX, "session")!;

  it("renders an old review with no story reuse section", () => {
    const html = screen(reviewed);
    expect(html).toContain("FOLLOW-UP HANDLING");
    expect(html).not.toContain("STORY REUSE");
  });

  it("renders repeated stories, the questions, and the tip", () => {
    const html = screen({ ...reviewed, storyReuse: [{ story: "Line 3 shutdown", questions: [2, 5] }, { story: "Overtime fight", questions: [1, 3, 4] }] });
    expect(html).toContain("STORY REUSE");
    expect(html).toContain("&quot;Line 3 shutdown&quot; came up for Q2 and Q5.");
    expect(html).toContain("&quot;Overtime fight&quot; came up for Q1, Q3 and Q4.");
    expect(html).toContain("8-10 different stories");
    expect(html.indexOf("FOLLOW-UP HANDLING")).toBeLessThan(html.indexOf("STORY REUSE"));
    expect(html.indexOf("STORY REUSE")).toBeLessThan(html.indexOf("TOP 3 FIXES"));
  });

  it("shows one short line when nothing was reused", () => {
    const html = screen({ ...reviewed, storyReuse: [] });
    expect(html).toContain("STORY REUSE");
    expect(html).toContain(NO_STORY_REUSE);
    expect(html).not.toContain("8-10 different stories");
  });

  it("escapes the coach's label", () => {
    const html = screen({ ...reviewed, storyReuse: [{ story: "<b>Line</b>", questions: [1, 2] }] });
    expect(html).not.toContain("<b>Line</b>");
  });
});
