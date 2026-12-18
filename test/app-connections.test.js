import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

// The app is one Node process whose event loop can stall for seconds. Node's keep-alive timer for
// an idle pooled socket fires before the stalled loop reads a request already queued on that
// socket, so the app resets it and the window's fetch throws "fetch failed" (ECONNRESET). 136
// public pages failed this way from 09-28 to 09-30. The fake app runs in its own process so that
// it, not this test, stalls; the window gets its own process pointed at it.

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.once("error", reject)
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

const stop = async child => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM")
    await new Promise(resolve => child.once("exit", resolve))
  }
}

test("an app event-loop stall cannot reset a proxied call on a pooled keep-alive socket", async t => {
  const app = spawn(process.execPath, ["-e", `
    const server = require("node:http").createServer((req, res) => {
      if (req.url.startsWith("/stall?ms=")) {
        const until = Date.now() + Number(req.url.slice(10))
        while (Date.now() < until) {}
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end('{"entries":[],"edges":[],"definitions":[],"labels":[]}')
    })
    // Advertises timeout=3, so undici reuses an idle socket for 1 s; Node itself closes the
    // socket after 3 s plus its 1 s keepAliveTimeoutBuffer.
    server.keepAliveTimeout = 3000
    server.listen(0, "127.0.0.1", () => console.log(server.address().port))
  `], { stdio: ["ignore", "pipe", "inherit"] })
  t.after(() => stop(app))
  const appPort = await new Promise(resolve => app.stdout.once("data", chunk => resolve(Number(chunk))))

  const witnessDir = mkdtempSync(join(tmpdir(), "systema-window-connections-"))
  t.after(() => rmSync(witnessDir, { recursive: true, force: true }))
  writeFileSync(join(witnessDir, "genesis-state.json"), "{}")
  const port = await freePort()
  const window = spawn(process.execPath, ["server.js"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      SYSTEMA_ENVIRONMENT: "",
      PORT: String(port),
      SYSTEMA_APP: `http://127.0.0.1:${appPort}`,
      SYSTEMA_CHAIN: `http://127.0.0.1:${appPort}`,
      STATUS_TTL_MS: "0",
      WITNESS_PUBLIC_DIR: witnessDir,
      LOG_PUBLIC_DIR: witnessDir,
    },
    stdio: ["ignore", "pipe", "inherit"],
  })
  t.after(() => stop(window))
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("window did not start")), 5000)
    window.once("exit", code => reject(new Error(`window exited before startup (${code})`)))
    window.stdout.on("data", chunk => {
      if (String(chunk).includes("systema-window")) { clearTimeout(timer); resolve() }
    })
  })

  // Distinct queries keep the window's cache out of the way: both calls reach the app.
  const first = await fetch(`http://127.0.0.1:${port}/api/pending?probe=1`)
  assert.equal(first.status, 200)
  await first.arrayBuffer() // the window's socket to the app is now idle in its pool
  const stall = fetch(`http://127.0.0.1:${appPort}/stall?ms=5000`) // outlasts that socket's 4 s
  await new Promise(resolve => setTimeout(resolve, 250))
  const second = await fetch(`http://127.0.0.1:${port}/api/pending?probe=2`)
  const body = await second.text()
  await stall
  assert.equal(second.status, 200, `stalled app reset the proxied call: ${second.status} ${body}`)
})
