import { describe, expect, it } from "vitest";
import { liveSessionUpdate, REALTIME_TRANSCRIBE_MODEL, speechNotice } from "@/lib/voice/live-client";

describe("live session setup", () => {
  it("turns on live transcripts with grok-transcribe and keeps the English hint", () => {
    const update = liveSessionUpdate("eve", "Be the interviewer.");
    expect(REALTIME_TRANSCRIBE_MODEL).toBe("grok-transcribe");
    expect(update.session.audio.input.transcription).toEqual({ model: "grok-transcribe", language_hint: "en" });
    expect(update.session.turn_detection).toEqual({ type: "server_vad" });
    expect(update.session.audio.input.format).toEqual({ type: "audio/pcm", rate: 24000 });
  });

  it("passes the speech item id along so late words find their answer", () => {
    expect(speechNotice({ type: "input_audio_buffer.speech_started", item_id: "item_1" })).toEqual({ type: "speech-started", itemId: "item_1" });
    expect(speechNotice({ type: "input_audio_buffer.speech_started" })).toEqual({ type: "speech-started" });
    expect(speechNotice({ type: "input_audio_buffer.committed", item_id: "item_1" })).toEqual({ type: "speech-item", itemId: "item_1" });
    expect(speechNotice({ type: "input_audio_buffer.committed" })).toBeNull();
    expect(speechNotice({ type: "response.created" })).toBeNull();
  });
});
