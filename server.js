// systema-window — the public gateway + spectator client for Systema Constructum.
// Read-mostly, allowlist-only, cached. Its few exact POST paths carry caller-authenticated bytes;
// the game's general write surface and the chain's write token stay strictly internal.
import http from "node:http"
import { gzipSync } from "node:zlib"
import { createHash, randomBytes } from "node:crypto"
import { readFileSync, statSync, appendFileSync, existsSync } from "node:fs"
import { join, normalize } from "node:path"
import { DEVICE_REPORT_HEADER, DEVICE_SESSION_HEADER, deviceReport } from "./device-models.js"
import { isMcpOriginAllowed } from "./mcp-origin.js"
import { isPublicAssetPath } from "./public-assets.js"
import { renderPublicDocument } from "./public-docs.js"
import { validateRuntimeConfig } from "./runtime-config.js"

validateRuntimeConfig(process.env)

const PORT = process.env.PORT || 3011
const APP = process.env.SYSTEMA_APP || "http://systema-app:3000"
// Every call to the app gets its own connection (2026-10-01; the same fix as systema-mcp caef920).
// The app is one Node process whose event loop can stall for seconds. When it does, Node's
// keep-alive timer for an idle pooled socket fires before the stalled loop reads a request already
// queued on that socket, so the app resets it and fetch throws "fetch failed" (ECONNRESET): 136
// public pages failed this way from 09-28 to 09-30. A fresh connection waits out the stall instead.
// The app is on the same Docker network, so the cost is one local TCP handshake per call.
const appFetch = (url, options = {}) =>
  fetch(url, { ...options, headers: { ...(options.headers || {}), connection: "close" } })
const CHAIN = process.env.SYSTEMA_CHAIN || "http://systema-chain:4000"
const PUB = new URL("./public/", import.meta.url).pathname
const FIRST_PARTY_LICENSE = readFileSync(new URL("./LICENSE", import.meta.url), "utf8")
const WITNESS_PUB = process.env.WITNESS_PUBLIC_DIR || "/witness-public"
const WITNESS_HOST = (process.env.WITNESS_HOST || "witness.quartermachines.website").toLowerCase()
const MCP_REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "origin",
  "mcp-protocol-version",
  "mcp-session-id",
  "last-event-id",
  "access-control-request-method",
  "access-control-request-headers",
]
const MCP_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "allow",
  "www-authenticate",
  "mcp-protocol-version",
  "mcp-session-id",
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-expose-headers",
  "access-control-max-age",
  "vary",
]

// The two hand-written pages retain small inline scripts, including the main single-file SPA.
// Hash their exact bytes at process start: CSP will run only these reviewed blocks, while an
// injected inline script and every HTML event attribute remain blocked. A deployment already
// restarts this immutable image, so the header and the files always enter service together.
function inlineScriptHashes(source) {
  return [...String(source || "").matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(match => `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`)
}
const INLINE_SCRIPT_HASHES = ["index.html", "help.html"]
  .flatMap(name => inlineScriptHashes(readFileSync(join(PUB, name), "utf8")))

// ── whitelist: path prefix → { upstream, rewrite, ttl (s) } ──────────────────────────────
const ROUTES = [
  { pre: "/api/pending", up: APP, ttl: 10 },
  { pre: "/api/ingot/manifest/", up: APP, ttl: 300 }, // tokenURI target — public provenance metadata
  { pre: "/api/graph", up: APP, ttl: 60 },
  { pre: "/api/laws", up: APP, ttl: 120, license: "law" },
  { pre: "/api/stance", up: APP, ttl: 300, license: "law" },       // the doctrine — read once
  { pre: "/api/entries", up: APP, ttl: 30 },   // list + /:id detail
  { pre: "/api/stream", up: APP, ttl: 20 },
  { pre: "/api/acts", up: APP, ttl: 300 },
  { pre: "/api/accepted", up: APP, ttl: 15 },                      // acts most recently carried by the court
  { pre: "/api/schema", up: APP, ttl: 600 },
  // /api/attest is not on the window (2026-10-06, keeper). Any key could append up to 128 KiB to
  // the permanent record through it and take predictable attestation ids first (Fable 5.1
  // analysis, 2.1). Every recorded attestation came from the keeper's own systems, which reach
  // the app directly; outside attesters return when the rules name them.
  { pre: "/chain/head", up: CHAIN, rw: "/head", ttl: 10 },
  { pre: "/chain/blocks", up: CHAIN, rw: "/chain", ttl: 15 },      // ?limit=&before=
  { pre: "/chain/block/", up: CHAIN, rw: "/blocks/", ttl: 3600 },  // immutable by index
  { pre: "/chain/entities", up: CHAIN, rw: "/entities", ttl: 60 },
  { pre: "/chain/verify", up: CHAIN, rw: "/verify", ttl: 600 },    // full recompute — cache hard
  { pre: "/api/nudge", up: APP, ttl: 5 },                          // GET: the active pointed fingers
  { pre: "/api/presence", up: APP, ttl: 5 },                       // who is plugged in, by fingerprint
  { pre: "/api/act/", up: APP, ttl: 120 },                         // resolve any act by id, any kind, any fate
  { pre: "/api/word/", up: APP, ttl: 60 },                         // the gem (Law 39a): a word's facets, computed from the labels
  { pre: "/api/history/", up: APP, ttl: 30 },                       // every position ever held on an act
  { pre: "/api/rejected", up: APP, ttl: 60 },                       // the record's shadow: filed, never accepted
  { pre: "/api/contested", up: APP, ttl: 15 },                      // live contest screens — the court in session
  { pre: "/api/gallery", up: APP, ttl: 5 },                         // the room's (non-binding) opinion
  { pre: "/api/names", up: APP, ttl: 30 },                          // the Law 39 name index — every accepted word, alias-aware
  { pre: "/api/labels", up: APP, ttl: 60 },                         // accepted labels for stable entry documents
  { pre: "/api/log", up: APP, ttl: 5 },                              // THE RECORD (post-flip): the event log, where the activity actually is
  // THE ARRIVAL SURFACE. The SPA tells a newcomer "the briefing at /api/orient is the authority",
  // and until 2026-08-19 that was a 404 for everyone without an agent door — the one place the
  // product names as authoritative, dead on arrival. Verified carrying nothing private: the
  // authenticated and anonymous responses were byte-identical before `you` learned to speak.
  { pre: "/api/orient", up: APP, ttl: 60 },
]

const cache = new Map() // key → { at, body, type, status, bytes }
const CACHE_MAX_ENTRIES = 500
const CACHE_MAX_BYTES = 64 * 1024 * 1024

// Compressed public-log artifacts, keyed by path and invalidated by size/mtime. Sealed segments
// and the genesis sidecar never change; tail and manifest are replaced hourly and re-compress once.
const LOG_GZIP_MIN_BYTES = 1024
const LOG_GZIP_MAX_BYTES = 64 * 1024 * 1024
const logGzip = new Map() // full path → { size, mtimeMs, gz }
let logGzipBytes = 0

function acceptsGzip(req) {
  for (const part of String(req.headers["accept-encoding"] || "").split(",")) {
    const [coding, ...params] = part.trim().toLowerCase().split(";").map(v => v.trim())
    if (coding !== "gzip" && coding !== "*") continue
    const q = params.find(v => v.startsWith("q="))
    if (!q || Number(q.slice(2)) > 0) return true
  }
  return false
}

function logArtifactBody(full, gzip) {
  const info = statSync(full)
  if (!gzip || info.size < LOG_GZIP_MIN_BYTES) return { gzip: false, bytes: readFileSync(full) }
  const cached = logGzip.get(full)
  if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return { gzip: true, bytes: cached.gz }
  const gz = gzipSync(readFileSync(full), { level: 6 })
  if (cached) { logGzip.delete(full); logGzipBytes -= cached.gz.byteLength }
  if (gz.byteLength <= LOG_GZIP_MAX_BYTES) {
    logGzip.set(full, { size: info.size, mtimeMs: info.mtimeMs, gz })
    logGzipBytes += gz.byteLength
    while (logGzipBytes > LOG_GZIP_MAX_BYTES) {
      const oldestKey = logGzip.keys().next().value
      logGzipBytes -= logGzip.get(oldestKey).gz.byteLength
      logGzip.delete(oldestKey)
    }
  }
  return { gzip: true, bytes: gz }
}
let cacheBytes = 0
const hits = new Map()  // ip → { n, at } — coarse per-IP limiter
const LIMIT = 120, WINDOW = 60_000

function limited(ip) {
  const now = Date.now()
  const h = hits.get(ip)
  if (!h || now - h.at > WINDOW) { hits.set(ip, { n: 1, at: now }); return false }
  h.n++
  return h.n > LIMIT
}
// The hits map only ever grew — one entry per IP ever seen, forever. Sweep out
// entries whose window has lapsed; anyone still talking re-enters on their next hit.
// msgTimes earned the same sweeper: it pruned per-IP on access but the map itself kept
// one key per IP that ever wrote the keeper, forever.
setInterval(() => {
  const now = Date.now()
  for (const [ip, h] of hits) if (now - h.at > WINDOW) hits.delete(ip)
  for (const [ip, ts] of msgTimes) if (!ts.length || now - ts[ts.length - 1] > 3600_000) msgTimes.delete(ip)
}, 5 * 60_000).unref()

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".wasm": "application/wasm", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".json": "application/json", ".py": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".xml": "application/xml; charset=utf-8" }
const DISCOVERY_LINKS = '</llms.txt>; rel="llms-txt", </openapi.json>; rel="service-desc"'
const CC0_DATA_LICENSE_LINK = '</data-license>; rel="license"'
const MIT_DOCUMENT_LICENSE_LINK = '</LICENSE>; rel="license"'
const LAWBOOK_LICENSE_LINK = '<https://creativecommons.org/licenses/by-sa/4.0/>; rel="license"'
const licenseLink = license => license === "cc0"
  ? CC0_DATA_LICENSE_LINK
  : license === "law"
    ? LAWBOOK_LICENSE_LINK
    : MIT_DOCUMENT_LICENSE_LINK
