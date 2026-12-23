const C = "ct-v80";
self.addEventListener("install", (e) => {
  // 不自动 skipWaiting：新版先等着，用户在弹窗里确认更新才激活。
  e.waitUntil(caches.open(C).then((c) => c.addAll(["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"])));
});
self.addEventListener("message", (e) => { if (e.data === "SKIP_WAITING") self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== C).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // 缓存优先：没确认更新前一直用当前版本，不偷偷换新版；离线也能开。
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => {
    const cp = r.clone();
    caches.open(C).then((c) => c.put(e.request, cp));
    return r;
  }).catch(() => caches.match("./index.html"))));
});
