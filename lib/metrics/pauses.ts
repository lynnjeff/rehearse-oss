export type SpeechSpan = {
  startMs: number;
  endMs: number;
};

/** Gaps strictly longer than the threshold (default 2 seconds). */
export function pausesBetween(spans: SpeechSpan[], thresholdMs = 2000): number[] {
  const sorted = spans
    .filter((span) => Number.isFinite(span.startMs) && Number.isFinite(span.endMs) && span.endMs > span.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  const gaps: number[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const gap = sorted[index].startMs - sorted[index - 1].endMs;
    if (gap > thresholdMs) gaps.push(gap);
  }
  return gaps;
}

export function countLongPauses(silenceMs: number[], thresholdMs = 2000): number {
  return silenceMs.filter((ms) => Number.isFinite(ms) && ms > thresholdMs).length;
}