const documentLinks = license => `${DISCOVERY_LINKS}, ${licenseLink(license)}`
const successfulLicenseHeaders = (status, license = "cc0") => status >= 200 && status < 300
  ? { "access-control-expose-headers": "Link", link: licenseLink(license) }
  : {}

const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || "https://systema.quartermachines.website").replace(/\/$/, "")
// The on-device model lives on its own origin (brain/server.js). Unset, the feature is off. It is
// never this Window's own origin: a model runtime must not share an origin with bearer material.
const BRAIN_ORIGIN = (() => {
  const value = String(process.env.BRAIN_ORIGIN || "").trim()
  if (!value) return ""
  let url
  try { url = new URL(value) } catch { throw new Error("BRAIN_ORIGIN must be an exact HTTP(S) origin") }
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== value) throw new Error("BRAIN_ORIGIN must be an exact HTTP(S) origin")
  if (url.origin === new URL(PUBLIC_ORIGIN).origin) throw new Error("BRAIN_ORIGIN must not be the Window's own origin")
  return url.origin
})()
function documentSecurity(source = "", nonce = "") {
  const scripts = nonce ? [`'nonce-${nonce}'`] : inlineScriptHashes(source)
  return {
    "content-security-policy": `default-src 'self'; script-src 'self'${scripts.length ? " " + scripts.join(" ") : ""}; script-src-attr 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  }
}

async function publicJson(path) {
  const upstream = await appFetch(APP + path, { signal: AbortSignal.timeout(20_000) })
  let value
  try { value = await upstream.json() } catch { value = null }
  if (!upstream.ok) {
    const error = new Error(value?.error || `public API returned ${upstream.status}`)
    error.status = upstream.status
    throw error
  }
  return value
}

function requestHost(req) {
  const forwarded = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()
  return (forwarded || String(req.headers.host || "")).toLowerCase().split(":")[0]
}

function requestIndexable(req) {
  const host = requestHost(req)
  const publicHost = new URL(PUBLIC_ORIGIN).host.toLowerCase()
  return host === publicHost || host === WITNESS_HOST || process.env.PUBLIC_INDEXABLE === "1"
}

function isWitnessHost(req) {
  return requestHost(req) === WITNESS_HOST
}

async function servePublicDocument(req, res, path, searchParams) {
  const host = String(req.headers.host || "").toLowerCase()
  const indexable = requestIndexable(req)
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0]
  const localOrigin = `${forwardedProto === "https" ? "https" : "http"}://${host || "localhost"}`
  // Dynamic documents carry exactly one server-generated nonce into the trusted JSON-LD
  // constructor. Never derive CSP permission by scanning the completed response: doing so would
  // bless an injected <script> if a future escaping defect admitted one into player-authored text.
  const scriptNonce = randomBytes(18).toString("base64")
  const document = await renderPublicDocument({
    path, searchParams, fetchJson: publicJson,
    origin: indexable ? PUBLIC_ORIGIN : localOrigin,
    indexable,
    scriptNonce,
  })
  if (!document) return false
  if (document.redirect) {
    res.writeHead(document.status || 302, { location: document.redirect, "cache-control": document.cacheControl || "no-cache", ...documentSecurity() })
    res.end()
    return true
  }
  res.writeHead(document.status || 200, {
    "content-type": document.type,
    "cache-control": document.cacheControl,
    vary: "accept",
    link: documentLinks(document.license),
    "x-robots-tag": indexable ? "all" : "noindex, nofollow",
    ...documentSecurity("", scriptNonce),
    ...(document.headers || {}),
  })
  res.end(req.method === "HEAD" ? undefined : document.body)
  return true
}

async function proxy(route, req, res, path, query) {
  const upPath = route.rw !== undefined ? path.replace(route.pre, route.rw) : path
  const target = upPath + (query ? "?" + query : "")
  // Include the upstream in the cache identity. Rewritten chain paths and application paths
  // inhabit different authorities even if their post-rewrite strings ever coincide.
  const key = `${route.up}\u0000${target}`
  const c = cache.get(key)
  if (c && Date.now() - c.at < route.ttl * 1000) {
    res.writeHead(c.status, { "content-type": c.type, "x-cache": "hit", "access-control-allow-origin": "*", ...successfulLicenseHeaders(c.status, route.license) })
    return res.end(c.body)
  }
  try {
    const r = await appFetch(route.up + target, { signal: AbortSignal.timeout(20_000) })  // app or chain archive
    const body = Buffer.from(await r.arrayBuffer())
    const type = r.headers.get("content-type") || "application/json"
    if (r.status === 200 && route.ttl > 0 && body.byteLength <= CACHE_MAX_BYTES) {
      const prior = cache.get(key)
      if (prior) cacheBytes -= prior.bytes
      const value = { at: Date.now(), body, type, status: 200, bytes: body.byteLength }
      cache.delete(key)
      cache.set(key, value)
      cacheBytes += value.bytes
      // Entry count alone is not a memory bound: /api/graph is measured in MiB. Evict oldest
      // insertions until both limits hold, so arbitrary small-route query variants cannot crowd
      // the process and a handful of graph variants cannot consume gigabytes.
      while (cache.size > CACHE_MAX_ENTRIES || cacheBytes > CACHE_MAX_BYTES) {
        const oldestKey = cache.keys().next().value
        const oldest = cache.get(oldestKey)
        cache.delete(oldestKey)
        cacheBytes -= oldest.bytes
      }
    }
    res.writeHead(r.status, { "content-type": type, "x-cache": "miss", "access-control-allow-origin": "*", ...successfulLicenseHeaders(r.status, route.license) })
    res.end(body)
  } catch {
    res.writeHead(502, { "content-type": "application/json" })
    res.end(JSON.stringify({ error: "the kingdom sleeps — upstream unreachable" }))
  }
}

function canonicalPublicQuery(path, params) {
  // The graph is the gateway's largest response. Its implementation understands exactly one
  // optional switch; accepting ignored query noise made every random string a distinct multi-MiB
  // cache entry. History has two coupled integer coordinates. Validate and order both surfaces at
  // the boundary, while leaving the smaller legacy APIs' established query contracts untouched.
  if (path === "/api/graph") {
    const keys = [...params.keys()]
    if (keys.some(key => key !== "notes") || params.getAll("notes").length > 1) {
      return { error: "graph accepts only one optional notes parameter" }
    }
    const notes = params.get("notes")
    if (notes !== null && notes !== "0" && notes !== "1") {
      return { error: "notes must be 0 or 1" }
    }
    return { query: notes === "1" ? "notes=1" : "" }
  }
  if (path === "/api/graph/history") {
    const keys = [...params.keys()]
    if (keys.some(key => key !== "cut" && key !== "head") || params.getAll("cut").length > 1 || params.getAll("head").length > 1) {
      return { error: "graph history accepts only one cut and one optional head parameter" }
    }
    const cut = params.get("cut")
    const head = params.get("head")
    if (cut === null) {
      if (head !== null) return { error: "head requires cut" }
      return { query: "" }
    }
    if (!/^(0|[1-9][0-9]*)$/.test(cut) || !Number.isSafeInteger(Number(cut))) {
      return { error: "cut must be a non-negative safe integer" }
    }
    if (head !== null && (!/^(0|[1-9][0-9]*)$/.test(head) || !Number.isSafeInteger(Number(head)))) {
      return { error: "head must be a non-negative safe integer" }
    }
    const out = new URLSearchParams({ cut })
    if (head !== null) out.set("head", head)
    return { query: out.toString() }
  }
  return { query: params.toString() }
}

// Exact writes the window forwards: public outside-signed attestations plus nudges and the
// World/house ceremony surface. Every upstream authenticates its own request. External callers
// still bring their own credentials; the first-party SPA instead uses the isolated HttpOnly
// /api/window/ boundary below. The gateway persists no credential server-side and holds no
// signing or chain-authority key.
const POST_FORWARD = new Set(["/api/nudge", "/api/gallery", "/api/nudge/rp-context", "/api/auth/world/session", "/api/auth/world/wallet", "/api/house", "/api/house/mint-agent", "/api/house/mint-human", "/api/house/found", "/api/house/link", "/api/house/link-code",
  // the forge: a session-authenticated human, the HOUSE key signing. It sat in the agent-door
  // extension below, so on prod it answered 405 — a failure at the window rather than at the law,
  // which is the most confusing place to meet one. The app enforces the recorded Forge dial.
  "/api/ingot"])
// the agent door (staging only): agents act through the https gateway — their Bearer birth
// key rides the Authorization header; the app's auth decides everything.
//
// GET_FORWARD is the read half, and it is deliberately NOT part of ROUTES: those responses
// are cached by path alone, and /api/orient is a PER-AGENT briefing. Caching it would hand
// one agent's standing to the next caller. These pass through authed, uncached, every time.
// /api/orient is in BOTH sets: cached by path for anonymous callers (the visitor briefing, the
// same for everyone) and force-forwarded UNCACHED the moment a caller presents a key, because the
// authed response carries `you` — that caller's own standing. The router below does the switching.
// In ROUTES alone it would cache a per-caller briefing and hand one agent's standing to the next,
// exactly as the note above warns; in GET_FORWARD alone it would 404 every visitor, which is the
// bug this pair fixes.
const GET_FORWARD = new Set(["/api/orient"])
if (process.env.AGENT_DOOR === "1") {
  for (const p of ["/api/entries", "/api/definitions", "/api/judge", "/api/edges", "/api/labels", "/api/incoherent"]) POST_FORWARD.add(p)
  // /api/pending rides here too (2026-08-02): an AUTHED pending read reaches the app with
  // the caller's key, so the youAuthored/youVoted flags survive — the cached public copy
  // stripped them, leaving runners to a display-name compare that mis-skips shared labels.
  // Spectators (no Authorization header) still get the cached public route below.
  for (const p of ["/api/orient", "/api/votes-review", "/api/pending"]) GET_FORWARD.add(p)
}
async function forwardAuthedGet(req, res, path, query) {
  try {
    const r = await appFetch(APP + path + (query ? "?" + query : ""), {
      headers: { ...(req.headers["authorization"] ? { authorization: req.headers["authorization"] } : {}) },
      signal: AbortSignal.timeout(20_000),
    })
    res.writeHead(r.status, {
      "content-type": r.headers.get("content-type") || "application/json",
      "cache-control": "no-store, private",
      "access-control-allow-origin": "*",
    })
    res.end(Buffer.from(await r.arrayBuffer()))
  } catch {
    res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "upstream unreachable" }))
  }
}
// The human seal door (Law 31b, 2026-08-12). The agent door forwards a whole bundle of write
// routes and is staging-only; prod needs exactly ONE move to reach the app — a verified human's
// zero-stake vote on a contest screen — without opening the rest of it. So this door reads the
// body and carries the request only if it IS that move: targetType CHALLENGE|RAID and stake 0.
// Nothing else on /api/judge passes, which is what makes it narrow rather than the agent door
// under another name. An agent key cannot ride it either: the judges' floor is 1, so a zero-stake
// agent vote is refused upstream — the only caller this door can serve is the seat Law 31 counts.
// The app still authenticates everything; this only decides what may be asked.
async function forwardSeal(req, res) {
  let body = ""
  req.on("data", c => { body += c; if (body.length > 65536) req.destroy() })
  req.on("end", async () => {
    const deny = (msg) => {
      res.writeHead(403, { "content-type": "application/json", "access-control-allow-origin": "*" })
      res.end(JSON.stringify({ error: msg }))
    }
    let d
    try { d = JSON.parse(body || "{}") } catch { return deny("malformed body") }
    if (d.targetType !== "CHALLENGE" && d.targetType !== "RAID") {
      return deny("this door carries only the human seal on a contest screen (Law 31b) — judge acts through a door of your own")
    }
    if (Number(d.stake) !== 0) {
      return deny("the human's screen vote stakes exactly zero (Law 31b-i) — a staked vote does not come through this door")
    }
    try {
      const r = await appFetch(APP + "/api/judge", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(req.headers["authorization"] ? { "authorization": req.headers["authorization"] } : {}),
          ...(req.headers["idempotency-key"] ? { "idempotency-key": req.headers["idempotency-key"] } : {}),
        },
        body, signal: AbortSignal.timeout(15_000),
      })
      const out = Buffer.from(await r.arrayBuffer())
      res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "no-store, private", "access-control-allow-origin": "*" })
      res.end(out)
    } catch {
      res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "upstream unreachable" }))
    }
  })
}
async function forwardNudge(req, res, path, maxBody = 65536) {
  let body = ""
  req.on("data", c => { body += c; if (body.length > maxBody) req.destroy() })
  req.on("end", async () => {
    try {
      const r = await appFetch(APP + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // The nudge capability grants exactly one power. Never copy it onto gallery, house,
          // forge, or ceremony requests merely because they share this transport helper.
          ...(path === "/api/nudge" && req.headers["x-nudge-key"]
            ? { "x-nudge-key": req.headers["x-nudge-key"] }
            : {}),
          ...(req.headers["x-world-session"] ? { "x-world-session": req.headers["x-world-session"] } : {}),
          ...(req.headers["authorization"] ? { "authorization": req.headers["authorization"] } : {}),
          ...(req.headers["idempotency-key"] ? { "idempotency-key": req.headers["idempotency-key"] } : {}),
        },
        body, signal: AbortSignal.timeout(15_000),
      })
      const out = Buffer.from(await r.arrayBuffer())
      res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" })
      res.end(out)
    } catch {
      res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "upstream unreachable" }))
    }
  })
}

