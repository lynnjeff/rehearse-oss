export const FILLER_KEYS = ["you know", "basically", "actually", "um", "uh", "like", "so"] as const;

export type FillerKey = (typeof FILLER_KEYS)[number];

export type FillerCount = {
  total: number;
  breakdown: Record<FillerKey, number>;
};

const PATTERNS: Array<{ key: FillerKey; pattern: RegExp }> = [
  { key: "you know", pattern: /\byou know\b/gi },
  { key: "basically", pattern: /\bbasically\b/gi },
  { key: "actually", pattern: /\bactually\b/gi },
  { key: "um", pattern: /\bum+\b/gi },
  { key: "uh", pattern: /\buh+\b/gi },
  { key: "like", pattern: /\blike\b/gi },
  { key: "so", pattern: /\bso\b/gi },
];

/** Count the listed filler words. Longer phrases are removed before shorter words. */
export function countFillers(transcript: string): FillerCount {
  const breakdown = Object.fromEntries(FILLER_KEYS.map((key) => [key, 0])) as Record<FillerKey, number>;
  let text = transcript ?? "";
  for (const { key, pattern } of PATTERNS) {
    const matches = text.match(pattern);
    breakdown[key] = matches?.length ?? 0;
    text = text.replace(pattern, " ");
  }
  const total = FILLER_KEYS.reduce((sum, key) => sum + breakdown[key], 0);
  return { total, breakdown };
}

export function fillerSummary(breakdown: Record<string, number>): string {
  const parts = Object.entries(breakdown)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([word, count]) => `${word} ${count}`);
  return parts.join(" · ");
}
