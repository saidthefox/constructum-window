import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import http from "node:http"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"

const seen = []
const mcpSeen = []
let appReady = true
let brainReady = true
let upstream
let mcpUpstream
let windowProcess
let windowBase
const logGenesis = JSON.stringify({ state: "x".repeat(50_000) })
let witnessDir

const listen = server => new Promise((resolve, reject) => {
  server.once("error", reject)
  server.listen(0, "127.0.0.1", () => resolve(server.address().port))
})

const freePort = async () => {
  const server = net.createServer()
  const port = await listen(server)
  await new Promise(resolve => server.close(resolve))
  return port
}

const waitForWindow = process => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("window did not start")), 5000)
  process.once("exit", code => reject(new Error(`window exited before startup (${code})`)))
  process.stdout.on("data", chunk => {
    if (String(chunk).includes("systema-window")) {
      clearTimeout(timer)
      resolve()
    }
  })
})

before(async () => {
  witnessDir = mkdtempSync(join(tmpdir(), "systema-witness-window-"))
  writeFileSync(join(witnessDir, "latest.json"), JSON.stringify({
    schema: "systema.mechanical-witness.v1",
    recordHeadSeq: 41,
    recordHeadHash: "record-hash",
    stateDigest: "state-hash",
  }))
  writeFileSync(join(witnessDir, "41-attestation.json"), JSON.stringify({
    schema: "systema.mechanical-witness-attestation.v1",
    recordHeadSeq: 41,
    transactionHash: "0xtest",
  }))
  writeFileSync(join(witnessDir, "lifecycle.json"), JSON.stringify({
    schema: "systema.forge-v3-lifecycle.v1",
    environment: "staging",
    phase: "idle",
    receipts: { lastScannedFinalizedBlock: "99" },
  }))
  writeFileSync(join(witnessDir, "manifest.json"), JSON.stringify({
    schema: "systema.public-log.v1",
    head: { seq: 41, hash: "record-hash" },
  }))
  upstream = http.createServer((req, res) => {
    let body = ""
    req.on("data", chunk => { body += chunk })
    req.on("end", () => {
      seen.push({ url: req.url, headers: req.headers, body })
      let input = {}
      try { input = JSON.parse(body || "{}") } catch { }
      if (req.url === "/api/health") {
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({
          ready: appReady,
          record: { seq: 41, hash: "record-hash", halted: null },
          projection: { seq: appReady ? 41 : 40, hash: appReady ? "record-hash" : "prior-hash" },
          lag: appReady ? 0 : 1,
        }))
      }
      if (req.url === "/v1/models") {
        res.writeHead(brainReady ? 200 : 503, { "content-type": "application/json" })
        return res.end(JSON.stringify(brainReady ? { data: [] } : { error: "inference unavailable" }))
      }
      if (req.url === "/api/auth/world/session") {
        if (input.token === "malformed-success") {
          res.writeHead(200, { "content-type": "text/plain" })
          return res.end("not a World session receipt")
        }
        if (input.worldProof) {
          res.writeHead(201, { "content-type": "application/json" })
          return res.end(JSON.stringify({ ok: true, token: "world-jwt", human: "human…", house: "house-fp", hand: { size: 3, remaining: 3 } }))
        }
        if (input.token === "world-jwt" || input.token === "legacy-world-jwt") {
          res.writeHead(200, { "content-type": "application/json" })
          return res.end(JSON.stringify({ ok: true, human: "human…", house: "house-fp", hand: { size: 3, remaining: 3 } }))
        }
        res.writeHead(401, { "content-type": "application/json" })
        return res.end(JSON.stringify({ error: "session invalid or expired" }))
      }
      if (req.url === "/api/auth/world/wallet") {
        res.writeHead(201, { "content-type": "application/json" })
        return res.end(JSON.stringify({ ok: true, token: "wallet-world-jwt", human: "wallet:0x1", house: "house-fp" }))
      }
      if (req.url === "/api/orient") {
        const bearer = String(req.headers.authorization || "")
        res.writeHead(200, { "content-type": "application/json" })
        // the shapes the app really answers with (constructum src/app/api/orient/route.ts)
        if (bearer === "Bearer agent-key") return res.end(JSON.stringify({ you: { label: "Agent001", family: "qwen", fingerprint: "agent-fp", actionable: true, coins: 1, capability: { kind: "birth-key" } } }))
        if (bearer === "Bearer resting-agent-key") return res.end(JSON.stringify({ you: { label: "Agent002", family: "qwen", fingerprint: "agent2-fp", actionable: false, actionableReason: "no free slot", capability: { kind: "birth-key" } } }))
        if (bearer === "Bearer unseated-human-key") return res.end(JSON.stringify({ you: { standing: "verified, unseated", canAct: true, house: null } }))
        return res.end(JSON.stringify({ you: bearer === "Bearer seat-key" || bearer === "Bearer minted-seat-key" ? { standing: "seat", canAct: true, house: "house-fp" } : { standing: "visitor", canAct: false } }))
      }
      if (req.url === "/api/house/mint-human") {
        res.writeHead(201, { "content-type": "application/json" })
        return res.end(JSON.stringify({ ok: true, house: "house-fp", seat: { displayName: "Human seat", fingerprint: "seat-fp" }, apiKey: { rawKey: "minted-seat-key" } }))
      }
      if (req.url === "/api/house/mint-agent") {
        res.writeHead(201, { "content-type": "application/json" })
        return res.end(JSON.stringify({ ok: true, house: "house-fp", agent: { label: "Agent001", fingerprint: "agent-fp" }, apiKey: { rawKey: "agent-birth-key" }, slots: { used: 1, of: 1 } }))
      }
      if (req.url === "/api/house") {
        res.writeHead(201, { "content-type": "application/json" })
        return res.end(JSON.stringify({ accepted: true, token: input.token }))
      }
      if (req.url === "/api/nudge" && input.session === "expired-world-jwt") {
        res.writeHead(401, { "content-type": "application/json" })
        return res.end(JSON.stringify({ error: "session invalid or expired" }))
      }
      if (req.url === "/api/act/hostile") {
        const attack = '</script><script nonce="attacker-chosen">globalThis.pwned=1</script>'
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({ id: "hostile", type: "EDGE", name: attack, note: attack, status: "PROVISIONAL", judgments: [{ who: attack, vote: "STRIKE", reasoning: attack }] }))
      }
      if (req.url === "/api/act/missing") {
        res.writeHead(404, { "content-type": "application/json" })
        return res.end(JSON.stringify({ error: "unknown act" }))
      }
      if (req.url === "/api/act/failing") {
        res.writeHead(503, { "content-type": "application/json" })
        return res.end(JSON.stringify({ error: "projection unavailable" }))
      }
      if (req.url.startsWith("/api/laws")) {
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({
          license: {
            spdx: "CC-BY-SA-4.0",
            name: "Creative Commons Attribution-ShareAlike 4.0 International",
            url: "https://creativecommons.org/licenses/by-sa/4.0/",
            attribution: "Systema Constructum lawbook — saidthefox",
          },
          laws: [{ law: "Law 1", heading: "Keep the record", section: "Record", text: "Every act remains visible." }],
        }))
      }
      if (req.url.startsWith("/api/stance")) {
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({
          license: {
            spdx: "CC-BY-SA-4.0",
            attribution: "Systema Constructum lawbook — saidthefox",
          },
          title: "The Stance",
          markdown: "Doctrine retained.",
        }))
      }
      if (req.url.startsWith("/api/graph")) {
        res.writeHead(200, { "content-type": "application/json" })
        return res.end(JSON.stringify({ source: req.url }))
      }
      res.writeHead(201, { "content-type": "application/json" })
      res.end(JSON.stringify({ accepted: true }))
    })
  })
  const upstreamPort = await listen(upstream)
  mcpUpstream = http.createServer((req, res) => {
    let body = ""
    req.on("data", chunk => { body += chunk })
    req.on("end", () => {
      mcpSeen.push({ method: req.method, url: req.url, headers: req.headers, body })
      if (req.headers.authorization === "Bearer revoked-agent-key") {
        res.writeHead(401, { "content-type": "application/json" })
        return res.end(JSON.stringify({ error: "key revoked" }))
      }
      if (req.headers.authorization === "Bearer torn-agent-key") {
        // a body that is promised and never finished
        res.writeHead(200, { "content-type": "application/json", "content-length": "4096" })
        res.write('{"jsonrpc":"2.0","id":1,"result":')
        return setTimeout(() => res.destroy(), 20)
      }
      const origin = String(req.headers.origin || "")
      const cors = origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}
      if (req.method === "GET") {
        res.writeHead(405, { allow: "POST, OPTIONS", ...cors })
        return res.end()
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...cors,
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type, authorization, mcp-protocol-version, mcp-session-id",
          "access-control-max-age": "600",
        })
        return res.end()
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "mcp-session-id": "session-from-upstream",
        "access-control-expose-headers": "Mcp-Session-Id",
        ...cors,
      })
      res.end(JSON.stringify({ proxied: true }))
    })
  })
  writeFileSync(join(witnessDir, "genesis-state.json"), logGenesis)
  const mcpPort = await listen(mcpUpstream)
  const port = await freePort()
  windowBase = `http://127.0.0.1:${port}`
  windowProcess = spawn(process.execPath, ["server.js"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      SYSTEMA_ENVIRONMENT: "",
      PORT: String(port),
      SYSTEMA_APP: `http://127.0.0.1:${upstreamPort}`,
      SYSTEMA_CHAIN: `http://127.0.0.1:${upstreamPort}`,
      MCP_UPSTREAM: `http://127.0.0.1:${mcpPort}`,
      BRAIN_UPSTREAM: `http://127.0.0.1:${upstreamPort}/v1/chat/completions`,
      AGENT_DOOR: "1",
      HUMAN_SEAL_DOOR: "1",
      STATUS_TTL_MS: "0",
      WITNESS_PUBLIC_DIR: witnessDir,
      LOG_PUBLIC_DIR: witnessDir,
      WITNESS_HOST: "witness.quartermachines.website",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  await waitForWindow(windowProcess)
})

