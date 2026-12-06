import "server-only";

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CODE_COOLDOWN_MS, isPastCooldown } from "@/lib/auth/cooldown";

const memory = new Map<string, number[]>();

function memoryAllow(key: string, limit: number): boolean {
  const now = Date.now();
  const recent = (memory.get(key) ?? []).filter((stamp) => !isPastCooldown(stamp, now));
  if (recent.length >= limit) {
    memory.set(key, recent);
    return false;
  }
  recent.push(now);
  memory.set(key, recent);
  return true;
}

export function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 24);
}

export function clientIp(header: string | null): string {
  const first = header?.split(",")[0]?.trim();
  return first || "unknown";
}

async function countSince(admin: SupabaseClient, email: string, sinceIso: string): Promise<number | null> {
  const { count, error } = await admin
    .from("auth_rate_limits")
    .select("id", { count: "exact", head: true })
    .eq("email", email)
    .gte("created_at", sinceIso);
  if (error) return null;
  return count ?? 0;
}

/**
 * One code per minute for an address, and a short burst limit per network.
 * There is no hour-long lockout. A missing table still leaves the memory cooldown in place.
 */
export async function allowCodeRequest(admin: SupabaseClient | null, email: string, ipHash: string): Promise<boolean> {
  const emailOk = memoryAllow(`email:${email}`, 1);
  const ipOk = memoryAllow(`ip:${ipHash}`, 3);
  if (!emailOk || !ipOk) return false;
  if (!admin) return true;

  const minuteAgo = new Date(Date.now() - CODE_COOLDOWN_MS).toISOString();
  const recent = await countSince(admin, email, minuteAgo);
  if (recent === null) return true;
  if (recent >= 1) return false;

  await admin.from("auth_rate_limits").insert({ email, ip_hash: ipHash });
  return true;
}
