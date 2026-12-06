"use client";

import { useEffect, useRef, useState } from "react";
import { claimOnce } from "@/lib/run-once";
import { postSessionWithRetry } from "@/lib/sessions/save-client";
import { useRouter } from "next/navigation";
import { TimerRing } from "@/components/timer-ring";
import { finalizeAnswer, measurementDebrief } from "@/lib/debrief/local";
import { countFillers } from "@/lib/metrics/fillers";
import { countWords, wordsPerMinute } from "@/lib/metrics/wpm";
import { AnswerMeter } from "@/lib/metrics/meter";
import { queueSession, saveLocalSession } from "@/lib/offline/store";
import { currentPracticeId, startPracticeId } from "@/lib/interview/practice-id";
import { CUT_IN_LINE, type AnswerDraft, type Setup, type StoredSession } from "@/lib/types";
import { attitudeTitle } from "@/lib/interview/content";
import { playEncodedAudio, speakWithBrowser } from "@/lib/voice/audio";
import { captureMessage, isCaptureIssue, issueFromReason, type CaptureIssue, type CaptureReason } from "@/lib/voice/capture";
import { postTurn } from "@/lib/interview/turn-client";
import { AnswerRecorder, browserRecognitionUsable, type RecordingResult } from "@/lib/voice/recorder";

type Turn = { role: "interviewer" | "candidate"; text: string };

