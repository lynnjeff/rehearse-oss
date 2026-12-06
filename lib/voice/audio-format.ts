/**
 * Work out what kind of audio a recording really is, so the speech-to-text
 * upload carries a matching file name and type. iPhone Safari records
 * audio/mp4 (AAC), Chrome and Firefox record audio/webm (Opus).
 */

export type AudioFormat = { mime: string; ext: string };

const BY_MIME: Array<[RegExp, AudioFormat]> = [
  [/^audio\/webm|^video\/webm/, { mime: "audio/webm", ext: "webm" }],
  [/^audio\/(mp4|m4a|x-m4a)|^video\/mp4/, { mime: "audio/mp4", ext: "m4a" }],
  [/^audio\/(aac|x-aac)/, { mime: "audio/aac", ext: "aac" }],
  [/^audio\/(ogg|opus)/, { mime: "audio/ogg", ext: "ogg" }],
  [/^audio\/(wav|x-wav|wave|vnd\.wave)/, { mime: "audio/wav", ext: "wav" }],
  [/^audio\/(mpeg|mp3)/, { mime: "audio/mpeg", ext: "mp3" }],
  [/^video\/quicktime/, { mime: "video/quicktime", ext: "mov" }],
];

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let index = start; index < start + length && index < bytes.length; index += 1) out += String.fromCharCode(bytes[index] ?? 0);
  return out;
}

/** Read the container from the first bytes. Returns null when it isn't recognised. */
export function sniffAudio(bytes: Uint8Array): AudioFormat | null {
  if (bytes.length < 12) return null;
  if (ascii(bytes, 4, 4) === "ftyp") {
    const brand = ascii(bytes, 8, 4);
    if (brand === "qt  ") return { mime: "video/quicktime", ext: "mov" };
    return { mime: "audio/mp4", ext: "m4a" };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { mime: "audio/webm", ext: "webm" };
  if (ascii(bytes, 0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE") return { mime: "audio/wav", ext: "wav" };
  if (ascii(bytes, 0, 4) === "fLaC") return { mime: "audio/flac", ext: "flac" };
  if (ascii(bytes, 0, 3) === "ID3") return { mime: "audio/mpeg", ext: "mp3" };
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) return { mime: "audio/aac", ext: "aac" };
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return { mime: "audio/mpeg", ext: "mp3" };
  return null;
}

/** The bytes win over the label the browser gave; the label is the fallback. */
export function describeAudio(bytes: Uint8Array, claimedMime: string): AudioFormat | null {
  const sniffed = sniffAudio(bytes);
  if (sniffed) return sniffed;
  const claimed = (claimedMime || "").toLowerCase().trim();
  for (const [pattern, format] of BY_MIME) if (pattern.test(claimed)) return format;
  return null;
}

/** Recorder types in order of preference. Safari on iPhone only takes the mp4 ones. */
export const RECORDER_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/aac",
] as const;

export function pickRecorderType(isSupported: (type: string) => boolean): string {
  for (const type of RECORDER_TYPES) {
    try {
      if (isSupported(type)) return type;
    } catch {
      // Some browsers throw for unknown types.
    }
  }
  return "";
}
