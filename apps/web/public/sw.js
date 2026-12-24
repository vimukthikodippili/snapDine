/* SnapDine service worker (Module 6).
 *
 * Goal: the guest app opens fast on 3G/4G and the menu stays browsable if
 * the connection drops mid-meal. Ordering, payments and anything personal
 * always go to the network — never served from cache.
 *
 *   /_next/static/*            cache-first (content-hashed, immutable)
 *   GET .../public/.../menu    stale-while-revalidate (read-only offline menu)
 *   images                     cache-first, capped (~60 entries)
 *   guest page navigations     network-first, cached copy when offline
 *   everything else            straight to the network
 */
const VERSION = "snapdine-v1";
const STATIC = `${VERSION}-static`;
const MENU = `${VERSION}-menu`;
const IMAGES = `${VERSION}-images`;
const PAGES = `${VERSION}-pages`;
const IMAGE_LIMIT = 60;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

async function trim(cacheName, limit) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    await cache.put(request, response.clone());
    if (cacheName === IMAGES) trim(IMAGES, IMAGE_LIMIT);
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => hit);
  return hit ? (network.catch(() => hit), hit) : network;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const hit = (await cache.match(request)) || (await cache.match("/order/resume"));
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // orders, payments: network only
  const url = new URL(request.url);

  if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC));
    return;
  }
  // The public menu (any API origin): fresh when online, last copy offline.
  if (/\/public\/restaurants\/[^/]+\/menu$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, MENU));
    return;
  }
  if (request.destination === "image") {
    event.respondWith(cacheFirst(request, IMAGES));
    return;
  }
  if (
    request.mode === "navigate" &&
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/order/") || url.pathname === "/menu")
  ) {
    event.respondWith(networkFirst(request, PAGES));
  }
});