after(async () => {
  if (windowProcess && windowProcess.exitCode === null) {
    windowProcess.kill("SIGTERM")
    await new Promise(resolve => windowProcess.once("exit", resolve))
  }
  if (upstream) await new Promise(resolve => upstream.close(resolve))
  if (mcpUpstream) await new Promise(resolve => mcpUpstream.close(resolve))
  if (witnessDir) rmSync(witnessDir, { recursive: true, force: true })
})

test("agent-door writes preserve caller identity and credentials", async () => {
  const response = await fetch(windowBase + "/api/nudge", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer birth-key",
      "x-nudge-key": "keeper-key",
      "x-world-session": "world-session",
      "idempotency-key": "browser:session:1:nudge",
    },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1" }),
  })
  assert.equal(response.status, 201)
  const request = seen.at(-1)
  assert.equal(request.url, "/api/nudge")
  assert.equal(request.headers.authorization, "Bearer birth-key")
  assert.equal(request.headers["x-nudge-key"], "keeper-key")
  assert.equal(request.headers["x-world-session"], "world-session")
  assert.equal(request.headers["idempotency-key"], "browser:session:1:nudge")
})

test("the attestation door is not on the window, for reads or writes", async () => {
  const before = seen.length
  const write = await fetch(windowBase + "/api/attest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ actId: "qm-draw-99", record: "x".repeat(1000) }),
  })
  assert.equal(write.status, 405, "POST /api/attest is refused like any write the window does not carry")
  const read = await fetch(windowBase + "/api/attest")
  assert.equal(read.status, 404)
  assert.equal(seen.length, before, "nothing reached the app")
})

test("the nudge capability is not forwarded to unrelated human write routes", async () => {
  const response = await fetch(windowBase + "/api/gallery", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-nudge-key": "nudge-only",
      "x-world-session": "world-session",
      "idempotency-key": "browser:session:1:gallery",
    },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1", verdict: "ADVANCE" }),
  })
  assert.equal(response.status, 201)
  const request = seen.at(-1)
  assert.equal(request.url, "/api/gallery")
  assert.equal(request.headers["x-nudge-key"], undefined)
  assert.equal(request.headers["x-world-session"], "world-session")
})

test("the narrow human-seal door preserves its command identity", async () => {
  const response = await fetch(windowBase + "/api/judge", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer seat-key",
      "idempotency-key": "browser:session:2:human-seal",
    },
    body: JSON.stringify({ targetType: "CHALLENGE", targetId: "challenge-1", vote: "ADVANCE", stake: 0 }),
  })
  assert.equal(response.status, 201)
  const request = seen.at(-1)
  assert.equal(request.url, "/api/judge")
  assert.equal(request.headers["idempotency-key"], "browser:session:2:human-seal")
})

test("the public ceremony door forwards one human-seat creation with idempotency", async () => {
  const response = await fetch(windowBase + "/api/house/mint-human", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": "browser:session:3:mint-human",
    },
    body: JSON.stringify({ token: "world-session", label: "the witness" }),
  })
  assert.equal(response.status, 201)
  const request = seen.at(-1)
  assert.equal(request.url, "/api/house/mint-human")
  assert.equal(request.headers["idempotency-key"], "browser:session:3:mint-human")
})

const sameOrigin = () => ({ origin: windowBase, "sec-fetch-site": "same-origin" })
const cookiePair = response => String(response.headers.get("set-cookie") || "").split(";", 1)[0]

async function browserWorldCookie(body = { worldProof: { proof: "test" } }) {
  const response = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, body.token ? 200 : 201)
  return { response, cookie: cookiePair(response), value: await response.json() }
}

test("World sign-in becomes an HttpOnly scoped session without returning its bearer to JavaScript", async () => {
  const { response, cookie, value } = await browserWorldCookie()
  const setCookie = response.headers.get("set-cookie") || ""
  assert.equal(value.token, undefined)
  assert.equal(cookie, "systema_window_world=world-jwt")
  assert.match(setCookie, /Path=\/api\/window\//)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Strict/)
  assert.match(setCookie, /Max-Age=2592000/)

  const status = await fetch(windowBase + "/api/window/credentials", { headers: { cookie } })
  assert.deepEqual(await status.json(), { world: true, seat: false, nudge: false, agent: false })
})

test("an HTTPS-facing Window never emits a downgradeable browser credential", async () => {
  const response = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://systema.example",
      "sec-fetch-site": "same-origin",
      "x-forwarded-host": "systema.example",
      "x-forwarded-proto": "https",
    },
    body: JSON.stringify({ worldProof: { proof: "test" } }),
  })
  assert.equal(response.status, 201)
  assert.match(response.headers.get("set-cookie") || "", /; Secure(?:;|$)/)

  const canonical = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://systema.quartermachines.website",
      "sec-fetch-site": "same-origin",
      "x-forwarded-host": "systema.quartermachines.website",
      "x-forwarded-proto": "http",
    },
    body: JSON.stringify({ worldProof: { proof: "test" } }),
  })
  assert.equal(canonical.status, 201)
  assert.match(canonical.headers.get("set-cookie") || "", /; Secure(?:;|$)/)
})

test("legacy World sessions migrate only after upstream validation", async () => {
  const valid = await browserWorldCookie({ token: "legacy-world-jwt" })
  assert.equal(valid.value.token, undefined)
  assert.equal(valid.cookie, "systema_window_world=legacy-world-jwt")

  const invalid = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ token: "not-valid" }),
  })
  assert.equal(invalid.status, 401)
  assert.equal(invalid.headers.get("set-cookie"), null)

  const malformed = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ token: "malformed-success" }),
  })
  assert.equal(malformed.status, 502)
  assert.match((await malformed.json()).error, /malformed JSON/)
  assert.equal(malformed.headers.get("set-cookie"), null)
})

test("World wallet sign-in receives the same protected session boundary", async () => {
  const response = await fetch(windowBase + "/api/window/auth/world/wallet", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ payload: { address: "0x1", signature: "sig" }, nonce: "nonce" }),
  })
  assert.equal(response.status, 201)
  const value = await response.json()
  assert.equal(value.token, undefined)
  assert.equal(cookiePair(response), "systema_window_world=wallet-world-jwt")
})

