import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import net from "node:net"
import test from "node:test"
import { validateRuntimeConfig } from "../runtime-config.js"

const release = (overrides = {}) => ({
  SYSTEMA_ENVIRONMENT: "production",
  PORT: "3011",
  STATUS_TTL_MS: "10000",
  PUBLIC_ORIGIN: "https://systema.example",
  PUBLIC_INDEXABLE: "0",
  AGENT_DOOR: "0",
  HUMAN_SEAL_DOOR: "1",
  FORGE_DOOR: "1",
  SYSTEMA_APP: "http://systema-app:3000",
  SYSTEMA_CHAIN: "http://systema-chain:4000",
  MCP_UPSTREAM: "http://systema-mcp:3021",
  WITNESS_HOST: "witness.systema.example",
  LOG_PUBLIC_DIR: "/log-public/prod",
  WITNESS_PUBLIC_DIR: "/witness-public/prod",
  MESSAGES_PATH: "/messages/messages.jsonl",
  ...overrides,
})

test("local development retains explicit source defaults", () => {
  assert.deepEqual(validateRuntimeConfig({}), { tier: "local" })
  assert.throws(
    () => validateRuntimeConfig({ NODE_ENV: "production" }),
    /SYSTEMA_ENVIRONMENT is required/,
  )
})

test("the exact production release contract is accepted", () => {
  assert.deepEqual(validateRuntimeConfig(release()), {
    tier: "production",
    publicOrigin: "https://systema.example",
  })
})

test("the exact non-indexable staging release contract is accepted", () => {
  assert.deepEqual(validateRuntimeConfig(release({
    SYSTEMA_ENVIRONMENT: "staging",
    PUBLIC_ORIGIN: "https://staging.systema.example",
    PUBLIC_INDEXABLE: "0",
    LOG_PUBLIC_DIR: "/log-public/staging",
    WITNESS_PUBLIC_DIR: "/witness-public/staging",
  })), {
    tier: "staging",
    publicOrigin: "https://staging.systema.example",
  })
})

test("release tiers reject missing and malformed authority-bearing origins", () => {
  for (const [key, value] of [
    ["PUBLIC_ORIGIN", ""],
    ["PUBLIC_ORIGIN", "http://systema.example"],
    ["PUBLIC_ORIGIN", "https://systema.example/path"],
    ["SYSTEMA_APP", "http://user:secret@app:3000"],
    ["SYSTEMA_CHAIN", "file:///archive"],
    ["MCP_UPSTREAM", "http://mcp:3021/rpc"],
  ]) {
    assert.throws(() => validateRuntimeConfig(release({ [key]: value })), new RegExp(key))
  }
})

test("release tiers cannot make arbitrary host headers indexable", () => {
  assert.throws(() => validateRuntimeConfig(release({ PUBLIC_INDEXABLE: "1" })), /public release tiers require PUBLIC_INDEXABLE=0/)
  assert.throws(() => validateRuntimeConfig(release({ PUBLIC_INDEXABLE: undefined })), /public release tiers require PUBLIC_INDEXABLE=0/)
})

test("public release tiers cannot open broad writes or the local inference proxy", () => {
  assert.throws(() => validateRuntimeConfig(release({ AGENT_DOOR: "1" })), /AGENT_DOOR is forbidden/)
  assert.throws(() => validateRuntimeConfig(release({ BRAIN_UPSTREAM: "http:\/\/brain:1234" })), /BRAIN_UPSTREAM is local-tooling only/)
})

