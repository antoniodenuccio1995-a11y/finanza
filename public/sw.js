// Service worker di Finanza Personale: l'app si apre anche offline e si aggiorna da sola.
// - pagina: prima la rete (così ogni nuova versione pubblicata arriva subito), la cache se offline;
// - file con l'impronta nel nome (assets/) e librerie (vendor/): dalla cache, non cambiano mai;
// - tutto il resto (manifest, icone): rete con ripiego sulla cache.
// I dati non passano di qui: stanno in IndexedDB.
// Cache "fin-": separata da quella del vecchio indirizzo /Trading-sport/finanza/ ("fp4-"), che viene svuotata là.
const CACHE = "fin-v1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith("fin-") && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())));

const put = (req, res) => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then((x) => x.put(req, c)); } return res; };

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => put(new Request(self.registration.scope), r)).catch(() => caches.match(self.registration.scope)));
  } else if (u.pathname.includes("/assets/") || u.pathname.includes("/vendor/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => put(e.request, r))));
  } else {
    e.respondWith(fetch(e.request).then((r) => put(e.request, r)).catch(() => caches.match(e.request)));
  }
});
