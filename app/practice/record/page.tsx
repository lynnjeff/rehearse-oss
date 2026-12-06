"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { DrillScreen } from "@/components/drill-screen";
import { PRACTICE_QUESTIONS, questionById } from "@/lib/interview/content";

function Recorder() {
  const params = useSearchParams();
  const question = questionById(params.get("question") ?? "") ?? PRACTICE_QUESTIONS[0];
  return <DrillScreen question={question.text} category={question.category} />;
}

export default function Page() {
  return (
    <Suspense fallback={<p className="px-6 py-10 text-muted">Opening the question…</p>}>
      <Recorder />
    </Suspense>
  );
}
