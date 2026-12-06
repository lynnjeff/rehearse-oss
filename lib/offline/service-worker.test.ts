import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
const ORIGIN = "https://rehearse.test";

type Handler = (event: { request: Request; respondWith: (p: Promise<Response>) => void; waitUntil: (p: Promise<unknown>) => void }) => void;

function response(body: string, init: { status?: number; redirected?: boolean } = {}) {
  const r = new Response(body, { status: init.status ?? 200 });
  Object.defineProperty(r, "type", { value: "basic" });
  Object.defineProperty(r, "redirected", { value: Boolean(init.redirected) });
  return r;
}

function load(network: (url: string) => Response | Promise<Response>) {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (req: RequestInfo | URL) => new URL(typeof req === "string" ? req : req instanceof URL ? req.href : req.url, ORIGIN).href;
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      put: async (req: RequestInfo, res: Response) => void store.set(keyOf(req), res),
      match: async (req: RequestInfo) => store.get(keyOf(req))?.clone(),
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: RequestInfo) => {
      for (const store of stores.values()) {
        const hit = store.get(keyOf(req));
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
  const fetch = vi.fn(async (req: RequestInfo) => network(keyOf(req)));
  const handlers: Record<string, Handler> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (name: string, fn: Handler) => (handlers[name] = fn),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  vm.runInNewContext(SOURCE, { self, caches, fetch, URL, Response, Promise, Boolean });
  const dispatch = async (name: string, request?: Request) => {
    let responded: Promise<Response> | undefined;
    let waited: Promise<unknown> | undefined;
    handlers[name]!({ request: request!, respondWith: (p) => (responded = p), waitUntil: (p) => (waited = p) });
    await waited;
    return responded ? await responded : undefined;
  };
  return { stores, fetch, dispatch, self };
}

function nav(pathname: string) {
  const req = new Request(ORIGIN + pathname);
  Object.defineProperty(req, "mode", { value: "navigate" });
  return req;
}

describe("service worker", () => {
  let network: (url: string) => Response | Promise<Response>;
  beforeEach(() => {
    network = (url) => (url.endsWith("/") || url.endsWith("/practice") || url.endsWith("/progress") ? response("", { redirected: true }) : response(`net:${url}`));
  });

  it("uses a new cache name and drops old caches on activate", async () => {
    expect(SOURCE).toContain('"rehearse-shell-v3"');
    const sw = load(network);
    sw.stores.set("rehearse-shell-v2", new Map());
    await sw.dispatch("activate");
    expect([...sw.stores.keys()]).not.toContain("rehearse-shell-v2");
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  it("precaches only pages that load signed out, and skips redirects", async () => {
    const sw = load((url) => (url.endsWith("/login") ? response("", { redirected: true }) : network(url)));
    await sw.dispatch("install");
    const cached = [...(sw.stores.get("rehearse-shell-v3")?.keys() ?? [])].map((key) => new URL(key).pathname);
    expect(cached).toContain("/offline");
    expect(cached).toContain("/icons/icon-192.png");
    expect(cached).not.toContain("/login");
    for (const signedIn of ["/", "/practice", "/progress"]) expect(cached).not.toContain(signedIn);
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it("serves hashed static files from the cache first", async () => {
    const sw = load(network);
    const url = "/_next/static/chunks/abc123.js";
    expect(await (await sw.dispatch("fetch", new Request(ORIGIN + url)))!.text()).toBe(`net:${ORIGIN}${url}`);
    network = () => response("changed");
    expect(await (await sw.dispatch("fetch", new Request(ORIGIN + url)))!.text()).toBe(`net:${ORIGIN}${url}`);
    expect(sw.fetch).toHaveBeenCalledTimes(1);
  });

  it("always asks the network for pages while online, even when one is cached", async () => {
    let n = 0;
    const sw = load(() => response(`page ${++n}`));
    expect(await (await sw.dispatch("fetch", nav("/progress")))!.text()).toBe("page 1");
    expect(await (await sw.dispatch("fetch", nav("/progress")))!.text()).toBe("page 2");
  });

  it("falls back to the cached page, then the offline page, only when the network fails", async () => {
    let online = true;
    const sw = load((url) => {
      if (!online) throw new TypeError("offline");
      return response(`net:${new URL(url).pathname}`);
    });
    await sw.dispatch("install");
    await sw.dispatch("fetch", nav("/progress"));
    online = false;
    expect(await (await sw.dispatch("fetch", nav("/progress")))!.text()).toBe("net:/progress");
    expect(await (await sw.dispatch("fetch", nav("/never-visited")))!.text()).toBe("net:/offline");
  });

  it("never touches /api, other sites, or non-GET requests", async () => {
    const sw = load(network);
    expect(await sw.dispatch("fetch", new Request(ORIGIN + "/api/me"))).toBeUndefined();
    expect(await sw.dispatch("fetch", new Request("https://example.supabase.co/auth/v1/token"))).toBeUndefined();
    expect(await sw.dispatch("fetch", new Request(ORIGIN + "/progress", { method: "POST", body: "x" }))).toBeUndefined();
    expect(sw.fetch).not.toHaveBeenCalled();
  });
});
