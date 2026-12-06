/** Why an answer has no written words, and how to say so in plain language. */
export const CAPTURE_ISSUES = ["offline", "failed", "no_speech", "too_long", "no_recording"] as const;
export type CaptureIssue = (typeof CAPTURE_ISSUES)[number];

export function isCaptureIssue(value: unknown): value is CaptureIssue {
  return CAPTURE_ISSUES.includes(value as CaptureIssue);
}

/**
 * The exact reason an answer has no words, kept with the saved session and logged so a failure
 * is never a guess. Short codes only: never any of his words.
 */
export const CAPTURE_REASONS = [
  "empty_recording",
  "recorder_unavailable",
  "stop_timeout",
  "http_401",
  "limit",
  "network",
  "stt_error",
  "no_speech",
] as const;
export type CaptureReason = (typeof CAPTURE_REASONS)[number];

export function isCaptureReason(value: unknown): value is CaptureReason {
  return CAPTURE_REASONS.includes(value as CaptureReason);
}

/** What he's told for each reason. A missing recording gets its own message, not "couldn't write out". */
export function issueFromReason(reason: CaptureReason): CaptureIssue {
  if (reason === "empty_recording" || reason === "recorder_unavailable" || reason === "stop_timeout") return "no_recording";
  if (reason === "no_speech") return "no_speech";
  return "failed";
}

/** Server-side STT failure reasons map onto what the person needs to know. */
export function issueFromSttReason(reason: string): CaptureIssue {
  return reason === "no_speech" || reason === "empty_audio" ? "no_speech" : "failed";
}

/** Shown right after an answer, while practising. */
export function captureMessage(issue: CaptureIssue): string {
  switch (issue) {
    case "offline":
      return "You're offline, so your words can't be written out. Time, pauses, and tone still count.";
    case "no_speech":
      return "Rehearse didn't hear any words in that answer. Check the microphone isn't covered and try again.";
    case "too_long":
      return "That recording was too long to write out. Time, pauses, and tone still count.";
    case "failed":
      return "Rehearse couldn't write out your words this time. Time, pauses, and tone still count. Try again in a moment.";
    case "no_recording":
      return "No recording came through from the microphone. Please try that answer again.";
  }
}

/** Shown at the top of the notes when some answers have no words. */
export function captureNotice(issue: CaptureIssue | undefined, wordless: number, total: number): string | undefined {
  if (wordless === 0) return undefined;
  const which = total <= 1 ? "this answer" : wordless === total ? "these answers" : wordless === 1 ? "one answer" : `${wordless} answers`;
  const lead =
    issue === "offline"
      ? `You were offline, so the words for ${which} couldn't be written out.`
      : issue === "no_speech"
        ? `Rehearse didn't hear any words for ${which}.`
        : issue === "too_long"
          ? `The recording for ${which} was too long to write out.`
          : issue === "no_recording"
            ? `No recording came through for ${which}, so there were no words to write out. Please try again.`
            : `Rehearse couldn't write out the words for ${which}.`;
  return `${lead} Time, pauses, and tone below are still from your phone. Pace, filler words, and the STAR review need the words, so they aren't scored for ${wordless === 1 || total <= 1 ? "it" : "them"}.`;
}
