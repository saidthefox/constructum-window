// The isolated brain origin: a dependency-free static server for this directory.
//
// It serves a closed roster (the frame's own files, the manifest, the files VENDOR.json lists and,
// when BRAIN_WEIGHTS_DIR is set, the weight files models.json lists). It never sets a cookie, never
// reads one, takes no request body and has no API. Deploy it on its own origin, never behind the
// Window's hostname.
//
//   PORT                   listen port (default 3012)
//   BRAIN_PARENT_ORIGINS   comma-separated exact origins allowed to embed the frame and talk to it
//   BRAIN_WEIGHTS_DIR      optional local weights directory, served at /weights/<model-id>/
//   BRAIN_WEIGHTS_SOURCE   "local" (default) or another source named in models.json ("huggingface");
//                          a model without that source is fetched from its own default one
//   BRAIN_DEV=1            adds the deterministic mock engine (never set this in production)

import { createHash } from "node:crypto"
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseOrigins } from "./contract.js"

const ROOT = dirname(fileURLToPath(import.meta.url))
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
}
const IMMUTABLE = "public, max-age=31536000, immutable"
const REVALIDATE = "no-cache, must-revalidate"
const OWN_FILES = ["/frame.html", "/frame.js", "/contract.js", "/engine-webllm.js", "/engine-local.js", "/models.json", "/VENDOR.json"]
const DEV_FILES = ["/engine-mock.js"]
export const LOOPBACK_SOURCES = Object.freeze(["http://127.0.0.1:*", "http://localhost:*"])
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const sha256File = path => createHash("sha256").update(readFileSync(path)).digest("hex")
const escapeAttribute = text => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const extension = path => path.slice(path.lastIndexOf("."))

function weightsDirectory(base, model) {
  if (!base) return null
  for (const candidate of [join(base, model.id), join(base, model.weights.local_dir_name || model.id), base]) {
    if (existsSync(join(candidate, "mlc-chat-config.json"))) return candidate
  }
  return null
}

