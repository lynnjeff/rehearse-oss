import { describe, expect, it } from "vitest";
import { PRACTICE_QUESTIONS, QUESTION_CATEGORIES } from "@/lib/interview/questions";
import { questionById, questionByText } from "@/lib/interview/content";
import { replayRotation, poolOrder, SLOT_COUNT, type AnsweredQuestion } from "@/lib/practice/rotation";

const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();

/** Answer the question in `slot` each time, n times, and return what was answered. */
function answerMany(n: number, pickSlot: (i: number) => number = (i) => i % SLOT_COUNT) {
  const answered: AnsweredQuestion[] = [];
  for (let i = 0; i < n; i += 1) {
    const { slots } = replayRotation(answered);
    answered.push({ questionId: slots[pickSlot(i)]!, at: at(i), key: `p-${i}` });
  }
  return answered;
}

describe("the question pool", () => {
  it("has about 15 questions in each category, about 120 in all", () => {
    expect(PRACTICE_QUESTIONS.length).toBeGreaterThanOrEqual(120);
    for (const category of QUESTION_CATEGORIES) {
      expect(PRACTICE_QUESTIONS.filter((question) => question.category === category).length).toBeGreaterThanOrEqual(15);
    }
  });

  it("asks why he wants the position, under Leadership", () => {
    const question = PRACTICE_QUESTIONS.find((item) => item.text === "Why do you want this position?");
    expect(question?.category).toBe("Leadership");
  });

  it("has unique, stable ids and wording", () => {
    const ids = PRACTICE_QUESTIONS.map((question) => question.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(PRACTICE_QUESTIONS.map((question) => question.text.toLowerCase())).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^(lead|conf|fail|own|prio|safe|coach|chg)-\d{2}$/);
    expect(questionById("lead-01")?.text).toBe("Why do you want this position?");
  });

  it("still opens old question links and matches old saved answers", () => {
    expect(questionById("feedback")?.text).toBe("Tell me about a time you had to give a technician difficult feedback.");
    expect(questionByText("  tell me about a time you had to give a  technician difficult feedback. ")?.id).toBe("lead-02");
  });

  it("never names an employer", () => {
    expect(JSON.stringify(PRACTICE_QUESTIONS)).not.toMatch(/tesla/i);
  });
});

describe("which three questions show", () => {
  it("starts the same way on every device", () => {
    const first = replayRotation([]);
    expect(first.slots).toHaveLength(3);
    expect(new Set(first.slots).size).toBe(3);
    expect(replayRotation([]).slots).toEqual(first.slots);
    expect(poolOrder(["a", "b", "c", "d"])).toEqual(poolOrder(["d", "c", "b", "a"]));
  });

  it("replaces only the slot he answered", () => {
    const before = replayRotation([]).slots;
    const after = replayRotation([{ questionId: before[1]!, at: at(0) }]).slots;
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[1]).not.toBe(before[1]);
    expect(before).not.toContain(after[1]);
  });

  it("doesn't change anything until he answers (no reroll)", () => {
    const answered = answerMany(5);
    expect(replayRotation(answered).slots).toEqual(replayRotation([...answered]).slots);
  });

  it("counts the same practice once, even if it syncs twice", () => {
    const first = replayRotation([]).slots;
    const once = replayRotation([{ questionId: first[0]!, at: at(0), key: "p1" }]);
    const twice = replayRotation([
      { questionId: first[0]!, at: at(0), key: "p1" },
      { questionId: first[0]!, at: at(0), key: "p1" },
    ]);
    expect(twice.slots).toEqual(once.slots);
  });

  it("works through the whole pool before repeating", () => {
    const answered = answerMany(PRACTICE_QUESTIONS.length);
    expect(new Set(answered.map((item) => item.questionId)).size).toBe(PRACTICE_QUESTIONS.length);
  });

  it("keeps the other two on screen if he always picks the same slot", () => {
    const start = replayRotation([]).slots;
    const answered = answerMany(PRACTICE_QUESTIONS.length - 2, () => 0);
    const ids = answered.map((item) => item.questionId);
    // Every other question comes up once before anything repeats.
    expect(new Set(ids).size).toBe(ids.length);
    const now = replayRotation(answered).slots;
    expect(now[1]).toBe(start[1]);
    expect(now[2]).toBe(start[2]);
  });

  it("starts a new round after the pool, without repeating a question too soon", () => {
    const answered = answerMany(PRACTICE_QUESTIONS.length * 3 + 7);
    const last = new Map<string, number>();
    let shortestGap = Infinity;
    answered.forEach((item, index) => {
      const before = last.get(item.questionId);
      if (before != null) shortestGap = Math.min(shortestGap, index - before);
      last.set(item.questionId, index);
    });
    expect(shortestGap).toBeGreaterThanOrEqual(PRACTICE_QUESTIONS.length - SLOT_COUNT);
    expect(replayRotation(answered).round).toBeGreaterThanOrEqual(4);
    const slots = replayRotation(answered).slots;
    expect(new Set(slots).size).toBe(3);
  });

  it("uses answer order, not the order the list arrived in", () => {
    const answered = answerMany(10);
    expect(replayRotation([...answered].reverse()).slots).toEqual(replayRotation(answered).slots);
  });

  it("doesn't bring back a question he answered elsewhere this round", () => {
    const order = poolOrder(PRACTICE_QUESTIONS.map((question) => question.id));
    const fourth = order[3]!;
    const start = replayRotation([]).slots;
    // Answered on another device before it was on screen here.
    const rotation = replayRotation([
      { questionId: fourth, at: at(0) },
      { questionId: start[0]!, at: at(1) },
    ]);
    expect(rotation.slots).not.toContain(fourth);
  });

  it("ignores answers to questions not in the pool", () => {
    expect(replayRotation([{ questionId: "retired-question", at: at(0) }]).slots).toEqual(replayRotation([]).slots);
  });
});