export function QuestionScreen({ setup }: { setup?: Setup }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"prep" | "listen" | "ask" | "blocked">("prep");
  const [message, setMessage] = useState("Getting the first question…");
  const [caption, setCaption] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [cutIn, setCutIn] = useState(false);
  const [fillers, setFillers] = useState(0);
  const [wpm, setWpm] = useState(0);
  const [pauses, setPauses] = useState(0);
  const meterRef = useRef<AnswerMeter | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<AnswerRecorder | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const captureIssue = useRef<CaptureIssue | undefined>(undefined);
  const captureReason = useRef<CaptureReason | undefined>(undefined);
  const [notice, setNotice] = useState("");
  const [canSave, setCanSave] = useState(false);
  const heard = useRef("");
  const answers = useRef<AnswerDraft[]>([]);
  const history = useRef<Turn[]>([]);
  const started = useRef<number | null>(null);
  const sessionStart = useRef(new Date().toISOString());
  const remaining = useRef((setup?.lengthMinutes ?? 20) * 60_000);
  const cut = useRef(false);
  const listening = useRef(false);
  const savingOnce = useRef(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!setup) return;
    let stop = false;
    const run = async () => {
      await Promise.resolve();
      if (stop) return;
      if (!navigator.onLine) {
        setPhase("blocked");
        setMessage("You're offline. Question-by-question still needs a connection for the interviewer. A single practice question can track time, pace, and fillers on this phone.");
        return;
      }
      startPracticeId();
      const opening = await ask([], "", false);
      if (stop) return;
      if (!opening.ok) {
        setPhase("blocked");
        setMessage(opening.message);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
        streamRef.current = stream;
        const meter = new AnswerMeter(stream);
        meter.start();
        meterRef.current = meter;
      } catch {
        setPhase("blocked");
        setMessage("Rehearse needs the microphone to hear the answer.");
        return;
      }
      await speak(opening);
      if (stop) return;
      beginAnswer(opening.question);
    };
    void run();
    const clock = window.setInterval(() => {
      if (started.current == null || phase === "ask") return;
      const elapsed = performance.now() - started.current;
      setElapsedMs(elapsed);
      const snap = meterRef.current?.snapshot();
      setPauses(snap?.longPauses ?? 0);
      const words = countWords(heard.current);
      setWpm(wordsPerMinute(words, elapsed));
      setFillers(countFillers(heard.current).total);
      if (listening.current) remaining.current = Math.max(0, remaining.current - 250);
      if (elapsed > 120_000 && !cut.current) {
        cut.current = true;
        setCutIn(true);
        void speakWithBrowser(CUT_IN_LINE);
      }
    }, 250);
    return () => {
      stop = true;
      window.clearInterval(clock);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      void meterRef.current?.stop();
    };
    // One interview per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function beginAnswer(question: string) {
    setCaption(question);
    setPhase("listen");
    listening.current = true;
    setElapsedMs(0);
    setCutIn(false);
    cut.current = false;
    heard.current = "";
    started.current = performance.now();
    meterRef.current?.resetAnswer();
    const stream = streamRef.current;
    if (!stream) return;
    const recorder = new AnswerRecorder();
    recorderRef.current = recorder.start(stream) ? recorder : null;
    startRecognition();
  }

  function startRecognition() {
    const host = window as Window & { webkitSpeechRecognition?: new () => SpeechRecognition };
    const Ctor = browserRecognitionUsable() ? window.SpeechRecognition ?? host.webkitSpeechRecognition : undefined;
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      let text = "";
      for (let index = 0; index < event.results.length; index += 1) text += event.results[index]?.[0]?.transcript ?? "";
      heard.current = text;
    };
    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch {
      // The recording is the main path.
    }
  }

  async function finishAnswer() {
    if (!setup || started.current == null) return;
    setPhase("ask");
    listening.current = false;
    const duration = performance.now() - started.current;
    started.current = null;
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    const recording: RecordingResult = recorderRef.current
      ? await recorderRef.current.finish()
      : { blob: new Blob([]), reason: "recorder_unavailable" };
    recorderRef.current = null;
    const blob = recording.blob;
    const snap = meterRef.current?.snapshot();
    const audioBase64 = blob.size ? await blobToBase64(blob) : undefined;
    const missing = !blob.size && !heard.current.trim() ? (recording.reason ?? "empty_recording") : undefined;
    const turn = await ask(history.current, heard.current, duration > 120_000, audioBase64, blob.type, duration, Boolean(missing));
    const transcript = turn.ok ? turn.transcript : heard.current;
    if (turn.ok && turn.captureIssue) {
      captureIssue.current = turn.captureIssue;
      captureReason.current =
        missing ?? (turn.captureIssue === "no_speech" ? "no_speech" : turn.captureIssue === "no_recording" ? "empty_recording" : "stt_error");
      setNotice(turn.notice || captureMessage(turn.captureIssue));
    } else if (turn.ok && missing && !transcript.trim()) {
      // An older server that doesn't know the recording was missing: still say so plainly.
      captureIssue.current = issueFromReason(missing);
      captureReason.current = missing;
      setNotice(captureMessage(captureIssue.current));
    } else {
      setNotice("");
    }
    if (!turn.ok && !transcript.trim()) {
      captureIssue.current = captureIssue.current ?? (missing ? issueFromReason(missing) : "failed");
      captureReason.current = captureReason.current ?? missing ?? turn.reason;
    }
    const answer = finalizeAnswer({
      position: answers.current.length + 1,
      question: caption,
      transcript,
      durationMs: duration,
      longPauses: snap?.longPauses ?? 0,
      pauseMs: snap?.pauseMs ?? [],
      volumeSteadiness: snap?.volumeSteadiness ?? 1,
      pitchSteadiness: snap?.pitchSteadiness ?? 1,
    });
    answers.current.push(answer);
    history.current.push({ role: "interviewer", text: caption }, { role: "candidate", text: transcript });
    if (!turn.ok) {
      // Say why the interview stopped instead of jumping straight to the notes.
      recorderRef.current = null;
      setPhase("blocked");
      setCanSave(true);
      setMessage(`${turn.message} Your answers so far are kept.`);
      return;
    }
    if (remaining.current <= 0) {
      await saveAndLeave();
      return;
    }
    await speak(turn);
    beginAnswer(turn.question);
  }

  async function saveAndLeave() {
    if (!setup || !claimOnce(savingOnce)) return;
    setSaving(true);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    const measured = measurementDebrief(answers.current, "session", captureIssue.current);
    const debrief = captureReason.current ? { ...measured, captureReason: captureReason.current } : measured;
    const session: StoredSession = {
      id: `local-${crypto.randomUUID()}`,
      mode: "question",
      targetRole: setup.role,
      lengthMinutes: setup.lengthMinutes,
      attitude: setup.attitude,
      startedAt: sessionStart.current,
      endedAt: new Date().toISOString(),
      overallScore: debrief.overallScore,
      debrief,
      answers: answers.current,
      practiceId: currentPracticeId() ?? undefined,
      ...(captureIssue.current ? { captureIssue: captureIssue.current } : {}),
      ...(captureReason.current ? { captureReason: captureReason.current } : {}),
    };
    const saved = await postSessionWithRetry(session);
    if (saved) {
      await saveLocalSession(saved);
      router.push(`/debrief/${saved.id}`);
      return;
    }
    await queueSession(session);
    await saveLocalSession(session);
    router.push(`/debrief/${session.id}`);
  }

  if (phase === "blocked" || phase === "prep") {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-night px-6 py-8 text-white">
        <p className="font-serif text-3xl">Rehearse</p>
        <p className="mt-6 text-lg leading-relaxed" role="status">{message}</p>
        {canSave ? (
          <button type="button" className="mt-8 h-12 rounded-2xl bg-coral font-bold text-white disabled:opacity-60" disabled={saving} onClick={() => void saveAndLeave()}>
            {saving ? "Saving your review…" : "See my notes"}
          </button>
        ) : null}
        <button type="button" className={`${canSave ? "mt-3" : "mt-8"} h-12 rounded-2xl bg-white font-bold text-night`} onClick={() => router.push("/")}>
          Back home
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-night px-5 pt-5 pb-[env(safe-area-inset-bottom)] text-white">
      <button type="button" className="text-left text-sm font-bold disabled:opacity-40" disabled={saving} onClick={() => void saveAndLeave()}>
        {saving ? "Saving your review…" : "‹ Interview"}
      </button>
      <p className="mt-6 text-[11px] font-bold tracking-[0.14em] text-coral">
        {attitudeTitle(setup?.attitude ?? "neutral").toUpperCase()} · QUESTION BY QUESTION
      </p>
      <h1 className="mt-2 text-[26px] font-semibold leading-snug">{phase === "ask" ? "Next question is on the way…" : caption}</h1>
      <div className="mt-4 flex justify-center">
        <TimerRing elapsedMs={elapsedMs} size={220} />
      </div>
      {cutIn ? (
        <div className="rounded-[18px] bg-night-card px-4 py-3 text-sm">You&apos;ve gone past 2:00 — wrap up. {CUT_IN_LINE}</div>
      ) : null}
      {notice ? (
        <div className="mt-2 rounded-[18px] bg-night-card px-4 py-3 text-sm" role="status">
          {notice}
        </div>
      ) : null}
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Stat label="PACE" value={String(wpm)} note="words / min" />
        <Stat label="FILLERS" value={String(fillers)} note="um, like…" />
        <Stat label="PAUSES" value={String(pauses)} note="longer than 2s" />
      </div>
      <div className="mt-auto flex flex-col items-center pb-8">
        <button
          type="button"
          disabled={phase !== "listen"}
          onClick={() => void finishAnswer()}
          className="grid h-16 w-16 place-items-center rounded-full bg-coral disabled:opacity-40"
          aria-label="Finish this answer"
        >
          <span className="h-5 w-5 rounded-sm bg-white" />
        </button>
        <p className="mt-2 text-sm text-white/70">{phase === "ask" ? "One moment" : "That's my answer"}</p>
        <p className="mt-3 text-center text-xs text-white/50">Ring is green to 1:30, amber to 2:00, red after. No pause once you start.</p>
      </div>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl bg-white/5 px-2 py-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.12em] text-white/50">{label}</p>
      <p className="font-serif text-3xl">{value}</p>
      <p className="text-[11px] text-white/50">{note}</p>
    </div>
  );
}

