import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Only used to verify the sign-in code and to sign out. It never refreshes on its own: the proxy is
 * the single place that refreshes the session, so two refreshes can't race and sign him out.
 */
export function createBrowserSupabase(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createBrowserClient(url, key, { auth: { autoRefreshToken: false, detectSessionInUrl: false } });
}
