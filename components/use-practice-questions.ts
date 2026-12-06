"use client";

import { useEffect, useState } from "react";
import { questionById, type PracticeQuestion } from "@/lib/interview/content";
import { cacheAnsweredQuestions, listLocalSessions, readCachedAnsweredQuestions, readQueue } from "@/lib/offline/store";
import { answeredFromSessions } from "@/lib/practice/answered";
import { replayRotation, type AnsweredQuestion, type Rotation } from "@/lib/practice/rotation";

export type PracticeQuestions = { questions: PracticeQuestion[]; rotation: Rotation | null; ready: boolean };

function toQuestions(rotation: Rotation): PracticeQuestion[] {
  return rotation.slots.map((id) => questionById(id)).filter((question): question is PracticeQuestion => Boolean(question));
}

/** Practices on this phone, including ones that haven't synced yet. */
async function phoneAnswered(): Promise<AnsweredQuestion[]> {
  const [queued, local] = await Promise.all([readQueue().catch(() => []), listLocalSessions().catch(() => [])]);
  return answeredFromSessions([...queued, ...local]);
}

/**
 * The three questions on screen. Worked out from his saved practices on the server, plus any
 * still on this phone, so they match across devices and keep working offline.
 */
export function usePracticeQuestions(enabled = true): PracticeQuestions {
  const [rotation, setRotation] = useState<Rotation | null>(() => (enabled ? null : replayRotation([])));
  const [ready, setReady] = useState(!enabled);

  useEffect(() => {
    if (!enabled) return;
    let cancel = false;
    const show = (answered: AnsweredQuestion[]) => {
      if (!cancel) setRotation(replayRotation(answered));
    };
    const load = async () => {
      const local = await phoneAnswered();
      const cached = readCachedAnsweredQuestions();
      show([...cached, ...local]);
      try {
        const response = await fetch("/api/practice/questions");
        if (response.ok) {
          const body = (await response.json()) as { answered?: AnsweredQuestion[] };
          if (Array.isArray(body.answered)) {
            cacheAnsweredQuestions(body.answered);
            show([...body.answered, ...local]);
          }
        }
      } catch {
        // Offline: the phone's copy above is used.
      } finally {
        if (!cancel) setReady(true);
      }
    };
    void load();
    return () => {
      cancel = true;
    };
  }, [enabled]);

  return { questions: rotation ? toQuestions(rotation) : [], rotation, ready };
}
