import { requireUser } from "@/lib/auth/require-user";
import { consumeCoachUse, releaseCoachUse } from "@/lib/usage/enforce";
import { captureMessage, issueFromSttReason } from "@/lib/voice/capture";
import { transcribeAudio, xaiConfigured } from "@/lib/xai/server";
import { sttEntry } from "@/lib/cost/compute";
import { recordCost } from "@/lib/cost/record";
import { logTranscribe, type TranscribeLog } from "@/lib/voice/transcribe-log";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** Stay under the hosting platform's request body limit. About 8 minutes at 64 kbps. */
const MAX_AUDIO_BYTES = 4_000_000;

/** Write out one practice answer recorded on the phone. */
export async function POST(request: Request) {
  const started = Date.now();
  const facts = { bytes: Number(request.headers.get("content-length") ?? 0) || 0, mime: "", durationMs: 0 };
  const reply = (status: number, outcome: TranscribeLog["outcome"], body: unknown) => {
    logTranscribe({ status, outcome, ...facts, ms: Date.now() - started });
    return NextResponse.json(body, { status });
  };

  const auth = await requireUser();
  if (!auth.user) {
    const status = auth.reason === "unconfigured" ? 503 : 401;
    return reply(status, status === 401 ? "unauthorized" : "unconfigured", { error: "Sign in again." });
  }

  if (!xaiConfigured()) {
    return reply(503, "unconfigured", { ok: false, issue: "failed", message: captureMessage("failed") });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_AUDIO_BYTES + 64_000) {
    return reply(413, "too_long", { ok: false, issue: "too_long", message: captureMessage("too_long") });
  }

  let audio: File | null = null;
  let practiceId: string | null = null;
  let audioMs = 0;
  try {
    const form = await request.formData();
    const file = form.get("audio");
    audio = file instanceof File ? file : null;
    const id = form.get("practiceId");
    practiceId = typeof id === "string" ? id : null;
    const reportedMs = Number(form.get("durationMs"));
    if (Number.isFinite(reportedMs) && reportedMs > 0) audioMs = reportedMs;
  } catch {
    return reply(400, "bad_form", { ok: false, issue: "failed", message: captureMessage("failed") });
  }
  facts.bytes = audio?.size ?? 0;
  facts.mime = audio?.type ?? "";
  facts.durationMs = Math.round(audioMs);
  if (!audio || audio.size === 0) {
    return reply(400, "empty", { ok: false, issue: "no_speech", message: captureMessage("no_speech") });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return reply(413, "too_long", { ok: false, issue: "too_long", message: captureMessage("too_long") });
  }

  const gate = await consumeCoachUse(auth.supabase, { kind: "turn", practiceId, lengthMinutes: 10 });
  if (!gate.ok) return reply(gate.status, "limit", { ok: false, issue: "failed", limited: true, message: gate.message });

  const bytes = new Uint8Array(await audio.arrayBuffer());
  const result = await transcribeAudio(bytes, audio.type);
  // xAI bills audio it processed, even when it found no words. Failed calls aren't billed.
  if (result.ok || result.status === 200) {
    await recordCost(auth.user.id, practiceId, sttEntry({ reportedSec: result.durationSec, clientMs: audioMs, bytes: bytes.byteLength }));
  } else {
    // The call failed before xAI processed anything: don't count it against the caps.
    await releaseCoachUse(gate, auth.user.id);
  }
  if (!result.ok) {
    const issue = issueFromSttReason(result.reason);
    return issue === "no_speech"
      ? reply(422, "no_speech", { ok: false, issue, message: captureMessage(issue) })
      : reply(502, "stt_error", { ok: false, issue, message: captureMessage(issue) });
  }
  return reply(200, "ok", { ok: true, transcript: result.text });
}
