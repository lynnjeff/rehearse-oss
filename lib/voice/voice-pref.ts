import { DEFAULT_LIVE_VOICE, parseLiveVoice, type LiveVoiceId } from "@/lib/voice/voices";

/** Kept on this phone, like the rest of the practice setup. */
export const LIVE_VOICE_KEY = "rehearse-live-voice";

type KeyStore = Pick<Storage, "getItem" | "setItem">;

function browserStore(): KeyStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The saved voice, checked against the allowed list. Eve when nothing (or something odd) is saved. */
export function readLiveVoice(store: KeyStore | null = browserStore()): LiveVoiceId {
  if (!store) return DEFAULT_LIVE_VOICE;
  try {
    return parseLiveVoice(store.getItem(LIVE_VOICE_KEY));
  } catch {
    return DEFAULT_LIVE_VOICE;
  }
}

export function saveLiveVoice(voice: LiveVoiceId, store: KeyStore | null = browserStore()): void {
  if (!store) return;
  try {
    store.setItem(LIVE_VOICE_KEY, parseLiveVoice(voice));
  } catch {
    // Private mode or full storage: the choice still holds for this visit.
  }
}
