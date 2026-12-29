const SHELL_CACHE = "endurance-coach-shell-v1.16.14";
const API_CACHE = "endurance-coach-api-v2";

const PRECACHE_URLS = [
  "/",
  "/theme-init.js?v=1.16.14",
  "/stride.css?v=1.16.14",
  "/activityViz.js?v=1.16.14",
  "/stride.js?v=1.16.14",
  "/fluid.js?v=1.16.14",
  "/briefing.js?v=1.16.14",
  "/app.js?v=1.16.14",
  "/styles.css?v=1.16.14",
  "/manifest.json?v=1.16.14",
  "/icon.svg?v=1.16.14",
  "/logo-mark.svg",
  "/fonts/instrument-sans-latin-wdth-normal.woff2",
  "/fonts/instrument-sans-latin-wdth-italic.woff2",
  "/apple-touch-icon.png?v=1.16.14",
  "/icon-512.png?v=1.16.14",
];

// Never cache private chat transcripts (/api/chats) or athlete notes (/api/memory) in SW Cache Storage
const CACHEABLE_API_PATHS = new Set([
  "/api/snapshot",
  "/api/history",
  "/api/load-history",
  "/api/health",
  "/api/push/config",
  "/api/activities/insights",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== API_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js" || url.pathname === "/api/chat/stream") return;

  // API reads: network-first, cached fallback; purge cache on auth failures
  if (CACHEABLE_API_PATHS.has(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.status === 401 || res.status === 403) {
            event.waitUntil(caches.delete(API_CACHE));
            return res;
          }
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(API_CACHE).then((c) => c.put(request, copy)));
          }
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(request);
          return (
            hit ||
            new Response(JSON.stringify({ ok: false, offline: true }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            })
          );
        })
    );
    return;
  }

  if (url.pathname.startsWith("/api/")) return;

  // Navigation (index.html): network-first so new deploys appear immediately, offline fallback to cache
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.put("/", copy)));
          }
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  // Versioned static assets: stale-while-revalidate
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      const refresh = fetch(request)
        .then((res) => {
          if (res.ok) cache.put(request, res.clone());
          return res;
        })
        .catch(() => cached);

      if (cached) {
        event.waitUntil(refresh);
        return cached;
      }
      return refresh;
    })
  );
});

self.addEventListener("push", (event) => {
  let data = {
    title: "Endurance Coach",
    body: "Open Endurance Coach to view your latest training update.",
    url: "/#overview",
    tag: "coach-update",
  };
  try {
    const parsed = event.data?.json();
    if (parsed && typeof parsed === "object") data = { ...data, ...parsed };
  } catch {
    if (event.data) data.body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/apple-touch-icon.png",
      badge: "/icon-512.png",
      tag: data.tag || "coach-update",
      renotify: true,
      data: { url: data.url || "/#overview" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let targetUrl = "/#overview";
  try {
    const candidate = new URL(event.notification.data?.url || "/#overview", self.location.origin);
    if (candidate.origin === self.location.origin) {
      targetUrl = `${candidate.pathname}${candidate.search}${candidate.hash}`;
    }
  } catch {
    targetUrl = "/#overview";
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const open = clients.find((c) => "focus" in c);
      if (open) {
        open.focus();
        open.postMessage({ type: "navigate", url: targetUrl });
        return;
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
