import { buildContentSecurityPolicy } from "@/lib/security/csp";
import { copyAuthCookies, updateSession } from "@/lib/supabase/proxy-session";
import { NextRequest, NextResponse } from "next/server";

const PUBLIC_PREFIXES = ["/login", "/offline", "/api/auth/request-code"];

function isPublic(pathname: string) {
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** Set for a few seconds when a page request lost a refresh race, so we retry it once, not forever. */
const AUTH_RETRY_COOKIE = "rehearse-auth-retry";

function withSecurity(response: NextResponse, csp: string) {
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildContentSecurityPolicy(nonce, {
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    dev: process.env.NODE_ENV === "development",
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const securedRequest = new NextRequest(request, { headers: requestHeaders });

  const { response, userId, race } = await updateSession(securedRequest);
  const { pathname } = securedRequest.nextUrl;
  const retried = securedRequest.cookies.has(AUTH_RETRY_COOKIE);

  if (!userId && !isPublic(pathname)) {
    if (race) {
      // Another request refreshed the sign-in a moment ago. Keep the cookies (they may already hold the
      // new session) and try again once instead of signing him out.
      if (pathname.startsWith("/api/")) {
        return withSecurity(NextResponse.json({ error: "Sign in again.", retry: true }, { status: 401 }), csp);
      }
      if (!retried && securedRequest.method === "GET") {
        const again = NextResponse.redirect(securedRequest.nextUrl.clone(), 307);
        again.cookies.set(AUTH_RETRY_COOKIE, "1", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 15 });
        again.headers.set("Cache-Control", "private, no-store");
        return withSecurity(again, csp);
      }
    }
    if (pathname.startsWith("/api/")) {
      const denied = NextResponse.json({ error: "Sign in again." }, { status: 401 });
      return withSecurity(copyAuthCookies(response, denied), csp);
    }
    const url = securedRequest.nextUrl.clone();
    url.pathname = "/login";
    const redirect = NextResponse.redirect(url);
    if (retried) redirect.cookies.delete(AUTH_RETRY_COOKIE);
    return withSecurity(copyAuthCookies(response, redirect), csp);
  }

  if (retried && userId) response.cookies.delete(AUTH_RETRY_COOKIE);
  return withSecurity(response, csp);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|manifest.webmanifest|pcm-worklet.js|.*\\.png$).*)"],
};
