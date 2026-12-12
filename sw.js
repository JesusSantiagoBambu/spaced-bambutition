// Solo se guarda en cache la recepcion publica. La app se guarda aparte (tras comprobar el acceso).
const cacheName = "spaced-bambutition-shell-v4";
const appShell = [
  "./",
  "./index.html",
  "./profesor.html",
  "./gate.css?v=2",
  "./cloud.js?v=2",
  "./loader.js?v=2",
  "./app.webmanifest",
  "./icons/brota.svg?v=2",
  "./icons/brota-180.png?v=2",
  "./icons/brota-192.png?v=2",
  "./icons/brota-512.png?v=2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(appShell)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== cacheName).map((key) => caches.delete(key))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const fallback = requestUrl.pathname.endsWith("profesor.html") ? "./profesor.html" : "./index.html";
    event.respondWith(fetch(request).catch(() => caches.match(fallback)));
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(cacheName).then((cache) => cache.put(request, copy));
        return response;
      });
    }),
  );
});