test("the server applies the release contract before opening its listener", () => {
  const result = spawnSync(process.execPath, ["server.js"], {
    cwd: new URL("..", import.meta.url),
    env: release({ AGENT_DOOR: "1" }),
    encoding: "utf8",
    timeout: 5000,
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /AGENT_DOOR is forbidden/)
})

test("the model origin is an HTTPS origin on a host of its own, or absent", () => {
  assert.equal(validateRuntimeConfig(release({ BRAIN_ORIGIN: "https://brain.systema.example" })).tier, "production")
  assert.equal(validateRuntimeConfig(release({ BRAIN_ORIGIN: "" })).tier, "production")
  for (const value of [
    "http://brain.systema.example",          // not HTTPS
    "https://brain.systema.example/",        // a trailing slash is not an origin
    "https://brain.systema.example/frame",
    "https://user:secret@brain.systema.example",
    "https://brain.systema.example; script-src *",
    "https://brain.systema.example https://evil.example",
    "brain.systema.example",
    "https://systema.example",               // the Window's own origin
    "https://systema.example:8443",          // cookies are not scoped by port
    "https://SYSTEMA.example:8443",
    "https://witness.systema.example",       // the witness host
  ]) {
    assert.throws(() => validateRuntimeConfig(release({ BRAIN_ORIGIN: value })), /BRAIN_ORIGIN/, value)
  }
})

test("the server refuses a model origin that is its own or is not an exact origin, before it listens", () => {
  const local = { PATH: process.env.PATH, PORT: "0", PUBLIC_ORIGIN: "http://127.0.0.1:3999" }
  for (const value of ["http://127.0.0.1:3999", "https://brain.example/", "https://brain.example; script-src *", "javascript:alert(1)", "brain.example"]) {
    const result = spawnSync(process.execPath, ["server.js"], {
      cwd: new URL("..", import.meta.url), env: { ...local, BRAIN_ORIGIN: value }, encoding: "utf8", timeout: 5000,
    })
    assert.notEqual(result.status, 0, value)
    assert.match(result.stderr, /BRAIN_ORIGIN must/, value)
  }
})

test("a configured model origin is the one cross-origin frame the page may embed, and the page is told it", async () => {
  const probe = net.createServer()
  const port = await new Promise(resolve => probe.listen(0, "127.0.0.1", () => resolve(probe.address().port)))
  await new Promise(resolve => probe.close(resolve))
  const base = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL("..", import.meta.url),
    env: { PATH: process.env.PATH, PORT: String(port), PUBLIC_ORIGIN: base, BRAIN_ORIGIN: "https://brain.example", SYSTEMA_APP: "http://127.0.0.1:9", SYSTEMA_CHAIN: "http://127.0.0.1:9" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("window did not start")), 5000)
      child.once("exit", code => reject(new Error(`window exited (${code})`)))
      child.stdout.on("data", chunk => { if (String(chunk).includes("systema-window")) { clearTimeout(timer); resolve() } })
    })
    const page = await fetch(base + "/")
    const csp = (page.headers.get("content-security-policy") || "").split(";").map(part => part.trim())
    assert.deepEqual(csp.filter(part => part.startsWith("frame-src")), ["frame-src https://brain.example"])
    assert(csp.includes("child-src 'self'") && csp.includes("frame-ancestors 'self'") && csp.includes("default-src 'self'"))
    assert(!csp.find(part => part.startsWith("connect-src")).includes("brain.example"), "the page frames the model origin; it does not fetch from it")
    assert(!csp.find(part => part.startsWith("script-src ")).includes("brain.example"))
    const config = await (await fetch(base + "/api/window-config")).json()
    assert.equal(config.browserBrain, true)
    assert.equal(config.brainOrigin, "https://brain.example")
  } finally {
    child.kill("SIGTERM")
    await new Promise(resolve => child.exitCode === null ? child.once("exit", resolve) : resolve())
  }
})

test("numeric, flag, host, and private-path configuration is strict", () => {
  for (const overrides of [
    { SYSTEMA_ENVIRONMENT: "preview" },
    { PORT: "3011junk" },
    { PORT: "65536" },
    { STATUS_TTL_MS: "NaN" },
    { FORGE_DOOR: "true" },
    { WITNESS_HOST: "Witness.systema.example" },
    { WITNESS_HOST: "systema.example" },
    { LOG_PUBLIC_DIR: "." },
    { LOG_PUBLIC_DIR: "/log-public/../private" },
    { WITNESS_PUBLIC_DIR: "/" },
    { MESSAGES_PATH: "messages.jsonl" },
  ]) {
    assert.throws(() => validateRuntimeConfig(release(overrides)))
  }
})
