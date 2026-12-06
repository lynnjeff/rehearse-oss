"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PrimaryButton, Shell } from "@/components/shell";
import { usePracticeQuestions } from "@/components/use-practice-questions";
import type { AccountSnapshot } from "@/lib/types";
import { cx, greeting } from "@/lib/utils";

export function PracticeScreen({
  account,
  example = false,
}: {
  account: AccountSnapshot | null;
  example?: boolean;
}) {
  const router = useRouter();
  const { questions, rotation } = usePracticeQuestions(!example);
  const [picked, setPicked] = useState<string | null>(null);
  // Only the three on screen can be picked; there's no way to swap them without answering.
  const selected = questions.find((question) => question.id === picked)?.id ?? questions[0]?.id ?? "";
  const month = account?.monthPractice ?? (example ? 12 : 0);
  const streak = account?.streak ?? (example ? 5 : 0);

  return (
    <Shell tab="practice" example={example} initials={account?.initials ?? "·"} email={example ? undefined : account?.email}>
      <main className="px-5 pt-2">
        <p className="text-sm text-muted">{example ? "Good afternoon" : greeting()}</p>
        <h1 className="font-serif text-5xl tracking-tight">{account?.name ?? "Practice"}</h1>
        <div className="mt-3 flex flex-wrap gap-2 text-sm font-semibold">
          <span className="rounded-full bg-card px-3 py-1">🔥 {streak > 0 ? `${streak}-day streak` : "No streak yet"}</span>
          <span className="rounded-full bg-card px-3 py-1 text-muted">{month} practices this month</span>
        </div>

        <div className="mt-6 flex items-end justify-between">
          <h2 className="text-lg font-bold">Pick a question</h2>
          {example ? <span className="text-[10px] font-bold tracking-[0.12em] text-muted">EXAMPLE QUESTIONS</span> : null}
        </div>
        <p className="mt-1 text-sm text-muted">Answer one and it&apos;s swapped for a new one. You&apos;ll get every question before any repeat.</p>
        <div className="mt-3 space-y-2">
          {questions.length === 0 ? <p className="py-6 text-center text-sm text-muted">Getting your questions…</p> : null}
          {questions.map((question) => {
            const active = question.id === selected;
            return (
              <button
                key={question.id}
                type="button"
                onClick={() => setPicked(question.id)}
                aria-pressed={active}
                className={cx(
                  "w-full rounded-[20px] border px-4 py-3 text-left",
                  active ? "border-teal bg-teal-soft" : "border-line bg-card",
                )}
              >
                <span className="text-[10px] font-bold tracking-[0.14em] text-teal">{question.category.toUpperCase()}</span>
                <span className="mt-1 block font-semibold leading-snug">{question.text}</span>
              </button>
            );
          })}
        </div>
        {rotation && !example ? (
          <p className="mt-2 text-center text-xs text-muted">
            {rotation.round > 1 ? `Round ${rotation.round} · ` : ""}
            {Math.min(rotation.answeredThisRound, rotation.poolSize)} of {rotation.poolSize} questions answered
          </p>
        ) : null}
        <div className="mt-5 pb-2">
          <PrimaryButton
            disabled={!selected}
            onClick={() => {
              if (!example && selected) router.push(`/practice/record?question=${selected}`);
            }}
          >
            Practice this question
          </PrimaryButton>
        </div>
      </main>
    </Shell>
  );
}
