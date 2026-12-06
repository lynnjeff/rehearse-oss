/** One line per request, so a failed answer always leaves a trace. Sizes and codes only: never words or IDs. */
export type TranscribeLog = {
  status: number;
  outcome: "ok" | "unauthorized" | "unconfigured" | "too_long" | "bad_form" | "empty" | "limit" | "no_speech" | "stt_error";
  bytes: number;
  mime: string;
  durationMs: number;
  ms: number;
};

export function logTranscribe(log: TranscribeLog) {
  const mime = (log.mime || "none").toLowerCase().replace(/[^a-z0-9/;=.+ -]/g, "").slice(0, 40);
  const line = { ...log, mime };
  if (log.outcome === "ok") console.info("[transcribe] result", JSON.stringify(line));
  else console.warn("[transcribe] result", JSON.stringify(line));
}
