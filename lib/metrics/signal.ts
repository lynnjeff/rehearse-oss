/** Root-mean-square loudness of a time-domain window. 0 when the window is empty. */
export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] ?? 0;
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * 1 is perfectly steady. 0 is very uneven.
 * Uses the coefficient of variation of the positive samples.
 */
export function steadiness(values: number[]): number {
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  if (usable.length < 2) return 1;
  const mean = usable.reduce((sum, value) => sum + value, 0) / usable.length;
  if (mean === 0) return 1;
  const variance = usable.reduce((sum, value) => sum + (value - mean) ** 2, 0) / usable.length;
  const coefficient = Math.sqrt(variance) / mean;
  return Math.max(0, Math.min(1, 1 - coefficient));
}

/**
 * Basic autocorrelation pitch estimate for a voiced window.
 * Returns null when the window is too short or no pitch stands out in the speech range.
 */
export function estimatePitchHz(samples: ArrayLike<number>, sampleRate: number): number | null {
  if (samples.length < 256 || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const minLag = Math.max(1, Math.floor(sampleRate / 320));
  const maxLag = Math.min(Math.floor(sampleRate / 70), samples.length - 1);
  if (maxLag <= minLag) return null;

  let bestLag = -1;
  let best = 0;
  let energy = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] ?? 0;
    energy += value * value;
  }
  if (energy <= 0) return null;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    const limit = samples.length - lag;
    for (let index = 0; index < limit; index += 1) {
      correlation += (samples[index] ?? 0) * (samples[index + lag] ?? 0);
    }
    if (correlation > best) {
      best = correlation;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || best < energy * 0.2) return null;
  return sampleRate / bestLag;
}

export function toneFromSteadiness(volume: number, pitch: number): { label: string; note: string } {
  const blended = ((Number.isFinite(volume) ? volume : 0) + (Number.isFinite(pitch) ? pitch : 0)) / 2;
  if (blended >= 0.72) return { label: "Steady and calm", note: "Confident, not rushed" };
  if (blended >= 0.45) return { label: "A little uneven", note: "Volume moved around in the answer" };
  return { label: "Unsteady", note: "The sound jumped more than it settled" };
}
