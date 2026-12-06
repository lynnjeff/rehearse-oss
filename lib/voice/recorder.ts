"use client";

import { refreshSessionOnce } from "@/lib/auth/refresh-client";
import { pickRecorderType } from "@/lib/voice/audio-format";
import { captureMessage, isCaptureIssue, type CaptureIssue, type CaptureReason } from "@/lib/voice/capture";

/** How long to wait for the phone to hand over the recording after Stop. */
export const RECORDER_STOP_TIMEOUT_MS = 10_000;

/** What came back from one recording. reason is set when there's no usable audio. */
export type RecordingResult = {
  blob: Blob;
  reason?: Extract<CaptureReason, "empty_recording" | "recorder_unavailable" | "stop_timeout">;
};

type RecorderCtor = {
  new (stream: MediaStream, options?: MediaRecorderOptions): MediaRecorder;
  isTypeSupported?: (type: string) => boolean;
};

function appleWebKit(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Safari\//.test(ua) && !/Chrome|Chromium|Android/.test(ua));
}

/** Records one answer. Safari on iPhone gives audio/mp4; Chrome gives audio/webm. */
export class AnswerRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stopped: Promise<void> | null = null;
  private markStopped: (() => void) | null = null;
  private failed = false;
  private trackEnded = false;
  private mimeType = "";

  constructor(private readonly Recorder: RecorderCtor | undefined = typeof window === "undefined" ? undefined : window.MediaRecorder) {}

  static supported(): boolean {
    return typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined";
  }

  start(stream: MediaStream): boolean {
    const Recorder = this.Recorder;
    if (!Recorder) return false;
    this.chunks = [];
    this.failed = false;
    this.trackEnded = false;
    const type = pickRecorderType((value) => Recorder.isTypeSupported?.(value) ?? false);
    const options: MediaRecorderOptions = { audioBitsPerSecond: 64_000 };
    if (type) options.mimeType = type;
    let recorder: MediaRecorder;
    try {
      recorder = new Recorder(stream, options);
    } catch {
      try {
        recorder = new Recorder(stream);
      } catch {
        return false;
      }
    }
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    };
    this.stopped = new Promise<void>((resolve) => {
      this.markStopped = resolve;
    });
    // iOS can stop the recorder on its own (a call, Siri, another app taking the mic). It still
    // fires "stop" after handing over what it had.
    recorder.onstop = () => this.markStopped?.();
    recorder.onerror = () => {
      this.failed = true;
    };
    for (const track of stream.getAudioTracks?.() ?? []) {
      track.addEventListener?.("ended", () => {
        this.trackEnded = true;
      });
    }
    try {
      // No timeslice: Safari writes one clean mp4 file on stop().
      recorder.start();
    } catch {
      return false;
    }
    this.recorder = recorder;
    this.mimeType = recorder.mimeType || type || (appleWebKit() ? "audio/mp4" : "");
    return true;
  }

  pause() {
    if (this.recorder?.state === "recording" && typeof this.recorder.pause === "function") this.recorder.pause();
  }

  resume() {
    if (this.recorder?.state === "paused" && typeof this.recorder.resume === "function") this.recorder.resume();
  }

  /** True when the microphone track ended or the recorder reported an error while recording. */
  get interrupted(): boolean {
    return this.trackEnded || this.failed;
  }

  /**
   * Stop and hand back everything recorded, with a reason when nothing usable came through.
   * Asks for the data first, then waits for the final "stop" (up to timeoutMs).
   * Call before stopping the microphone tracks.
   */
  async finish(timeoutMs = RECORDER_STOP_TIMEOUT_MS): Promise<RecordingResult> {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder) return { blob: new Blob([]), reason: "recorder_unavailable" };
    if (recorder.state !== "inactive") {
      try {
        // Flush what's buffered now, so a "stop" that never comes still leaves the audio.
        if (typeof recorder.requestData === "function") recorder.requestData();
      } catch {
        // Not supported or already stopping: stop() below still delivers the data.
      }
      try {
        recorder.stop();
      } catch {
        this.markStopped?.();
      }
    }
    // Also when iOS already stopped it: its last data and "stop" may still be on the way.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const timedOut = (await Promise.race([this.stopped ?? Promise.resolve(), timeout])) === "timeout";
    if (timer) clearTimeout(timer);
    const type = this.mimeType || recorder.mimeType || this.chunks[0]?.type || "";
    const blob = new Blob(this.chunks, { type });
    if (blob.size > 0) return { blob };
    return { blob, reason: timedOut ? "stop_timeout" : "empty_recording" };
  }
}

