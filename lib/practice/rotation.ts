import { PRACTICE_QUESTIONS } from "@/lib/interview/questions";

/** How many questions Practice shows at once. */
export const SLOT_COUNT = 3;

/** A practice he saved, reduced to which pool question it answered and when. */
export type AnsweredQuestion = {
  questionId: string;
  /** ISO time the practice started; answers replay in this order. */
  at: string;
  /** Practice id (or session id) so the same save isn't counted twice. */
  key?: string;
};

export type Rotation = {
  /** Question ids on screen, in slot order. */
  slots: string[];
  /** 1 for the first pass through the pool, 2 for the second, … */
  round: number;
  /** Pool questions answered since this round started. */
  answeredThisRound: number;
  poolSize: number;
};

const POOL_IDS = PRACTICE_QUESTIONS.map((question) => question.id);

function seedFor(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * One fixed, mixed-up order through the pool, so every device works out the same questions.
 * Every round uses the same order, which keeps each question about a full pool apart.
 */
export function poolOrder(ids: readonly string[]): string[] {
  let state = seedFor("rehearse-question-pool");
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const order = [...ids].sort();
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [order[index], order[swap]] = [order[swap]!, order[index]!];
  }
  return order;
}

/**
 * Work out the three questions on screen from every practice he has saved.
 * Answering a question on screen replaces only that slot, with the next question in this
 * round's order that hasn't been shown yet. When the whole pool has been shown, a new round
 * starts. Practices of questions that aren't on screen (old questions, or another device that
 * was behind) are still marked so they don't come up again this round.
 */
export function replayRotation(answered: readonly AnsweredQuestion[], ids: readonly string[] = POOL_IDS): Rotation {
  const pool = new Set(ids);
  let round = 1;
  const order = poolOrder(ids);
  let shown = new Set<string>();
  let answeredThisRound = 0;
  const slots: string[] = [];

  /** avoid: the question just answered, so a new round never hands it straight back. */
  const draw = (avoid?: string): string | null => {
    for (const id of order) {
      if (!shown.has(id) && !slots.includes(id) && id !== avoid) {
        shown.add(id);
        return id;
      }
    }
    if (ids.length <= SLOT_COUNT) return null;
    // Everything in this round has been shown: start the next one. Questions still on
    // screen count as shown in the new round, so nothing appears twice at once.
    round += 1;
    shown = new Set(slots);
    answeredThisRound = 0;
    for (const id of order) {
      if (!shown.has(id) && id !== avoid) {
        shown.add(id);
        return id;
      }
    }
    return null;
  };

  while (slots.length < Math.min(SLOT_COUNT, ids.length)) {
    const next = draw();
    if (!next) break;
    slots.push(next);
  }

  const seenKeys = new Set<string>();
  const events = answered
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => pool.has(item.questionId))
    .sort((a, b) => Date.parse(a.item.at) - Date.parse(b.item.at) || a.index - b.index);

  for (const { item } of events) {
    if (item.key) {
      if (seenKeys.has(item.key)) continue;
      seenKeys.add(item.key);
    }
    const slot = slots.indexOf(item.questionId);
    if (slot >= 0) {
      answeredThisRound += 1;
      slots.splice(slot, 1);
      const next = draw(item.questionId);
      if (next) slots.splice(slot, 0, next);
      else slots.splice(slot, 0, item.questionId);
    } else if (!shown.has(item.questionId)) {
      shown.add(item.questionId);
      answeredThisRound += 1;
    }
  }

  return { slots, round, answeredThisRound, poolSize: ids.length };
}
