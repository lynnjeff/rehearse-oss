import { issueFromReason, type CaptureIssue, type CaptureReason } from "@/lib/voice/capture";
import type { RecordingResult, ServerTranscript } from "@/lib/voice/recorder";

export type CapturedWords = { transcript: string; captureIssue?: CaptureIssue; captureReason?: CaptureReason };

/**
 * Turn one finished recording into words, and say exactly why when there are none.
 * Words the browser heard itself win; then the server's speech-to-text.
 */
export async function captureWords(input: {
  online: boolean;
  fromBrowser: string;
  recording: RecordingResult;
  transcribe: (blob: Blob) => Promise<ServerTranscript>;
}): Promise<CapturedWords> {
  const { online, fromBrowser, recording } = input;
  if (!online) return fromBrowser ? { transcript: fromBrowser } : { transcript: "", captureIssue: "offline", captureReason: "network" };
  if (recording.reason || recording.blob.size === 0) {
    const reason = recording.reason ?? "empty_recording";
    return fromBrowser ? { transcript: fromBrowser } : { transcript: "", captureIssue: issueFromReason(reason), captureReason: reason };
  }
  const written = await input.transcribe(recording.blob);
  if (written.ok) return { transcript: written.transcript };
  return fromBrowser ? { transcript: fromBrowser } : { transcript: "", captureIssue: written.issue, captureReason: written.reason };
}
