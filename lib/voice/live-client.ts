import { downsampleToRate, pcm16ToBase64, PcmPlayer } from "@/lib/voice/audio";

export type LiveNotice =
  | { type: "status"; status: "live" | "error"; message?: string }
  | { type: "caption"; text: string }
  | { type: "assistant"; speaking: boolean; text?: string }
  | { type: "user-transcript"; itemId: string; text: string }
  | { type: "speech-started"; itemId?: string }
  /** The server turned a stretch of his speech into a conversation item (its words may come later). */
  | { type: "speech-item"; itemId: string };

/**
 * Realtime transcription model. Per xAI's realtime docs (checked Nov 2026), the cumulative
 * conversation.item.input_audio_transcription.updated events are "only emitted when
 * audio.input.transcription.model is set to grok-transcribe"; .completed comes either way.
 */
export const REALTIME_TRANSCRIBE_MODEL = "grok-transcribe";

/** The session.update sent once the socket opens. */
export function liveSessionUpdate(voice: string, instructions: string) {
  return {
    type: "session.update",
    session: {
      voice,
      instructions,
      turn_detection: { type: "server_vad" },
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          // The model turns on live (.updated) transcripts; the hint keeps them in English.
          transcription: { model: REALTIME_TRANSCRIBE_MODEL, language_hint: "en" },
        },
        output: { format: { type: "audio/pcm", rate: 24000 } },
      },
    },
  };
}

/** Speech events from the server, as notices. Item ids let late words find their answer. */
export function speechNotice(event: { type?: unknown; item_id?: unknown }): LiveNotice | null {
  const itemId = typeof event.item_id === "string" && event.item_id ? event.item_id : undefined;
  if (event.type === "input_audio_buffer.speech_started") return itemId ? { type: "speech-started", itemId } : { type: "speech-started" };
  if (event.type === "input_audio_buffer.committed" && itemId) return { type: "speech-item", itemId };
  return null;
}

type LiveOptions = {
  token: string;
  wsUrl: string;
  instructions: string;
  voice: string;
  onNotice: (notice: LiveNotice) => void;
};

export class LiveCoach {
  private socket: WebSocket | null = null;
  private player: PcmPlayer | null = null;
  private context: AudioContext | null = null;
  private worklet: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private pending = new Float32Array(0);
  private sentReady = false;
  private openedQuestion = false;
  private caption = "";
  private closed = false;
  private openedAt: number | null = null;
  private closedAt: number | null = null;
  private textInputs = 0;

  constructor(private options: LiveOptions) {}

