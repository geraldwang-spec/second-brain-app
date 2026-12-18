// 離線快取網頁本身（不快取筆記內容與 API 回應）。改版時更新 VERSION。
const VERSION = 'sb-v18';
const ASSETS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/categories.js', 'js/fileops.js', 'js/pdftext.js', 'js/locate.js', 'js/webpage.js', 'js/ai.js', 'js/gemini.js', 'js/chat.js', 'js/github.js', 'js/library.js', 'js/notes.js', 'js/search.js', 'js/settings.js', 'js/store.js', 'js/ui.js', 'js/upload.js', 'js/vault.js', 'js/voice.js', 'js/whiteboard.js',
  'vendor/marked.esm.js', 'vendor/purify.es.mjs',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 先用網路（拿到最新版），離線時才用快取
  e.respondWith(
    fetch(e.request)
      .then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))),
  );
});
