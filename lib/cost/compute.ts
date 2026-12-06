import "server-only";

import { XAI_RATES } from "@/lib/cost/rates";
import type { CostPartName, CostPartStatus, SessionCost, SessionMode } from "@/lib/types";

/** Where a charge came from. Each one maps to one part of the breakdown. */
export type CostSource = "stt" | "chat" | "tts" | "realtime";

/** How the units were measured: from xAI's own usage numbers, or estimated here. */
export type CostBasis = "usage" | "duration" | "client_duration" | "bytes" | "chars" | "estimated";

export type CostEntry = {
  source: CostSource;
  usd: number;
  basis: CostBasis;
  /** Plain numbers only (tokens, seconds, characters). Never text, audio, or headers. */
  units: Record<string, number>;
};

export type ChatUsage = {
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  /** Reasoning tokens to bill on top of completion tokens (0 when already inside completion). */
  extraReasoningTokens: number;
};

const SOURCE_PART: Record<CostSource, CostPartName> = {
  stt: "transcription",
  chat: "coaching",
  tts: "voice",
  realtime: "voice",
};

export function partFor(source: CostSource): CostPartName {
  return SOURCE_PART[source];
}

function count(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function seconds(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Round to a millionth of a dollar so stored values stay tidy. */
export function roundUsd(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Read the `usage` block from a chat completion. Reasoning tokens bill at the output price.
 * If total_tokens shows reasoning is already counted inside completion_tokens, don't add it twice.
 */
export function parseChatUsage(raw: unknown): ChatUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const usage = raw as Record<string, unknown>;
  const promptDetails = (usage.prompt_tokens_details ?? usage.input_tokens_details) as Record<string, unknown> | undefined;
  const completionDetails = (usage.completion_tokens_details ?? usage.output_tokens_details) as Record<string, unknown> | undefined;
  const promptTokens = count(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = count(usage.completion_tokens ?? usage.output_tokens);
  const reasoningTokens = count(completionDetails?.reasoning_tokens ?? usage.reasoning_tokens);
  const cachedTokens = Math.min(promptTokens, count(promptDetails?.cached_tokens ?? usage.cached_tokens));
  if (promptTokens === 0 && completionTokens === 0 && reasoningTokens === 0) return null;
  const total = count(usage.total_tokens);
  const reasoningInsideCompletion =
    reasoningTokens > 0 && total > 0 && total === promptTokens + completionTokens && completionTokens >= reasoningTokens;
  return {
    promptTokens,
    cachedTokens,
    completionTokens,
    reasoningTokens,
    extraReasoningTokens: reasoningInsideCompletion ? 0 : reasoningTokens,
  };
}

export function chatCostUsd(usage: ChatUsage): number {
  const rate = XAI_RATES.chat;
  const long = usage.promptTokens >= rate.longContextThreshold;
  const inputRate = long ? rate.longInputPerMillion : rate.inputPerMillion;
  const cachedRate = long ? rate.longCachedInputPerMillion : rate.cachedInputPerMillion;
  const outputRate = long ? rate.longOutputPerMillion : rate.outputPerMillion;
  const freshInput = Math.max(0, usage.promptTokens - usage.cachedTokens);
  const output = usage.completionTokens + usage.extraReasoningTokens;
  return roundUsd((freshInput * inputRate + usage.cachedTokens * cachedRate + output * outputRate) / 1_000_000);
}

/** Rough tokens from characters, only when xAI sent no usage block. About 4 characters per token. */
export function estimateChatUsage(promptChars: number, outputChars: number): ChatUsage {
  const promptTokens = Math.ceil(Math.max(0, promptChars) / 4);
  const completionTokens = Math.ceil(Math.max(0, outputChars) / 4);
  return { promptTokens, cachedTokens: 0, completionTokens, reasoningTokens: 0, extraReasoningTokens: 0 };
}

export function chatEntry(rawUsage: unknown, fallback: { promptChars: number; outputChars: number }): CostEntry {
  const parsed = parseChatUsage(rawUsage);
  const usage = parsed ?? estimateChatUsage(fallback.promptChars, fallback.outputChars);
  return {
    source: "chat",
    usd: chatCostUsd(usage),
    basis: parsed ? "usage" : "estimated",
    units: {
      prompt_tokens: usage.promptTokens,
      cached_tokens: usage.cachedTokens,
      completion_tokens: usage.completionTokens,
      reasoning_tokens: usage.reasoningTokens,
    },
  };
}

export function sttCostUsd(audioSeconds: number): number {
  return roundUsd((seconds(audioSeconds) / 3600) * XAI_RATES.sttRestPerHour);
}

/** Phone recordings run about 64 kbps (8,000 bytes a second). Only used when nothing better is known. */
const BYTES_PER_SECOND = 8_000;
/** One answer is never billed past 10 minutes here; the upload limits keep real answers shorter. */
const MAX_ANSWER_SECONDS = 600;

/**
 * Seconds of audio for one speech-to-text call: xAI's reported duration first, then the
 * phone's own timer, then the file size.
 */
export function sttEntry(input: { reportedSec?: number | null; clientMs?: number | null; bytes: number }): CostEntry {
  let audioSeconds = seconds(input.reportedSec);
  let basis: CostBasis = "duration";
  if (!audioSeconds) {
    audioSeconds = seconds(input.clientMs) / 1000;
    basis = "client_duration";
  }
  if (!audioSeconds) {
    audioSeconds = count(input.bytes) / BYTES_PER_SECOND;
    basis = "bytes";
  }
  audioSeconds = Math.min(audioSeconds, MAX_ANSWER_SECONDS);
  return { source: "stt", usd: sttCostUsd(audioSeconds), basis, units: { seconds: Math.round(audioSeconds * 10) / 10 } };
}

export function ttsCostUsd(chars: number): number {
  return roundUsd((count(chars) / 1_000_000) * XAI_RATES.ttsPerMillionChars);
}

export function ttsEntry(text: string): CostEntry {
  const chars = text.length;
  return { source: "tts", usd: ttsCostUsd(chars), basis: "chars", units: { chars } };
}

export function realtimeCostUsd(voiceSeconds: number, textInputs = 0): number {
  return roundUsd((seconds(voiceSeconds) / 60) * XAI_RATES.realtimePerMinute + count(textInputs) * XAI_RATES.realtimePerTextInput);
}

/** Slack on top of the chosen interview length before the server stops believing the clock. */
const LIVE_GRACE_SECONDS = 5 * 60;

/**
 * Minutes on the live voice line. The phone reports how long the line was open; the server
 * never accepts more than the time since it handed out the voice pass, or the interview length
 * plus a little slack. Without a phone figure, fall back to the session's start and end times.
 */
export function liveVoiceSeconds(input: {
  clientMs?: number | null;
  startedAt?: string | null;
  endedAt?: string | null;
  mintedAtMs: number;
  nowMs: number;
  lengthMinutes: number;
}): { seconds: number; basis: CostBasis } {
  const serverSeconds = Math.max(0, (input.nowMs - input.mintedAtMs) / 1000);
  const cap = Math.max(0, input.lengthMinutes) * 60 + LIVE_GRACE_SECONDS;
  let reported = seconds(input.clientMs) / 1000;
  let basis: CostBasis = "client_duration";
  if (!reported && input.startedAt && input.endedAt) {
    reported = Math.max(0, (Date.parse(input.endedAt) - Date.parse(input.startedAt)) / 1000) || 0;
    basis = "duration";
  }
  if (!reported) {
    reported = serverSeconds;
    basis = "duration";
  }
  return { seconds: Math.round(Math.min(reported, serverSeconds, cap) * 10) / 10, basis };
}

export function realtimeEntry(input: { seconds: number; textInputs: number; basis: CostBasis }): CostEntry {
  const textInputs = Math.min(count(input.textInputs), 60);
  return {
    source: "realtime",
    usd: realtimeCostUsd(input.seconds, textInputs),
    basis: input.basis,
    units: { seconds: input.seconds, text_inputs: textInputs },
  };
}

/** Add up the recorded charges for one session into the three parts the debrief shows. */
export function summarizeSessionCost(
  mode: SessionMode,
  rows: Array<{ source: string; usd: number | string | null }>,
  now: Date = new Date(),
): SessionCost {
  const totals: Record<CostPartName, number> = { transcription: 0, coaching: 0, voice: 0 };
  const seen: Record<CostPartName, boolean> = { transcription: false, coaching: false, voice: false };
  for (const row of rows) {
    const source = row.source as CostSource;
    if (!(source in SOURCE_PART)) continue;
    const part = SOURCE_PART[source];
    totals[part] += Math.max(0, Number(row.usd) || 0);
    seen[part] = true;
  }
  const status = (part: CostPartName): CostPartStatus => {
    if (seen[part]) return "charged";
    // The live voice rate already covers writing out what he says.
    if (part === "transcription" && mode === "live" && seen.voice) return "included";
    return "unused";
  };
  const part = (name: CostPartName) => ({ usd: roundUsd(totals[name]), status: status(name) });
  const transcription = part("transcription");
  const coaching = part("coaching");
  const voice = part("voice");
  return {
    totalUsd: roundUsd(transcription.usd + coaching.usd + voice.usd),
    transcription,
    coaching,
    voice,
    estimate: true,
    computedAt: now.toISOString(),
  };
}
