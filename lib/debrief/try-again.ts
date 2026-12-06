import { PRACTICE_QUESTIONS } from "@/lib/interview/content";
import type { StoredSession } from "@/lib/types";
import { issueFromReason } from "@/lib/voice/capture";

/**
 * Where "Try again" goes when no recording came through. Drills reopen the same question;
 * interviews start a new one. Nothing when the session has words or failed for another reason.
 */
export function tryAgainHref(session: Pick<StoredSession, "mode" | "answers" | "captureIssue" | "captureReason" | "debrief">): string | undefined {
  const reason = session.captureReason ?? session.debrief?.captureReason;
  const noRecording = session.captureIssue === "no_recording" || (reason ? issueFromReason(reason) === "no_recording" : false);
  if (!noRecording) return undefined;
  if (session.mode === "drill") {
    const text = session.answers[0]?.question;
    const match = PRACTICE_QUESTIONS.find((question) => question.text === text);
    return match ? `/practice/record?question=${encodeURIComponent(match.id)}` : "/practice";
  }
  return "/";
}