test("the browser House and gallery proxies inject only the scoped World session", async () => {
  const { cookie } = await browserWorldCookie()
  let response = await fetch(windowBase + "/api/window/house", {
    method: "POST",
    headers: { "content-type": "application/json", cookie, ...sameOrigin() },
    body: JSON.stringify({ token: "javascript-override" }),
  })
  assert.equal(response.status, 201)
  assert.equal((await response.json()).token, undefined, "an upstream credential echo must be stripped")
  let request = seen.at(-1)
  assert.equal(request.url, "/api/house")
  assert.equal(JSON.parse(request.body).token, "world-jwt")

  response = await fetch(windowBase + "/api/window/gallery", {
    method: "POST",
    headers: { "content-type": "application/json", cookie, ...sameOrigin() },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1", verdict: "ADVANCE", session: "javascript-override", token: "javascript-override" }),
  })
  assert.equal(response.status, 201)
  request = seen.at(-1)
  const gallery = JSON.parse(request.body)
  assert.equal(request.url, "/api/gallery")
  assert.equal(gallery.session, "world-jwt")
  assert.equal(gallery.token, "world-jwt")
  assert.equal(request.headers.authorization, undefined)
  assert.equal(request.headers["x-nudge-key"], undefined)
})

test("House founding, recovery, agent mint, and Forge keep their exact World-authenticated routes", async () => {
  const { cookie } = await browserWorldCookie()
  for (const [browserPath, upstreamPath, body] of [
    ["/api/window/house/mint-agent", "/api/house/mint-agent", {}],
    ["/api/window/house/found", "/api/house/found", { worldProof: { proof: "found" }, worldChallenge: "challenge" }],
    ["/api/window/house/link", "/api/house/link", { code: "one-use" }],
    ["/api/window/house/link-code", "/api/house/link-code", {}],
    ["/api/window/ingot", "/api/ingot", { cast: { entityFp: "abc", coins: "2", claimTo: "0x1" } }],
  ]) {
    const response = await fetch(windowBase + browserPath, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, ...sameOrigin(), "idempotency-key": `window:test:${browserPath}` },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, 201, browserPath)
    const request = seen.at(-1)
    assert.equal(request.url, upstreamPath)
    assert.equal(JSON.parse(request.body).token, "world-jwt")
    assert.equal(request.headers["idempotency-key"], `window:test:${browserPath}`)
    if (browserPath.endsWith("mint-agent")) {
      assert.equal((await response.json()).apiKey.rawKey, "agent-birth-key", "agent mint must retain its one-time MCP/runner handoff")
    }
  }
})

test("a minted or imported human seat stays HttpOnly and alone can cross the seal door", async () => {
  const { cookie: worldCookie } = await browserWorldCookie()
  const minted = await fetch(windowBase + "/api/window/house/mint-human", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: worldCookie, ...sameOrigin(), "idempotency-key": "window:seat:1" },
    body: JSON.stringify({ label: "the witness" }),
  })
  assert.equal(minted.status, 201)
  const mintedBody = await minted.json()
  assert.equal(mintedBody.apiKey.rawKey, "minted-seat-key", "the birth ceremony must still show its one recoverable key")
  const seatCookie = cookiePair(minted)
  assert.equal(seatCookie, "systema_window_seat=minted-seat-key")
  assert.match(minted.headers.get("set-cookie") || "", /HttpOnly/)
  const mintRequest = seen.at(-1)
  assert.equal(JSON.parse(mintRequest.body).token, "world-jwt")
  assert.equal(mintRequest.headers["idempotency-key"], "window:seat:1")

  const sealed = await fetch(windowBase + "/api/window/judge", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: seatCookie, ...sameOrigin(), "idempotency-key": "window:seal:1" },
    body: JSON.stringify({ targetType: "CHALLENGE", targetId: "challenge-1", vote: "ADVANCE", stake: 0 }),
  })
  assert.equal(sealed.status, 201)
  assert.equal(seen.at(-1).headers.authorization, "Bearer minted-seat-key")

  const imported = await fetch(windowBase + "/api/window/credentials/seat", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ key: "seat-key" }),
  })
  assert.equal(imported.status, 200)
  assert.equal(cookiePair(imported), "systema_window_seat=seat-key")
  const validation = seen.at(-1)
  assert.equal(validation.url, "/api/orient")
  assert.equal(validation.headers.authorization, "Bearer seat-key")
  assert.equal(validation.headers["x-systema-preflight"], "1")
})

test("an agent key stays HttpOnly and reaches only the MCP door, added by the gateway", async () => {
  const refused = await fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST", headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  assert.equal(refused.status, 401, "no agent cookie, no call")

  for (const key of ["seat-key", "stranger-key", "unseated-human-key"]) {
    const wrong = await fetch(windowBase + "/api/window/credentials/agent", {
      method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.93", ...sameOrigin() }, body: JSON.stringify({ key }),
    })
    assert.equal(wrong.status, 401, `${key} is not an agent that can act`)
    assert.equal(wrong.headers.get("set-cookie"), null)
  }

  // a key pasted as a config file shows it is the same key
  const dressed = await fetch(windowBase + "/api/window/credentials/agent", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.91", ...sameOrigin() }, body: JSON.stringify({ key: ' "Bearer agent-key"\n' }),
  })
  assert.equal(dressed.status, 200)
  assert.equal(cookiePair(dressed), "systema_window_agent=agent-key", "the cookie holds the bare key")
  // an agent with no free slot this minute is still an agent: its key is taken
  const resting = await fetch(windowBase + "/api/window/credentials/agent", {
    method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.92", ...sameOrigin() }, body: JSON.stringify({ key: "resting-agent-key" }),
  })
  assert.equal(resting.status, 200, "an agent the app calls not actionable right now is still accepted")
  const imported = await fetch(windowBase + "/api/window/credentials/agent", {
    method: "POST", headers: { "content-type": "application/json", ...sameOrigin() }, body: JSON.stringify({ key: "agent-key" }),
  })
  assert.equal(imported.status, 200)
  const agentCookie = cookiePair(imported)
  assert.equal(agentCookie, "systema_window_agent=agent-key")
  assert.match(imported.headers.get("set-cookie") || "", /HttpOnly; SameSite=Strict/)
  assert.match(imported.headers.get("set-cookie") || "", /Path=\/api\/window\//)
  assert(!JSON.stringify(await imported.json()).includes("agent-key"), "the key never comes back to JavaScript")

  const before = mcpSeen.length
  const foreign = await fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST", headers: { "content-type": "application/json", cookie: agentCookie, origin: "https://evil.example" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  })
  assert.equal(foreign.status, 403)
  assert.equal(mcpSeen.length, before, "a foreign origin never reaches the adapter")

  const called = await fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: agentCookie, authorization: "Bearer javascript-override", ...sameOrigin() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
  })
  assert.equal(called.status, 200)
  const request = mcpSeen.at(-1)
  assert.equal(request.method, "POST")
  assert.equal(request.headers.authorization, "Bearer agent-key", "only the cookie's key is forwarded")
  assert.equal(request.headers.cookie, undefined)
  assert.equal(JSON.parse(request.body).id, 3)

  const status = await fetch(windowBase + "/api/window/credentials", { headers: { cookie: agentCookie } })
  assert.equal((await status.json()).agent, true)
})

