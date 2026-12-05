/* Advogando — service worker mínimo: instalação como app, página offline e push. */
const CACHE = "adv-v3";
const OFFLINE = "/offline.html";
const ICON = "/icon-192.png";

// addAll falha inteiro se UM arquivo der 404 (e aí o service worker nem instala, e o push some).
// Só a página offline é obrigatória; ícones entram no cache se existirem.
self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.add(OFFLINE);
    await Promise.all([ICON, "/icon-512.png"].map((u) => c.add(u).catch(() => null)));
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Só navegação usa fallback offline. Dados do app nunca vão para o cache (são sigilosos).
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});

/** Só caminhos internos (evita abrir site de terceiros a partir de um push). */
function safePath(u, fallback) {
  if (typeof u !== "string" || !u.startsWith("/")) return fallback;
  try {
    // "/\\site.com" vira "//site.com" no parser de URL: confere a origem de verdade
    const abs = new URL(u, self.location.origin);
    if (abs.origin !== self.location.origin) return fallback;
    return abs.pathname + abs.search + abs.hash;
  } catch { return fallback; }
}

self.addEventListener("push", (e) => {
  let data = { title: "Advogando", body: "Nova publicação", url: "/app/publicacoes" };
  try { data = { ...data, ...(e.data ? e.data.json() : {}) }; } catch {
    // payload em texto puro: usa como corpo
    try { if (e.data) data.body = e.data.text().slice(0, 300); } catch {}
  }
  const options = {
    body: String(data.body || ""),
    icon: ICON,
    badge: ICON,
    data: { url: safePath(data.url, "/app/hoje") },
  };
  // tag agrupa avisos do mesmo assunto (ex.: o mesmo prazo): o novo substitui o anterior.
  // renotify só é aceito com tag; sem ele o aviso substituído chega em silêncio.
  if (typeof data.tag === "string" && data.tag) {
    options.tag = data.tag.slice(0, 120);
    options.renotify = data.renotify !== false;
  }
  if (data.requireInteraction === true) options.requireInteraction = true;
  e.waitUntil(self.registration.showNotification(String(data.title || "Advogando"), options));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = safePath(e.notification.data && e.notification.data.url, "/app/hoje");
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of cs) {
      if (new URL(c.url).origin !== self.location.origin) continue;
      try {
        await c.focus();
        if ("navigate" in c) await c.navigate(url);
        return;
      } catch { /* janela não controlada: abre uma nova */ }
    }
    await self.clients.openWindow(url);
  })());
});
