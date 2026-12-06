"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PillGroup, type PillOption } from "@/components/pill-group";
import { PrimaryButton, SectionLabel, Shell } from "@/components/shell";
import { useOnline } from "@/components/use-online";
import { ATTITUDES } from "@/lib/interview/content";
import { cacheAccount, cacheSetup, readCachedAccount, readCachedSetup } from "@/lib/offline/store";
import { cleanRole } from "@/lib/interview/role";
import { ATTITUDE_IDS, DEFAULT_ROLE, DEFAULT_SETUP, LENGTH_OPTIONS, type AccountSnapshot, type AttitudeId, type LengthMinutes, type PracticeMode, type Setup } from "@/lib/types";
import { cx, greeting, splitRole } from "@/lib/utils";
import { readLiveVoice, saveLiveVoice } from "@/lib/voice/voice-pref";
import { DEFAULT_LIVE_VOICE, LIVE_VOICES, type LiveVoiceId } from "@/lib/voice/voices";

const PRACTICE_MODES: PillOption<PracticeMode>[] = [
  { value: "question", label: "Question by question" },
  { value: "live", label: "Live" },
];
const VOICE_OPTIONS: PillOption<LiveVoiceId>[] = LIVE_VOICES.map((voice) => ({ value: voice.id, label: voice.name, hint: voice.accent }));