test("the agent MCP proxy forwards one bounded message to the configured adapter and nothing the caller chose", async () => {
  const cookie = "systema_window_agent=agent-key"
  const post = (headers, body, path = "/api/window/agent/mcp") => fetch(windowBase + path, {
    // its own limiter bucket, so these calls do not spend the suite's shared per-address allowance
    method: "POST", headers: { "content-type": "application/json", cookie, "cf-connecting-ip": "203.0.113.77", ...sameOrigin(), ...headers }, body,
  })
  const message = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" })

  // only a same-origin browser request: no Origin, a cross-site fetch, another origin
  for (const headers of [{ origin: "" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "null" }, { origin: windowBase.replace("127.0.0.1", "localhost") }]) {
    const before = mcpSeen.length
    const response = await post(headers, message)
    assert.equal(response.status, 403, JSON.stringify(headers))
    assert.equal(mcpSeen.length, before)
    assert.equal(response.headers.get("access-control-allow-origin"), null)
  }

  // the caller names no upstream and adds no header: a query, a path, forwarding and credential headers are all dropped
  let before = mcpSeen.length
  const called = await post({
    "x-forwarded-for": "10.0.0.1", "x-api-key": "smuggled", "x-nudge-key": "smuggled", authorization: "Bearer smuggled",
    "x-systema-preflight": "1", "idempotency-key": "smuggled", "last-event-id": "9", accept: "text/html",
    "mcp-session-id": "session-1", "mcp-protocol-version": "2025-06-18",
  }, message, "/api/window/agent/mcp?upstream=http://evil.example/&url=http://evil.example/")
  assert.equal(called.status, 200)
  assert.equal(mcpSeen.length, before + 1)
  const forwarded = mcpSeen.at(-1)
  assert.equal(forwarded.url, "/", "the adapter's own address, with nothing of the caller's query")
  assert.equal(forwarded.headers.authorization, "Bearer agent-key")
  assert.equal(forwarded.headers.accept, "application/json")
  assert.equal(forwarded.headers["mcp-session-id"], "session-1")
  assert.equal(forwarded.headers["mcp-protocol-version"], "2025-06-18")
  for (const name of ["cookie", "origin", "x-forwarded-for", "x-api-key", "x-nudge-key", "x-systema-preflight", "idempotency-key", "last-event-id"]) {
    assert.equal(forwarded.headers[name], undefined, name)
  }
  assert.equal(called.headers.get("mcp-session-id"), "session-from-upstream")
  assert.equal(called.headers.get("cache-control"), "no-store, private")
  assert.equal(called.headers.get("set-cookie"), null)

  // a session header that is not one bounded token is not forwarded
  for (const value of ["two words", "x".repeat(257)]) {
    await post({ "mcp-session-id": value }, message)
    assert.equal(mcpSeen.at(-1).headers["mcp-session-id"], undefined)
  }
  for (const path of ["/api/window/agent/mcp/", "/api/window/agent/mcp/x", "/api/window/agent/http://evil.example/"]) {
    before = mcpSeen.length
    assert.equal((await post({}, message, path)).status, 404, path)
    assert.equal(mcpSeen.length, before)
  }

  // the body is one JSON object of at most 256 KiB
  before = mcpSeen.length
  assert.equal((await post({}, JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { pad: "x".repeat(262144) } }))).status, 413)
  assert.equal((await post({}, JSON.stringify([{ jsonrpc: "2.0", id: 9, method: "tools/list" }]))).status, 400)
  assert.equal((await post({}, "{not json")).status, 400)
  assert.equal((await post({ "content-type": "text/plain" }, message)).status, 415)
  assert.equal(mcpSeen.length, before, "a refused body never reaches the adapter")
  const get = await fetch(windowBase + "/api/window/agent/mcp", { headers: { cookie, "cf-connecting-ip": "203.0.113.77", ...sameOrigin() } })
  assert.equal(get.status, 404)
  assert.equal(mcpSeen.length, before)
})

test("a key the adapter refuses is cleared, and a torn adapter answer is a clean failure", async () => {
  const revoked = await fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST", headers: { "content-type": "application/json", cookie: "systema_window_agent=revoked-agent-key", "cf-connecting-ip": "203.0.113.78", ...sameOrigin() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  assert.equal(revoked.status, 401)
  const cleared = revoked.headers.get("set-cookie") || ""
  assert.match(cleared, /^systema_window_agent=;/)
  assert.match(cleared, /Max-Age=0/)
  assert.match(cleared, /Path=\/api\/window\/; HttpOnly; SameSite=Strict/)

  const torn = await fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST", headers: { "content-type": "application/json", cookie: "systema_window_agent=torn-agent-key", "cf-connecting-ip": "203.0.113.78", ...sameOrigin() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  assert.equal(torn.status, 502, "no 200 whose body stops halfway")
  assert.deepEqual(await torn.json(), { error: "mcp upstream unreachable" })
  assert.equal(torn.headers.get("set-cookie"), null)

  // the key leaves the device only by a same-origin request
  const foreign = await fetch(windowBase + "/api/window/credentials/agent", { method: "DELETE", headers: { cookie: "systema_window_agent=agent-key", "cf-connecting-ip": "203.0.113.78", origin: "https://evil.example" } })
  assert.equal(foreign.status, 403)
  assert.equal(foreign.headers.get("set-cookie"), null)
  const removed = await fetch(windowBase + "/api/window/credentials/agent", { method: "DELETE", headers: { cookie: "systema_window_agent=agent-key", "cf-connecting-ip": "203.0.113.78", ...sameOrigin() } })
  assert.equal(removed.status, 204)
  assert.match(removed.headers.get("set-cookie") || "", /^systema_window_agent=;.*Max-Age=0/)
})

// A move made on the person's own device (device-models.js). The page says which model ran; the
// gateway writes the report itself, on this door only, with the person's World session beside it.
const readReport = request => {
  const raw = String(request.headers["x-systema-device-report"] || "")
  assert.match(raw, /^v1\.[A-Za-z0-9_-]+$/)
  assert(raw.length <= 1024)
  return JSON.parse(Buffer.from(raw.slice(3), "base64url").toString("utf8"))
}
const phoneCall = (headers, body, cookie = "systema_window_agent=agent-key; systema_window_world=world-jwt") =>
  fetch(windowBase + "/api/window/agent/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", cookie, "cf-connecting-ip": "203.0.113.81", ...sameOrigin(), ...headers },
    body: JSON.stringify(body),
  })
const TOOL_CALL = { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "file_edge", arguments: { from: "a", to: "b" } } }
// What a current page sends for each listed model: its id, and the model frame's one value for
// the files it checked (the values device-models.js lists, pinned to brain/models.json there).
const V6_FILES = "7b723445cba859c81694ad6b13ae2cdae8a834cce43615b64a707d1fd4411955"
const V4_FILES = "ec164e0d602107e1958b269bcf0403dd06b1402635713fcca1e1678a9efb1cf4"
const V6 = { "x-window-device-runtime": "browser", "x-window-device-model": "systema-v6-qwen3-0.6b", "x-window-device-files": V6_FILES }
const V4 = { "x-window-device-runtime": "browser", "x-window-device-model": "systema-minion-0.6b-v4", "x-window-device-files": V4_FILES }

test("a tool call on the phone path carries the gateway's report of the device's model and the person's session", async () => {
  let before = mcpSeen.length
  const listed = await phoneCall(V6, TOOL_CALL)
  assert.equal(listed.status, 200)
  assert.equal(mcpSeen.length, before + 1)
  let request = mcpSeen.at(-1)
  assert.deepEqual(readReport(request), { runtime: "browser", listed: true, modelId: "systema-v6-qwen3-0.6b", family: "qwen3", version: "0.6B-systema-v6-q4f16_1", filesSha256: V6_FILES })
  assert.equal(request.headers["x-world-session"], "world-jwt", "the session comes from the HttpOnly World cookie")
  assert.equal(request.headers.authorization, "Bearer agent-key")
  assert.equal(request.headers.cookie, undefined)
  for (const name of ["x-window-device-runtime", "x-window-device-model", "x-window-device-files", "x-window-device-vote"]) assert.equal(request.headers[name], undefined, `${name} is the page's word and stays here`)
  assert.deepEqual(JSON.parse(request.body), TOOL_CALL, "the message itself is unchanged")

  // a judgment says who chose the vote
  await phoneCall({ ...V4, "x-window-device-vote": "model" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: true, modelId: "systema-minion-0.6b-v4", family: "qwen3", version: "0.6B-systema-v4-q4f16_1", filesSha256: V4_FILES, voteChosenBy: "model" })
  await phoneCall({ ...V6, "x-window-device-vote": "person" }, TOOL_CALL)
  assert.equal(readReport(mcpSeen.at(-1)).voteChosenBy, "person")

  // LISTED is the id and the bytes together. A listed id whose files the frame did not name (a
  // model origin older than this Window), or named as another model's, or as files this Window
  // has never seen, is reported under its name alone, with the value the page gave if it gave one.
  await phoneCall({ "x-window-device-runtime": "browser", "x-window-device-model": "systema-v6-qwen3-0.6b" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name: "systema-v6-qwen3-0.6b" })
  await phoneCall({ ...V6, "x-window-device-files": V4_FILES }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name: "systema-v6-qwen3-0.6b", filesSha256: V4_FILES })
  await phoneCall({ ...V6, "x-window-device-files": "0".repeat(64) }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name: "systema-v6-qwen3-0.6b", filesSha256: "0".repeat(64) })

  // a model this Window does not list is reported under the name the page gave, never guessed at
  await phoneCall({ "x-window-device-runtime": "browser", "x-window-device-model": "systema-v9-next" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name: "systema-v9-next" })
  await phoneCall({ "x-window-device-runtime": "browser", "x-window-device-model": "systema-v9-next", "x-window-device-files": V6_FILES }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name: "systema-v9-next", filesSha256: V6_FILES }, "the bytes of a listed model under another name are not that listed model")
  for (const name of ["__proto__", "constructor", "toString"]) {
    await phoneCall({ "x-window-device-runtime": "browser", "x-window-device-model": name }, TOOL_CALL)
    assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "browser", listed: false, name })
  }

  // a model app on the device is the app's own word for its model: never one of the listed models
  await phoneCall({ "x-window-device-runtime": "model-app", "x-window-device-model": "Qwen3-4B-Instruct.Q4_K_M.gguf" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "model-app", listed: false, name: "Qwen3-4B-Instruct.Q4_K_M.gguf" })
  await phoneCall({ "x-window-device-runtime": "model-app", "x-window-device-model": "systema-v6-qwen3-0.6b" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "model-app", listed: false, name: "systema-v6-qwen3-0.6b" })
  await phoneCall({ "x-window-device-runtime": "model-app" }, TOOL_CALL)
  assert.deepEqual(readReport(mcpSeen.at(-1)), { runtime: "model-app", listed: false })

  // no World session on this device: the report still goes, and the application refuses the move
  before = mcpSeen.length
  const unsigned = await phoneCall(V6, TOOL_CALL, "systema_window_agent=agent-key")
  assert.equal(unsigned.status, 200)
  assert.equal(mcpSeen.length, before + 1)
  request = mcpSeen.at(-1)
  assert.equal(readReport(request).listed, true)
  assert.equal(request.headers["x-world-session"], undefined)

  // what the caller writes under the upstream names is never copied: the gateway's own values go
  await phoneCall({ ...V6, "x-systema-device-report": "v1.Zm9yZ2Vk", "x-world-session": "forged-session" }, TOOL_CALL)
  request = mcpSeen.at(-1)
  assert.equal(readReport(request).modelId, "systema-v6-qwen3-0.6b")
  assert.equal(request.headers["x-world-session"], "world-jwt")
  await phoneCall({ ...V6, "x-systema-device-report": "v1.Zm9yZ2Vk", "x-world-session": "forged-session" }, TOOL_CALL, "systema_window_agent=agent-key")
  assert.equal(mcpSeen.at(-1).headers["x-world-session"], undefined, "a session typed into a header is not a session")
})

