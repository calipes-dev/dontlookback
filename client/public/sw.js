const CACHE_NAME = 'dlb-shell-v5';
const APP_SHELL = [
  '/',
  '/manifest.webmanifest?v=2',
  '/icons/icon-192.png?v=2',
  '/icons/icon-512.png?v=2',
  '/icons/icon-maskable-192.png?v=2',
  '/icons/icon-maskable-512.png?v=2',
  '/icons/apple-touch-icon-180.png?v=2',
];

const OFFLINE_FALLBACK_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DON\'T LOOK BACK — Offline</title></head>' +
  '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050507;color:#e4e4e7;font-family:system-ui,sans-serif;text-align:center;padding:24px;">' +
  '<div><h1 style="color:#f87171;letter-spacing:0.16em;margin:0 0 8px;">DON\'T LOOK BACK</h1>' +
  '<p style="color:#a1a1aa;font-size:13px;margin:0 0 18px;">You appear to be offline. Reconnect to the internet and tap Retry.</p>' +
  '<button onclick="location.reload()" style="background:#991b1b;color:#fff;border:1px solid #ef4444;padding:10px 22px;border-radius:10px;font-weight:700;cursor:pointer;">RETRY</button></div></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map((url) =>
            cache.add(url).catch(() => undefined)
          )
        )
      )
      .catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept realtime sockets, API routes, or cross-origin requests
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/socket.io') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  // Always network-first for HTML navigations AND hashed JS/CSS bundles so Vercel redeploys NEVER black-screen!
  if (request.mode === 'navigate' || url.pathname.startsWith('/assets/')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const contentType = res.headers.get('content-type') || '';
          const isBadAssetHtml = url.pathname.startsWith('/assets/') && contentType.includes('text/html');
          if (res && res.ok && !isBadAssetHtml) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            const shell = await caches.match('/');
            if (shell) return shell;
            return new Response(OFFLINE_FALLBACK_HTML, {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Stale-while-revalidate for icons, textures & static audio assets
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
      return cached || fetchPromise;
    })
  );
});