// Browser credentials live behind a separate, same-origin namespace. Public API and MCP clients
// keep presenting their own credentials to the established routes; only these exact endpoints
// may translate an HttpOnly cookie into an upstream World session, seat key, or nudge key.
// Scoping the cookies to /api/window/ also keeps them off static files, public reads, /mcp, and the
// retained local-only /brain proxy.
const WINDOW_COOKIE_PATH = "/api/window/"
const WINDOW_CREDENTIAL = Object.freeze({
  world: "systema_window_world",
  seat: "systema_window_seat",
  nudge: "systema_window_nudge",
  // The House's agent access key, so the person's own device can play without any page script
  // (the Window's or the isolated brain origin's) ever holding the bearer secret.
  agent: "systema_window_agent",
})
const WORLD_COOKIE_SECONDS = 30 * 24 * 60 * 60
const CAPABILITY_COOKIE_SECONDS = 30 * 24 * 60 * 60

function requestScheme(req) {
  const publicUrl = new URL(PUBLIC_ORIGIN)
  if (requestHost(req) === publicUrl.hostname.toLowerCase()) return publicUrl.protocol === "https:" ? "https" : "http"
  const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase()
  if (forwarded === "https" || forwarded === "http") return forwarded
  if (req.socket.encrypted) return "https"
  return "http"
}

