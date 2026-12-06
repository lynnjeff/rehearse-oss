// Rehearse service worker.
// - /_next/static/* and /icons/* are content-hashed or fixed files: cache-first.
// - Pages (navigations) are always network-first. A cached page is shown only when the network
//   fails (offline), because each page's CSP nonce must match its own response and every live
//   request has to pass through the proxy's sign-in check.
// - /api/* and other sites are never touched.
const CACHE = "rehearse-shell-v3";
// Only files that load without signing in. "/", "/practice" and "/progress" redirect to /login
// when signed out, so they're cached later, from a real visit.
const PRECACHE = ["/login", "/offline", "/manifest.webmanifest", "/icons/icon-180.png", "/icons/icon-192.png", "/icons/icon-512.png"];

function cacheable(response) {
  return Boolean(response && response.ok && !response.redirected && response.type === "basic");
}

function isStatic(url) {
  return url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");
}

async function put(request, response) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response);
  } catch {
    // Storage full or unavailable: the app still works from the network.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE.map(async (path) => {
          try {
            const response = await fetch(path, { cache: "reload", credentials: "same-origin" });
            if (cacheable(response)) await cache.put(path, response);
          } catch {
            // Skip this one; it's cached on a later visit.
          }
        }),
      );
      await self.skipWaiting();
    })().catch(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (cacheable(response)) await put(request, response.clone());
  return response;
}

async function pageNetworkFirst(request) {
  try {
    const response = await fetch(request);
    // Kept only as the offline fallback for this page.
    if (cacheable(response)) await put(request, response.clone());
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    const offline = await caches.match("/offline");
    if (offline) return offline;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function networkThenCache(request) {
  try {
    return await fetch(request);
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (isStatic(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(pageNetworkFirst(request));
    return;
  }
  event.respondWith(networkThenCache(request));
});
