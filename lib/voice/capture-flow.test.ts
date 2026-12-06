import { describe, expect, it, vi } from "vitest";
import { captureWords } from "@/lib/voice/capture-flow";
import { captureMessage, captureNotice, issueFromReason, isCaptureReason } from "@/lib/voice/capture";
import { finalizeAnswer, measurementDebrief } from "@/lib/debrief/local";
import { tryAgainHref } from "@/lib/debrief/try-again";
import { PRACTICE_QUESTIONS } from "@/lib/interview/content";
import type { StoredSession } from "@/lib/types";

const audio = new Blob(["audio"], { type: "audio/mp4" });

describe("captureWords", () => {
  it("a missing recording gets its own reason and never calls speech-to-text", async () => {
    const transcribe = vi.fn();
    for (const reason of ["empty_recording", "recorder_unavailable", "stop_timeout"] as const) {
      const result = await captureWords({ online: true, fromBrowser: "", recording: { blob: new Blob([]), reason }, transcribe });
      expect(result).toEqual({ transcript: "", captureIssue: "no_recording", captureReason: reason });
    }
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("an empty blob with no reason still counts as an empty recording", async () => {
    const result = await captureWords({ online: true, fromBrowser: "", recording: { blob: new Blob([]) }, transcribe: vi.fn() });
    expect(result.captureReason).toBe("empty_recording");
  });

  it("passes on the server's reason when writing out failed", async () => {
    const transcribe = vi.fn(async () => ({ ok: false as const, issue: "failed" as const, reason: "http_401" as const, message: "x" }));
    expect(await captureWords({ online: true, fromBrowser: "", recording: { blob: audio }, transcribe })).toEqual({
      transcript: "",
      captureIssue: "failed",
      captureReason: "http_401",
    });
  });

  it("words the browser heard win, with no issue", async () => {
    const transcribe = vi.fn(async () => ({ ok: false as const, issue: "failed" as const, reason: "network" as const, message: "x" }));
    expect(await captureWords({ online: true, fromBrowser: "heard", recording: { blob: audio }, transcribe })).toEqual({ transcript: "heard" });
    expect(await captureWords({ online: true, fromBrowser: "heard", recording: { blob: new Blob([]), reason: "stop_timeout" }, transcribe })).toEqual({ transcript: "heard" });
  });

  it("offline stays offline", async () => {
    expect(await captureWords({ online: false, fromBrowser: "", recording: { blob: audio }, transcribe: vi.fn() })).toEqual({
      transcript: "",
      captureIssue: "offline",
      captureReason: "network",
    });
  });
});

describe("empty-recording messaging", () => {
  const answer = finalizeAnswer({ position: 1, question: "Q", transcript: "", durationMs: 67_000, longPauses: 0, pauseMs: [], volumeSteadiness: 1, pitchSteadiness: 1 });

  it("says no recording came through, not the generic 'couldn't write out the words'", () => {
    const notice = measurementDebrief([answer], "single", "no_recording").notice ?? "";
    expect(notice).toMatch(/No recording came through/);
    expect(notice).toMatch(/try again/i);
    expect(notice).not.toMatch(/couldn't write out/);
    expect(captureMessage("no_recording")).toMatch(/No recording came through/);
    expect(captureNotice("failed", 1, 1)).toMatch(/couldn't write out/);
  });

  it("maps every reason code to what he's told", () => {
    expect(issueFromReason("empty_recording")).toBe("no_recording");
    expect(issueFromReason("recorder_unavailable")).toBe("no_recording");
    expect(issueFromReason("stop_timeout")).toBe("no_recording");
    expect(issueFromReason("no_speech")).toBe("no_speech");
    for (const reason of ["http_401", "limit", "network", "stt_error"] as const) expect(issueFromReason(reason)).toBe("failed");
    expect(isCaptureReason("empty_recording")).toBe(true);
    expect(isCaptureReason("my words")).toBe(false);
  });
});

describe("Try again", () => {
  const question = PRACTICE_QUESTIONS[1]!;
  const drill = { mode: "drill", answers: [{ question: question.text }], captureIssue: "no_recording", debrief: null } as unknown as StoredSession;

  it("reopens the same drill question when no recording came through", () => {
    expect(tryAgainHref(drill)).toBe(`/practice/record?question=${encodeURIComponent(question.id)}`);
    expect(tryAgainHref({ ...drill, captureIssue: undefined, debrief: { captureReason: "stop_timeout" } as never })).toContain("/practice/record");
  });

  it("isn't shown for other failures or sessions with words", () => {
    expect(tryAgainHref({ ...drill, captureIssue: "failed", captureReason: "stt_error" })).toBeUndefined();
    expect(tryAgainHref({ ...drill, captureIssue: undefined })).toBeUndefined();
  });

  it("interviews start a new one", () => {
    expect(tryAgainHref({ ...drill, mode: "question" })).toBe("/");
  });
});