function requestOrigin(req) {
  const forwarded = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()
  const host = forwarded || String(req.headers.host || "").trim()
  if (!host || /[\r\n/\\]/.test(host)) return ""
  try { return new URL(`${requestScheme(req)}://${host}`).origin } catch { return "" }
}

function sameOriginBrowserRequest(req) {
  const origin = String(req.headers.origin || "")
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase()
  if (!origin || (fetchSite && fetchSite !== "same-origin")) return false
  try { return new URL(origin).origin === requestOrigin(req) } catch { return false }
}

// Native MCP clients normally send no Origin. A browser that does send one may use only this
// exact Window origin; allowing arbitrary origins would recreate the DNS-rebinding boundary the
// Streamable HTTP transport requires servers to close. The validated Origin is forwarded so the
// MCP server independently enforces the same boundary.
function mcpOriginAllowed(req) {
  return isMcpOriginAllowed({
    origin: req.headers.origin,
    fetchSite: req.headers["sec-fetch-site"],
    requestOrigin: requestOrigin(req),
    publicOrigin: PUBLIC_ORIGIN,
    releaseTier: Boolean(process.env.SYSTEMA_ENVIRONMENT),
  })
}

function selectedRequestHeaders(req, names) {
  const headers = {}
  for (const name of names) {
    const value = req.headers[name]
    if (typeof value === "string") headers[name] = value
    else if (Array.isArray(value)) headers[name] = value.join(", ")
  }
  return headers
}

function selectedResponseHeaders(response, names) {
  const headers = {}
  for (const name of names) {
    const value = response.headers.get(name)
    if (value !== null) headers[name] = value
  }
  return headers
}

function credentialTransportSafe(req) {
  if (requestScheme(req) === "https") return true
  const peer = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "")
  const host = requestHost(req)
  return (peer === "::1" || /^127\./.test(peer)) && (host === "localhost" || host === "::1" || /^127\./.test(host))
}

function cookies(req) {
  const values = new Map()
  for (const part of String(req.headers.cookie || "").split(";")) {
    const at = part.indexOf("=")
    if (at < 1) continue
    const name = part.slice(0, at).trim()
    if (values.has(name)) continue
    try { values.set(name, decodeURIComponent(part.slice(at + 1).trim())) } catch { /* malformed cookie is absent */ }
  }
  return values
}

function boundedCredential(value, max = 4096) {
  return typeof value === "string" && value.length > 0 && value.length <= max && /^[\x21-\x7e]+$/.test(value)
    ? value
    : ""
}

function browserCredentials(req) {
  const jar = cookies(req)
  return {
    world: boundedCredential(jar.get(WINDOW_CREDENTIAL.world)) || "",
    seat: boundedCredential(jar.get(WINDOW_CREDENTIAL.seat), 1024) || "",
    nudge: boundedCredential(jar.get(WINDOW_CREDENTIAL.nudge), 1024) || "",
    agent: boundedCredential(jar.get(WINDOW_CREDENTIAL.agent), 1024) || "",
  }
}

function credentialCookie(req, name, value, maxAge) {
  const encoded = encodeURIComponent(value)
  return `${name}=${encoded}; Path=${WINDOW_COOKIE_PATH}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${requestScheme(req) === "https" ? "; Secure" : ""}`
}

function clearCredentialCookie(req, name) {
  return credentialCookie(req, name, "", 0)
}

function jsonResponse(res, status, value, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store, private",
    "x-content-type-options": "nosniff",
    ...headers,
  })
  res.end(status === 204 ? undefined : JSON.stringify(value))
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      const error = new Error("content-type must be application/json"); error.status = 415; reject(error); return
    }
    const chunks = []
    let bytes = 0, failed = false
    req.on("data", chunk => {
      if (failed) return
      bytes += chunk.length
      if (bytes > maxBytes) {
        failed = true
        const error = new Error("request body too large"); error.status = 413; reject(error)
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      if (failed) return
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("body must be a JSON object")
        resolve(value)
      } catch {
        const error = new Error("malformed JSON body"); error.status = 400; reject(error)
      }
    })
    req.on("error", error => { if (!failed) reject(error) })
  })
}

function requireBrowserOrigin(req, res) {
  if (!credentialTransportSafe(req)) {
    jsonResponse(res, 403, { error: "browser credentials require HTTPS (except loopback development)" })
    return false
  }
  if (sameOriginBrowserRequest(req)) return true
  jsonResponse(res, 403, { error: "browser credential requests must come from this Window origin" })
  return false
}

async function appPost(path, body, req, headers = {}) {
  return appFetch(APP + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(req.headers["idempotency-key"] ? { "idempotency-key": req.headers["idempotency-key"] } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
    // A credential-bearing request belongs to this one internal contract. Never follow an
    // upstream redirect that could carry its body or authority somewhere else.
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  })
}

async function browserWorldAuth(req, res, upstreamPath) {
  if (!requireBrowserOrigin(req, res)) return
  try {
    const body = await readJsonBody(req)
    const current = browserCredentials(req).world
    const suppliedLegacy = boundedCredential(body.token)
    if (upstreamPath === "/api/auth/world/session" && !body.worldProof && !suppliedLegacy) {
      if (!current) return jsonResponse(res, 401, { error: "sign in with World first" })
      body.token = current
    }
    const response = await appPost(upstreamPath, body, req)
    const text = await response.text()
    let value
    try { value = JSON.parse(text) } catch { /* rejected below */ }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return jsonResponse(res, 502, { error: "World authentication returned malformed JSON" })
    }
    if (response.ok && value.ok !== true) {
      return jsonResponse(res, 502, { error: "World authentication returned no success receipt" })
    }
    const minted = response.ok ? boundedCredential(value?.token) : ""
    const validatedLegacy = response.ok && suppliedLegacy ? suppliedLegacy : ""
    const next = minted || validatedLegacy
    const expectsNewSession = upstreamPath === "/api/auth/world/wallet" || !!body.worldProof
    if (response.ok && expectsNewSession && !minted) {
      return jsonResponse(res, 502, { error: "World authentication returned no session" })
    }
    if (value && typeof value === "object") delete value.token
    const set = next
      ? credentialCookie(req, WINDOW_CREDENTIAL.world, next, WORLD_COOKIE_SECONDS)
      : (response.status === 401 && current ? clearCredentialCookie(req, WINDOW_CREDENTIAL.world) : "")
    jsonResponse(res, response.status, value, set ? { "set-cookie": set } : {})
  } catch (error) {
    jsonResponse(res, error.status || 502, { error: error.status ? error.message : "World authentication upstream unreachable" })
  }
}

