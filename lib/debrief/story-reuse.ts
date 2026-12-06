import type { Debrief, StoryReuse } from "@/lib/types";

export const STORY_BANK_TIP =
  "Tip: build a bank of 8-10 different stories (a safety call, a tough talk with a tech, a missed target, a fix you led) so each question gets a fresh example.";
export const NO_STORY_REUSE = "Each question got its own story. Nice.";

function questionList(questions: number[]): string {
  const labels = questions.map((position) => `Q${position}`);
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** One plain sentence per repeated story, e.g. `"Line 3 shutdown" came up for Q2 and Q5.` */
export function storyReuseLine(item: StoryReuse): string {
  return `"${item.story}" came up for ${questionList(item.questions)}.`;
}

/** What the review shows under STORY REUSE. Null hides the section (old reviews, drills, no written review). */
export function storyReuseNote(debrief: Pick<Debrief, "kind" | "coachConnected" | "storyReuse">): { lines: string[]; tip: string | null } | null {
  if (debrief.kind !== "session" || !debrief.coachConnected || !Array.isArray(debrief.storyReuse)) return null;
  if (debrief.storyReuse.length === 0) return { lines: [NO_STORY_REUSE], tip: null };
  return { lines: debrief.storyReuse.map(storyReuseLine), tip: STORY_BANK_TIP };
}