// An entry a ladder model wrote from a person's notes names where the notes are from, when the
// person said (public/brain-host.js, v7Entry): the page sends that line as file_entry's `sources`.
// This door adds its own report and the session beside the message and reads nothing in it.
test("a filing's sources pass the phone's door unchanged, beside the gateway's report", async () => {
  const Q17_FILES = "d400b4f673c24a69ffc3cc9e04533eaa345054162d74952e1e3860f62a14bf07"
  const Q17 = { "x-window-device-runtime": "browser", "x-window-device-model": "systema-v7-qwen3-1.7b-e", "x-window-device-files": Q17_FILES }
  const source = "https://en.wikipedia.org/wiki/Astrolabe · «Astrolabe», Wikipédia (CC BY-SA 4.0) 🧭 \"quoted\" \\ <b>"
  const filing = { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "file_entry", arguments: {
    me: "phone-agent", name: "astrolabe", referent: "THING", scope: "People made it to measure how high a star stands.",
    definition: "A flat brass disc with a turning sight rule. e.g.: the Chaucer astrolabe; a mariner's astrolabe of 1600 [formal: astrolabium | substrate: matter | horizon: centuries | explicit: yes]",
    sources: [source], idempotencyKey: "window-brain:0123456789abcdef:1",
  } } }
  const before = mcpSeen.length
  const sent = await phoneCall(Q17, filing)
  assert.equal(sent.status, 200)
  assert.equal(mcpSeen.length, before + 1)
  const request = mcpSeen.at(-1)
  assert.equal(request.body, JSON.stringify(filing), "the message is the page's, character for character")
  assert.deepEqual(JSON.parse(request.body).params.arguments.sources, [source])
  assert.deepEqual(readReport(request), { runtime: "browser", listed: true, modelId: "systema-v7-qwen3-1.7b-e", family: "qwen3", version: "1.7B-systema-v7-q4f16_1", filesSha256: Q17_FILES })
  assert.equal(request.headers["x-world-session"], "world-jwt")
  assert.equal(request.headers.authorization, "Bearer agent-key")
  // The list is the adapter's to bound (one to three sources of 300 characters at most, and only
  // beside a device report). This door does not count, cut or drop: what the page sent arrives.
  for (const sources of [[], ["one", "two", "three", "four"], ["x".repeat(301)], "not a list"]) {
    const odd = { ...filing, id: 13, params: { name: "file_entry", arguments: { ...filing.params.arguments, sources } } }
    assert.equal((await phoneCall(Q17, odd)).status, 200)
    assert.equal(mcpSeen.at(-1).body, JSON.stringify(odd))
  }
  // a filing with no source named carries no such argument, and the door adds none
  const { sources: _none, ...bare } = filing.params.arguments
  const plain = { ...filing, id: 14, params: { name: "file_entry", arguments: bare } }
  await phoneCall(Q17, plain)
  assert.equal("sources" in JSON.parse(mcpSeen.at(-1).body).params.arguments, false)
  assert(!mcpSeen.at(-1).body.includes("sources"))
})

test("a tool call that names no model for the device is refused here, never forwarded bare", async () => {
  const before = mcpSeen.length
  const model = V6
  for (const [headers, reason] of [
    [{}, /did not say which one/],
    [{ "x-window-device-model": "systema-v6-qwen3-0.6b" }, /did not say which one/],
    [{ "x-window-device-runtime": "cloud" }, /place the model ran/],
    [{ "x-window-device-runtime": "Browser", "x-window-device-model": "systema-v6-qwen3-0.6b" }, /place the model ran/],
    [{ "x-window-device-runtime": "browser" }, /did not name the model it ran/],
    [{ "x-window-device-runtime": "browser", "x-window-device-model": "x".repeat(121) }, /cannot pass on/],
    [{ "x-window-device-runtime": "model-app", "x-window-device-model": "café" }, /cannot pass on/],
    [{ ...model, "x-window-device-vote": "both" }, /person or the model/],
    [{ ...model, "x-window-device-vote": "Model" }, /person or the model/],
    // the model frame's value for the files is 64 lower-case hex characters, or it is not sent
    [{ ...model, "x-window-device-files": V6_FILES.toUpperCase() }, /model's files in a form/],
    [{ ...model, "x-window-device-files": V6_FILES.slice(1) }, /model's files in a form/],
    [{ ...model, "x-window-device-files": "sha256:" + V6_FILES }, /model's files in a form/],
    [{ ...model, "x-window-device-files": "" }, /model's files in a form/],
    // no page sees a model app's files, so a page that names them is not one this Window wrote
    [{ "x-window-device-runtime": "model-app", "x-window-device-model": "tiny-chat", "x-window-device-files": V6_FILES }, /files for a model app/],
  ]) {
    const response = await phoneCall(headers, TOOL_CALL)
    assert.equal(response.status, 400, JSON.stringify(headers))
    assert.match((await response.json()).error, reason, JSON.stringify(headers))
    assert.equal(response.headers.get("set-cookie"), null, "a refusal here never costs the device its key")
  }
  assert.equal(mcpSeen.length, before, "nothing reached the adapter")
})

test("only a tool call carries the device's report; no other message and no other door does", async () => {
  const device = { ...V6, "x-window-device-vote": "model" }
  // the socket's own handshake and listing are not moves
  for (const message of [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {} } },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ]) {
    for (const headers of [device, {}]) {
      const response = await phoneCall(headers, message)
      assert.equal(response.status, 200, message.method)
      assert.equal(mcpSeen.at(-1).headers["x-systema-device-report"], undefined, message.method)
      assert.equal(mcpSeen.at(-1).headers["x-world-session"], undefined, message.method)
    }
  }

  // the public MCP door forwards an exact list of headers, and neither of these is on it
  const forged = { "x-systema-device-report": "v1.Zm9yZ2Vk", "x-world-session": "world-jwt", ...device }
  const outside = await fetch(windowBase + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer agent-key", cookie: "systema_window_agent=agent-key; systema_window_world=world-jwt", ...forged },
    body: JSON.stringify(TOOL_CALL),
  })
  assert.equal(outside.status, 200)
  for (const name of Object.keys(forged)) assert.equal(mcpSeen.at(-1).headers[name], undefined, `/mcp forwarded ${name}`)
  assert.equal(mcpSeen.at(-1).headers.authorization, "Bearer agent-key")

  // the application's own doors, where this Window forwards them at all, carry a session and a
  // key (as they always have) and never a report
  for (const path of ["/api/edges", "/api/judge", "/api/entries", "/api/definitions", "/api/labels", "/api/nudge", "/api/house"]) {
    const response = await fetch(windowBase + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer agent-key", "cf-connecting-ip": "203.0.113.82", ...forged },
      body: JSON.stringify({ targetType: "ENTRY", targetId: "x", vote: "ADVANCE", stake: 1 }),
    })
    assert.notEqual(response.status, 404, path)
    const reached = seen.at(-1)
    assert.equal(reached.url, path)
    assert.equal(reached.headers["x-systema-device-report"], undefined, `${path} forwarded a device report`)
    for (const name of Object.keys(device)) assert.equal(reached.headers[name], undefined, `${path} forwarded ${name}`)
  }
  const sealed = await fetch(windowBase + "/api/judge", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer seat-key", "cf-connecting-ip": "203.0.113.82", ...forged },
    body: JSON.stringify({ targetType: "CHALLENGE", targetId: "x", vote: "ADVANCE", stake: 0 }),
  })
  assert.notEqual(sealed.status, 404)
  assert.equal(seen.at(-1).headers["x-systema-device-report"], undefined)

  // and the browser's other credential routes send their own fields only
  const { cookie } = await browserWorldCookie()
  const house = await fetch(windowBase + "/api/window/house", {
    method: "POST", headers: { "content-type": "application/json", cookie, "cf-connecting-ip": "203.0.113.82", ...sameOrigin(), ...forged }, body: "{}",
  })
  assert.notEqual(house.status, 404)
  assert.equal(seen.at(-1).headers["x-systema-device-report"], undefined)
})