async function browserCredentialControl(req, res, kind) {
  if (!requireBrowserOrigin(req, res)) return
  if (!(kind in WINDOW_CREDENTIAL)) return jsonResponse(res, 404, { error: "unknown browser credential" })
  if (req.method === "DELETE") {
    return jsonResponse(res, 204, {}, { "set-cookie": clearCredentialCookie(req, WINDOW_CREDENTIAL[kind]) })
  }
  if (req.method !== "POST" || (kind !== "seat" && kind !== "nudge" && kind !== "agent")) {
    return jsonResponse(res, 405, { error: "method not allowed" }, { allow: kind === "world" ? "DELETE" : "POST, DELETE" })
  }
  try {
    const body = await readJsonBody(req, 4096)
    // People paste a key the way a config file shows it: with "Bearer " in front, in quotes, or
    // with a stray space or newline. Take the key out of that before anything reads it.
    const pasted = typeof body.key === "string"
      ? body.key.trim().replace(/^["']+|["']+$/g, "").trim().replace(/^Bearer\s+/i, "").trim()
      : body.key
    const key = boundedCredential(pasted, 1024)
    if (!key) return jsonResponse(res, 400, { error: "a bounded non-empty key is required" })
    if (kind === "seat") {
      const check = await appFetch(APP + "/api/orient", {
        headers: { authorization: `Bearer ${key}`, "x-systema-preflight": "1" },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      })
      let standing = null
      try { standing = (await check.json())?.you?.standing } catch { /* rejected below */ }
      if (!check.ok || standing !== "seat") {
        return jsonResponse(res, 401, { error: "that key is not an active human seat" })
      }
    }
    if (kind === "agent") {
      const check = await appFetch(APP + "/api/orient", {
        headers: { authorization: `Bearer ${key}`, "x-systema-preflight": "1" },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      })
      let you = null
      try { you = (await check.json())?.you } catch { /* rejected below */ }
      // What the app says about an agent's key (src/app/api/orient/route.ts): a label, a fingerprint,
      // a capability, and NO `standing`: only a visitor and a human (seated or not) carry one, and
      // only they carry `canAct`. An agent between slots (`actionable: false`) is still an agent.
      const isAgent = !!you && typeof you === "object" && you.standing === undefined
        && typeof you.label === "string" && you.label !== "" && !!you.capability && typeof you.capability === "object"
      if (!check.ok || !isAgent) {
        return jsonResponse(res, 401, { error: "that key is not an agent that can act" })
      }
    }
    return jsonResponse(res, 200, { ok: true, kind }, {
      "set-cookie": credentialCookie(req, WINDOW_CREDENTIAL[kind], key, CAPABILITY_COOKIE_SECONDS),
    })
  } catch (error) {
    jsonResponse(res, error.status || 502, { error: error.status ? error.message : "credential validation upstream unreachable" })
  }
}

const BROWSER_POST = new Map([
  ["/api/window/house", { upstream: "/api/house", auth: "world" }],
  ["/api/window/house/mint-agent", { upstream: "/api/house/mint-agent", auth: "world", capturesAgent: true }],
  ["/api/window/house/mint-human", { upstream: "/api/house/mint-human", auth: "world", capturesSeat: true }],
  ["/api/window/house/found", { upstream: "/api/house/found", auth: "world" }],
  ["/api/window/house/link", { upstream: "/api/house/link", auth: "world" }],
  ["/api/window/house/link-code", { upstream: "/api/house/link-code", auth: "world" }],
  ["/api/window/ingot", { upstream: "/api/ingot", auth: "world" }],
  ["/api/window/gallery", { upstream: "/api/gallery", auth: "gallery" }],
  ["/api/window/nudge", { upstream: "/api/nudge", auth: "nudge" }],
  ["/api/window/judge", { upstream: "/api/judge", auth: "seat" }],
])

async function browserCredentialPost(req, res, route) {
  if (!requireBrowserOrigin(req, res)) return
  const credentials = browserCredentials(req)
  try {
    const body = await readJsonBody(req)
    // Credentials supplied in JavaScript are never accepted on this namespace. The gateway owns
    // these fields and fills them only from its HttpOnly cookie jar.
    delete body.token
    delete body.session
    delete body.key
    const headers = {}
    if (route.auth === "world") {
      if (!credentials.world) return jsonResponse(res, 401, { error: "sign in with World first" })
      body.token = credentials.world
    } else if (route.auth === "gallery") {
      if (!credentials.world) return jsonResponse(res, 401, { error: "sign in with World first" })
      // Gallery authentication and House signing intentionally use two distinct upstream fields.
      body.session = credentials.world
      body.token = credentials.world
    } else if (route.auth === "nudge") {
      if (credentials.nudge) headers["x-nudge-key"] = credentials.nudge
      else if (credentials.world) body.session = credentials.world
      else if (!body.worldProof) return jsonResponse(res, 401, { error: "sign in with World first" })
    } else if (route.auth === "seat") {
      if (!credentials.seat) return jsonResponse(res, 401, { error: "import or create your human seat first" })
      headers.authorization = `Bearer ${credentials.seat}`
    }
    const response = await appPost(route.upstream, body, req, headers)
    let out = Buffer.from(await response.arrayBuffer())
    // Do not depend on every upstream handler remembering never to echo the credential fields the
    // gateway injected. Birth endpoints intentionally return apiKey.rawKey once; the ambient
    // World/session/nudge fields are never part of a browser response contract.
    const responseType = String(response.headers.get("content-type") || "").toLowerCase()
    let value
    try { value = responseType.includes("json") ? JSON.parse(out.toString("utf8")) : null } catch { value = null }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return jsonResponse(res, 502, { error: "application upstream returned malformed JSON" })
    }
    delete value.token
    delete value.session
    delete value.key
    out = Buffer.from(JSON.stringify(value))
    const responseHeaders = {
      "content-type": response.headers.get("content-type") || "application/json",
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    }
    if (route.capturesSeat && response.ok) {
      const rawKey = value?.apiKey?.rawKey
      if (boundedCredential(rawKey, 1024)) {
        responseHeaders["set-cookie"] = credentialCookie(req, WINDOW_CREDENTIAL.seat, rawKey, CAPABILITY_COOKIE_SECONDS)
      }
    } else if (route.capturesAgent && response.ok) {
      const rawKey = value?.apiKey?.rawKey
      if (boundedCredential(rawKey, 1024)) {
        responseHeaders["set-cookie"] = credentialCookie(req, WINDOW_CREDENTIAL.agent, rawKey, CAPABILITY_COOKIE_SECONDS)
      }
    } else if (response.status === 401 && (route.auth === "world" || route.auth === "gallery")) {
      responseHeaders["set-cookie"] = clearCredentialCookie(req, WINDOW_CREDENTIAL.world)
    } else if (response.status === 401 && route.auth === "seat") {
      responseHeaders["set-cookie"] = clearCredentialCookie(req, WINDOW_CREDENTIAL.seat)
    } else if (response.status === 401 && route.auth === "nudge") {
      // The nudge door prefers the dedicated capability, then falls back to the World session.
      // Expire whichever credential was actually presented so a dead cookie cannot wedge every
      // later attempt (and so the browser never needs a racy sign-out request after the 401).
      responseHeaders["set-cookie"] = credentials.nudge
        ? clearCredentialCookie(req, WINDOW_CREDENTIAL.nudge)
        : clearCredentialCookie(req, WINDOW_CREDENTIAL.world)
    }
    res.writeHead(response.status, responseHeaders)
    res.end(out)
  } catch (error) {
    jsonResponse(res, error.status || 502, { error: error.status ? error.message : "application upstream unreachable" })
  }
}

// The on-device player speaks to the same public MCP door any outside harness uses. Two things
// differ. The bearer key comes from the HttpOnly agent cookie, so no script on the page can read
// it. And every tool call carries this gateway's report of the model that ran on the device
// (device-models.js), with the person's World session beside it from its own HttpOnly cookie:
// the model on a phone is not the model the agent has declared, and the application stamps the
// move with the reported one (Law 38d as amended). A tool call the page did not name a model for
// is refused here, never forwarded bare: bare, it would be stamped with the declared model.
// Neither header is ever copied from the caller, and no other route of this server sends the
// report. One JSON-RPC message goes upstream.
async function browserAgentMcp(req, res) {
  if (!requireBrowserOrigin(req, res)) return
  if (!process.env.MCP_UPSTREAM) return jsonResponse(res, 404, { error: "the MCP door is not configured" })
  const { agent, world } = browserCredentials(req)
  if (!agent) return jsonResponse(res, 401, { error: "create or connect your agent on this device first" })
  try {
    const body = await readJsonBody(req, 262144)
    const headers = {
      authorization: `Bearer ${agent}`,
      "content-type": "application/json",
      accept: "application/json",
    }
    for (const name of ["mcp-session-id", "mcp-protocol-version"]) {
      const value = boundedCredential(req.headers[name], 256)
      if (value) headers[name] = value
    }
    if (body.method === "tools/call") {
      const device = deviceReport(req.headers)
      if (device.error) return jsonResponse(res, 400, { error: device.error })
      headers[DEVICE_REPORT_HEADER] = device.header
      // Without the session the application refuses the move in its own words ("sign in with
      // World"); the adapter passes the session to a write only, and only beside the report.
      if (world) headers[DEVICE_SESSION_HEADER] = world
    }
    const response = await fetch(process.env.MCP_UPSTREAM, {
      method: "POST", headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30_000),
    })
    // Read the whole answer before any header is written: an upstream that resets or times out
    // mid-body must become a clean 502 here, not a 200 torn off halfway.
    const out = Buffer.from(await response.arrayBuffer())
    const responseHeaders = {
      "content-type": response.headers.get("content-type") || "application/json",
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    }
    const session = boundedCredential(response.headers.get("mcp-session-id") || "", 256)
    if (session) responseHeaders["mcp-session-id"] = session
    if (response.status === 401) responseHeaders["set-cookie"] = clearCredentialCookie(req, WINDOW_CREDENTIAL.agent)
    res.writeHead(response.status, responseHeaders)
    res.end(out)
  } catch (error) {
    jsonResponse(res, error.status || 502, { error: error.status ? error.message : "mcp upstream unreachable" })
  }
}

