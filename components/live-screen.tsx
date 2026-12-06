"use client";

import { useEffect, useRef, useState } from "react";
import { claimOnce } from "@/lib/run-once";
import { postSessionWithRetry } from "@/lib/sessions/save-client";
import { useRouter } from "next/navigation";
import { TimerRing } from "@/components/timer-ring";
import { AnswerMeter } from "@/lib/metrics/meter";
import { finalizeAnswer } from "@/lib/debrief/local";
import { measurementDebrief } from "@/lib/debrief/local";
import { queueSession, saveLocalSession } from "@/lib/offline/store";
import { currentPracticeId, startPracticeId } from "@/lib/interview/practice-id";
import { CUT_IN_LINE, type AnswerDraft, type Setup, type StoredSession } from "@/lib/types";
import { LiveCoach } from "@/lib/voice/live-client";
import { readLiveVoice } from "@/lib/voice/voice-pref";
import { parseLiveVoice } from "@/lib/voice/voices";
import { liveAnswersToSave, shouldOpenAnswerFromTranscript, shouldOpenFromPending, TRANSCRIPT_LAG_MS } from "@/lib/voice/live-answer";
import { LiveTranscripts } from "@/lib/voice/live-transcript";
import { attitudeTitle } from "@/lib/interview/content";
import { cx } from "@/lib/utils";

type Preview = {
  remainingLabel: string;
  questionLabel: string;
  question: string;
  elapsedMs: number;
  attitude: string;
  status: string;
  cutIn: boolean;
};

export function LiveScreen({ preview, setup }: { preview?: Preview; setup?: Setup }) {
  if (preview) {
    return (
      <NightInterview
        kicker={`Live · ${preview.remainingLabel} left`}
        name="Alex, Interviewer"
        attitude={preview.attitude}
        status={preview.status}
        questionLabel={preview.questionLabel}
        question={preview.question}
        elapsedMs={preview.elapsedMs}
        cutIn={preview.cutIn ? CUT_IN_LINE : null}
        onEnd={() => undefined}
      />
    );
  }
  return <LiveSession setup={setup} />;
}