export type ServerTranscript =
  | { ok: true; transcript: string }
  | { ok: false; issue: CaptureIssue; message: string; reason: CaptureReason };

/** Wait before the one retry after a dropped connection or a server error. */
export const TRANSCRIBE_RETRY_DELAY_MS = 1_500;

export type TranscribeDeps = {
  fetch: typeof fetch;
  wait: (ms: number) => Promise<void>;
  refresh: () => Promise<boolean>;
  online: () => boolean;
};

const defaultDeps = (): TranscribeDeps => ({
  fetch: (...args) => fetch(...args),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  refresh: () => refreshSessionOnce(),
  online: () => (typeof navigator === "undefined" ? true : navigator.onLine),
});

function failed(issue: CaptureIssue, reason: CaptureReason, message?: string): ServerTranscript {
  return { ok: false, issue, reason, message: message || captureMessage(issue) };
}

/**
 * Send one recorded answer to the server's speech-to-text.
 * Retries once after a dropped connection or a 5xx, and refreshes the sign-in once after a 401.
 * Never more than one extra request of each kind, so no new costs beyond that one retry.
 */
export async function transcribeOnServer(
  blob: Blob,
  practiceId: string,
  durationMs?: number,
  deps: TranscribeDeps = defaultDeps(),
): Promise<ServerTranscript> {
  if (blob.size === 0) return failed("no_recording", "empty_recording");
  const form = new FormData();
  form.append("practiceId", practiceId);
  // Only a fallback for the cost estimate when the speech service doesn't report a length.
  if (durationMs && durationMs > 0) form.append("durationMs", String(Math.round(durationMs)));
  const ext = blob.type.includes("mp4") || blob.type.includes("aac") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("audio", blob, `answer.${ext}`);

  let retried = false;
  let refreshed = false;
  for (;;) {
    let response: Response;
    try {
      response = await deps.fetch("/api/practice/transcribe", { method: "POST", body: form });
    } catch {
      if (!retried && deps.online()) {
        retried = true;
        await deps.wait(TRANSCRIBE_RETRY_DELAY_MS);
        continue;
      }
      return failed(deps.online() ? "failed" : "offline", "network");
    }
    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; transcript?: string; issue?: unknown; message?: string; limited?: boolean }
      | null;
    if (response.ok && body?.ok && typeof body.transcript === "string") return { ok: true, transcript: body.transcript };
    if (response.status === 401) {
      if (!refreshed) {
        refreshed = true;
        if (await deps.refresh()) continue;
      }
      return failed("failed", "http_401", "You were signed out before this answer could be written out. Sign in again and retry.");
    }
    if (body?.limited || response.status === 429) return failed("failed", "limit", body?.message);
    if (response.status >= 500 && !retried) {
      retried = true;
      await deps.wait(TRANSCRIBE_RETRY_DELAY_MS);
      continue;
    }
    const issue = isCaptureIssue(body?.issue) ? body.issue : "failed";
    return failed(issue, issue === "no_speech" ? "no_speech" : "stt_error", body?.message);
  }
}

/**
 * The browser's own speech recognition hears nothing in an iPhone Home Screen
 * app and can fight the recorder for the microphone, so skip it on iOS.
 */
export function browserRecognitionUsable(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const iOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return !iOS;
}
