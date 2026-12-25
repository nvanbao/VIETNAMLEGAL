// Service Worker — Chỉ cache vỏ ứng dụng công khai (shell), TUYỆT ĐỐI không cache hồ sơ mật.
const CACHE_NAME = "vietnamlegal-shell-v1"
const PUBLIC_SHELL_ASSETS = ["/", "/manifest.webmanifest"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PUBLIC_SHELL_ASSETS)).then(() => self.skipWaiting())
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  )
})

self.addEventListener("fetch", (event) => {
  const req = event.request
  if (req.method !== "GET") return
  const url = new URL(req.url)
  // Chỉ phục vụ từ cache cho shell cùng origin; không bao giờ cache loopback AI hay API riêng tư.
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/private") || url.pathname.startsWith("/api/")) return

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && PUBLIC_SHELL_ASSETS.includes(url.pathname)) {
          const copy = res.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy))
        }
        return res
      })
      .catch(() => caches.match(req))
  )
})