export function createBrainServer(env = process.env) {
  const parentOrigins = parseOrigins(env.BRAIN_PARENT_ORIGINS)
  const dev = env.BRAIN_DEV === "1"
  const manifest = JSON.parse(readFileSync(join(ROOT, "models.json"), "utf8"))
  const vendor = JSON.parse(readFileSync(join(ROOT, "VENDOR.json"), "utf8"))
  const weightsSource = env.BRAIN_WEIGHTS_SOURCE || "local"

  // The vendored roster is the digest file, checked once at startup: a changed byte stops the
  // server instead of being served.
  const files = new Map() // url path -> { path, cache, etag? }
  for (const path of [...OWN_FILES, ...(dev ? DEV_FILES : [])]) files.set(path, { path: join(ROOT, path), cache: REVALIDATE })
  for (const pkg of vendor.packages) {
    for (const file of pkg.files) {
      const full = join(ROOT, file.path)
      const actual = sha256File(full)
      if (actual !== file.sha256) throw new Error(`vendored file ${file.path} does not match VENDOR.json (${actual})`)
      files.set("/" + file.path, { path: full, cache: IMMUTABLE, etag: `"${file.sha256}"` })
    }
  }

  const remoteHosts = new Set()
  let named = false
  for (const model of manifest.models) {
    const sources = model.weights?.sources || {}
    // A model that does not have the configured source is fetched from its own default one (the
    // frame applies the same rule), so a model published in one place only stays loadable beside
    // the others. The configured name must still be a source of some model: a mistyped one stops
    // the server instead of quietly serving everything from somewhere else.
    if (sources[weightsSource]) named = true
    const source = sources[weightsSource] || sources[model.weights?.default_source]
    if (!source) throw new Error(`models.json: ${model.id} has neither the source "${weightsSource}" nor a default source`)
    for (const host of source.hosts || []) {
      if (!/^https:\/\/(\*\.)?[a-z0-9.-]+$/.test(host)) throw new Error(`models.json: "${host}" is not an https host source`)
      remoteHosts.add(host)
    }
    const directory = weightsDirectory(env.BRAIN_WEIGHTS_DIR, model)
    if (!directory) continue
    for (const file of model.weights.files) {
      if (!SAFE_NAME.test(file.name)) throw new Error(`models.json: "${file.name}" is not a plain file name`)
      const full = join(directory, file.name)
      if (!existsSync(full) || statSync(full).size !== file.bytes) throw new Error(`weight file ${full} is missing or not ${file.bytes} bytes`)
      const entry = { path: full, etag: `"${file.sha256}"` }
      files.set(`/weights/${model.id}/resolve/${model.weights.revision}/${file.name}`, { ...entry, cache: IMMUTABLE })
      files.set(`/weights/${model.id}/${file.name}`, { ...entry, cache: REVALIDATE })
    }
  }
  if (!named) throw new Error(`BRAIN_WEIGHTS_SOURCE "${weightsSource}" is not a source of any model in models.json`)

  const csp = [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "script-src-attr 'none'",
    "worker-src 'self'",
    // A model server on the same device: plain http on a loopback address, any port. CSP cannot
    // name the IPv6 loopback ([::1] is not a host-source), so the frame accepts only these two.
    `connect-src ${["'self'", ...LOOPBACK_SOURCES, ...remoteHosts].join(" ")}`,
    "style-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    `frame-ancestors ${parentOrigins.length ? parentOrigins.join(" ") : "'none'"}`,
  ].join("; ")
  const frameConfig = escapeAttribute(JSON.stringify({ parentOrigins, dev, weightsSource }))
  const frameHtml = Buffer.from(readFileSync(join(ROOT, "frame.html"), "utf8").replace("__BRAIN_CONFIG__", frameConfig))

  const baseHeaders = (cache, document) => ({
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // The Window isolates itself (COEP require-corp), so the framed document must opt in to being
    // embedded across origins and must carry COEP itself. Everything else stays same-origin.
    "cross-origin-resource-policy": document ? "cross-origin" : "same-origin",
    "cross-origin-embedder-policy": "require-corp",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "cache-control": cache,
  })

  function send(res, status, headers, body) {
    res.writeHead(status, headers)
    res.end(body)
  }

  function handle(req, res) {
    const plain = (status, text, extra = {}) => send(res, status, {
      ...baseHeaders("no-store", false), "content-type": "text/plain; charset=utf-8", ...extra,
    }, req.method === "HEAD" ? undefined : text + "\n")

    if (req.method !== "GET" && req.method !== "HEAD") return plain(405, "method not allowed", { allow: "GET, HEAD" })
    let path
    try { path = decodeURIComponent(new URL(req.url, "http://brain.invalid").pathname) } catch { return plain(400, "bad request") }
    if (path === "/healthz") return plain(200, "ok")
    if (path === "/") path = "/frame.html"

    if (path === "/frame.html") {
      return send(res, 200, {
        ...baseHeaders(REVALIDATE, true), "content-type": MIME[".html"], "content-length": frameHtml.length,
      }, req.method === "HEAD" ? undefined : frameHtml)
    }

    const file = files.get(path)
    if (!file) return plain(404, "not found")
    let size
    try { size = statSync(file.path).size } catch { return plain(404, "not found") }
    const headers = {
      ...baseHeaders(file.cache, false),
      "content-type": MIME[extension(file.path)] || "application/octet-stream",
      "accept-ranges": "bytes",
      ...(file.etag ? { etag: file.etag } : {}),
    }
    if (file.etag && req.headers["if-none-match"] === file.etag && !req.headers.range) return send(res, 304, headers)

    let start = 0, end = size - 1, status = 200
    const range = req.headers.range
    if (range !== undefined) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
      const invalid = () => send(res, 416, { ...headers, "content-range": `bytes */${size}`, "content-length": 0 })
      if (!match || (match[1] === "" && match[2] === "")) return invalid()
      if (match[1] === "") {
        const suffix = Number(match[2])
        if (!suffix) return invalid()
        start = Math.max(0, size - suffix)
      } else {
        start = Number(match[1])
        if (match[2] !== "") end = Math.min(Number(match[2]), size - 1)
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return invalid()
      status = 206
      headers["content-range"] = `bytes ${start}-${end}/${size}`
    }
    headers["content-length"] = end - start + 1
    if (req.method === "HEAD" || size === 0) return send(res, status, headers)
    res.writeHead(status, headers)
    const stream = createReadStream(file.path, { start, end })
    stream.on("error", () => res.destroy())
    stream.pipe(res)
  }

  const server = createServer((req, res) => {
    try { handle(req, res) } catch {
      if (!res.headersSent) send(res, 500, { ...baseHeaders("no-store", false), "content-type": "text/plain; charset=utf-8" }, "error\n")
      else res.destroy()
    }
  })
  return { server, csp, parentOrigins, dev, weightsSource, paths: [...files.keys()] }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3012)
  const brain = createBrainServer()
  brain.server.listen(port, () => {
    console.log(`systema-brain on :${port} parents=${brain.parentOrigins.join(",") || "(none)"} weights=${brain.weightsSource}${brain.dev ? " DEV (mock engine)" : ""}`)
  })
}
