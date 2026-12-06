"use client";

import { PracticeScreen } from "@/components/practice-screen";
import { Shell } from "@/components/shell";
import { useAccount } from "@/components/use-account";

export function PracticePage() {
  const { account, ready } = useAccount();
  if (!ready && !account) {
    return (
      <Shell tab="practice" initials="·">
        <p className="appear-late px-5 pt-8 text-muted">Opening practice…</p>
      </Shell>
    );
  }
  return <PracticeScreen account={account} />;
}
