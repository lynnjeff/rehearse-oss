"use client";

import { SetupScreen } from "@/components/setup-screen";
import { Shell } from "@/components/shell";
import { useAccount } from "@/components/use-account";

export function HomePage() {
  const { account, ready } = useAccount();
  if (!ready && !account) {
    return (
      <Shell tab="home" initials="·">
        <p className="appear-late px-5 pt-8 text-muted">Opening Rehearse…</p>
      </Shell>
    );
  }
  return <SetupScreen account={account} />;
}