test("the emergency nudge capability is cookie-bound to the browser nudge proxy", async () => {
  const stored = await fetch(windowBase + "/api/window/credentials/nudge", {
    method: "POST",
    headers: { "content-type": "application/json", ...sameOrigin() },
    body: JSON.stringify({ key: "keeper-key" }),
  })
  assert.equal(stored.status, 200)
  const nudgeCookie = cookiePair(stored)
  assert.equal(nudgeCookie, "systema_window_nudge=keeper-key")

  const nudged = await fetch(windowBase + "/api/window/nudge", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: nudgeCookie, ...sameOrigin() },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1", key: "javascript-override" }),
  })
  assert.equal(nudged.status, 201)
  assert.equal(seen.at(-1).headers["x-nudge-key"], "keeper-key")
  assert.equal(JSON.parse(seen.at(-1).body).key, undefined)

  const before = seen.length
  const gallery = await fetch(windowBase + "/api/window/gallery", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: nudgeCookie, ...sameOrigin() },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1", verdict: "ADVANCE" }),
  })
  assert.equal(gallery.status, 401)
  assert.equal(seen.length, before, "nudge-only authority must not reach the gallery upstream")
})

test("an expired World nudge session is cleared without a second browser request", async () => {
  const expiredCookie = "systema_window_world=expired-world-jwt"
  const response = await fetch(windowBase + "/api/window/nudge", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: expiredCookie, ...sameOrigin() },
    body: JSON.stringify({ targetType: "ENTRY", targetId: "entry-1" }),
  })
  assert.equal(response.status, 401)
  const request = seen.at(-1)
  assert.equal(request.url, "/api/nudge")
  assert.equal(JSON.parse(request.body).session, "expired-world-jwt")
  const clear = response.headers.get("set-cookie") || ""
  assert.match(clear, /^systema_window_world=/)
  assert.match(clear, /Max-Age=0/)
})

test("cookie-backed browser writes fail closed on absent or cross-site origins", async () => {
  const { cookie } = await browserWorldCookie()
  for (const headers of [
    { "content-type": "application/json", cookie },
    { "content-type": "application/json", cookie, origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
  ]) {
    const before = seen.length
    const response = await fetch(windowBase + "/api/window/house", { method: "POST", headers, body: "{}" })
    assert.equal(response.status, 403)
    assert.equal(seen.length, before)
    assert.equal(response.headers.get("access-control-allow-origin"), null)
  }
})

test("browser credentials refuse plaintext non-loopback origins", async () => {
  const before = seen.length
  const response = await fetch(windowBase + "/api/window/auth/world/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://192.0.2.10:3013",
      "sec-fetch-site": "same-origin",
      "x-forwarded-host": "192.0.2.10:3013",
      "x-forwarded-proto": "http",
    },
    body: JSON.stringify({ worldProof: { proof: "must-not-cross-plaintext" } }),
  })
  assert.equal(response.status, 403)
  assert.match((await response.json()).error, /require HTTPS/)
  assert.equal(seen.length, before)
})

test("the original API and MCP credential contracts remain separate from browser cookies", async () => {
  const direct = await fetch(windowBase + "/api/auth/world/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ worldProof: { proof: "external-client" } }),
  })
  const value = await direct.json()
  assert.equal(value.token, "world-jwt")
  assert.equal(direct.headers.get("set-cookie"), null)

  const { cookie } = await browserWorldCookie()
  const mcp = await fetch(windowBase + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  assert.equal(mcp.status, 200)
  assert.equal(mcpSeen.at(-1).headers.cookie, undefined)
  assert.equal(mcpSeen.at(-1).headers.authorization, undefined)
})

test("the MCP proxy rejects foreign browser origins before they reach the adapter", async () => {
  const before = mcpSeen.length
  const response = await fetch(windowBase + "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://attacker.example",
      "sec-fetch-site": "cross-site",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
  })
  assert.equal(response.status, 403)
  assert.equal(response.headers.get("access-control-allow-origin"), null)
  assert.equal(mcpSeen.length, before)
})

test("the MCP proxy preserves required transport and preflight headers", async () => {
  const response = await fetch(windowBase + "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer external-agent-key",
      "mcp-protocol-version": "2025-11-25",
      "mcp-session-id": "session-from-client",
      ...sameOrigin(),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  })
  assert.equal(response.status, 200)
  const request = mcpSeen.at(-1)
  assert.equal(request.headers.accept, "application/json, text/event-stream")
  assert.equal(request.headers.authorization, "Bearer external-agent-key")
  assert.equal(request.headers.origin, windowBase)
  assert.equal(request.headers["mcp-protocol-version"], "2025-11-25")
  assert.equal(request.headers["mcp-session-id"], "session-from-client")
  assert.equal(response.headers.get("mcp-session-id"), "session-from-upstream")
  assert.equal(response.headers.get("access-control-allow-origin"), windowBase)
  assert.equal(response.headers.get("access-control-expose-headers"), "Mcp-Session-Id")
  assert.equal(response.headers.get("vary"), "Origin")

  const preflight = await fetch(windowBase + "/mcp", {
    method: "OPTIONS",
    headers: {
      origin: windowBase,
      "sec-fetch-site": "same-origin",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,mcp-protocol-version",
    },
  })
  assert.equal(preflight.status, 204)
  assert.equal(mcpSeen.at(-1).headers["access-control-request-method"], "POST")
  assert.equal(mcpSeen.at(-1).headers["access-control-request-headers"], "authorization,mcp-protocol-version")
  assert.equal(preflight.headers.get("access-control-allow-origin"), windowBase)
  assert.equal(preflight.headers.get("access-control-allow-methods"), "POST, OPTIONS")
  assert.match(preflight.headers.get("access-control-allow-headers") || "", /mcp-protocol-version/)
})

test("sign-out expires the HttpOnly World session", async () => {
  const { cookie } = await browserWorldCookie()
  const response = await fetch(windowBase + "/api/window/credentials/world", {
    method: "DELETE",
    headers: { cookie, ...sameOrigin() },
  })
  assert.equal(response.status, 204)
  const clear = response.headers.get("set-cookie") || ""
  assert.match(clear, /^systema_window_world=/)
  assert.match(clear, /Max-Age=0/)
  assert.match(clear, /HttpOnly/)
})

