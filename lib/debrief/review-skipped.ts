import type { Debrief, ReviewSkippedReason } from "@/lib/types";

const PHONE = "The numbers below are from this phone.";

export const REVIEW_SKIPPED_MESSAGE: Record<ReviewSkippedReason, string> = {
  no_answer: `No answer was picked up, so there's no written review. ${PHONE}`,
  daily_limit: `You've reached today's limit for written reviews. It resets at midnight. ${PHONE}`,
  session_limit: `This session already used its written review. ${PHONE}`,
  coach_failed: `The written review didn't come through this time. ${PHONE}`,
  coach_off: `The written coach isn't set up yet. ${PHONE}`,
  elapsed_limit: `The written review didn't run because this session took a while to save. ${PHONE}`,
  coach_timeout: `The written review took too long this time. ${PHONE}`,
  length_limit: `The written review didn't run because this session's length wasn't one Rehearse allows. ${PHONE}`,
};

/**
 * The banner above a debrief that has no written review, or null when there's nothing to say.
 * A note about missing words wins, since it explains the most.
 */
export function reviewBanner(debrief: Debrief, pending = false): string | null {
  if (debrief.notice) return debrief.notice;
  if (debrief.coachConnected) return null;
  if (debrief.reviewSkippedReason) return REVIEW_SKIPPED_MESSAGE[debrief.reviewSkippedReason];
  if (pending) return `This session hasn't synced yet. The written review runs once it does. ${PHONE}`;
  return `There's no written review for this session. ${PHONE}`;
}
