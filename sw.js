// オフライン用の仕組み（Service Worker）。
// ファイルを直したら CACHE の番号を1つ上げてください。古い保存分が入れ替わります。
const CACHE = "takken-ichimon-v10";
const FILES = [
  "./", "./index.html", "./app.css", "./takken.js", "./manifest.webmanifest",
  "./data/R08.js", "./data/R07.js", "./data/R06.js", "./data/R05.js", "./data/R04.js", "./data/R03_12.js", "./data/R03_10.js", "./data/R02_12.js", "./data/R02_10.js", "./data/R01.js", "./data/H30.js", "./data/H29.js",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png"
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});