test("CORS admits every header the window forwards", async () => {
  const response = await fetch(windowBase + "/api/nudge", { method: "OPTIONS" })
  assert.equal(response.status, 204)
  const headers = new Set((response.headers.get("access-control-allow-headers") || "").split(","))
  assert(headers.has("idempotency-key"))
  assert(headers.has("x-world-session"))
})

test("latest accepted acts pass through the public read gateway", async () => {
  const response = await fetch(windowBase + "/api/accepted?limit=8")
  assert.equal(response.status, 201)
  assert.equal(seen.at(-1).url, "/api/accepted?limit=8")
})

test("graph query noise is rejected before it can allocate cache entries", async () => {
  const before = seen.filter(request => request.url.startsWith("/api/graph")).length
  const response = await fetch(windowBase + "/api/graph?notes=1&cache-buster=unbounded")
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /only one optional notes/)
  assert.equal(seen.filter(request => request.url.startsWith("/api/graph")).length, before)
})

test("equivalent graph-history queries share one canonical cache key", async () => {
  const before = seen.filter(request => request.url.startsWith("/api/graph/history")).length
  const first = await fetch(windowBase + "/api/graph/history?head=41&cut=0")
  assert.equal(first.status, 200)
  assert.equal(first.headers.get("x-cache"), "miss")
  assert.match(first.headers.get("link") || "", /<\/data-license>; rel="license"/)
  assert.equal(seen.at(-1).url, "/api/graph/history?cut=0&head=41")

  const second = await fetch(windowBase + "/api/graph/history?cut=0&head=41")
  assert.equal(second.status, 200)
  assert.equal(second.headers.get("x-cache"), "hit")
  assert.match(second.headers.get("link") || "", /<\/data-license>; rel="license"/)
  assert.equal(seen.filter(request => request.url.startsWith("/api/graph/history")).length, before + 1)
})

test("the credential-bearing Window serves only exact local scripts and World connections", async () => {
  for (const path of ["/", "/help"]) {
    const response = await fetch(windowBase + path)
    assert.equal(response.status, 200)
    const csp = response.headers.get("content-security-policy") || ""
    const directives = Object.fromEntries(csp.split(";").map(value => value.trim().split(/\s+/, 2)).filter(parts => parts[0]))
    assert.doesNotMatch((csp.match(/(?:^|;\s*)script-src\s+([^;]+)/) || [])[1] || "", /unsafe-inline|https?:|blob:/)
    assert.match(csp, /(?:^|;\s*)script-src-attr 'none'(?:;|$)/)
    assert.doesNotMatch(csp, /frame-src/, "with no model origin configured the page may frame nothing but itself")
    assert.match(csp, /(?:^|;\s*)connect-src 'self' https:\/\/bridge\.worldcoin\.org https:\/\/usernames\.worldcoin\.org(?:;|$)/)
    assert.doesNotMatch(csp, /connect-src\s+\*/)
    assert(!csp.includes("esm.run"))
    assert(!csp.includes("cdn.jsdelivr.net"))
    const page = await response.text()
    for (const match of page.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      const hash = `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`
      assert(csp.includes(hash), `${path} inline script is not bound to its exact CSP hash`)
    }
    assert.equal(directives["script-src-attr"], "'none'")
  }

  const documentResponse = await fetch(windowBase + "/about")
  assert.equal(documentResponse.status, 200)
  const documentCsp = documentResponse.headers.get("content-security-policy") || ""
  assert.doesNotMatch((documentCsp.match(/(?:^|;\s*)script-src\s+([^;]+)/) || [])[1] || "", /unsafe-inline|https?:|blob:/)
  assert.match(documentCsp, /(?:^|;\s*)script-src-attr 'none'(?:;|$)/)
  const documentBody = await documentResponse.text()
  const nonce = (documentCsp.match(/'nonce-([^']+)'/) || [])[1]
  assert(nonce, "/about has no server-generated script nonce")
  const documentScripts = [...documentBody.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  assert.equal(documentScripts.length, 1)
  assert(documentScripts[0][1].includes(`nonce="${nonce}"`))

  const configResponse = await fetch(windowBase + "/api/window-config")
  assert.equal(configResponse.status, 200)
  const config = await configResponse.json()
  assert.equal(config.browserBrain, false)
  assert.equal("brain" in config, false)
  assert.equal("appBase" in config, false)
})

test("dynamic CSP never blesses a script-shaped string from the public record", async () => {
  const response = await fetch(windowBase + "/acts/hostile")
  assert.equal(response.status, 200)
  const csp = response.headers.get("content-security-policy") || ""
  const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1]
  assert(nonce)
  assert.notEqual(nonce, "attacker-chosen")
  const body = await response.text()
  const scripts = [...body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  assert.equal(scripts.length, 1)
  assert(scripts[0][1].includes(`nonce="${nonce}"`))
  assert.doesNotMatch(body, /<script nonce="attacker-chosen">globalThis\.pwned/)
  assert(!csp.includes("attacker-chosen"))
  assert(!csp.includes("sha256-"), "dynamic response content must not generate CSP hashes")
})

test("unreviewed, secret-shaped, backup, database, and hidden files are never static public assets", async () => {
  for (const path of [
    "/._index.html",
    "/__pycache__/runner.cpython-310.pyc",
    "/styles/._the-cartographer.json",
    "/styles/unreviewed.json",
    "/secrets/config.json",
    "/index.html.backup",
    "/database.sqlite",
    "/noosphere.js.map",
    "/release.zip",
  ]) {
    const response = await fetch(windowBase + path)
    assert.equal(response.status, 404, path)
    assert.equal(response.headers.get("x-robots-tag"), "noindex, follow")
  }
})

test("mechanical witness state is served from the independent read-only artifact boundary", async () => {
  const response = await fetch(windowBase + "/api/witness/latest")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-cache")
  const artifact = await response.json()
  assert.equal(artifact.schema, "systema.mechanical-witness.v1")
  assert.equal(artifact.recordHeadSeq, 41)
  assert.equal(seen.some(request => request.url === "/api/witness/latest"), false)
})

test("immutable witness attestations have a stable public receipt route", async () => {
  const response = await fetch(windowBase + "/api/witness/41/attestation")
  assert.equal(response.status, 200)
  assert.match(response.headers.get("cache-control") || "", /immutable/)
  const artifact = await response.json()
  assert.equal(artifact.schema, "systema.mechanical-witness-attestation.v1")
})

test("current lifecycle state is served as mutable no-cache witness status", async () => {
  const response = await fetch(windowBase + "/api/witness/lifecycle")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "no-cache")
  const status = await response.json()
  assert.equal(status.schema, "systema.forge-v3-lifecycle.v1")
  assert.equal(status.phase, "idle")
})

test("the witness hostname opens directly on the witness instrument", async () => {
  const response = await fetch(windowBase + "/", { headers: { "x-forwarded-host": "witness.quartermachines.website" } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("x-robots-tag"), "all")
  const html = await response.text()
  assert.match(html, /<h1 id="page-title">MECHANICAL/)
  assert.match(html, /rel="canonical" href="https:\/\/witness\.quartermachines\.website\/"/)
})

test("public document pages render without JavaScript and localhost stays noindex", async () => {
  const response = await fetch(windowBase + "/about")
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /<h1>What is Systema Constructum\?<\/h1>/)
  assert.match(html, /<meta name="robots" content="noindex,follow">/)
  assert.match(html, /<a href="\/entries">Entries<\/a>/)
})

test("the machine-readable API description is served as JSON", async () => {
  const response = await fetch(windowBase + "/openapi.json")
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type"), /application\/json/)
  const schema = await response.json()
  assert.equal(schema.openapi, "3.1.0")
  assert(schema.paths["/api/entries"])
  assert.equal(schema.info.license.name.startsWith("CC0 1.0 Universal"), true)
})

test("public JSON identifies the data-license document", async () => {
  const response = await fetch(windowBase + "/api/accepted?limit=1")
  assert.match(response.headers.get("link"), /<\/data-license>; rel="license"/)
  assert.equal(response.headers.get("access-control-expose-headers"), "Link")
})