export function SetupScreen({
  account,
  example = false,
}: {
  account: AccountSnapshot | null;
  example?: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  // role stays null until a saved setup or an edit picks one, so the account's default
  // role (served by /api/me, never bundled) fills in once the account loads.
  const [draft, setSetup] = useState<Omit<Setup, "role"> & { role: string | null }>(
    example ? { ...DEFAULT_SETUP, role: null, attitude: "tough", mode: "live" } : { ...DEFAULT_SETUP, role: null },
  );
  const setup: Setup = { ...draft, role: draft.role ?? account?.defaultRole ?? DEFAULT_ROLE };
  const [voice, setVoice] = useState<LiveVoiceId>(DEFAULT_LIVE_VOICE);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (example) return;
    let cancel = false;
    const load = async () => {
      await Promise.resolve();
      if (cancel) return;
      setVoice(readLiveVoice());
      const saved = readCachedSetup<Setup>();
      if (!saved) return;
      if (
        typeof saved.role === "string" &&
        LENGTH_OPTIONS.includes(saved.lengthMinutes) &&
        ATTITUDE_IDS.includes(saved.attitude) &&
        (saved.mode === "live" || saved.mode === "question")
      ) {
        setSetup(saved);
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [example]);

  /** Every change is kept on the phone right away, so leaving the screen never loses it. */
  function update(next: Setup) {
    setSetup(next);
    if (!example) cacheSetup(next);
  }

  function chooseVoice(next: LiveVoiceId) {
    setVoice(next);
    if (!example) saveLiveVoice(next);
  }

  /** When he's done typing: tidy the role, keep it on the phone, and save it to his account. */
  function finishRole() {
    setEditing(false);
    if (example) return;
    const cleaned = cleanRole(setup.role);
    const accountRole = account?.defaultRole ?? DEFAULT_ROLE;
    if (!cleaned) {
      setSetup({ ...setup, role: null });
      cacheSetup({ ...setup, role: accountRole });
      return;
    }
    update({ ...setup, role: cleaned });
    if (cleaned !== accountRole) void saveRoleToAccount(cleaned);
  }

  const role = splitRole(setup.role);
  const name = account?.name ?? "there";

  function start() {
    cacheSetup(setup);
    if (!online) {
      setNotice("You're offline. The interviewer needs a connection. A practice question still tracks time, pace, and fillers.");
      return;
    }
    if (account && !account.coachConnected) {
      setNotice("AI coach not connected yet. You can still practice a question and keep the timer, pace, and filler count.");
      return;
    }
    sessionStorage.setItem("rehearse-active-setup", JSON.stringify(setup));
    router.push(setup.mode === "live" ? "/interview/live" : "/interview/practice");
  }

  return (
    <Shell tab="home" example={example} initials={account?.initials ?? "·"} email={example ? undefined : account?.email}>
      <main className="px-5 pt-3">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-[22px] font-semibold leading-snug">
            {example ? "Good afternoon" : greeting()}, <span className="font-bold">{name}</span>
          </h1>
          <Streak days={account?.streak ?? (example ? 5 : 0)} />
        </div>
        <p className="mt-5 text-[22px] font-semibold tracking-tight">Start a live interview</p>

        <div className="mt-5">
          <SectionLabel>TARGET ROLE</SectionLabel>
          <div className="rounded-[22px] border border-line bg-card px-4 py-3.5">
            {editing ? (
              <input
                value={setup.role}
                onChange={(event) => update({ ...setup, role: event.target.value })}
                onBlur={finishRole}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                maxLength={240}
                autoFocus
                className="w-full bg-transparent text-base font-semibold outline-none"
                aria-label="Target role"
              />
            ) : (
              <div className="flex items-start gap-3">
                <div>
                  <p className="font-bold">{role.title}</p>
                  <p className="text-sm text-muted">{role.subtitle}</p>
                </div>
                <button type="button" className="ml-auto text-sm font-bold text-teal" onClick={() => setEditing(true)}>
                  Change
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5">
          <SectionLabel>INTERVIEW LENGTH</SectionLabel>
          <div className="grid grid-cols-3 gap-2">
            {LENGTH_OPTIONS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                onClick={() => update({ ...setup, lengthMinutes: minutes as LengthMinutes })}
                className={cx(
                  "h-12 rounded-full text-sm font-bold",
                  setup.lengthMinutes === minutes ? "bg-teal text-white" : "border border-line bg-card text-ink",
                )}
              >
                {minutes} min
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5">
          <SectionLabel>INTERVIEWER ATTITUDE</SectionLabel>
          <div className="space-y-2">
            {ATTITUDES.map((item) => {
              const selected = setup.attitude === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => update({ ...setup, attitude: item.id as AttitudeId })}
                  className={cx(
                    "flex w-full items-start gap-3 rounded-[20px] border bg-card px-4 py-3 text-left",
                    selected ? "border-teal ring-1 ring-teal" : "border-line",
                  )}
                >
                  <span
                    className={cx(
                      "mt-0.5 grid h-5 w-5 place-items-center rounded-full border-2",
                      selected ? "border-teal" : "border-edge",
                    )}
                  >
                    {selected ? <span className="h-2.5 w-2.5 rounded-full bg-teal" /> : null}
                  </span>
                  <span>
                    <span className="block font-bold">{item.title}</span>
                    <span className="mt-0.5 block text-sm text-muted">{item.detail}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5">
          <SectionLabel>HOW YOU PRACTICE</SectionLabel>
          <PillGroup<PracticeMode>
            label="How you practice"
            options={PRACTICE_MODES}
            value={setup.mode}
            onChange={(mode) => update({ ...setup, mode })}
          />
        </div>

        {setup.mode === "live" ? (
          <div className="mt-5">
            <SectionLabel>INTERVIEWER VOICE</SectionLabel>
            <PillGroup<LiveVoiceId> label="Interviewer voice" options={VOICE_OPTIONS} value={voice} onChange={chooseVoice} />
          </div>
        ) : null}

        <p className="mt-4 text-sm leading-relaxed text-muted">
          {setup.mode === "live"
            ? "Each answer has a 2:00 target. The interviewer will cut in if you run long, and there is no pause button once you start."
            : "Each answer has a 2:00 target, with a short gap before the next question. There is no pause button once you start. This mode costs less than a live conversation."}
        </p>
        {notice ? <p className="mt-3 rounded-2xl bg-amber-soft px-4 py-3 text-sm text-ink">{notice}</p> : null}
        <div className="mt-4 pb-4">
          <PrimaryButton onClick={() => { if (!example) start(); }}>
            {setup.mode === "live" ? "Start live interview" : "Start this interview"}
          </PrimaryButton>
          {!online || (account && !account.coachConnected) ? (
            <button type="button" className="mt-3 w-full text-sm font-bold text-teal" onClick={() => router.push("/practice")}>
              Practice one question instead
            </button>
          ) : null}
        </div>
      </main>
    </Shell>
  );
}

function Streak({ days }: { days: number }) {
  const label = days === 1 ? "1-day streak" : days > 1 ? `${days}-day streak` : "No streak yet";
  return (
    <span className="mt-1 inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-2.5 py-1 text-xs font-bold text-ink">
      <span aria-hidden>🔥</span>
      {label}
    </span>
  );
}

/** Save the role on the account so other devices and a cleared phone get it back. Quiet if offline. */
async function saveRoleToAccount(role: string) {
  try {
    const response = await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetRole: role }),
    });
    if (!response.ok) return;
    const cached = readCachedAccount();
    if (cached) cacheAccount({ ...cached, defaultRole: role });
  } catch {
    // The phone copy is already saved; the account catches up next time.
  }
}
