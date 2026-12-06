import { requireUser } from "@/lib/auth/require-user";
import { interviewerInstructions } from "@/lib/interview/prompts";
import { ATTITUDE_IDS, COACH_OFF_MESSAGE, LENGTH_OPTIONS, type AttitudeId, type LengthMinutes } from "@/lib/types";
import { mintRealtimeSecret, xaiConfigured } from "@/lib/xai/server";
import { DEFAULT_LIVE_VOICE, parseLiveVoice, type LiveVoiceId } from "@/lib/voice/voices";
import { consumeCoachUse, releaseCoachUse } from "@/lib/usage/enforce";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in again." }, { status: auth.reason === "unconfigured" ? 503 : 401 });

  let role = "";
  let attitude: AttitudeId = "neutral";
  let lengthMinutes: LengthMinutes = 20;
  let practiceId: string | null = null;
  let voice: LiveVoiceId = DEFAULT_LIVE_VOICE;
  try {
    const body = (await request.json()) as { role?: unknown; attitude?: unknown; lengthMinutes?: unknown; practiceId?: unknown; voice?: unknown };
    role = typeof body.role === "string" ? body.role.trim().slice(0, 240) : "";
    if (ATTITUDE_IDS.includes(body.attitude as AttitudeId)) attitude = body.attitude as AttitudeId;
    const length = Number(body.lengthMinutes);
    if (LENGTH_OPTIONS.includes(length as LengthMinutes)) lengthMinutes = length as LengthMinutes;
    practiceId = typeof body.practiceId === "string" ? body.practiceId : null;
    // Only the four offered voices ever reach xAI; anything else is Eve.
    voice = parseLiveVoice(body.voice);
  } catch {
    return NextResponse.json({ error: "That setup didn't look right." }, { status: 400 });
  }
  if (!role) return NextResponse.json({ error: "Add the target role first." }, { status: 400 });
  if (!xaiConfigured()) return NextResponse.json({ connected: false, message: COACH_OFF_MESSAGE });

  const gate = await consumeCoachUse(auth.supabase, { kind: "voice_token", practiceId, lengthMinutes });
  if (!gate.ok) return NextResponse.json({ connected: false, limited: true, message: gate.message }, { status: gate.status });

  const secret = await mintRealtimeSecret();
  if (!secret) {
    await releaseCoachUse(gate, auth.user.id);
    return NextResponse.json({ connected: false, message: "The live interviewer couldn't start just now. Try again in a minute." });
  }

  return NextResponse.json({
    connected: true,
    token: secret.token,
    expiresAt: secret.expiresAt,
    model: "grok-voice-latest",
    wsUrl: "wss://api.x.ai/v1/realtime?model=grok-voice-latest",
    voice,
    instructions: interviewerInstructions({ role, attitude, lengthMinutes }),
  });
}
