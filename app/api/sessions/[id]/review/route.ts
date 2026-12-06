import { requireUser } from "@/lib/auth/require-user";
import { rebuildReview } from "@/lib/sessions/review";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
// Same budget as saving a session: the review itself can take up to 150 s.
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Write the missing written review for one of his saved sessions. Safe to call twice. */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });

  const { id } = await context.params;
  if (!UUID.test(id)) return NextResponse.json({ error: "That session isn't here." }, { status: 404 });

  const result = await rebuildReview(auth.supabase, auth.user.id, id);
  console.info("[review] result", JSON.stringify({ status: result.status, ...(result.status === "skipped" ? { reason: result.reason } : {}) }));
  switch (result.status) {
    case "missing":
      return NextResponse.json({ error: "That session isn't here." }, { status: 404 });
    case "done":
    case "already":
      return NextResponse.json({ status: result.status, session: result.session });
    case "skipped":
      return NextResponse.json({ status: result.status, reason: result.reason, message: result.message, session: result.session });
    case "busy":
      return NextResponse.json({ status: result.status, message: result.message }, { status: 202 });
    case "no_words":
      return NextResponse.json({ status: result.status, message: result.message }, { status: 422 });
    case "unavailable":
      return NextResponse.json({ status: result.status, message: result.message }, { status: 503 });
  }
}
