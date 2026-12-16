/* SSoma Store Progressive Web App Service Worker
 * Security policy:
 * - Caches ONLY safe static assets (icons, build chunks, fonts, and the /offline fallback).
 * - NEVER caches /api/* responses, authentication/Clerk requests, checkout, payments,
 *   customer orders, admin endpoints, or private delivery credentials.
 */

const CACHE_VERSION = 'ssoma-pwa-v4';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const OFFLINE_URL = '/offline';

const PRECACHE_URLS = [
  OFFLINE_URL,
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
];

const SENSITIVE_PATH_PREFIXES = [
  '/api/',
  '/admin',
  '/dashboard',
  '/profile',
  '/checkout',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
];

function isSensitiveUrl(url) {
  if (url.origin !== self.location.origin) return true;
  const pathname = url.pathname || '';
  if (pathname.includes('clerk') || pathname.includes('auth') || pathname.includes('delivery')) {
    return true;
  }
  return SENSITIVE_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  );
}

function isLocalDevHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function isStaticAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (isLocalDevHost(url.hostname)) return false;
  const p = url.pathname || '';
  if (p.includes('hot-update') || p.startsWith('/_next/static/webpack/')) {
    return false;
  }
  if (p.startsWith('/_next/static/')) {
    // Only cache content-hashed production bundles; never cache unhashed dev chunks
    return /(?:-[a-f0-9]{8,}|\.[a-f0-9]{8,})\.(?:js|css|woff2?|svg|png|jpg|jpeg|webp)$/i.test(p);
  }
  return (
    p.startsWith('/icons/') ||
    p.startsWith('/images/') ||
    /\.(?:woff2?|ttf|png|jpg|jpeg|webp|svg|ico)$/i.test(p)
  );
}

self.addEventListener('install', (event) => {
  if (isLocalDevHost(self.location.hostname)) {
    // Replace any stale cached localhost SW immediately instead of staying stuck in waiting
    self.skipWaiting();
    return;
  }
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  if (isLocalDevHost(self.location.hostname)) {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(keys.filter((k) => k.startsWith('ssoma-pwa-')).map((k) => caches.delete(k))),
        )
        .then(() => self.registration.unregister().catch(() => undefined))
        .then(() => self.clients.claim()),
    );
    return;
  }
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('ssoma-pwa-') && k !== STATIC_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept or cache cross-origin APIs, auth tokens, checkout, orders, admin, or deliveries
  if (isSensitiveUrl(url)) {
    return;
  }

  // Never intercept navigations on localhost/dev hosts so local dev server reloads stay transparent
  if (isLocalDevHost(url.hostname)) {
    return;
  }

  // Navigation requests: Network-first so live prices/stock stay accurate, fallback to /offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => {
        const cache = await caches.open(STATIC_CACHE);
        const offlineRes = await cache.match(OFFLINE_URL);
        if (offlineRes) return offlineRes;
        return new Response(
          '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;text-align:center;"><h1>You are offline</h1><p>Reconnect to the internet to browse live SSoma products.</p></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }),
    );
    return;
  }

  // Static build chunks, icons, images: Cache-first with background refresh
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh && fresh.ok && fresh.type === 'basic') {
          cache.put(req, fresh.clone()).catch(() => undefined);
        }
        return fresh;
      }),
    );
  }
});