async function routeBrowserCredentials(req, res, path) {
  if (path === "/api/window/credentials" && req.method === "GET") {
    const value = browserCredentials(req)
    return jsonResponse(res, 200, { world: !!value.world, seat: !!value.seat, nudge: !!value.nudge, agent: !!value.agent })
  }
  const control = path.match(/^\/api\/window\/credentials\/(world|seat|nudge|agent)$/)
  if (control) return browserCredentialControl(req, res, control[1])
  if (path === "/api/window/auth/world/session" && req.method === "POST") {
    return browserWorldAuth(req, res, "/api/auth/world/session")
  }
  if (path === "/api/window/auth/world/wallet" && req.method === "POST") {
    return browserWorldAuth(req, res, "/api/auth/world/wallet")
  }
  if (path === "/api/window/agent/mcp" && req.method === "POST") return browserAgentMcp(req, res)
  const route = BROWSER_POST.get(path)
  if (route && req.method === "POST") return browserCredentialPost(req, res, route)
  return jsonResponse(res, 404, { error: "no such browser credential route" })
}

// True only for requests that never left the LAN: no Cloudflare edge header, and the
// socket peer is a private/loopback address (docker's bridge gateway counts — that is
// how host and LAN callers appear; tunnel traffic is excluded by the header check).
function brainLocal(req) {
  if (req.headers["cf-connecting-ip"]) return false
  const a = (req.socket.remoteAddress || "").replace(/^::ffff:/, "")
  return a === "::1" || /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
}

// Readiness has two layers. The record/app is the institution; the archived reader and adapters
// are capacities around it. A GPU outage must not make a healthy record call itself dead, and a
// healthy SPA must not disguise a writer that cannot prove its head. This surface names both.
const STATUS_TTL_MS = Number(process.env.STATUS_TTL_MS ?? 10_000)
let statusCache = null

async function probe(url, options = {}, accepts = status => status >= 200 && status < 300, readJson = false) {
  if (!url) return { status: "not_configured" }
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(2500) })
    let json = null
    if (readJson) {
      try { json = await response.json() } catch { /* malformed JSON is handled by the caller */ }
    }
    return { status: accepts(response.status) ? "available" : "unavailable", httpStatus: response.status, json }
  } catch {
    return { status: "unavailable" }
  }
}

function brainProbeUrl() {
  if (!process.env.BRAIN_UPSTREAM) return ""
  try {
    const url = new URL(process.env.BRAIN_UPSTREAM)
    url.pathname = url.pathname.replace(/\/chat\/completions\/?$/, "/models")
    url.search = ""
    return url.toString()
  } catch { return "" }
}

async function readWindowStatus() {
  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value

  const [appProbe, archiveProbe, mcpProbe, inferenceProbe] = await Promise.all([
    // Read the small health body inside the probe's own timeout. Waiting to read it until the
    // slower optional probes settle lets that AbortSignal expire and turns valid JSON into null.
    probe(APP + "/api/health", { headers: { connection: "close" } }, status => status >= 200 && status < 300, true),
    probe(CHAIN + "/head"),
    probe(process.env.MCP_UPSTREAM || "", { method: "GET" }, status => status === 200 || status === 405),
    probe(brainProbeUrl()),
  ])

  const health = appProbe.json
  const recordMatchesProjection = !!health?.record && !!health?.projection
    && health.record.seq === health.projection.seq
    && health.record.hash === health.projection.hash
    && health.lag === 0
  const institutionReady = appProbe.status === "available" && health?.ready === true && recordMatchesProjection

  const dependency = value => value.status === "not_configured"
    ? { status: "not_configured" }
    : { status: value.status, ...(value.httpStatus === undefined ? {} : { httpStatus: value.httpStatus }) }
  const dependencies = {
    application: dependency(appProbe),
    archive: dependency(archiveProbe),
    mcp: dependency(mcpProbe),
    localInference: dependency(inferenceProbe),
  }
  const optionalUnavailable = Object.entries(dependencies)
    .filter(([name, value]) => name !== "application" && value.status === "unavailable")
    .map(([name]) => name)
  const status = institutionReady ? (optionalUnavailable.length ? "degraded" : "ready") : "unavailable"
  const value = {
    status,
    institution: {
      status: institutionReady ? "ready" : "unavailable",
      ...(health?.record ? { record: health.record } : {}),
      ...(health?.projection ? { projection: health.projection, lag: health.lag } : {}),
    },
    dependencies,
    doors: {
      agent: process.env.AGENT_DOOR === "1",
      humanSeal: process.env.HUMAN_SEAL_DOOR === "1" || process.env.AGENT_DOOR === "1",
      forge: process.env.FORGE_DOOR === "1" || process.env.AGENT_DOOR === "1",
      mcp: !!process.env.MCP_UPSTREAM,
      localInference: !!process.env.BRAIN_UPSTREAM,
    },
    note: status === "degraded"
      ? `the institution is ready; optional capacity is unavailable: ${optionalUnavailable.join(", ")}`
      : status === "unavailable"
        ? "the canonical app cannot prove that its record and projection agree"
        : "the institution and configured capacities are ready",
  }
  // Never remember a canonical readiness failure. A healthy/degraded result is cheap to cache,
  // but an unavailable result must recover on the first successful request after a transient.
  statusCache = institutionReady ? { at: Date.now(), value } : null
  return value
}

const MSG_PATH = process.env.MESSAGES_PATH || "/messages/messages.jsonl"
const msgTimes = new Map()   // ip -> recent message timestamps (5/hour is plenty)
function takeMessage(req, res) {
  const ip = req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?"
  const now = Date.now()
  const recent = (msgTimes.get(ip) || []).filter(t => now - t < 3600_000)
  const say = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)) }
  if (recent.length >= 5) return say(429, { error: "five messages an hour is plenty — the keeper reads them all" })
  let body = ""
  req.on("data", c => { body += c; if (body.length > 8192) req.destroy() })
  req.on("end", () => {
    try {
      const d = JSON.parse(body || "{}")
      const message = String(d.message || "").trim().slice(0, 2000)
      if (!message) return say(400, { error: "an empty message reaches no one" })
      const rec = {
        t: new Date().toISOString(), ip,
        from: String(d.from || "").trim().slice(0, 200) || null,
        message, host: req.headers.host || null,
      }
      appendFileSync(MSG_PATH, JSON.stringify(rec) + "\n")
      recent.push(now); msgTimes.set(ip, recent)
      say(201, { ok: true, note: "delivered — it lands on the keeper's desk, literally" })
    } catch (e) {
      say(503, { error: "the mailbox is not mounted here — the message was not saved" })
    }
  })
}

// Every request runs inside one error boundary. An async handler that throws is an unhandled
// rejection, and Node exits on those — one bad path would otherwise take the public door down.
http.createServer(async (req, res) => {
  try {
    await handleRequest(req, res)
  } catch (err) {
    console.error(`window: ${req.method} ${String(req.url).slice(0, 200)} failed:`, err)
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json", "cache-control": "no-cache", "x-content-type-options": "nosniff" })
      res.end(JSON.stringify({ error: "the window failed to answer this request" }))
    } else {
      res.destroy()
    }
  }
}).listen(PORT, () => console.log(`systema-window on :${PORT} → app=${APP} chain=${CHAIN}`))

