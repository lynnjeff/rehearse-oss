import type { AttitudeId } from "@/lib/types";

export const ATTITUDES: Array<{ id: AttitudeId; title: string; detail: string }> = [
  {
    id: "friendly",
    title: "Friendly",
    detail: "Warm and encouraging, still asks follow-ups.",
  },
  {
    id: "neutral",
    title: "Neutral / Professional",
    detail: "Even and formal, like a standard panel.",
  },
  {
    id: "skeptical",
    title: "Skeptical",
    detail: "Digs into the details and asks you to prove it.",
  },
  {
    id: "tough",
    title: "Tough / High-pressure",
    detail: "Interrupts, pushes back, and keeps the heat on.",
  },
  {
    id: "rushed",
    title: "Rushed exec",
    detail: "Short on time — wants the answer brief.",
  },
];

export function attitudeTitle(id: AttitudeId): string {
  return ATTITUDES.find((item) => item.id === id)?.title ?? "Neutral / Professional";
}

export { PRACTICE_QUESTIONS, QUESTION_CATEGORIES, type PracticeQuestion, type QuestionCategory } from "@/lib/interview/questions";
import { PRACTICE_QUESTIONS, type PracticeQuestion } from "@/lib/interview/questions";

/** Ids from before the big question pool, so old links still open the same question. */
const LEGACY_IDS: Record<string, string> = {
  feedback: "lead-02",
  target: "lead-03",
  process: "lead-04",
  pushback: "conf-01",
  disagreement: "conf-02",
  "quality-speed": "conf-03",
  callout: "prio-01",
  "new-tech": "coach-01",
  handoff: "own-01",
  safety: "safe-01",
  layout: "chg-01",
  habit: "chg-02",
};

const BY_ID = new Map(PRACTICE_QUESTIONS.map((question) => [question.id, question]));

export function questionById(id: string): PracticeQuestion | undefined {
  return BY_ID.get(id) ?? BY_ID.get(LEGACY_IDS[id] ?? "");
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

const BY_TEXT = new Map(PRACTICE_QUESTIONS.map((question) => [normalizeText(question.text), question]));

/** The pool question a saved answer was for, matched by its wording. */
export function questionByText(text: string): PracticeQuestion | undefined {
  return BY_TEXT.get(normalizeText(text));
}
