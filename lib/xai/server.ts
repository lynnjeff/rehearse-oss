import "server-only";

import { chatEntry, type CostEntry } from "@/lib/cost/compute";
import { XAI_RATES } from "@/lib/cost/rates";
import { describeAudio } from "@/lib/voice/audio-format";

const API = "https://api.x.ai/v1";
export const STT_MODEL = "grok-voice-transcribe-2.0";

export function xaiConfigured(): boolean {
  return Boolean(process.env.XAI_API_KEY);
}

function key(): string | null {
  const value = process.env.XAI_API_KEY;
  return value && value.trim() ? value.trim() : null;
}

/** Short status-only log for a failed xAI call. Never keys, headers, or bodies. */
function logCall(step: "realtime_secret" | "chat" | "tts", detail: { status?: number; reason: string }) {
  console.warn(`[xai] ${step} failed`, JSON.stringify(detail));
}

export async function mintRealtimeSecret(): Promise<{ token: string; expiresAt: number } | null> {
  const apiKey = key();
  if (!apiKey) return null;
  let response: Response;
  try {
    response = await fetch(`${API}/realtime/client_secrets`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expires_after: { seconds: 180 } }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    logCall("realtime_secret", { reason: error instanceof Error ? error.name : "network" });
    return null;
  }
  if (!response.ok) {
    logCall("realtime_secret", { status: response.status, reason: "http_error" });
    return null;
  }
  const body = (await response.json().catch(() => null)) as { value?: string; expires_at?: number } | null;
  if (!body?.value) {
    logCall("realtime_secret", { status: response.status, reason: "no_secret" });
    return null;
  }
  return { token: body.value, expiresAt: body.expires_at ?? 0 };
}

export type SttFailure = "not_configured" | "empty_audio" | "unknown_format" | "http_error" | "network" | "no_speech";
/** durationSec is xAI's own count of the audio it billed, when it sends one. */
export type SttResult =
  | { ok: true; text: string; durationSec?: number }
  | { ok: false; reason: SttFailure; status?: number; durationSec?: number };

function durationFrom(body: { duration?: unknown } | null): number | undefined {
  const value = Number(body?.duration);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** Log what went wrong with speech-to-text: status and a short reason only, never keys or audio. */
function logStt(reason: SttFailure, detail: { status?: number; bytes: number; format?: string }) {
  console.warn(`[stt] ${reason}`, JSON.stringify(detail));
}

export async function transcribeAudio(bytes: Uint8Array, mime: string): Promise<SttResult> {
  const apiKey = key();
  if (!apiKey) return { ok: false, reason: "not_configured" };
  if (bytes.byteLength === 0) {
    logStt("empty_audio", { bytes: 0 });
    return { ok: false, reason: "empty_audio" };
  }
  const format = describeAudio(bytes, mime);
  if (!format) {
    logStt("unknown_format", { bytes: bytes.byteLength, format: (mime || "none").slice(0, 40) });
    return { ok: false, reason: "unknown_format" };
  }
  const form = new FormData();
  form.append("model", STT_MODEL);
  form.append("language", "en");
  const audio = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  // xAI wants the file as the last field.
  form.append("file", new Blob([audio], { type: format.mime }), `answer.${format.ext}`);
  let response: Response;
  try {
    response = await fetch(`${API}/stt`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    logStt("network", { bytes: bytes.byteLength, format: `${format.ext} ${name}` });
    return { ok: false, reason: "network" };
  }
  if (!response.ok) {
    logStt("http_error", { status: response.status, bytes: bytes.byteLength, format: format.ext });
    return { ok: false, reason: "http_error", status: response.status };
  }
  const body = (await response.json().catch(() => null)) as { text?: unknown; duration?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const durationSec = durationFrom(body);
  if (!text) {
    logStt("no_speech", { status: response.status, bytes: bytes.byteLength, format: format.ext });
    return { ok: false, reason: "no_speech", status: response.status, ...(durationSec ? { durationSec } : {}) };
  }
  return { ok: true, text, ...(durationSec ? { durationSec } : {}) };
}

export async function speakText(text: string): Promise<{ audioBase64: string; contentType: string } | null> {
  const apiKey = key();
  if (!apiKey) return null;
  let response: Response;
  try {
    response = await fetch(`${API}/tts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text,
        voice_id: "eve",
        language: "en",
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    logCall("tts", { reason: error instanceof Error ? error.name : "network" });
    return null;
  }
  if (!response.ok) {
    logCall("tts", { status: response.status, reason: "http_error" });
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    audioBase64: Buffer.from(bytes).toString("base64"),
    contentType: response.headers.get("content-type") || "audio/mpeg",
  };
}

export type ChatResult = { text: string | null; cost: CostEntry | null; timedOut?: boolean };

/** Default wait for one chat reply (live follow-up turns). */
export const CHAT_TIMEOUT_MS = 60_000;
/**
 * The written review reads a whole interview and can take longer than a turn: a 10-minute
 * Live transcript timed out at 60 s. It runs inside the sessions route (maxDuration 300 s).
 */
export const REVIEW_TIMEOUT_MS = 150_000;

/** One grok-4.7 reply. cost is null when xAI didn't bill (no key, or the call failed). */
export async function completeText(system: string, user: string, options: { timeoutMs?: number } = {}): Promise<ChatResult> {
  const apiKey = key();
  if (!apiKey) return { text: null, cost: null };
  let response: Response;
  try {
    response = await fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: XAI_RATES.chat.model,
        reasoning_effort: "low",
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? CHAT_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "network";
    logCall("chat", { reason });
    return { text: null, cost: null, ...(reason === "TimeoutError" ? { timedOut: true } : {}) };
  }
  if (!response.ok) {
    logCall("chat", { status: response.status, reason: "http_error" });
    return { text: null, cost: null };
  }
  const body = (await response.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: unknown;
  } | null;
  const content = body?.choices?.[0]?.message?.content;
  const text = typeof content === "string" && content.trim() ? content.trim() : null;
  const cost = chatEntry(body?.usage, { promptChars: system.length + user.length, outputChars: text?.length ?? 0 });
  return { text, cost };
}
