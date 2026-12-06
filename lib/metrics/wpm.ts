/** Words are letter/number groups. Apostrophes stay inside a word ("didn't"). */
export function countWords(text: string): number {
  const words = text.trim().match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g);
  return words?.length ?? 0;
}

/**
 * Words per minute over the whole answer, including pauses.
 * That is the pace a listener hears. Zero or invalid input is 0.
 */
export function wordsPerMinute(wordCount: number, durationMs: number): number {
  if (!Number.isFinite(wordCount) || !Number.isFinite(durationMs)) return 0;
  if (durationMs <= 0 || wordCount <= 0) return 0;
  return Math.round(wordCount / (durationMs / 60_000));
}
