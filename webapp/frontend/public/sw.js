// JALOTA - service worker.
// It makes the web app installable as a phone / computer app and lets it open even on a weak connection.
// Live data (/api: tank levels, motor, commands) is NEVER cached: it always comes fresh from the server.
const CACHE = "jalota-app-v1";
const SHELL = ["/", "/manifest.webmanifest", "/favicon.png", "/brand/jalota-mark.png", "/icons/icon-192.png", "/icons/icon-512.png"];

const OFFLINE_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>JALOTA</title>
<style>body{font-family:system-ui,sans-serif;background:#f1f5f8;color:#13232f;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:340px;padding:24px;text-align:center}h1{font-size:1.2rem}button{background:#0a7cb8;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:1rem}</style>
</head><body><main><h1>No connection</h1><p>The app needs the internet (or the same Wi-Fi as the controller's web app) to show live tank levels.</p>
<button onclick="location.reload()">Try again</button></main></body></html>`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api")) return;

  // Pages: always the newest from the server (never from the browser's own cache); the saved copy only when there is no connection
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req, { cache: "no-cache" })
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("/", copy)); }
          return res;
        })
        .catch(() => caches.match("/").then((hit) => hit || new Response(OFFLINE_HTML, { headers: { "Content-Type": "text/html" } }))),
    );
    return;
  }

  // Built files (their names change with every build) and icons: from the cache, else the network
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
  }
});
