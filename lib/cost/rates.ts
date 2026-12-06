import "server-only";

/**
 * xAI list prices used for the per-session cost estimate. This is the only place rates live.
 * Server only: the "server-only" import makes the build fail if a client component imports it,
 * and lib/security/client-source.test.ts checks client folders don't reference lib/cost math.
 *
 * Checked against https://docs.x.ai/developers/pricing on 2026-11-20. Update here when xAI changes a price.
 */
export const XAI_RATES = {
  /** Speech to Text, REST (record first, send after): $0.10 per hour of audio. */
  sttRestPerHour: 0.1,
  /** grok-4.7 text, prompts under 200k tokens. Reasoning tokens bill as output. */
  chat: {
    model: "grok-4.7",
    inputPerMillion: 2.0,
    cachedInputPerMillion: 0.5,
    outputPerMillion: 6.0,
    /** Prompts at or above this many tokens bill every token at the long-context rate. */
    longContextThreshold: 200_000,
    longInputPerMillion: 4.0,
    longCachedInputPerMillion: 1.0,
    longOutputPerMillion: 12.0,
  },
  /** Speech to Speech (grok-voice-3.0 / grok-voice-latest): per minute, plus per text input. */
  realtimePerMinute: 0.08,
  realtimePerTextInput: 0.004,
  /** Text to Speech: $15 per million characters. */
  ttsPerMillionChars: 15.0,
} as const;
