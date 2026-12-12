// Хранилище игры в телефоне: игра открывается быстро и работает без интернета.
// Свои файлы: сначала из сети (чтобы приходили обновления), без сети из памяти.
// Библиотеки и нейросеть с CDN: сначала из памяти, они не меняются.
// Список SHELL и VERSION обновляет publish.py, руками их править не нужно.

const VERSION = /*VERSION*/'51852b35c4e6'/*END*/;
const SHELL = /*SHELL*/["./", "camera.html", "css/style.css", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "index.html", "js/app-shell.js", "js/app.js", "js/camera.js", "js/compat.js", "js/link.js", "js/motion.js", "js/pose-input.js", "js/qr.js", "js/remote-input.js", "js/runner/hud.js", "js/runner/logic.js", "js/runner/main.js", "js/runner/scene3d.js", "js/runner/track.js", "js/synth.js", "manifest.webmanifest", "runner.html", "styles.html"]/*END*/;
const CDN = [
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm/vision_wasm_internal.js',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm/vision_wasm_internal.wasm',
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
];
const CDN_HOSTS = ['cdn.jsdelivr.net', 'storage.googleapis.com'];
const CACHE = `motion-games-${VERSION}`;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // по одному: если какой-то файл не скачался, остальные всё равно сохранятся
    await Promise.allSettled([...SHELL, ...CDN].map(u => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([CACHE]);
    for (const k of await caches.keys()) if (k.startsWith('motion-games-') && !keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function fromNetworkFirst(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(res => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  net.catch(() => {});   // ошибку сети разберём ниже, здесь только глушим предупреждение
  const slow = new Promise(r => setTimeout(r, 4000, null));   // сеть думает дольше 4 с: берём из памяти
  try {
    const res = await Promise.race([net, slow]);
    if (res) return res;
  } catch { /* сети нет */ }
  const hit = await cache.match(req, { ignoreSearch: true });
  return hit || net;
}

async function fromCacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) event.respondWith(fromNetworkFirst(req));
  else if (CDN_HOSTS.includes(url.hostname)) event.respondWith(fromCacheFirst(req));
});
