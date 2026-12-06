import { requireUser } from "@/lib/auth/require-user";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * "Refresh once." The proxy in front of this route is the one place that refreshes the sign-in,
 * so reaching here means the session is fresh again. Not public: no session, no 200.
 */
export async function POST() {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ ok: false }, { status: auth.reason === "unconfigured" ? 503 : 401 });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
