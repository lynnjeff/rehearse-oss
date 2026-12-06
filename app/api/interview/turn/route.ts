import { requireUser } from "@/lib/auth/require-user";
import { PRACTICE_QUESTIONS } from "@/lib/interview/content";
import { followUpInstructions } from "@/lib/interview/prompts";
import { ATTITUDE_IDS, COACH_OFF_MESSAGE, LENGTH_OPTIONS, type AttitudeId, type LengthMinutes } from "@/lib/types";
import { ACCOUNT_DEFAULT_ROLE } from "@/lib/interview/default-role";
import { completeText, speakText, transcribeAudio, xaiConfigured } from "@/lib/xai/server";
import { consumeCoachUse, releaseCoachUse } from "@/lib/usage/enforce";
import { sttEntry, ttsEntry } from "@/lib/cost/compute";
import { recordCost } from "@/lib/cost/record";
import { captureMessage, issueFromSttReason, type CaptureIssue } from "@/lib/voice/capture";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

type HistoryItem = { role: "interviewer" | "candidate"; text: string };

function fallbackQuestion(history: HistoryItem[]): string {
  const used = new Set(history.map((item) => item.text));
  const next = PRACTICE_QUESTIONS.find((question) => !used.has(question.text));
  return next?.text ?? "Tell me about a result you are proud of from the last few months on the floor.";
}

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });

  if (!xaiConfigured()) {
    return NextResponse.json({ connected: false, message: COACH_OFF_MESSAGE });
  }

  let role = ACCOUNT_DEFAULT_ROLE;
  let attitude: AttitudeId = "neutral";
  let history: HistoryItem[] = [];
  let transcript = "";
  let ranLong = false;
  let audioBase64 = "";
  let audioMime = "audio/webm";
  let practiceId: string | null = null;
  let lengthMinutes: LengthMinutes = 20;
  let audioMs = 0;
  /** The phone says no recording came through for this answer (nothing to transcribe, nothing billed). */
  let recordingMissing = false;

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.role === "string" && body.role.trim()) role = body.role.trim().slice(0, 240);
    if (ATTITUDE_IDS.includes(body.attitude as AttitudeId)) attitude = body.attitude as AttitudeId;
    if (Array.isArray(body.history)) {
      history = body.history
        .filter((item): item is HistoryItem => {
          if (!item || typeof item !== "object") return false;
          const row = item as { role?: unknown; text?: unknown };
          return (row.role === "interviewer" || row.role === "candidate") && typeof row.text === "string";
        })
        .slice(-16)
        .map((item) => ({ role: item.role, text: item.text.slice(0, 4000) }));
    }
    if (typeof body.transcript === "string") transcript = body.transcript.slice(0, 20_000);
    ranLong = body.ranLong === true;
    recordingMissing = body.recordingMissing === true;
    if (typeof body.audioBase64 === "string" && body.audioBase64.length < 8_000_000) audioBase64 = body.audioBase64;
    if (typeof body.audioMime === "string") audioMime = body.audioMime.slice(0, 80);
    if (typeof body.practiceId === "string") practiceId = body.practiceId;
    const reportedMs = Number(body.audioMs);
    if (Number.isFinite(reportedMs) && reportedMs > 0) audioMs = reportedMs;
    const length = Number(body.lengthMinutes);
    if (LENGTH_OPTIONS.includes(length as LengthMinutes)) lengthMinutes = length as LengthMinutes;
  } catch {
    return NextResponse.json({ error: "That turn didn't look right." }, { status: 400 });
  }

  const gate = await consumeCoachUse(auth.supabase, { kind: "turn", practiceId, lengthMinutes });
  if (!gate.ok) return NextResponse.json({ connected: false, limited: true, message: gate.message }, { status: gate.status });

  let captureIssue: CaptureIssue | null = null;
  // Did any paid xAI call go through? If none did, this turn doesn't count against the caps.
  let billed = false;
  if (audioBase64) {
    const bytes = Uint8Array.from(Buffer.from(audioBase64, "base64"));
    const heard = await transcribeAudio(bytes, audioMime);
    // xAI bills audio it processed, even when it found no words. Failed calls aren't billed.
    if (heard.ok || heard.status === 200) {
      billed = true;
      await recordCost(auth.user.id, practiceId, sttEntry({ reportedSec: heard.durationSec, clientMs: audioMs, bytes: bytes.byteLength }));
    }
    if (heard.ok) transcript = heard.text;
    else if (!transcript.trim()) captureIssue = issueFromSttReason(heard.reason);
  } else if (recordingMissing && !transcript.trim()) {
    captureIssue = "no_recording";
  }

  const historyText = history.map((item) => `${item.role === "interviewer" ? "Alex" : "Candidate"}: ${item.text}`).join("\n");
  const user = [
    historyText ? `So far:\n${historyText}` : "This is the start of the interview.",
    transcript
      ? `The candidate just said:\n${transcript}`
      : captureIssue
        ? "The candidate answered, but the recording couldn't be written out. Don't comment on the answer. Move on to the next question."
        : "The candidate has not answered yet.",
    ranLong ? "His last answer ran past two minutes." : "",
    "Say only Alex's next line.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const reply = await completeText(followUpInstructions({ role, attitude }, ranLong), user);
  if (reply.cost) billed = true;
  await recordCost(auth.user.id, practiceId, reply.cost);
  const question = reply.text?.replace(/^["']|["']$/g, "") || fallbackQuestion(history);
  const spoken = await speakText(question);
  if (spoken) {
    billed = true;
    await recordCost(auth.user.id, practiceId, ttsEntry(question));
  }
  if (!billed) await releaseCoachUse(gate, auth.user.id);

  return NextResponse.json({
    connected: true,
    question,
    transcript,
    captureIssue,
    notice: captureIssue ? captureMessage(captureIssue) : null,
    audioBase64: spoken?.audioBase64 ?? null,
    contentType: spoken?.contentType ?? null,
  });
}