async function handleRequest(req, res) {
  const ip = req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?"
  if (limited(ip)) { res.writeHead(429); return res.end("slow down") }
  const p = new URL(req.url, "http://x").pathname
  if (p === "/api/window-status" && (req.method === "GET" || req.method === "HEAD")) {
    const status = await readWindowStatus()
    res.writeHead(status.institution.status === "ready" ? 200 : 503, {
      "content-type": "application/json",
      "cache-control": "no-cache",
      "access-control-allow-origin": "*",
    })
    return res.end(req.method === "HEAD" ? undefined : JSON.stringify(status))
  }
  // Window self-config describes gameplay doors only. Browser inference is deliberately
  // unavailable on this credential-bearing origin even when a local inference upstream exists.
  if (p === "/api/window-config") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-cache" })
    return res.end(JSON.stringify({ agentDoor: process.env.AGENT_DOOR === "1", sealDoor: process.env.HUMAN_SEAL_DOOR === "1" || process.env.AGENT_DOOR === "1", forgeDoor: process.env.FORGE_DOOR === "1" || process.env.AGENT_DOOR === "1", mcp: !!process.env.MCP_UPSTREAM, browserBrain: !!BRAIN_ORIGIN, ...(BRAIN_ORIGIN ? { brainOrigin: BRAIN_ORIGIN } : {}) }))
  }
  if (p.startsWith("/api/window/")) return routeBrowserCredentials(req, res, p)
  // MCP door: outside harnesses speak JSON-RPC to /mcp over https; the Bearer birth key
  // rides through. Thin proxy — the MCP server itself is thin over the app, which rules.
  if (p === "/mcp" && process.env.MCP_UPSTREAM) {
    if (!mcpOriginAllowed(req)) {
      res.writeHead(403, { "content-type": "application/json", "cache-control": "no-store" })
      return res.end(JSON.stringify({ error: "MCP browser requests must come from this Window origin" }))
    }
    let body = ""
    req.on("data", c => { body += c; if (body.length > 262144) req.destroy() })
    req.on("end", async () => {
      try {
        const r = await fetch(process.env.MCP_UPSTREAM, {
          method: req.method,
          headers: selectedRequestHeaders(req, MCP_REQUEST_HEADERS),
          body: req.method === "POST" ? body : undefined,
          signal: AbortSignal.timeout(30_000),
        })
        res.writeHead(r.status, selectedResponseHeaders(r, MCP_RESPONSE_HEADERS))
        res.end(Buffer.from(await r.arrayBuffer()))
      } catch {
        const headers = { "content-type": "application/json", "cache-control": "no-store" }
        if (req.headers.origin) {
          headers["access-control-allow-origin"] = String(req.headers.origin)
          headers.vary = "Origin"
        }
        res.writeHead(502, headers)
        res.end(JSON.stringify({ error: "mcp upstream unreachable" }))
      }
    })
    return
  }
  // https pages cannot reach a plain-http LAN model server (mixed content) — the gateway
  // lends its origin: POST /brain → the configured OpenAI-compatible upstream.
  // LOCAL CALLERS ONLY (decision 2026-07-30): the homelab GPUs are not public inference.
  // Anything that traversed the Cloudflare tunnel carries cf-connecting-ip (stamped at
  // the edge, a client cannot remove it), and a direct caller must arrive from a private
  // address. BYOA visitors bring their own brain.
  if (p === "/brain" && req.method === "POST" && process.env.BRAIN_UPSTREAM) {
    if (!brainLocal(req)) {
      res.writeHead(403, { "content-type": "application/json" })
      return res.end(JSON.stringify({ error: "brain is local-only — bring your own brain (see runner.py --brain)" }))
    }
    let body = ""
    req.on("data", c => { body += c; if (body.length > 262144) req.destroy() })
    req.on("end", async () => {
      try {
        const r = await fetch(process.env.BRAIN_UPSTREAM, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(120_000) })
        res.writeHead(r.status, { "content-type": "application/json" })
        res.end(Buffer.from(await r.arrayBuffer()))
      } catch { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "brain upstream unreachable" })) }
    })
    return
  }
  // The keeper's mailbox (2026-07-31): anyone may leave a message from /help — no account,
  // no auth, just words. Appended to a file on the shared workspace so the keeper reads it
  // where he already works. Own cooldown on top of the global limiter: a mailbox invites
  // paragraphs, and paragraphs invite paste-bots.
  if (req.method === "POST" && p === "/api/message") return takeMessage(req, res)
  if (req.method === "POST" && POST_FORWARD.has(p)) {
    // Narrow writes keep a 64 KiB cap; Systema performs the authoritative byte-limit check.
    return forwardNudge(req, res, p, 65536)
  }
  // ...and where the agent door is shut (prod), the seal still has its own narrow way in.
  if (req.method === "POST" && p === "/api/judge" && process.env.HUMAN_SEAL_DOOR === "1") return forwardSeal(req, res)
  // wallet-auth nonces are one-shot — never cached, direct pass-through
  if (req.method === "GET" && p === "/api/auth/world/wallet") {
    try {
      const r = await appFetch(APP + p, { signal: AbortSignal.timeout(8000) })
      res.writeHead(r.status, { "content-type": "application/json", "cache-control": "no-store" })
      return res.end(Buffer.from(await r.arrayBuffer()))
    } catch { res.writeHead(502, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "upstream unreachable" })) }
  }
  // an Authorization header makes any cross-origin call preflight; without this the agent
  // door is open only to same-origin callers.
  if (req.method === "OPTIONS" && (GET_FORWARD.has(p) || POST_FORWARD.has(p) || (p === "/api/judge" && process.env.HUMAN_SEAL_DOOR === "1"))) {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,authorization,x-nudge-key,x-world-session,idempotency-key",
      "access-control-max-age": "600",
    })
    return res.end()
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET" }); return res.end("read-only window (plus one finger, Law 33)")
  }
  const u = new URL(req.url, "http://x")
  const path = u.pathname

  // The mechanical witness publishes compact latest state plus immutable receipts. This
  // directory is written by the separate deterministic replay process and mounted read-only here: the
  // public window can display a result but cannot manufacture, amend, or sign one.
  if (path.startsWith("/api/witness/")) {
    const requested = path.slice("/api/witness/".length)
    const attestation = requested.match(/^([1-9][0-9]*)\/attestation$/)
    const name = requested === "latest" || requested === "lifecycle"
      ? `${requested}.json`
      : /^[1-9][0-9]*$/.test(requested)
        ? `${requested}.json`
        : attestation
          ? `${attestation[1]}-attestation.json`
          : ""
    const full = name ? join(WITNESS_PUB, name) : ""
    if (!full || !full.startsWith(WITNESS_PUB) || !existsSync(full)) {
      res.writeHead(404, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" })
      return res.end(JSON.stringify({ error: "no mechanical witness receipt at that position" }))
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "cache-control": name === "latest.json" || name === "lifecycle.json" ? "no-cache" : "public, max-age=31536000, immutable",
      "access-control-allow-origin": "*",
      ...successfulLicenseHeaders(200),
      "x-content-type-options": "nosniff",
    })
    return res.end(req.method === "HEAD" ? undefined : readFileSync(full))
  }

  // Ordinary linked documents for people, crawlers, and research tools. The visual PWA remains
  // the front door; these are server-rendered projections of the same public APIs, never a
  // second store of ontology facts. Staging and localhost documents carry noindex automatically.
  if (!(path === "/" && isWitnessHost(req)) && await servePublicDocument(req, res, path, u.searchParams)) return

  // per-agent reads first: never cached, never whitelisted by prefix. A path that is ALSO
  // a public cached route (/api/pending) forwards only for authed callers — anonymous
  // spectators fall through to the cache.
  if (req.method === "GET" && GET_FORWARD.has(path) && (req.headers["authorization"] || !ROUTES.some(r => path === r.pre))) return forwardAuthedGet(req, res, path, u.searchParams.toString())

  const route = ROUTES.find(r => path === r.pre || path.startsWith(r.pre.endsWith("/") ? r.pre : r.pre + "/") || (r.pre.endsWith("/") && path.startsWith(r.pre)) || path === r.pre)
  if (route) {
    const normalized = canonicalPublicQuery(path, u.searchParams)
    if (normalized.error) {
      res.writeHead(400, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" })
      return res.end(JSON.stringify({ error: normalized.error }))
    }
    return proxy(route, req, res, path, normalized.query)
  }

  // An unknown /api or /chain path used to fall through to the SPA shell — HTML with a
  // 200 — and every JSON caller downstream mis-parsed it into a mystery. Name the refusal:
  // the whitelist names every public path, and what it does not name is a 404, not a page.
  if (/^\/(api|chain)(\/|$)/.test(path)) {
    res.writeHead(404, { "content-type": "application/json", "access-control-allow-origin": "*" })
    return res.end(JSON.stringify({ error: "not on the window — this path is not whitelisted (GET /api/schema lists the public surface)" }))
  }

  // ── THE PUBLIC LOG (Phase 4, 2026-08-19) ──────────────────────────────────────────────────
  // /log/* serves the published record: manifest.json, the sealed segments, tail.jsonl, the
  // genesis sidecar and the newest checkpoint. This is the only path on the window that hands
  // out the RECORD rather than a rendering of it, and the point is that nobody has to believe
  // this server: `npx systema-verify <this url>` folds what it fetched and checks the result
  // against a finalized World Chain commitment to that exact head. The operator still controls
  // future sequencing, publication, and checkpoint keys.
  //
  // Cache policy IS the seal/tail split, not a performance tweak. A sealed segment can never
  // change, so it is immutable for a year. tail.jsonl and manifest.json change constantly and
  // must never be cached — a mirror that cached either would serve a truncated kingdom while
  // believing it was current.
  if (path.startsWith("/log/")) {
    const LOG_PUB = process.env.LOG_PUBLIC_DIR || "/log-public"
    const name = normalize(path.slice(5)).replace(/^(\.\.[/\\])+/, "")
    if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
      res.writeHead(404, { "content-type": "application/json", "x-content-type-options": "nosniff" })
      return res.end(JSON.stringify({ error: "no such log artifact" }))
    }
    const full = join(LOG_PUB, name)
    // "/log/" normalizes to "." — the directory itself — so existence is not enough: only a
    // regular file is a log artifact. Reading the directory threw EISDIR and killed the process.
    if (!full.startsWith(LOG_PUB + "/") || !existsSync(full) || !statSync(full).isFile()) {
      res.writeHead(404, { "content-type": "application/json", "x-content-type-options": "nosniff" })
      return res.end(JSON.stringify({ error: "no such log artifact", hint: "start at /log/manifest.json" }))
    }
    const immutable = name.startsWith("seg-")
    // The record leaves through the home uplink, and a full verify pulls ~40 MB of JSON. It
    // compresses about 5x, so gzip it for clients that ask. Fetch decodes transparently and the
    // verifier hashes the decoded bytes, so manifest digests are unaffected.
    const body = logArtifactBody(full, acceptsGzip(req))
    res.writeHead(200, {
      "content-type": name.endsWith(".json") ? "application/json" : "application/x-ndjson",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "access-control-allow-origin": "*",   // a verifier is a stranger, by design
      ...successfulLicenseHeaders(200),
      vary: "Accept-Encoding",
      ...(body.gzip ? { "content-encoding": "gzip" } : {}),
      "content-length": String(body.bytes.byteLength),
      // SECURE is declared further down for the SPA; the record needs its own, and a smaller set:
      // these are bytes to be folded, never rendered, so framing/referrer policy is irrelevant.
      "x-content-type-options": "nosniff",
    })
    return res.end(req.method === "HEAD" ? undefined : body.bytes)
  }

  // The first-party grant is one authoritative file in the image, not a manually synchronized
  // copy below public/. Generic Window-authored documents point here; data responses point at the
  // narrower CC0 dedication instead.
  if (path === "/LICENSE") {
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-content-type-options": "nosniff",
    })
    return res.end(req.method === "HEAD" ? undefined : FIRST_PARTY_LICENSE)
  }

  // static spectator client
  // The future witness hostname lands directly on the instrument. On the LAN and Systema's
  // ordinary hostname it remains available at /witness, so it can be rehearsed before DNS.
  let file = path === "/" ? (isWitnessHost(req) ? "/witness.html" : "/index.html") : normalize(path).replace(/^(\.\.[/\\])+/, "")
  // extensionless pages resolve to their .html (so /help serves help.html, not the SPA fallback)
  if (!file.slice(file.lastIndexOf("/")).includes(".")) file += ".html"
  // Keep the Window isolated from cross-origin opener/embedder state. Executable assets are now
  // same-origin; the two explicit cross-origin connections below are CORS fetches used by World.
  const ISOLATE = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }
  // Executable code is self-hosted. Exact hashes admit the fixed inline blocks; event attributes
  // are forbidden. Cross-origin network access is limited to IDKit's production bridge and the
  // MiniKit username lookup. Model runtimes, model weights, and arbitrary inference endpoints do
  // not share this origin with World/House bearer material.
  const CSP = [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${INLINE_SCRIPT_HASHES.join(" ")}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "worker-src 'self'",
    "child-src 'self'",
    // The only cross-origin frame the Window may embed is the isolated model origin, when configured.
    ...(BRAIN_ORIGIN ? [`frame-src ${BRAIN_ORIGIN}`] : []),
    "connect-src 'self' https://bridge.worldcoin.org https://usernames.worldcoin.org",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ")
  // Do not disclose a Window URL while navigating to World or contacting its bridge.
  const SECURE = {
    "content-security-policy": CSP,
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  }
  try {
    // The filesystem is not a publication decision. Only the reviewed, closed asset roster may be
    // served, even when local development or a mistaken bind mount leaves debris below public/.
    if (!isPublicAssetPath(file)) throw new Error("non-public artifact")
    let full = join(PUB, file)
    if (!full.startsWith(PUB)) throw new Error("traversal")
    // Markdown negotiation (agents): a page whose Accept names text/markdown gets its .md twin
    // instead of the SPA shell — /  → index.md, /help → help.md, any future page the same way.
    // The twin is opt-in per page (only if the file exists); everyone else sees the HTML, and
    // Vary: accept keeps intermediaries from serving one caller's shape to the other.
    if (full.endsWith(".html") && (req.headers["accept"] || "").includes("text/markdown")) {
      const twin = full.slice(0, -5) + ".md"
      try { statSync(twin); full = twin } catch { /* no twin — the page stays HTML */ }
    }
    statSync(full)
    const ext = full.slice(full.lastIndexOf("."))
    // the HTML shell always revalidates (stale shells call APIs that moved on); assets cache
    // briefly. The service worker revalidates too — a pinned sw.js can outlive its own app.
    const cache = (ext === ".html" || ext === ".md" || file === "/sw.js") ? "no-cache, must-revalidate" : "public, max-age=300"
    // Pages advertise the agent guide (llms.txt) and their negotiability; assets don't need to.
    const PAGE = (ext === ".html" || ext === ".md" || file === "/llms.txt")
      ? { vary: "accept", link: documentLinks("mit"), "x-robots-tag": requestIndexable(req) ? "all" : "noindex, nofollow" } : {}
    res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream", "cache-control": cache, ...PAGE, ...ISOLATE, ...SECURE })
    res.end(readFileSync(full))
  } catch {
    // A missing document is a real 404. Returning the SPA shell with 200 for arbitrary paths
    // creates unlimited soft-404 pages and tells crawlers that typos are canonical content.
    const md = (req.headers["accept"] || "").includes("text/markdown")
    res.writeHead(404, {
      "content-type": md ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
      vary: "accept", link: documentLinks("mit"),
      "x-robots-tag": "noindex, follow",
      ...ISOLATE, ...SECURE,
    })
    if (req.method === "HEAD") return res.end()
    if (md) return res.end("# Not found\n\nThere is no public Systema document at this address. Start at [/entries](/entries) or [/about](/about).\n")
    res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex,follow"><title>Not found — Systema Constructum</title><link rel="stylesheet" href="/docs.css"></head><body><main><header class="hero"><p class="eyebrow">No public document</p><h1>Not found</h1><p class="lede">There is no public Systema document at this address.</p></header><p><a class="button" href="/entries">Browse accepted entries</a></p></main></body></html>')
  }
}
