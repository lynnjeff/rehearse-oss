import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  liveVoiceSeconds,
  partFor,
  realtimeEntry,
  summarizeSessionCost,
  type CostEntry,
} from "@/lib/cost/compute";
import { isPracticeId } from "@/lib/interview/practice-id";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { SessionCost, StoredSession } from "@/lib/types";

/** Short reason only: no keys, headers, or bodies. */
function warn(step: string, error: { code?: string } | null | undefined) {
  console.warn(`[cost] ${step}`, JSON.stringify({ code: error?.code ?? "unknown" }));
}

/**
 * Save one charge. Only the server (service role) can write cost rows, so the phone can't
 * add or change them. Never throws: a missing table or key just means no estimate.
 */
export async function recordCost(
  userId: string,
  sessionKey: string | null | undefined,
  entry: CostEntry | null,
  admin: SupabaseClient | null = createAdminSupabase(),
): Promise<void> {
  if (!entry || !admin || !sessionKey || !isPracticeId(sessionKey)) return;
  try {
    const { error } = await admin.from("coach_costs").insert({
      user_id: userId,
      session_key: sessionKey,
      source: entry.source,
      part: partFor(entry.source),
      usd: entry.usd,
      basis: entry.basis,
      units: entry.units,
    });
    if (error) warn("not recorded", error);
  } catch {
    warn("not recorded", null);
  }
}

/** Add the live voice line's minutes once per session, bounded by what the server saw. */
async function recordLiveVoice(admin: SupabaseClient, userId: string, session: StoredSession, now: Date): Promise<void> {
  const key = session.practiceId as string;
  const [minted, existing] = await Promise.all([
    admin
      .from("coach_usage")
      .select("created_at")
      .eq("user_id", userId)
      .eq("session_key", key)
      .eq("kind", "voice_token")
      .order("created_at", { ascending: true })
      .limit(1),
    admin.from("coach_costs").select("id").eq("user_id", userId).eq("session_key", key).eq("source", "realtime").limit(1),
  ]);
  if (minted.error || existing.error) {
    warn("live voice not read", minted.error ?? existing.error);
    return;
  }
  // No voice pass means the line never opened. A retried save must not bill twice.
  const mintedAt = minted.data?.[0]?.created_at as string | undefined;
  if (!mintedAt || (existing.data?.length ?? 0) > 0) return;
  const voice = liveVoiceSeconds({
    clientMs: session.voiceMs,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    mintedAtMs: Date.parse(mintedAt),
    nowMs: now.getTime(),
    lengthMinutes: session.lengthMinutes,
  });
  await recordCost(userId, key, realtimeEntry({ ...voice, textInputs: session.voiceTextInputs ?? 0 }), admin);
}

/**
 * Work out this session's cost from the server's own records and save it on the session row.
 * Returns null when it couldn't be saved (no practice id, migration not applied, no service key).
 */
export async function finalizeSessionCost(
  userId: string,
  sessionId: string,
  session: StoredSession,
  now: Date = new Date(),
  admin: SupabaseClient | null = createAdminSupabase(),
): Promise<SessionCost | null> {
  if (!admin || !session.practiceId || !isPracticeId(session.practiceId)) return null;
  try {
    if (session.mode === "live") await recordLiveVoice(admin, userId, session, now);
    const { data: rows, error } = await admin
      .from("coach_costs")
      .select("source, usd")
      .eq("user_id", userId)
      .eq("session_key", session.practiceId);
    if (error) {
      warn("not read", error);
      return null;
    }
    const cost = summarizeSessionCost(session.mode, (rows ?? []) as Array<{ source: string; usd: number }>, now);
    const { error: saveError } = await admin.from("sessions").update({ cost }).eq("id", sessionId).eq("user_id", userId);
    if (saveError) {
      warn("not saved", saveError);
      return null;
    }
    return cost;
  } catch {
    warn("failed", null);
    return null;
  }
}

/** Accept a stored cost only if it has the expected shape. Old rows have none. */
export function readStoredCost(value: unknown): SessionCost | null {
  if (!value || typeof value !== "object") return null;
  const cost = value as Record<string, unknown>;
  const part = (raw: unknown) => {
    if (!raw || typeof raw !== "object") return null;
    const p = raw as Record<string, unknown>;
    const usd = Number(p.usd);
    const status = p.status;
    if (!Number.isFinite(usd) || usd < 0) return null;
    if (status !== "charged" && status !== "included" && status !== "unused") return null;
    return { usd, status } as SessionCost["voice"];
  };
  const transcription = part(cost.transcription);
  const coaching = part(cost.coaching);
  const voice = part(cost.voice);
  const totalUsd = Number(cost.totalUsd);
  if (!transcription || !coaching || !voice || !Number.isFinite(totalUsd) || totalUsd < 0) return null;
  return {
    totalUsd,
    transcription,
    coaching,
    voice,
    estimate: true,
    computedAt: typeof cost.computedAt === "string" ? cost.computedAt : "",
  };
}
