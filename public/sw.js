/* systema-window service worker — installability and a shell that survives a dead signal.
 *
 * DISCIPLINE, in the spirit of the window itself (read-only, no credentials):
 *   • Only same-origin GETs are ever touched. Writes — nudges, judgments, house moves —
 *     go straight to the network, always. A replayed act is a forged act.
 *   • The live surfaces (/api, /chain, /brain, /mcp) are NEVER cached: a stale board is
 *     worse than no board, and Authorization headers must not be parked in a cache.
 *   • Cross-origin is untouched; the credential-bearing Window has no model runtime or weights.
 *   • The HTML shell is network-first — a cached shell that outlived its API is the exact
 *     failure the server's `no-cache, must-revalidate` header already guards against.
 */
const VERSION = "v97"   // Amendment 21: the head count and sealed screens in the play page and help (brain-host.js?v=13, brain-host.css?v=7, i18n.js?v=12)
const SHELL = `systema-shell-${VERSION}`
const ASSETS = `systema-assets-${VERSION}`

// Exact paths only. Content checks below still prevent an HTML error document from being cached
// under an asset name.
const PRECACHE = [
  "/",
  "/manifest.webmanifest",
  "/orbitron.woff2",
  "/orbitron-bold.woff2",
  "/orbitron-black.woff2",
  "/jetbrains-mono.woff2",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",   // the manifest lists it; an installed PWA asks for it
]

const LIVE = /^\/(api|chain|brain|mcp)(\/|$)/

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    // The shell keeps only "/"; everything else precaches into ASSETS — the cache the
    // fetch handler actually reads for non-navigations (it used to go into SHELL, where
    // fonts and icons sat as dead weight while offline launches got 504s).
    const shell = await caches.open(SHELL)
    const assets = await caches.open(ASSETS)
    // Individual, content-checked adds: one 404 must not fail the whole install — and the
    // server answers a MISSING path with the SPA shell (200 HTML), which a bare cache.add
    // would happily park under a font's name. Check the type, not just the status.
    await Promise.all(PRECACHE.map(async p => {
      try {
        const r = await fetch(new Request(p, { cache: "reload" }))
        if (!r.ok) return
        const isHtml = (r.headers.get("content-type") || "").includes("text/html")
        if (p === "/" ? !isHtml : isHtml) return       // "/" must BE html; an asset must NOT be
        await (p === "/" ? shell : assets).put(p, r)
      } catch (e) { }
    }))
    await self.skipWaiting()
  })())
})

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keep = new Set([SHELL, ASSETS])
    await Promise.all((await caches.keys()).map(k => (k.startsWith("systema-") && !keep.has(k)) ? caches.delete(k) : null))
    await self.clients.claim()
  })())
})

self.addEventListener("fetch", e => {
  const req = e.request
  if (req.method !== "GET") return                       // writes: never ours
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return        // cross-origin: never ours
  if (LIVE.test(url.pathname)) return                    // the living board: never ours
  if (url.pathname === "/play-models.json") return      // a list its keeper edits: always the server's copy

  // Navigations (and the shell itself): network-first, cache only as a lifeboat.
  if (req.mode === "navigate" || url.pathname === "/" || url.pathname.endsWith(".html")) {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(req)
        // Lifeboat ONLY the true shell. Caching every OK navigation under "/" meant one
        // visit to /help made help.html the app the next time the PWA launched offline.
        if (fresh.ok && url.pathname === "/") (await caches.open(SHELL)).put("/", fresh.clone())
        return fresh
      } catch {
        return (await caches.match("/", { cacheName: SHELL }))
          || new Response("<h1>offline</h1><p>The window needs a signal to see the kingdom.</p>",
                          { status: 503, headers: { "content-type": "text/html; charset=utf-8" } })
      }
    })())
    return
  }

  // Fonts, icons, the idkit bundle: content-addressed enough to serve from cache first,
  // refreshed in the background so a redeploy lands on the next open.
  e.respondWith((async () => {
    const hit = await caches.match(req, { cacheName: ASSETS })
    const net = fetch(req).then(r => {
      // Cache only a real asset: the server's SPA fallback answers a missing path with
      // 200 HTML, and cache-first would then serve that page under the asset's name
      // forever. r.ok alone cannot tell the two apart; the content type can.
      if (r.ok && !(r.headers.get("content-type") || "").includes("text/html"))
        caches.open(ASSETS).then(c => c.put(req, r.clone()))
      return r
    }).catch(() => null)
    return hit || (await net) || new Response("", { status: 504 })
  })())
})
