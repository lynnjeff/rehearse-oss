"use client";

import { useEffect, useState } from "react";
import { QuestionScreen } from "@/components/question-screen";
import { readActiveSetup } from "@/lib/interview/active-setup";

export default function Page() {
  const [ready, setReady] = useState(false);
  const [setup, setSetup] = useState(readActiveSetup);

  useEffect(() => {
    let cancel = false;
    const load = async () => {
      await Promise.resolve();
      if (cancel) return;
      setSetup(readActiveSetup());
      setReady(true);
    };
    void load();
    return () => {
      cancel = true;
    };
  }, []);

  if (!ready) return <div className="min-h-dvh bg-night" />;
  return <QuestionScreen setup={setup} />;
}
