import { requireUser } from "@/lib/auth/require-user";
import { canRecoverReview } from "@/lib/debrief/recover";
import { rebuildReview } from "@/lib/sessions/review";
import { ANSWER_COLUMNS, findSaved, parseSessionPayloadWithReason, saveSession, selectWithFallback, toStored } from "@/lib/sessions/save";
import { isPracticeId } from "@/lib/interview/practice-id";
import type { Debrief, StoredSession } from "@/lib/types";
import type { CaptureReason } from "@/lib/voice/capture";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
// The written review can take up to REVIEW_TIMEOUT_MS (150 s). 300 s is the most Vercel allows on
// the Hobby plan with Fluid compute (also its default), so a slow review can still finish and save.
export const maxDuration = 300;

export async function GET(request?: Request) {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });

  // ?practiceId=…: the one saved copy of a session the phone still has under a local- id. Read only:
  // never saves, never runs the coach, never uses a coach slot.
  const practiceId = request ? new URL(request.url).searchParams.get("practiceId") : null;
  if (practiceId !== null) {
    if (!isPracticeId(practiceId)) return NextResponse.json({ error: "That session isn't here." }, { status: 404 });
    const found = await findSaved(auth.supabase, auth.user.id, practiceId);
    if (!found) return NextResponse.json({ error: "That session isn't here." }, { status: 404 });
    return NextResponse.json({ session: found });
  }

  const load = (columns: string) =>
    auth.supabase.from("sessions").select(columns).eq("user_id", auth.user.id).order("started_at", { ascending: false }).limit(80);
  // Uses the newest columns the database has (cost from 0004, practice id from 0006).
  const { data: sessions, error } = await selectWithFallback<unknown[]>(load as never);

  if (error) return NextResponse.json({ error: "Couldn't load sessions." }, { status: 500 });

  const rows = (sessions ?? []) as unknown as Array<{ id: string }>;
  const ids = rows.map((session) => session.id);
  const { data: answers } = ids.length
    ? await auth.supabase
        .from("answers")
        .select(ANSWER_COLUMNS)
        .in("session_id", ids)
    : { data: [] };

  const stored: StoredSession[] = rows.map((session) =>
    toStored(session as never, (answers ?? []) as never),
  );
  return NextResponse.json({ sessions: stored });
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const response = await savePost(request);
  logSaveResult({ ...response.log, ms: Date.now() - startedAt });
  return response.reply;
}

type SaveLog = {
  status: number;
  outcome: "new" | "existing" | "in_flight" | "rejected" | "signed_out" | "failed";
  reason?: string;
  mode?: string;
  recovered?: boolean;
  /** Why an answer has no words (a short code), when it doesn't. */
  capture?: CaptureReason;
};

async function savePost(request: Request): Promise<{ reply: NextResponse; log: SaveLog }> {
  const auth = await requireUser();
  if (!auth.user) {
    const status = auth.reason === "unconfigured" ? 503 : 401;
    return { reply: NextResponse.json({ error: "Sign in again." }, { status }), log: { status, outcome: "signed_out" } };
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logRejected("bad_json");
    return { reply: NextResponse.json({ error: "That session couldn't be read." }, { status: 400 }), log: { status: 400, outcome: "rejected", reason: "bad_json" } };
  }

  const parsed = parseSessionPayloadWithReason(body);
  if ("reason" in parsed) {
    logRejected(parsed.reason);
    return {
      reply: NextResponse.json({ error: "That session didn't look right." }, { status: 400 }),
      log: { status: 400, outcome: "rejected", reason: parsed.reason },
    };
  }
  const session = parsed.session;
  const capture = session.captureReason ? { capture: session.captureReason } : {};

  const result = await saveSession(auth.supabase, auth.user.id, session);
  if (result.inFlight) {
    // The same session is still being reviewed in another request. The phone tries again shortly.
    return {
      reply: NextResponse.json({ error: "This session is still saving. It will finish on its own." }, { status: 425, headers: { "Retry-After": "30" } }),
      log: { status: 425, outcome: "in_flight", mode: session.mode, ...capture },
    };
  }
  let saved = result.session;
  let recovered = false;
  // A retried save of a session that's already on the server with words but no written review
  // (it synced late, or the coach failed): try the review once more now, through the same gate.
  if (saved && result.existing && canRecoverReview(saved)) {
    const rebuilt = await rebuildReview(auth.supabase, auth.user.id, saved.id, new Date(), saved);
    if (rebuilt.status === "done" || rebuilt.status === "already" || rebuilt.status === "skipped") {
      saved = rebuilt.session;
      recovered = rebuilt.status === "done";
    }
  }
  if (!saved) {
    return {
      reply: NextResponse.json(
        { error: "Couldn't save this session. If this is a new setup, the database migration may not be applied yet." },
        { status: 500 },
      ),
      log: { status: 500, outcome: "failed", mode: session.mode, ...capture },
    };
  }
  return {
    reply: NextResponse.json({ session: saved satisfies StoredSession & { debrief: Debrief | null } }),
    log: { status: 200, outcome: result.existing ? "existing" : "new", mode: session.mode, ...capture, ...(recovered ? { recovered } : {}) },
  };
}

/** One line per save: status, new or existing, how long it took. Never his words, the review, or ids. */
function logSaveResult(line: SaveLog & { ms: number }) {
  console.info("[sessions] save", JSON.stringify(line));
}

/** One short code per turned-down save. Never the session's words, headers, or anything personal. */
function logRejected(reason: string) {
  console.warn("[sessions] save rejected", JSON.stringify({ status: 400, reason }));
}
