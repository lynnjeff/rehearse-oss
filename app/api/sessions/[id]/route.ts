import { requireUser } from "@/lib/auth/require-user";
import { ANSWER_COLUMNS, selectWithFallback, toStored } from "@/lib/sessions/save";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });

  const { id } = await context.params;
  const load = (columns: string) =>
    auth.supabase.from("sessions").select(columns).eq("id", id).eq("user_id", auth.user.id).maybeSingle();
  // Uses the newest columns the database has (cost from 0004, practice id from 0006).
  const { data: session, error } = await selectWithFallback<unknown>(load as never);

  if (error) return NextResponse.json({ error: "Couldn't load that session." }, { status: 500 });
  if (!session) return NextResponse.json({ error: "That session isn't here." }, { status: 404 });

  const { data: answers } = await auth.supabase
    .from("answers")
    .select(ANSWER_COLUMNS)
    .eq("session_id", id);

  return NextResponse.json({ session: toStored(session as never, (answers ?? []) as never) });
}
