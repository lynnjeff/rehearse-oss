import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

type SetAll = (cookies: Array<{ name: string; value: string; options?: object }>, headers?: Record<string, string>) => void;

function fakeCreate(run: (setAll: SetAll) => { data: unknown; error: unknown }) {
  return vi.fn((_url: string, _key: string, options: { cookies: { setAll: SetAll } }) => ({
    auth: { getClaims: async () => run(options.cookies.setAll) },
  })) as never;
}

const OLD = "sb-ref-auth-token=old-session";

function request() {
  return new NextRequest("https://rehearse.test/progress", { headers: { cookie: OLD } });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});
afterEach(() => vi.unstubAllEnvs());

describe("updateSession (the one place the sign-in refreshes)", () => {
  it("applies a successful refresh to the request and the response, with no-cache headers", async () => {
    const create = fakeCreate((setAll) => {
      setAll([{ name: "sb-ref-auth-token", value: "new-session", options: { path: "/" } }], { "Cache-Control": "private, no-store" });
      return { data: { claims: { sub: "user-1" } }, error: null };
    });
    const req = request();
    const result = await updateSession(req, create);
    expect(result).toMatchObject({ userId: "user-1", race: false });
    expect(req.cookies.get("sb-ref-auth-token")?.value).toBe("new-session");
    expect(result.response.cookies.get("sb-ref-auth-token")?.value).toBe("new-session");
    expect(result.response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("on refresh_token_already_used, keeps the cookies instead of deleting them (no forced sign-out)", async () => {
    const create = fakeCreate((setAll) => {
      // What auth-js does when its refresh is turned down: clear the session.
      setAll([{ name: "sb-ref-auth-token", value: "", options: { maxAge: 0 } }]);
      return { data: null, error: { code: "refresh_token_already_used", message: "Invalid Refresh Token: Already Used" } };
    });
    const req = request();
    const result = await updateSession(req, create);
    expect(result).toMatchObject({ userId: null, race: true });
    expect(req.cookies.get("sb-ref-auth-token")?.value).toBe("old-session");
    expect(result.response.cookies.getAll()).toEqual([]);
    expect(result.response.headers.get("set-cookie")).toBeNull();
  });

  it("a real sign-out still clears the cookies", async () => {
    const create = fakeCreate((setAll) => {
      setAll([{ name: "sb-ref-auth-token", value: "", options: { maxAge: 0 } }]);
      return { data: null, error: { code: "refresh_token_not_found", message: "not found" } };
    });
    const result = await updateSession(request(), create);
    expect(result).toMatchObject({ userId: null, race: false });
    expect(result.response.cookies.get("sb-ref-auth-token")?.value).toBe("");
  });
});
