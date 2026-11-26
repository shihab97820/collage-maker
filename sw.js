/* Collage Maker service worker
 * কোড বদলালে নিচের VERSION সংখ্যাটা বাড়িয়ে দিন (v2, v3 …)।
 * না বাড়ালেও সমস্যা নেই: ইন্টারনেট থাকলে অ্যাপ সবসময় আগে নতুন ফাইল আনে (network-first),
 * ইন্টারনেট না থাকলে ক্যাশ থেকে চলে।
 */
const VERSION = 'v1';
const CACHE = 'collage-maker-' + VERSION;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/db.js',
  'js/util.js',
  'js/layouts.js',
  'js/render.js',
  'js/photos.js',
  'js/editor.js',
  'js/panels.js',
  'js/crop.js',
  'js/export.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) =>
        c.add(new Request(u, { cache: 'reload' })).catch((err) => console.warn('cache fail', u, err)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('collage-maker-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first (৪ সেকেন্ডের মধ্যে না এলে ক্যাশ), যাতে GitHub-এ আপডেট দিলে সাথে সাথে নতুন কোড পায়
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fromNet = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    });
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 4000));
    try {
      const res = await Promise.race([fromNet, timeout]);
      if (res) return res;
    } catch (err) { /* offline */ }
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const index = await cache.match('index.html');
      if (index) return index;
    }
    try { return await fromNet; } catch (err) {
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