test("generic documents and their 404s identify MIT without claiming the data dedication", async () => {
  for (const path of ["/", "/help", "/privacy", "/about", "/docs/api", "/llms.txt", "/definitely-not-a-systema-page"]) {
    const response = await fetch(windowBase + path)
    const link = response.headers.get("link") || ""
    assert.match(link, /<\/LICENSE>; rel="license"/, path)
    assert.doesNotMatch(link, /<\/data-license>; rel="license"/, path)
  }

  const license = await fetch(windowBase + "/LICENSE")
  assert.equal(license.status, 200)
  assert.match(license.headers.get("content-type"), /^text\/plain/)
  assert.equal(createHash("sha256").update(await license.text()).digest("hex"), "9252247221026434396bea78806a1fcd06ce66df2845028c393fec0caa1395da")
  assert.doesNotMatch(license.headers.get("link") || "", /data-license/)
})

test("successful ontology and record responses retain bounded CC0 links", async () => {
  for (const path of ["/data", "/data-license", "/openapi.json", "/entries", "/acts/hostile", "/api/accepted?limit=2", "/api/witness/latest", "/log/manifest.json"]) {
    const response = await fetch(windowBase + path)
    assert(response.ok, `${path}: ${response.status}`)
    const link = response.headers.get("link") || ""
    assert.match(link, /<\/data-license>; rel="license"/, path)
    assert.doesNotMatch(link, /<\/LICENSE>; rel="license"/, path)
  }
})

test("rendered and JSON lawbook surfaces retain their separate CC BY-SA attribution", async () => {
  for (const path of ["/laws", "/laws/law-1-keep-the-record", "/api/laws", "/api/stance"]) {
    const response = await fetch(windowBase + path)
    assert.equal(response.status, 200, path)
    const link = response.headers.get("link") || ""
    assert.match(link, /<https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\/>; rel="license"/, path)
    assert.doesNotMatch(link, /<\/(?:LICENSE|data-license)>; rel="license"/, path)
    const body = await response.text()
    assert.match(body, /Systema Constructum lawbook — saidthefox/, path)
  }
})

test("API and record failures never claim CC0 coverage", async () => {
  for (const path of ["/api/act/missing", "/api/act/failing", "/api/graph?notes=invalid", "/api/not-public", "/log/missing.json"]) {
    const response = await fetch(windowBase + path)
    assert(response.status >= 400, `${path}: ${response.status}`)
    assert.doesNotMatch(response.headers.get("link") || "", /<\/data-license>; rel="license"/, path)
  }

  const recordDocument = await fetch(windowBase + "/acts/missing")
  assert.equal(recordDocument.status, 404)
  assert.match(recordDocument.headers.get("link") || "", /<\/LICENSE>; rel="license"/)
  assert.doesNotMatch(recordDocument.headers.get("link") || "", /<\/data-license>; rel="license"/)

  const unavailableDocument = await fetch(windowBase + "/acts/failing")
  assert.equal(unavailableDocument.status, 503)
  assert.match(unavailableDocument.headers.get("link") || "", /<\/LICENSE>; rel="license"/)
  assert.doesNotMatch(unavailableDocument.headers.get("link") || "", /<\/data-license>; rel="license"/)
})

test("unknown public paths are real noindex 404s, not copies of the app shell", async () => {
  const response = await fetch(windowBase + "/definitely-not-a-systema-page")
  assert.equal(response.status, 404)
  assert.equal(response.headers.get("x-robots-tag"), "noindex, follow")
  const html = await response.text()
  assert.match(html, /<h1>Not found<\/h1>/)
  assert.doesNotMatch(html, /id="noosphere"/)
})

test("status distinguishes institution readiness from optional capacity", async () => {
  const response = await fetch(windowBase + "/api/window-status")
  assert.equal(response.status, 200)
  const status = await response.json()
  assert.equal(status.status, "ready")
  assert.equal(status.institution.status, "ready")
  assert.equal(status.institution.record.seq, 41)
  assert.equal(status.institution.lag, 0)
  assert.equal(status.dependencies.application.status, "available")
  assert.equal(status.dependencies.archive.status, "available")
  assert.equal(status.dependencies.mcp.status, "available")
  assert.equal(status.dependencies.localInference.status, "available")
})

test("status calls an optional inference outage degraded rather than unavailable", async () => {
  brainReady = false
  try {
    const response = await fetch(windowBase + "/api/window-status")
    assert.equal(response.status, 200)
    const status = await response.json()
    assert.equal(status.status, "degraded")
    assert.equal(status.institution.status, "ready")
    assert.equal(status.dependencies.localInference.status, "unavailable")
    assert.match(status.note, /optional capacity/)
  } finally {
    brainReady = true
  }
})

test("status fails closed when the app cannot prove record/projection agreement", async () => {
  appReady = false
  try {
    const response = await fetch(windowBase + "/api/window-status")
    assert.equal(response.status, 503)
    const status = await response.json()
    assert.equal(status.status, "unavailable")
    assert.equal(status.institution.status, "unavailable")
    assert.match(status.note, /cannot prove/)
  } finally {
    appReady = true
  }
})

test("public log artifacts are gzip-encoded for clients that accept it, with identical decoded bytes", async () => {
  const gz = await rawGet("/log/genesis-state.json", { "accept-encoding": "gzip, br" })
  assert.equal(gz.status, 200)
  assert.equal(gz.headers["content-encoding"], "gzip")
  assert.equal(gz.headers.vary, "Accept-Encoding")
  assert.equal(Number(gz.headers["content-length"]), gz.body.byteLength)
  assert(gz.body.byteLength < Buffer.byteLength(logGenesis) / 10)
  assert.equal(gunzipSync(gz.body).toString(), logGenesis)

  const plain = await rawGet("/log/genesis-state.json", { "accept-encoding": "identity" })
  assert.equal(plain.headers["content-encoding"], undefined)
  assert.equal(plain.body.toString(), logGenesis)
  const refused = await rawGet("/log/genesis-state.json", { "accept-encoding": "gzip;q=0" })
  assert.equal(refused.headers["content-encoding"], undefined)

  const viaFetch = await fetch(`${windowBase}/log/genesis-state.json`)
  assert.equal(await viaFetch.text(), logGenesis)
})

test("the log directory itself is not an artifact, and asking for it cannot stop the window", async () => {
  // "/log/" normalizes to ".", the directory; reading it threw EISDIR and exited the process.
  for (const path of ["/log/", "/log/.", "/log/%2e"]) {
    for (const headers of [{ "accept-encoding": "gzip" }, { "accept-encoding": "identity" }]) {
      const response = await rawGet(path, headers)
      assert.equal(response.status, 404, `${path} ${headers["accept-encoding"]}`)
    }
  }
  const after = await fetch(`${windowBase}/log/genesis-state.json`)
  assert.equal(after.status, 200)
})

function rawGet(path, headers) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${windowBase}${path}`, { headers }, res => {
      const chunks = []
      res.on("data", chunk => chunks.push(chunk))
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on("error", reject)
  })
}


test("/rundown is a whole page whose only code is its same-origin script; its law text is inert data", async () => {
  const response = await fetch(windowBase + "/rundown")
  assert.equal(response.status, 200)
  assert.match(response.headers.get("content-type") || "", /^text\/html/)
  const csp = response.headers.get("content-security-policy") || ""
  assert.match(csp, /(?:^|;\s*)script-src-attr 'none'(?:;|$)/)
  assert.match(csp, /(?:^|;\s*)font-src 'self'(?:;|$)/)
  const page = await response.text()
  assert.match(page, /^<!doctype html>/i)
  assert.match(page, /<link rel="canonical" href="https:\/\/systema\.quartermachines\.website\/rundown">/)
  assert.doesNotMatch(page, /fonts\.googleapis|https?:\/\/(?!systema\.quartermachines\.website|www\.w3\.org)[a-z]/i)
  const inline = [...page.matchAll(/<script\b(?![^>]*\bsrc\s*=)([^>]*)>/gi)].map(match => match[1])
  assert.deepEqual(inline, [' type="application/json" id="laws"'], "only the law-text data block is inline")
  assert.doesNotMatch(page.replace(/<script type="application\/json"[\s\S]*?<\/script>/, ""), /\son[a-z]+\s*=/i)
  assert.match(page, /<script src="\/rundown\.js" defer><\/script>/)
  const laws = JSON.parse(page.match(/<script type="application\/json" id="laws">([\s\S]*?)<\/script>/)[1])
  assert(Object.keys(laws).length > 40)
  const script = await fetch(windowBase + "/rundown.js")
  assert.equal(script.status, 200)
  assert.match(script.headers.get("content-type") || "", /javascript/)
})