async function ask(
  history: Turn[],
  transcript: string,
  ranLong: boolean,
  audioBase64?: string,
  audioMime?: string,
  audioMs?: number,
  recordingMissing?: boolean,
): Promise<
  | { ok: true; question: string; transcript: string; audioBase64: string | null; captureIssue?: CaptureIssue; notice?: string }
  | { ok: false; message: string; reason: CaptureReason }
> {
  const setup = readSetup();
  const posted = await postTurn({
    role: setup?.role,
    attitude: setup?.attitude,
    lengthMinutes: setup?.lengthMinutes,
    practiceId: currentPracticeId(),
    history,
    transcript,
    ranLong,
    audioBase64,
    audioMime,
    audioMs: audioMs ? Math.round(audioMs) : undefined,
    ...(recordingMissing ? { recordingMissing: true } : {}),
  });
  if (posted.kind === "network") {
    return { ok: false, reason: "network", message: "Rehearse couldn't reach the interviewer just now. Check your connection and try again." };
  }
  const response = posted.response;
  const body = (await response.json().catch(() => null)) as {
    connected?: boolean;
    message?: string;
    question?: string;
    transcript?: string;
    audioBase64?: string | null;
    captureIssue?: unknown;
    notice?: string | null;
    limited?: boolean;
  } | null;
  if (!response.ok || !body || body.connected === false || !body.question) {
    const fallback =
      response.status === 413
        ? captureMessage("too_long")
        : response.ok
          ? "AI coach not connected yet"
          : "Rehearse couldn't reach the interviewer just now. Check your connection and try again.";
    const reason: CaptureReason =
      response.status === 401 ? "http_401" : body?.limited || response.status === 429 ? "limit" : "stt_error";
    return { ok: false, reason, message: body?.message || fallback };
  }
  return {
    ok: true,
    question: body.question,
    transcript: body.transcript ?? transcript,
    audioBase64: body.audioBase64 ?? null,
    captureIssue: isCaptureIssue(body.captureIssue) ? body.captureIssue : undefined,
    notice: body.notice ?? undefined,
  };
}

function readSetup(): Setup | undefined {
  const raw = sessionStorage.getItem("rehearse-active-setup");
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Setup;
  } catch {
    return undefined;
  }
}

async function speak(turn: { question: string; audioBase64?: string | null }) {
  if (turn.audioBase64) {
    try {
      await playEncodedAudio(turn.audioBase64);
      return;
    } catch {
      // The browser voice is the fallback.
    }
  }
  await speakWithBrowser(turn.question);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const size = 0x8000;
  for (let index = 0; index < bytes.length; index += size) {
    binary += String.fromCharCode(...bytes.subarray(index, index + size));
  }
  return btoa(binary);
}
