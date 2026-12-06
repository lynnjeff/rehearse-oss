/** The live interviewer voices Rehearse offers. The server only ever sends one of these ids to xAI. */
export const LIVE_VOICES = [
  { id: "eve", name: "Eve", accent: "British" },
  { id: "rex", name: "Rex", accent: "American" },
  { id: "sal", name: "Sal", accent: "American" },
  { id: "ara", name: "Ara", accent: "American" },
] as const;

export type LiveVoiceId = (typeof LIVE_VOICES)[number]["id"];

export const LIVE_VOICE_IDS: readonly LiveVoiceId[] = LIVE_VOICES.map((voice) => voice.id);
export const DEFAULT_LIVE_VOICE: LiveVoiceId = "eve";

/** Any value in, one of the four voice ids out. Anything unknown (or not a string) becomes Eve. */
export function parseLiveVoice(value: unknown): LiveVoiceId {
  return typeof value === "string" && (LIVE_VOICE_IDS as readonly string[]).includes(value) ? (value as LiveVoiceId) : DEFAULT_LIVE_VOICE;
}
