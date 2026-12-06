import { allowCodeRequest, clientIp, hashIp } from "@/lib/auth/rate-limit";
import { sendSignInCode } from "@/lib/email/send-code";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";

const GENERIC = "If this email can sign in, a code is on its way.";
const WAIT = "Please wait a minute and try again.";
const FAILED = "We couldn't send a code just now. Try again in a minute.";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let email = "";
  try {
    const body = (await request.json()) as { email?: unknown };
    email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  } catch {
    return NextResponse.json({ ok: false, message: FAILED }, { status: 400 });
  }

  if (!email.includes("@") || email.length > 200) {
    return NextResponse.json({ ok: true, message: GENERIC });
  }

  const admin = createAdminSupabase();
  const ipHash = hashIp(clientIp(request.headers.get("x-forwarded-for")));
  const allowedEmail = (process.env.ALLOWED_EMAIL || "").trim().toLowerCase();

  if (!admin || !process.env.RESEND_API_KEY) {
    return NextResponse.json({ ok: false, message: "Sign-in isn't ready on this server yet." }, { status: 503 });
  }

  if (email !== allowedEmail) {
    const paced = await allowCodeRequest(null, `other:${ipHash}`, ipHash);
    if (!paced) return NextResponse.json({ ok: false, message: WAIT }, { status: 429 });
    return NextResponse.json({ ok: true, message: GENERIC });
  }

  const paced = await allowCodeRequest(admin, email, ipHash);
  if (!paced) return NextResponse.json({ ok: false, message: WAIT }, { status: 429 });

  const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listed.error) return NextResponse.json({ ok: false, message: FAILED }, { status: 503 });
  const exists = listed.data.users.some((user) => user.email?.toLowerCase() === email);
  if (!exists) return NextResponse.json({ ok: true, message: GENERIC });

  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const code = generated.data?.properties?.email_otp;
  if (generated.error || !code) return NextResponse.json({ ok: false, message: FAILED }, { status: 503 });

  const sent = await sendSignInCode(email, code);
  if (!sent) return NextResponse.json({ ok: false, message: FAILED }, { status: 503 });

  return NextResponse.json({ ok: true, message: GENERIC });
}
