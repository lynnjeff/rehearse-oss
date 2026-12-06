import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { decideUsage, type UsageKind, type UsageLimit } from "@/lib/usage/limits";
import { isPracticeId } from "@/lib/interview/practice-id";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { nyStartOfDay } from "@/lib/time/ny";

/** usageId is the reserved coach_usage row. Hand the gate to releaseCoachUse if the paid call fails. */
export type CoachGate =
  | { ok: true; usageId: number | null }
  | { ok: false; status: 400 | 429 | 503; message: string; limit?: UsageLimit };

const UNAVAILABLE: CoachGate = {
  ok: false,
  status: 503,
  message: "The coach is paused until practice limits are in place. You can still time an answer on this phone.",
};

function missingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /coach_usage/i.test(error.message ?? "");
}

async function countUses(
  supabase: SupabaseClient,
  kind: UsageKind,
  sinceIso: string | null,
  practiceId: string | null,
): Promise<{ count: number } | { missing: true } | { failed: true }> {
  let query = supabase.from("coach_usage").select("id", { count: "exact", head: true }).eq("kind", kind);
  if (sinceIso) query = query.gte("created_at", sinceIso);
  if (practiceId) query = query.eq("session_key", practiceId);
  const { count, error } = await query;
  if (missingTable(error)) return { missing: true };
  if (error) return { failed: true };
  return { count: count ?? 0 };
}

/** The start of today in New York, as the instant the daily cap counts from. */
export function coachDayStart(now: Date = new Date()): Date {
  return nyStartOfDay(now);
}

/**
 * Reserve one paid coach call, or refuse it. The xAI request must wait for ok.
 * The row is written before the call so two requests at once can't both slip under the cap;
 * releaseCoachUse removes it again if the call fails, so failures don't count.
 */
export async function consumeCoachUse(
  supabase: SupabaseClient,
  input: { kind: UsageKind; practiceId: string | null; lengthMinutes: number },
  now: Date = new Date(),
): Promise<CoachGate> {
  if (!input.practiceId || !isPracticeId(input.practiceId)) {
    return {
      ok: false,
      status: 400,
      message: "Start this practice again from the home screen.",
    };
  }

  const dayStart = coachDayStart(now);
  const [sessionCount, dayCount, first] = await Promise.all([
    countUses(supabase, input.kind, null, input.practiceId),
    countUses(supabase, input.kind, dayStart.toISOString(), null),
    supabase
      .from("coach_usage")
      .select("created_at")
      .eq("session_key", input.practiceId)
      .order("created_at", { ascending: true })
      .limit(1),
  ]);

  if ("missing" in sessionCount || "missing" in dayCount || missingTable(first.error)) return UNAVAILABLE;
  if ("failed" in sessionCount || "failed" in dayCount || first.error) return UNAVAILABLE;

  const started = first.data?.[0]?.created_at ? new Date(first.data[0].created_at as string).getTime() : null;
  const decision = decideUsage({
    kind: input.kind,
    lengthMinutes: input.lengthMinutes,
    sessionCount: sessionCount.count,
    dayCount: dayCount.count,
    elapsedMs: started == null ? null : now.getTime() - started,
  });
  if (!decision.ok) return { ok: false, status: 429, message: decision.message, limit: decision.limit };

  const { data, error } = await supabase
    .from("coach_usage")
    .insert({ session_key: input.practiceId, kind: input.kind })
    .select("id")
    .single();
  if (missingTable(error) || error) return UNAVAILABLE;
  const id = Number((data as { id?: unknown } | null)?.id);
  return { ok: true, usageId: Number.isFinite(id) ? id : null };
}

/**
 * The paid call failed or errored: take back its reservation so it doesn't count against the
 * daily or per-session cap. Uses the service role (signed-in users can't delete usage rows).
 * Never throws; if it can't remove the row, the call simply stays counted.
 */
export async function releaseCoachUse(
  gate: CoachGate,
  userId: string,
  admin: SupabaseClient | null = createAdminSupabase(),
): Promise<void> {
  if (!gate.ok || gate.usageId == null || !admin) return;
  try {
    const { error } = await admin.from("coach_usage").delete().eq("id", gate.usageId).eq("user_id", userId);
    if (error) console.warn("[usage] release failed", JSON.stringify({ code: error.code ?? "unknown" }));
  } catch {
    console.warn("[usage] release failed", JSON.stringify({ code: "exception" }));
  }
}
