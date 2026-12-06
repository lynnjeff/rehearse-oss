import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/supabase/proxy-session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase/proxy-session")>();
  return { ...actual, updateSession: vi.fn() };
});
vi.mock("@supabase/ssr", () => ({ createBrowserClient: vi.fn(() => ({})) }));

const { updateSession } = await import("@/lib/supabase/proxy-session");
const { proxy } = await import("@/proxy");
const update = vi.mocked(updateSession);

function race() {
  update.mockImplementationOnce(async (req) => ({ response: NextResponse.next({ request: req }), userId: null, race: true }));
}

const get = (path: string, cookie?: string) => new NextRequest(`https://rehearse.test${path}`, { headers: cookie ? { cookie } : {} });

beforeEach(() => update.mockReset());

describe("proxy when two refreshes race", () => {
  it("retries a page once instead of sending him to sign in", async () => {
    race();
    const response = await proxy(get("/progress?tab=all", "sb-ref-auth-token=old"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/progress");
    expect(response.cookies.get("rehearse-auth-retry")?.value).toBe("1");
    expect(response.cookies.get("sb-ref-auth-token")).toBeUndefined();
  });

  it("goes to sign in if the retry also fails, and clears the retry marker", async () => {
    race();
    const response = await proxy(get("/progress", "rehearse-auth-retry=1"));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    expect(response.cookies.get("rehearse-auth-retry")?.value).toBe("");
  });

  it("answers an API call with a 401 and leaves the sign-in cookies alone", async () => {
    race();
    const response = await proxy(get("/api/practice/transcribe"));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ retry: true });
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("still sends a signed-out page to sign in, and lets public pages through", async () => {
    update.mockImplementation(async (req) => ({ response: NextResponse.next({ request: req }), userId: null, race: false }));
    expect(new URL((await proxy(get("/"))).headers.get("location")!).pathname).toBe("/login");
    expect((await proxy(get("/api/auth/refresh"))).status).toBe(401);
    expect((await proxy(get("/login"))).status).toBe(200);
  });

  it("a signed-in request clears a leftover retry marker", async () => {
    update.mockImplementationOnce(async (req) => ({ response: NextResponse.next({ request: req }), userId: "u1", race: false }));
    const response = await proxy(get("/", "rehearse-auth-retry=1"));
    expect(response.status).toBe(200);
    expect(response.cookies.get("rehearse-auth-retry")?.value).toBe("");
  });
});

describe("browser client", () => {
  it("never refreshes on its own (the proxy is the only refresher)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://ref.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    const { createBrowserClient } = await import("@supabase/ssr");
    const { createBrowserSupabase } = await import("@/lib/supabase/browser");
    createBrowserSupabase();
    expect(vi.mocked(createBrowserClient).mock.calls[0]![2]).toMatchObject({ auth: { autoRefreshToken: false } });
    vi.unstubAllEnvs();
  });
});
