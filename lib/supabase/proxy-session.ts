import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

type CookieWrite = { name: string; value: string; options?: Parameters<NextResponse["cookies"]["set"]>[2] };

/** The refresh token was just used by another request: a race, not a real sign-out. */
export const REFRESH_RACE_CODES = new Set(["refresh_token_already_used"]);

export type SessionResult = {
  response: NextResponse;
  userId: string | null;
  /** True when this request lost a refresh race. Its cookies were left alone. */
  race: boolean;
};

/**
 * The proxy is the only place that refreshes the sign-in (the browser client has auto-refresh off).
 * Cookie writes are held until we know how the refresh went. If it lost a race to another request
 * that already refreshed, we don't apply Supabase's "delete the session" cookies, because those
 * would wipe out the newer session the other request just set.
 */
export async function updateSession(
  request: NextRequest,
  create: typeof createServerClient = createServerClient,
): Promise<SessionResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { response: NextResponse.next({ request }), userId: null, race: false };

  let writes: CookieWrite[] = [];
  let headers: Record<string, string> = {};
  const supabase = create(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, cacheHeaders) {
        writes = [...writes, ...cookiesToSet];
        headers = { ...headers, ...(cacheHeaders ?? {}) };
      },
    },
  });

  const { data, error } = await supabase.auth.getClaims();
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && REFRESH_RACE_CODES.has(code)) {
    return { response: NextResponse.next({ request }), userId: null, race: true };
  }

  for (const { name, value } of writes) request.cookies.set(name, value);
  const response = NextResponse.next({ request });
  for (const { name, value, options } of writes) response.cookies.set(name, value, options);
  for (const [header, value] of Object.entries(headers)) response.headers.set(header, value);
  const userId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;
  return { response, userId, race: false };
}

export function copyAuthCookies(from: NextResponse, to: NextResponse) {
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = from.headers.get(header);
    if (value) to.headers.set(header, value);
  }
  return to;
}
