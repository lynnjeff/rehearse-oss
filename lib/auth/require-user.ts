import "server-only";

import { createServerSupabase } from "@/lib/supabase/server";

export type SignedInUser = {
  id: string;
  email: string;
};

export async function requireUser(): Promise<
  | { user: SignedInUser; supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabase>>> }
  | { user: null; supabase: null; reason: "unconfigured" | "unauthorized" }
> {
  const supabase = await createServerSupabase();
  if (!supabase) return { user: null, supabase: null, reason: "unconfigured" };

  const { data, error } = await supabase.auth.getUser();
  const email = data.user?.email?.trim().toLowerCase() ?? "";
  const allowed = (process.env.ALLOWED_EMAIL || "").trim().toLowerCase();
  if (error || !data.user || !email || email !== allowed) {
    return { user: null, supabase: null, reason: "unauthorized" };
  }

  return { user: { id: data.user.id, email }, supabase };
}