  async start(stream: MediaStream) {
    this.context = new AudioContext();
    // Safari starts an AudioContext suspended when it isn't created inside a tap.
    if (this.context.state === "suspended") await this.context.resume().catch(() => undefined);
    this.player = new PcmPlayer(this.context, 24000);
    const url = this.options.wsUrl.includes("model=")
      ? this.options.wsUrl
      : `${this.options.wsUrl}?model=grok-voice-latest`;
    this.socket = new WebSocket(url, [`xai-client-secret.${this.options.token}`]);
    this.socket.addEventListener("open", () => {
      this.openedAt = performance.now();
    });
    this.socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.onMessage(event.data);
    });
    this.socket.addEventListener("error", () => {
      this.options.onNotice({ type: "status", status: "error", message: "The interviewer lost the connection." });
    });
    this.socket.addEventListener("close", () => {
      if (this.openedAt != null && this.closedAt == null) this.closedAt = performance.now();
      if (!this.closed) {
        this.options.onNotice({ type: "status", status: "error", message: "The interview connection closed." });
      }
    });

    await this.attachMic(stream);
    window.setTimeout(() => {
      if (!this.sentReady && !this.closed) {
        this.options.onNotice({
          type: "status",
          status: "error",
          message: "The interviewer didn't pick up. Try again in a moment.",
        });
      }
    }, 8000);
  }

  cutIn(line: string) {
    this.textInputs += 1;
    this.send({
      type: "conversation.item.create",
      item: {
        type: "force_message",
        role: "assistant",
        interruptible: false,
        content: [{ type: "output_text", text: line }],
      },
    });
    this.caption = line;
    this.options.onNotice({ type: "caption", text: line });
    this.options.onNotice({ type: "assistant", speaking: true, text: line });
  }

  /** How long the voice line was open, and text lines sent into it. Used for the cost estimate. */
  usage(): { voiceMs: number; textInputs: number } {
    if (this.openedAt == null) return { voiceMs: 0, textInputs: this.textInputs };
    const end = this.closedAt ?? performance.now();
    return { voiceMs: Math.max(0, Math.round(end - this.openedAt)), textInputs: this.textInputs };
  }

  close() {
    if (this.openedAt != null && this.closedAt == null) this.closedAt = performance.now();
    this.closed = true;
    this.worklet?.disconnect();
    this.processor?.disconnect();
    this.socket?.close();
    void this.context?.close();
  }

  private async attachMic(stream: MediaStream) {
    if (!this.context) return;
    const source = this.context.createMediaStreamSource(stream);
    const rate = this.context.sampleRate;
    const push = (frame: Float32Array) => this.collect(frame, rate);
    try {
      await this.context.audioWorklet.addModule("/pcm-worklet.js");
      const node = new AudioWorkletNode(this.context, "pcm-capture");
      node.port.onmessage = (event: MessageEvent<Float32Array>) => push(event.data);
      source.connect(node);
      this.worklet = node;
    } catch {
      const processor = this.context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => push(new Float32Array(event.inputBuffer.getChannelData(0)));
      source.connect(processor);
      processor.connect(this.context.destination);
      this.processor = processor;
    }
  }

  private collect(frame: Float32Array, inputRate: number) {
    if (!this.sentReady || this.closed) return;
    const merged = new Float32Array(this.pending.length + frame.length);
    merged.set(this.pending, 0);
    merged.set(frame, this.pending.length);
    const samplesPerChunk = Math.floor(inputRate * 0.1);
    if (merged.length < samplesPerChunk) {
      this.pending = merged;
      return;
    }
    const chunk = merged.subarray(0, samplesPerChunk);
    this.pending = merged.subarray(samplesPerChunk);
    const pcm = downsampleToRate(chunk, inputRate, 24000);
    this.send({ type: "input_audio_buffer.append", audio: pcm16ToBase64(pcm) });
  }

  private send(payload: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }

  private onMessage(raw: string) {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(event.type ?? "");

    if (type === "error") {
      this.options.onNotice({ type: "status", status: "error", message: "The interviewer hit a problem. End and try again." });
      return;
    }

    if (type === "session.created") {
      this.send(liveSessionUpdate(this.options.voice, this.options.instructions));
      return;
    }

    if (type === "session.updated" && !this.sentReady) {
      this.sentReady = true;
      this.options.onNotice({ type: "status", status: "live" });
      if (!this.openedQuestion) {
        this.openedQuestion = true;
        this.send({
          type: "response.create",
          response: { instructions: "Ask the first behavioral question now. One question only." },
        });
      }
      return;
    }

    const speech = speechNotice(event);
    if (speech) this.options.onNotice(speech);

    if (type === "conversation.item.input_audio_transcription.updated" || type === "conversation.item.input_audio_transcription.completed") {
      // "updated" carries the whole transcript so far for that item.
      const text = typeof event.transcript === "string" ? event.transcript : "";
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      if (text) this.options.onNotice({ type: "user-transcript", itemId, text });
    }

    if (type === "response.created") {
      this.caption = "";
      this.options.onNotice({ type: "assistant", speaking: true });
    }

    if (type === "response.output_audio_transcript.delta" || type === "response.audio_transcript.delta") {
      const delta = typeof event.delta === "string" ? event.delta : "";
      this.caption += delta;
      this.options.onNotice({ type: "caption", text: this.caption });
    }

    if (type === "response.output_audio_transcript.done" || type === "response.audio_transcript.done") {
      const text = typeof event.transcript === "string" ? event.transcript : this.caption;
      this.caption = text;
      this.options.onNotice({ type: "caption", text });
      this.options.onNotice({ type: "assistant", speaking: true, text });
    }

    if (type === "response.output_audio.delta" || type === "response.audio.delta") {
      if (typeof event.delta === "string") this.player?.push(event.delta);
    }

    if (type === "response.done") {
      this.options.onNotice({ type: "assistant", speaking: false, text: this.caption });
    }
  }
}
