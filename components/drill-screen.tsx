"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { claimOnce } from "@/lib/run-once";
import { postSessionWithRetry } from "@/lib/sessions/save-client";
import { useRouter } from "next/navigation";
import { TimerRing } from "@/components/timer-ring";
import { useOnline } from "@/components/use-online";
import { finalizeAnswer, measurementDebrief } from "@/lib/debrief/local";
import { countFillers } from "@/lib/metrics/fillers";
import { AnswerMeter } from "@/lib/metrics/meter";
import { countWords, wordsPerMinute } from "@/lib/metrics/wpm";
import { queueSession, saveLocalSession } from "@/lib/offline/store";
import { currentRole } from "@/lib/interview/active-setup";
import { startPracticeId } from "@/lib/interview/practice-id";
import type { StoredSession } from "@/lib/types";
import { AnswerRecorder, browserRecognitionUsable, transcribeOnServer, type RecordingResult } from "@/lib/voice/recorder";
import { captureWords } from "@/lib/voice/capture-flow";
import { cx } from "@/lib/utils";

export function DrillScreen({
  question,
  category,
  preview,
}: {
  question: string;
  category: string;
  preview?: { elapsedMs: number; wpm: number; fillers: number; pauses: number; offline?: boolean };
}) {
  const router = useRouter();
  const online = useOnline();
  const [elapsedMs, setElapsedMs] = useState(preview?.elapsedMs ?? 0);
  const [paused, setPaused] = useState(false);
  const [wpm, setWpm] = useState(preview?.wpm ?? 0);
  const [fillers, setFillers] = useState(preview?.fillers ?? 0);
  const [pauses, setPauses] = useState(preview?.pauses ?? 0);
  const [ready, setReady] = useState(Boolean(preview));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingOnce = useRef(false);
  const [liveWords, setLiveWords] = useState(true);
  const meterRef = useRef<AnswerMeter | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const started = useRef<number | null>(null);
  const accumulated = useRef(0);
  const heard = useRef("");
  const recorderRef = useRef<AnswerRecorder | null>(null);

  useEffect(() => {
    if (preview) return;
    let stop = false;
    const boot = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
        if (stop) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const meter = new AnswerMeter(stream);
        meter.start();
        meterRef.current = meter;
        // Record the answer so the server can write out the words. Safari's
        // speech recognition hears nothing in a Home Screen app.
        const recorder = new AnswerRecorder();
        if (recorder.start(stream)) recorderRef.current = recorder;
        started.current = performance.now();
        setReady(true);
        const host = window as Window & { webkitSpeechRecognition?: new () => SpeechRecognition };
        const Ctor = browserRecognitionUsable() ? window.SpeechRecognition ?? host.webkitSpeechRecognition : undefined;
        if (!Ctor) setLiveWords(false);
        if (Ctor) {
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
          } catch {
            // The recording above is the main path.
          }
        }
      } catch {
        setError("Rehearse needs the microphone for this practice. Allow it and try again.");
      }
    };
    void boot();
    const clock = window.setInterval(() => {
      if (started.current == null || meterRef.current?.paused) return;
      const elapsed = accumulated.current + (performance.now() - started.current);
      setElapsedMs(elapsed);
      const snap = meterRef.current?.snapshot();
      setPauses(snap?.longPauses ?? 0);
      const words = countWords(heard.current);
      setWpm(wordsPerMinute(words, elapsed));
      setFillers(countFillers(heard.current).total);
    }, 200);
    return () => {
      stop = true;
      window.clearInterval(clock);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      void meterRef.current?.stop();
    };
  }, [preview]);

  function togglePause() {
    if (!meterRef.current || started.current == null) return;
    if (!paused) {
      accumulated.current += performance.now() - started.current;
      meterRef.current.paused = true;
      recorderRef.current?.pause();
      setPaused(true);
    } else {
      started.current = performance.now();
      meterRef.current.paused = false;
      recorderRef.current?.resume();
      setPaused(false);
    }
  }

  async function finish() {
    if (preview || !claimOnce(savingOnce)) return;
    setSaving(true);
    const duration = started.current == null ? elapsedMs : accumulated.current + (paused ? 0 : performance.now() - started.current);
    started.current = null;
    const snap = meterRef.current?.snapshot();
    // Stop the recorder before the microphone, or Safari hands back an empty file.
    const recording: RecordingResult = recorderRef.current
      ? await recorderRef.current.finish()
      : { blob: new Blob([]), reason: "recorder_unavailable" };
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    const practiceId = startPracticeId();
    const { transcript, captureIssue, captureReason } = await captureWords({
      online: navigator.onLine,
      fromBrowser: heard.current.trim(),
      recording,
      transcribe: (blob) => transcribeOnServer(blob, practiceId, duration),
    });
    const answer = finalizeAnswer({
      position: 1,
      question,
      transcript,
      durationMs: duration,
      longPauses: snap?.longPauses ?? pauses,
      pauseMs: snap?.pauseMs ?? [],
      volumeSteadiness: snap?.volumeSteadiness ?? 1,
      pitchSteadiness: snap?.pitchSteadiness ?? 1,
    });
    const measured = measurementDebrief([answer], "single", captureIssue);
    const debrief = captureReason ? { ...measured, captureReason } : measured;
    const session: StoredSession = {
      id: `local-${crypto.randomUUID()}`,
      mode: "drill",
      targetRole: currentRole(),
      practiceId,
      lengthMinutes: 10,
      attitude: "neutral",
      startedAt: new Date(Date.now() - duration).toISOString(),
      endedAt: new Date().toISOString(),
      overallScore: debrief.overallScore,
      debrief,
      answers: [answer],
      ...(captureIssue ? { captureIssue } : {}),
      ...(captureReason ? { captureReason } : {}),
    };
    if (navigator.onLine) {
      const saved = await postSessionWithRetry(session);
      if (saved) {
        await saveLocalSession(saved);
        router.push(`/debrief/${saved.id}`);
        return;
      }
    }
    await queueSession(session);
    await saveLocalSession(session);
    router.push(`/debrief/${session.id}`);
  }

  const showOffline = preview?.offline || !online;
  const past = elapsedMs > 120_000;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-night px-5 pt-5 pb-[env(safe-area-inset-bottom)] text-white">
      <div className="flex items-center justify-between">
        <button type="button" className="text-sm font-bold" onClick={() => router.push("/practice")}>
          ‹ Recording
        </button>
        {showOffline ? <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold">Offline</span> : null}
      </div>
      <p className="mt-6 text-[11px] font-bold tracking-[0.14em] text-white/50">{category.toUpperCase()} · {preview ? "EXAMPLE QUESTION" : "PRACTICE QUESTION"}</p>
      <h1 className="mt-2 text-[26px] font-semibold leading-snug">{question}</h1>
      <div className="mt-4 flex justify-center">
        <TimerRing elapsedMs={elapsedMs} size={230} />
      </div>
      {past ? <div className="rounded-[18px] bg-night-card px-4 py-3 text-center text-sm">You&apos;ve gone past 2:00 — wrap up</div> : null}
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Tile label="PACE" value={liveWords ? String(wpm) : "—"} note={liveWords ? "words / min" : "after you stop"} />
        <Tile label="FILLERS" value={liveWords ? String(fillers) : "—"} note={liveWords ? "um, like…" : "after you stop"} />
        <Tile label="PAUSES" value={String(pauses)} note="longer than 2s" />
      </div>
      {error ? <p className="mt-3 text-sm text-coral">{error}</p> : null}
      {saving ? (
        <p className="mt-3 text-center text-sm text-white/80" role="status">
          Writing out your answer…
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-center gap-8 pb-6">
        <Round label={paused ? "Resume" : "Pause"} onClick={preview ? undefined : togglePause}>
          {paused ? "▶" : "❚❚"}
        </Round>
        <button type="button" onClick={() => void finish()} disabled={(!preview && !ready) || saving} className="grid h-[72px] w-[72px] place-items-center rounded-full bg-coral disabled:opacity-40" aria-label="Stop and review">
          <span className="h-6 w-6 rounded-sm bg-white" />
        </button>
        <Round label="Cancel" onClick={() => router.push("/practice")}>
          ✕
        </Round>
      </div>
      <p className={cx("pb-6 text-center text-xs text-white/55")}>
        {showOffline ? "You're offline — time, pauses, and tone are still tracked. Your words can't be written out offline, so pace and fillers won't be counted. " : ""}
        Ring is green to 1:30, amber to 2:00, red after.
      </p>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl bg-white/5 px-2 py-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.12em] text-white/45">{label}</p>
      <p className="font-serif text-4xl leading-none">{value}</p>
      <p className="mt-1 text-[11px] text-white/45">{note}</p>
    </div>
  );
}

function Round({ children, label, onClick }: { children: ReactNode; label: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="grid h-12 w-12 place-items-center rounded-full bg-white/10 text-sm">
      {children}
    </button>
  );
}