function LiveSession({ setup }: { setup?: Setup }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"prep" | "live" | "blocked" | "mic">("prep");
  const [message, setMessage] = useState("Connecting to the interviewer…");
  const [caption, setCaption] = useState("The first question is on its way.");
  const [status, setStatus] = useState("Listening");
  const [saving, setSaving] = useState(false);
  const ending = useRef(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState((setup?.lengthMinutes ?? 20) * 60_000);
  const [cutIn, setCutIn] = useState<string | null>(null);
  const coachRef = useRef<LiveCoach | null>(null);
  const meterRef = useRef<AnswerMeter | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const answers = useRef<AnswerDraft[]>([]);
  const answerStart = useRef<number | null>(null);
  const transcripts = useRef(new LiveTranscripts());
  const answerInputs = useRef<Array<Parameters<typeof finalizeAnswer>[0]>>([]);
  const question = useRef("Opening question");
  const cutInSent = useRef(false);
  const startedAt = useRef(new Date().toISOString());
  const live = useRef(false);
  const assistantSpeaking = useRef(false);
  /** When "speech started" came with no words yet (null when nothing is pending). */
  const pendingSpeech = useRef<number | null>(null);
  /** Answers recorded from a speech signal alone; dropped at save if no words ever came. */
  const signalOnly = useRef(new Set<number>());
  const [liveError, setLiveError] = useState<string | null>(null);

  useEffect(() => {
    if (!setup) return;
    let stopped = false;
    const boot = async () => {
      await Promise.resolve();
      if (stopped) return;
      if (!navigator.onLine) {
        setPhase("blocked");
        setMessage("You're offline. The live interviewer needs a connection.");
        return;
      }
      startPracticeId();
      const response = await fetch("/api/voice/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...setup, practiceId: currentPracticeId(), voice: readLiveVoice() }),
      });
      const body = (await response.json()) as {
        connected?: boolean;
        message?: string;
        token?: string;
        wsUrl?: string;
        instructions?: string;
        voice?: string;
        error?: string;
      };
      if (stopped) return;
      if (!response.ok || body.connected === false || !body.token || !body.wsUrl || !body.instructions) {
        setPhase("blocked");
        setMessage(body.message || body.error || "AI coach not connected yet");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const meter = new AnswerMeter(stream);
        meter.start();
        meterRef.current = meter;
        const coach = new LiveCoach({
          token: body.token,
          wsUrl: body.wsUrl,
          instructions: body.instructions,
          voice: parseLiveVoice(body.voice),
          onNotice: (notice) => {
            if (notice.type === "status" && notice.status === "live") {
              live.current = true;
              setPhase("live");
              startedAt.current = new Date().toISOString();
            }
            if (notice.type === "status" && notice.status === "error") {
              const text = notice.message || "The interviewer lost the connection.";
              setMessage(text);
              // During the interview the screen above is hidden, so show the problem on the live screen too.
              if (live.current) setLiveError(text);
            }
            if (notice.type === "caption") {
              setCaption(notice.text);
              question.current = notice.text || question.current;
            }
            if (notice.type === "assistant") {
              assistantSpeaking.current = notice.speaking;
              if (notice.speaking) setLiveError(null);
              setStatus(notice.speaking ? "Speaking" : "Listening");
              if (notice.speaking && answerStart.current != null) closeAnswer(false, true);
              // Sound but no words yet: keep a placeholder so late words still land on it.
              // It's dropped when saving if the words never come.
              else if (notice.speaking && pendingSpeech.current != null) {
                answerStart.current = pendingSpeech.current;
                pendingSpeech.current = null;
                closeAnswer(true, true);
              }
              if (!notice.speaking) {
                transcripts.current.endLate();
                cutInSent.current = false;
                setCutIn(null);
              }
            }
            // Only marks speech as pending: road noise and coughs set this off too.
            if (notice.type === "speech-started" && answerStart.current == null && pendingSpeech.current == null) {
              pendingSpeech.current = performance.now();
              meterRef.current?.resetAnswer();
              transcripts.current.resetCurrent();
            }
            // Tie the server's speech item to this answer now, so its words find it even if they
            // only arrive after the interviewer has started replying.
            if ((notice.type === "speech-started" || notice.type === "speech-item") && notice.itemId) {
              transcripts.current.claim(notice.itemId);
            }
            if (notice.type === "user-transcript") {
              const closedIndex = transcripts.current.update(notice.itemId, notice.text);
              if (
                shouldOpenAnswerFromTranscript({
                  answerOpen: answerStart.current != null,
                  assistantSpeaking: assistantSpeaking.current,
                  closedIndex,
                  text: notice.text,
                  pendingSpeech: pendingSpeech.current != null,
                })
              ) {
                if (pendingSpeech.current != null) {
                  // His first words: the answer started when the sound did.
                  answerStart.current = pendingSpeech.current;
                  pendingSpeech.current = null;
                } else {
                  // No "speech started" event came: open the answer from its first words instead.
                  answerStart.current = performance.now() - TRANSCRIPT_LAG_MS;
                  meterRef.current?.resetAnswer();
                }
                setElapsedMs(0);
              }
              // A transcript that lands after the answer closed still belongs to that answer.
              if (closedIndex != null) {
                const input = answerInputs.current[closedIndex];
                if (input) {
                  const updated = { ...input, transcript: transcripts.current.textFor(closedIndex) };
                  answerInputs.current[closedIndex] = updated;
                  answers.current[closedIndex] = finalizeAnswer(updated);
                }
              }
            }
          },
        });
        coachRef.current = coach;
        await coach.start(stream);
      } catch {
        setPhase("mic");
        setMessage("Rehearse needs the microphone for a live interview. Allow it in the browser and try again.");
      }
    };
    void boot();
    const clock = window.setInterval(() => {
      // Sound with no words for a few seconds: open the answer so timing still works.
      if (shouldOpenFromPending({ answerOpen: answerStart.current != null, pendingSince: pendingSpeech.current, now: performance.now() })) {
        answerStart.current = pendingSpeech.current;
        pendingSpeech.current = null;
      }
      if (answerStart.current != null) {
        const elapsed = performance.now() - answerStart.current;
        setElapsedMs(elapsed);
        if (elapsed > 120_000 && !cutInSent.current) {
          cutInSent.current = true;
          setCutIn(CUT_IN_LINE);
          setStatus("Cutting in");
          coachRef.current?.cutIn(CUT_IN_LINE);
        }
      }
      setRemainingMs((value) => (live.current ? Math.max(0, value - 1000) : value));
    }, 1000);
    return () => {
      stopped = true;
      window.clearInterval(clock);
      coachRef.current?.close();
      void meterRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
    // The session owns its clock and socket for this screen's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function closeAnswer(fromSignalOnly = false, interviewerReplying = false) {
    if (!setup || answerStart.current == null) return;
    const snap = meterRef.current?.snapshot();
    const duration = performance.now() - answerStart.current;
    const index = answers.current.length;
    const input = {
      position: index + 1,
      question: question.current || "Follow-up",
      transcript: transcripts.current.close(index),
      durationMs: duration,
      longPauses: snap?.longPauses ?? 0,
      pauseMs: snap?.pauseMs ?? [],
      volumeSteadiness: snap?.volumeSteadiness ?? 1,
      pitchSteadiness: snap?.pitchSteadiness ?? 1,
    };
    answerInputs.current[index] = input;
    answers.current.push(finalizeAnswer(input));
    if (fromSignalOnly) signalOnly.current.add(index);
    // The final words for this answer often land after the interviewer starts replying.
    if (interviewerReplying) transcripts.current.holdForLate(index);
    answerStart.current = null;
    setElapsedMs(0);
  }

  async function end() {
    // A second tap on End while the first save is still going must not post the session again.
    if (!claimOnce(ending)) return;
    setSaving(true);
    setStatus("Saving");
    closeAnswer();
    pendingSpeech.current = null;
    coachRef.current?.close();
    const voice = coachRef.current?.usage();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (!setup) {
      router.push("/");
      return;
    }
    // Drop pieces that were only ever noise, and join pieces of the same answer.
    const kept = liveAnswersToSave(answers.current, signalOnly.current);
    const debrief = measurementDebrief(kept, "session");
    const session: StoredSession = {
      id: `local-${crypto.randomUUID()}`,
      mode: "live",
      targetRole: setup.role,
      lengthMinutes: setup.lengthMinutes,
      attitude: setup.attitude,
      startedAt: startedAt.current,
      endedAt: new Date().toISOString(),
      overallScore: debrief.overallScore,
      debrief,
      answers: kept,
      practiceId: currentPracticeId() ?? undefined,
      ...(voice?.voiceMs ? { voiceMs: voice.voiceMs } : {}),
      ...(voice?.textInputs ? { voiceTextInputs: voice.textInputs } : {}),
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

  if (phase !== "live") {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-night px-6 py-8 text-white">
        <p className="font-serif text-3xl">Rehearse</p>
        <p className="mt-6 text-lg leading-relaxed">{message}</p>
        <button type="button" className="mt-8 h-12 rounded-2xl bg-white font-bold text-night" onClick={() => router.push("/")}>
          Back home
        </button>
      </div>
    );
  }

  const remain = `${Math.floor(remainingMs / 60000)}:${String(Math.floor((remainingMs % 60000) / 1000)).padStart(2, "0")}`;
  return (
    <NightInterview
      kicker={`Live · ${remain} left`}
      name="Alex, Interviewer"
      attitude={attitudeTitle(setup?.attitude ?? "neutral").toUpperCase()}
      status={status}
      questionLabel={cutIn ? "LIVE FOLLOW-UP" : "LIVE QUESTION"}
      question={caption}
      elapsedMs={elapsedMs}
      cutIn={cutIn}
      error={liveError}
      saving={saving}
      onEnd={() => void end()}
    />
  );
}

function NightInterview({
  kicker,
  name,
  attitude,
  status,
  questionLabel,
  question,
  elapsedMs,
  cutIn,
  error,
  saving = false,
  onEnd,
}: {
  kicker: string;
  name: string;
  attitude: string;
  status: string;
  questionLabel: string;
  question: string;
  elapsedMs: number;
  cutIn: string | null;
  error?: string | null;
  saving?: boolean;
  onEnd: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-night px-5 pt-5 pb-[env(safe-area-inset-bottom)] text-white">
      <div className="flex items-center justify-between">
        <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">{kicker}</span>
        <span className="flex items-end gap-0.5" aria-hidden>
          {[0, 1, 2, 3].map((bar) => (
            <span key={bar} className="wave-bar w-0.5 rounded-full bg-coral" style={{ height: 8 + (bar % 3) * 5, animationDelay: `${bar * 120}ms` }} />
          ))}
        </span>
        <button type="button" className="text-sm font-bold disabled:opacity-40" onClick={onEnd} disabled={saving}>
          End
        </button>
      </div>
      <div className="mt-6 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-white/10 font-serif">A</span>
        <div>
          <p className="font-semibold">{name}</p>
          <p className="text-[11px] font-bold tracking-[0.12em] text-white/50">{attitude}</p>
        </div>
        <p className={cx("ml-auto text-sm font-semibold", status === "Cutting in" ? "text-coral" : "text-white/70")}>{status}</p>
      </div>
      <p className="mt-8 text-[11px] font-bold tracking-[0.16em] text-coral">{questionLabel}</p>
      <h1 className="mt-2 text-[28px] font-semibold leading-snug">{question}</h1>
      <div className="mt-6 flex justify-center">
        <TimerRing elapsedMs={elapsedMs} />
      </div>
      {error ? (
        <div className="mt-4 rounded-[20px] bg-night-card px-4 py-3" role="alert">
          <p className="text-[11px] font-bold tracking-[0.14em] text-coral">PROBLEM WITH THE INTERVIEW</p>
          <p className="mt-1 text-sm leading-relaxed">{error}</p>
          <p className="mt-1 text-xs text-white/60">Tap End to keep what you&apos;ve said so far.</p>
        </div>
      ) : null}
      {cutIn ? (
        <div className="mt-2 rounded-[20px] bg-night-card px-4 py-3">
          <p className="text-[11px] font-bold tracking-[0.14em] text-coral">YOU&apos;RE RUNNING LONG</p>
          <p className="mt-1 text-sm leading-relaxed">“{cutIn}”</p>
        </div>
      ) : null}
      <div className="mt-auto flex flex-col items-center pb-8 pt-6">
        <button type="button" onClick={onEnd} disabled={saving} className="grid h-16 w-16 place-items-center rounded-2xl bg-coral disabled:opacity-40" aria-label="End interview">
          <span className="h-5 w-5 rounded-sm bg-white" />
        </button>
        <p className="mt-2 text-sm text-white/70" role="status">{saving ? "Saving your review…" : "End interview"}</p>
      </div>
    </div>
  );
}
