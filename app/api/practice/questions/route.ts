import { requireUser } from "@/lib/auth/require-user";
import { answeredFromRows, type DrillAnswerRow, type DrillSessionRow } from "@/lib/practice/answered";
import { missingColumn } from "@/lib/sessions/save";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_SESSIONS = 2000;
const CHUNK = 150;

/**
 * Which pool questions he has answered, worked out from his own saved practices (read-only,
 * his rows only under row security). The phone replays this to pick the three on screen.
 */
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });
  const userId = auth.user.id;

  const load = (columns: string) =>
    auth.supabase
      .from("sessions")
      .select(columns)
      .eq("user_id", userId)
      .eq("mode", "drill")
      .order("started_at", { ascending: true })
      .limit(MAX_SESSIONS);
  let result = await load("id, started_at, practice_id");
  // Before migration 0006 there's no practice_id column.
  if (missingColumn(result.error)) result = await load("id, started_at");
  if (result.error) return NextResponse.json({ error: "Couldn't load your practice questions." }, { status: 500 });
  const sessions = (result.data ?? []) as unknown as DrillSessionRow[];

  const answers: DrillAnswerRow[] = [];
  for (let start = 0; start < sessions.length; start += CHUNK) {
    const ids = sessions.slice(start, start + CHUNK).map((session) => session.id);
    const { data, error } = await auth.supabase
      .from("answers")
      .select("session_id, question_text, word_count, duration_ms")
      .eq("user_id", userId)
      .eq("position", 1)
      .in("session_id", ids);
    if (error) return NextResponse.json({ error: "Couldn't load your practice questions." }, { status: 500 });
    answers.push(...((data ?? []) as unknown as DrillAnswerRow[]));
  }

  return NextResponse.json({ answered: answeredFromRows(sessions, answers) });
}
