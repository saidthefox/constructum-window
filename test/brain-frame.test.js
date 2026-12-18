import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"
import { createServer } from "node:http"
import { pathToFileURL } from "node:url"
import { createBrainServer } from "../brain/server.js"
import { CHANNEL, LIMITS, MOCK_MODELS, filesListing, filesSha256, isAllowedOrigin, parseLocalEndpoint, parseOrigins, playOf, summarizeModels, tokenLogprobs, validateMessage } from "../brain/contract.js"

const root = new URL("../brain/", import.meta.url)
const manifest = JSON.parse(readFileSync(new URL("models.json", root), "utf8"))
const vendor = JSON.parse(readFileSync(new URL("VENDOR.json", root), "utf8"))
const model = manifest.models.find(m => m.id === "systema-minion-0.6b-v4")
const PARENTS = ["https://window.example", "http://127.0.0.1:4010"]

let weights, brain, base, devBrain, devBase

const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)))

before(async () => {
  // Stand-in weight files of the manifest's exact sizes (sparse, so nothing large is written).
  weights = mkdtempSync(join(tmpdir(), "brain-weights-"))
  // one folder per model, named as the weights volume names them
  for (const listed of manifest.models) {
    mkdirSync(join(weights, listed.weights.local_dir_name))
    for (const file of listed.weights.files) {
      const path = join(weights, listed.weights.local_dir_name, file.name)
      writeFileSync(path, file.name)
      truncateSync(path, file.bytes)
    }
  }
  brain = createBrainServer({ BRAIN_PARENT_ORIGINS: PARENTS.join(", "), BRAIN_WEIGHTS_DIR: weights })
  base = await listen(brain.server)
  devBrain = createBrainServer({ BRAIN_PARENT_ORIGINS: PARENTS[0], BRAIN_DEV: "1" })
  devBase = await listen(devBrain.server)
})

after(() => {
  brain.server.close()
  devBrain.server.close()
  rmSync(weights, { recursive: true, force: true })
})

const weightPath = name => `/weights/${model.id}/resolve/${model.weights.revision}/${name}`
const directive = (csp, name) => (csp.match(new RegExp(`(?:^|;\\s*)${name}\\s+([^;]+)`)) || [])[1]

test("every response carries the strict policy, nosniff, and never a cookie", async () => {
  const requests = [
    ["GET", "/"], ["GET", "/frame.html"], ["GET", "/frame.js"], ["GET", "/contract.js"], ["GET", "/engine-webllm.js"], ["GET", "/engine-local.js"],
    ["GET", "/models.json"], ["GET", "/VENDOR.json"], ["GET", "/vendor/web-llm-0.2.89/index.js"],
    ["GET", weightPath("mlc-chat-config.json")], ["HEAD", weightPath("params_shard_0.bin")],
    ["GET", "/healthz"], ["GET", "/nope"], ["GET", "/server.js"], ["GET", "/../package.json"],
    ["POST", "/frame.html"], ["PUT", "/models.json"], ["DELETE", "/"], ["OPTIONS", "/frame.html"],
  ]
  for (const [method, path] of requests) {
    const response = await fetch(base + path, {
      method,
      headers: { cookie: "session=abc; seat=def", authorization: "Bearer should-be-ignored", origin: "https://window.example" },
      ...(method === "POST" || method === "PUT" ? { body: "{}" } : {}),
    })
    await response.arrayBuffer()
    const label = `${method} ${path}`
    assert.equal(response.headers.get("set-cookie"), null, `${label} set a cookie`)
    assert.equal(response.headers.getSetCookie().length, 0, label)
    assert.equal(response.headers.get("x-content-type-options"), "nosniff", label)
    assert.equal(response.headers.get("referrer-policy"), "no-referrer", label)
    assert.equal(response.headers.get("access-control-allow-origin"), null, `${label} must not open itself to other origins' scripts`)
    const csp = response.headers.get("content-security-policy") || ""
    assert.equal(directive(csp, "default-src"), "'none'", label)
    assert.equal(directive(csp, "script-src"), "'self' 'wasm-unsafe-eval'", label)
    assert.equal(directive(csp, "worker-src"), "'self'", label)
    assert.equal(directive(csp, "style-src"), "'self'", label)
    // itself, and a model server on this same device (plain http, loopback, any port); nothing else
    assert.equal(directive(csp, "connect-src"), "'self' http://127.0.0.1:* http://localhost:*", label)
    assert.equal(directive(csp, "frame-ancestors"), PARENTS.join(" "), label)
    // the only wildcards are the two loopback ports
    assert.doesNotMatch(csp.replace(" http://127.0.0.1:* http://localhost:*", ""), /unsafe-inline|'unsafe-eval'|\*|data:|blob:/, label)
  }
})

test("only GET and HEAD are served, and only the closed roster", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
    const response = await fetch(base + "/frame.html", { method })
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.get("allow"), "GET, HEAD")
  }
  for (const path of ["/server.js", "/engine-mock.js", "/vendor/", "/vendor/web-llm-0.2.89/index.js.map", "/weights/", `/weights/${model.id}/secret.txt`, "/%2e%2e/package.json", "/frame.html/../server.js"]) {
    assert.equal((await fetch(base + path)).status, 404, path)
  }
  assert.equal((await fetch(base + "/healthz")).status, 200)
})

test("the frame document is embeddable by the listed parents only and carries them baked in", async () => {
  const response = await fetch(base + "/frame.html")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cross-origin-resource-policy"), "cross-origin")
  assert.equal(response.headers.get("cross-origin-embedder-policy"), "require-corp")
  assert.equal(response.headers.get("cache-control"), "no-cache, must-revalidate")
  const html = await response.text()
  const meta = html.match(/<meta name="systema-brain-config" content="([^"]*)">/)
  assert(meta, "the frame has no baked configuration")
  const config = JSON.parse(meta[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"))
  assert.deepEqual(config, { parentOrigins: PARENTS, dev: false, weightsSource: "local" })
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc="\/frame\.js")[^>]*>/, "the frame carries an inline or foreign script")
  assert.doesNotMatch(html, /\son[a-z]+\s*=|style=/i)

  const none = createBrainServer({})
  assert.match(none.csp, /frame-ancestors 'none'/)
  none.server.close()
  assert.equal((await fetch(base + "/frame.js")).headers.get("cross-origin-resource-policy"), "same-origin")
})

test("a remote weight source adds exactly the manifest's hosts to connect-src", () => {
  const remote = createBrainServer({ BRAIN_PARENT_ORIGINS: PARENTS[0], BRAIN_WEIGHTS_SOURCE: "huggingface" })
  const hosts = model.weights.sources.huggingface.hosts
  assert.equal(directive(remote.csp, "connect-src"), ["'self'", "http://127.0.0.1:*", "http://localhost:*", ...hosts].join(" "))
  remote.server.close()
  assert.throws(() => createBrainServer({ BRAIN_WEIGHTS_SOURCE: "elsewhere" }), /not a source/)
})

test("parent origins must be exact origins", () => {
  assert.deepEqual(parseOrigins(" https://a.example ,http://localhost:3011,https://a.example"), ["https://a.example", "http://localhost:3011"])
  assert.deepEqual(parseOrigins(""), [])
  for (const bad of ["*", "https://a.example/", "https://a.example/path", "a.example", "null", "javascript:alert(1)", "https://*.example"]) {
    assert.throws(() => parseOrigins(bad), /BRAIN_PARENT_ORIGINS/, bad)
    assert.throws(() => createBrainServer({ BRAIN_PARENT_ORIGINS: bad }), /BRAIN_PARENT_ORIGINS/, bad)
  }
  assert.equal(isAllowedOrigin("https://window.example", PARENTS), true)
  for (const origin of ["https://window.example.evil.test", "https://evil.test", "null", "", undefined, "https://window.example/"]) {
    assert.equal(isAllowedOrigin(origin, PARENTS), false, String(origin))
  }
  assert.equal(isAllowedOrigin("null", ["null"]), false, "an opaque origin is never a parent")
})

test("vendored files are served byte-for-byte as VENDOR.json records, cached immutably", async () => {
  const listed = vendor.packages.flatMap(pkg => pkg.files)
  assert(listed.some(file => file.path === "vendor/web-llm-0.2.89/index.js"))
  assert(listed.some(file => file.path.endsWith(".wasm")))
  assert(listed.filter(file => file.role === "licence").length >= 2)
  for (const file of listed) {
    const response = await fetch(base + "/" + file.path)
    assert.equal(response.status, 200, file.path)
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", file.path)
    assert.equal(response.headers.get("etag"), `"${file.sha256}"`)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.length, file.bytes, file.path)
    assert.equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, file.path)
  }
  assert.equal((await fetch(base + "/vendor/model-libs/Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm", { method: "HEAD" })).headers.get("content-type"), "application/wasm")
  const web = vendor.packages.find(pkg => pkg.name === "@mlc-ai/web-llm")
  assert.equal(web.version, "0.2.89")
  assert.match(web.source, /^https:\/\/registry\.npmjs\.org\//)
  assert.match(web.tarball_integrity, /^sha512-/)
  // The runtime is loaded from this origin only; no engine or frame file names another host.
  for (const name of ["frame.js", "frame.html", "contract.js", "engine-webllm.js", "engine-mock.js", "engine-local.js"]) {
    const source = readFileSync(new URL(name, root), "utf8")
    // the loopback addresses of a server on this same device are the only ones written out
    assert.doesNotMatch(source, /https?:\/\/(?=[\w[])(?!brain\.invalid|127\.0\.0\.1\b|localhost\b)/, `${name} names a remote host`)
    assert.doesNotMatch(source, /sessionStorage|indexedDB|document\.cookie|credentials:\s*["'](?:include|same-origin)/, `${name} touches a credential or script-readable store`)
    if (name !== "frame.js") assert.doesNotMatch(source, /localStorage/, `${name} touches a script-readable store`)
  }
  // frame.js keeps one thing in its OWN origin's storage: the last local address and model name.
  const frameSource = readFileSync(new URL("frame.js", root), "utf8")
  assert.equal(frameSource.match(/localStorage/g).length, 2)
  assert.match(frameSource, /window\.localStorage\.getItem\(REMEMBER\)/)
  assert.match(frameSource, /window\.localStorage\.setItem\(REMEMBER, JSON\.stringify\(\{ endpoint, model \}\)\)/)
  assert.match(frameSource, /remember\(message\.endpoint, result\.model\)/)
  assert.doesNotMatch(frameSource.slice(frameSource.indexOf("function remember(")), /remember\([^)]*apiKey/i, "the server key is never stored")
  const local = readFileSync(new URL("engine-local.js", root), "utf8")
  assert.doesNotMatch(local, /console\.|postMessage|document\./, "the local engine logs and posts nothing")
  assert.equal(local.match(/apiKey/g).length, 5, "the key is read once and used in one header")
  assert.match(local, /credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error"/)
  assert.match(readFileSync(new URL("engine-webllm.js", root), "utf8"), /"\/vendor\/web-llm-0\.2\.89\/index\.js"/)
})

test("the manifest pins every weight file by length and SHA-256", () => {
  assert.equal(model.id, "systema-minion-0.6b-v4")
  assert.equal(model.protocol, "v4")
  assert.equal(model.engine, "webllm")
  assert.equal(model.context_window, 2048)
  assert.match(model.weights.revision, /^[0-9a-f]{40}$/)
  assert(model.weights.sources.local.base.startsWith(`/weights/${model.id}/resolve/${model.weights.revision}/`))
  assert(model.weights.sources.huggingface.base.endsWith(`/resolve/${model.weights.revision}/`))
  assert.doesNotMatch(model.weights.sources.huggingface.base, /\/resolve\/main\//)
  const names = model.weights.files.map(file => file.name)
  for (const needed of ["mlc-chat-config.json", "tensor-cache.json", "tokenizer.json", "params_shard_0.bin", "params_shard_8.bin"]) assert(names.includes(needed), needed)
  for (const file of model.weights.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, file.name)
    assert(Number.isInteger(file.bytes) && file.bytes > 0, file.name)
  }
  const fetched = model.weights.files.filter(file => file.cache).reduce((sum, file) => sum + file.bytes, 0)
  assert.equal(model.size_bytes, fetched + model.model_lib.bytes)
  const wasm = vendor.packages.flatMap(pkg => pkg.files).find(file => "/" + file.path === model.model_lib.path)
  assert.equal(wasm.sha256, model.model_lib.sha256)
  assert.deepEqual(summarizeModels(manifest.models)[1], {
    id: model.id, label: model.label, protocol: "v4", engine: "webllm", contextWindow: 2048,
    sizeBytes: model.size_bytes, requiredFeatures: ["shader-f16"],
  })
})

test("the v6 in-browser model is listed first (the default for a new device), pinned like the July model, and told not to think", () => {
  assert.deepEqual(manifest.models.map(m => m.id), ["systema-v6-qwen3-0.6b", "systema-minion-0.6b-v4", "systema-v7-qwen3-0.6b-e", "systema-v7-qwen3-1.7b-e", "systema-v7-qwen3-4b"],
    "a new device is offered v6; a device that chose the July model keeps it by its saved choice; the phone ladder follows, each a model a person picks")
  const v6 = manifest.models[0]
  assert.equal(v6.protocol, "v6")
  assert.equal(v6.engine, "webllm")
  assert.deepEqual(v6.generation, { enable_thinking: false, repetition_penalty: 1.1 }, "one JSON move, no thinking block, and a mild check on repeating itself")
  assert.deepEqual(model.generation, { repetition_penalty: 1.1 })
  const engineSource = readFileSync(new URL("engine-webllm.js", root), "utf8")
  assert.match(engineSource, /if \(penalty > 1 && penalty <= 2\) extra\.repetition_penalty = penalty/)
  assert.deepEqual(v6.model_lib, model.model_lib, "same architecture and quantization: the same vendored model library")
  assert.match(v6.weights.revision, /^[0-9a-f]{40}$/)
  assert.notEqual(v6.weights.revision, model.weights.revision)
  assert(v6.weights.sources.local.base.startsWith(`/weights/${v6.id}/resolve/${v6.weights.revision}/`))
  assert(v6.weights.sources.huggingface.base.endsWith(`/systema-v6-qwen3-0.6b-q4f16_1-MLC/resolve/${v6.weights.revision}/`))
  assert.deepEqual(v6.weights.files.map(f => f.name), model.weights.files.map(f => f.name))
  for (const file of v6.weights.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/, file.name)
    assert(Number.isInteger(file.bytes) && file.bytes > 0, file.name)
  }
  const shards = name => /^params_shard_/.test(name)
  // shard 0 is the base model's embedding table, which neither fine-tune touched; the rest differ
  const changed = v6.weights.files.filter(f => shards(f.name) && f.sha256 !== model.weights.files.find(o => o.name === f.name).sha256)
  assert.equal(changed.length, 8, "these are other weights, not the first model's under a new name")
  assert.equal(v6.size_bytes, v6.weights.files.filter(f => f.cache).reduce((sum, f) => sum + f.bytes, 0) + v6.model_lib.bytes)
  assert.equal(summarizeModels(manifest.models)[0].protocol, "v6")
})

test("the phone ladder is listed after the default: three sizes, served from this origin by default, each with its own bars", async () => {
  const ladder = manifest.models.slice(2)
  assert.deepEqual(ladder.map(m => m.id), ["systema-v7-qwen3-0.6b-e", "systema-v7-qwen3-1.7b-e", "systema-v7-qwen3-4b"])
  assert.deepEqual(ladder.map(m => m.base_model), ["Qwen/Qwen3-0.6B", "Qwen/Qwen3-1.7B", "Qwen/Qwen3-4B"])
  const vendored = new Map(vendor.packages.flatMap(pkg => pkg.files).map(file => ["/" + file.path, file]))
  // Each size runs on the stock library of its own base model, vendored like the first one. A
  // model whose library is not in vendor/model-libs and VENDOR.json cannot load, so this list of
  // libraries still to come stays empty: a model listed before its library arrives fails here.
  const AWAITING = []
  for (const m of ladder) {
    assert.equal(m.protocol, "v7", m.id)
    assert.equal(m.engine, "webllm", m.id)
    assert.equal(m.quantization, "q4f16_1", m.id)
    assert.deepEqual(m.required_features, ["shader-f16"], m.id)
    assert.deepEqual(m.generation, { enable_thinking: false }, "as the cards were trained and scored: no thinking block, and no penalty that would move a probability")
    assert.match(m.weights.revision, /^[0-9a-f]{40}$/, m.id)
    assert.equal(m.weights.default_source, "local", m.id)
    assert.deepEqual(m.weights.sources.local, { base: `/weights/${m.id}/resolve/${m.weights.revision}/`, hosts: [] }, m.id)
    // A Hugging Face source is added only by tools/hf-source.mjs, after it has matched every file at one commit:
    // the repository named as the folder is, pinned to a full commit (never a branch), with the earlier models' hosts.
    assert.deepEqual(Object.keys(m.weights.sources).filter(name => name !== "local" && name !== "huggingface"), [], m.id)
    if (m.weights.sources.huggingface) {
      assert.match(m.weights.sources.huggingface.base, new RegExp(`^https://huggingface\\.co/saidthefox/${m.weights.local_dir_name.replace(/\./g, "\\.")}/resolve/[0-9a-f]{40}/$`), m.id)
      assert.deepEqual(m.weights.sources.huggingface.hosts, manifest.models[0].weights.sources.huggingface.hosts, m.id)
    }
    assert.equal(m.weights.local_dir_name, `${m.id}-q4f16_1-MLC`)
    const names = m.weights.files.map(file => file.name)
    assert.equal(new Set(names).size, names.length, m.id)
    for (const needed of ["mlc-chat-config.json", "tensor-cache.json", "tokenizer.json", "params_shard_0.bin"]) assert(names.includes(needed), `${m.id} ${needed}`)
    for (const file of m.weights.files) {
      assert.match(file.name, /^[A-Za-z0-9][A-Za-z0-9._-]*$/, m.id)
      assert.match(file.sha256, /^[0-9a-f]{64}$/, file.name)
      assert(Number.isInteger(file.bytes) && file.bytes > 0, file.name)
      assert([null, "webllm/config", "webllm/model"].includes(file.cache), file.name)
    }
    assert.deepEqual(m.weights.files.filter(file => !file.cache).map(file => file.name), ["tokenizer_config.json"], "the one file the frame does not keep")
    assert.equal(m.size_bytes, m.weights.files.filter(file => file.cache).reduce((sum, file) => sum + file.bytes, 0) + m.model_lib.bytes, m.id)
    assert.match(m.model_lib.sha256, /^[0-9a-f]{64}$/, m.id)
    const library = vendored.get(m.model_lib.path)
    if (library) assert.deepEqual({ bytes: library.bytes, sha256: library.sha256, role: library.role }, { bytes: m.model_lib.bytes, sha256: m.model_lib.sha256, role: "model_lib" }, m.id)
  }
  assert.deepEqual(ladder.filter(m => !vendored.has(m.model_lib.path)).map(m => m.model_lib.path), AWAITING)
  assert.deepEqual(ladder.map(m => m.model_lib.path), ["0.6B", "1.7B", "4B"].map(size => `/vendor/model-libs/Qwen3-${size}-q4f16_1_cs1k-webgpu.wasm`))
  // the library a model names is the file this origin serves under that name
  for (const m of ladder) {
    const served = await fetch(base + m.model_lib.path)
    assert.equal(served.status, 200, m.model_lib.path)
    assert.equal(served.headers.get("content-type"), "application/wasm", m.model_lib.path)
    assert.equal(createHash("sha256").update(Buffer.from(await served.arrayBuffer())).digest("hex"), m.model_lib.sha256, m.model_lib.path)
  }
  assert.equal((await fetch(base + "/vendor/model-libs/Qwen3-8B-q4f16_1_cs1k-webgpu.wasm")).status, 404, "a library that is not vendored is not served")
  assert.deepEqual(ladder[0].model_lib, manifest.models[0].model_lib, "the smallest size runs on the library the v6 model runs on")
  // three different sets of weights, smallest first
  assert.equal(new Set(manifest.models.map(m => m.weights.revision)).size, manifest.models.length)
  assert(ladder[0].size_bytes < ladder[1].size_bytes && ladder[1].size_bytes < ladder[2].size_bytes)
  assert.deepEqual(ladder.map(m => Math.round(m.size_bytes / 1e6)), [353, 986, 2281])
  // each model's own bars, as measured on its own scored replies (REPORT.md of the v7 work): the
  // smallest shows no STRIKE at all, and every size holds its own links to the same self-check.
  // Every size may quote the notes it was given when the person names their source (the keeper,
  // 2026-12-13: "they can quote").
  assert.deepEqual(summarizeModels(manifest.models).slice(2).map(m => m.play), [
    { judgeLinkAdvance: 0.774, judgeLinkStrike: null, selfCheck: 0.7, ownWords: 8, quoting: "credit" },
    { judgeLinkAdvance: 0.914, judgeLinkStrike: 0.065, selfCheck: 0.7, ownWords: 8, quoting: "credit" },
    { judgeLinkAdvance: 0.98, judgeLinkStrike: 0.19, selfCheck: 0.7, ownWords: 8, quoting: "credit" },
  ])
  for (const earlier of summarizeModels(manifest.models).slice(0, 2)) assert.equal("play" in earlier, false, earlier.id)

  // the weights are served from this origin's own directory, at their revision
  for (const m of ladder) {
    const path = `/weights/${m.id}/resolve/${m.weights.revision}/mlc-chat-config.json`
    const response = await fetch(base + path, { method: "HEAD" })
    assert.equal(response.status, 200, path)
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable")
  }
  // and still are when another source is configured: a model without that source keeps its own
  const remote = createBrainServer({ BRAIN_PARENT_ORIGINS: PARENTS[0], BRAIN_WEIGHTS_SOURCE: "huggingface", BRAIN_WEIGHTS_DIR: weights })
  const remoteBase = await listen(remote.server)
  try {
    const first = ladder[0]
    assert.equal((await fetch(remoteBase + `/weights/${first.id}/resolve/${first.weights.revision}/mlc-chat-config.json`, { method: "HEAD" })).status, 200)
    assert.match(await (await fetch(remoteBase + "/frame.html")).text(), /&quot;weightsSource&quot;:&quot;huggingface&quot;/)
    assert.equal(directive(remote.csp, "connect-src"), ["'self'", "http://127.0.0.1:*", "http://localhost:*", ...model.weights.sources.huggingface.hosts].join(" "), "the ladder adds no host")
  } finally {
    remote.server.close()
  }
  const frame = readFileSync(new URL("frame.js", root), "utf8")
  assert.equal(frame.split("model.weights.sources[config.weightsSource] || model.weights.sources[model.weights.default_source]").length, 3, "the frame fetches by the same rule, when it loads and when it counts what is stored")
})

test("weight files support ranges and are immutable at their revision path", async () => {
  const path = weightPath("params_shard_8.bin")
  const size = model.weights.files.find(file => file.name === "params_shard_8.bin").bytes
  const head = await fetch(base + path, { method: "HEAD" })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get("accept-ranges"), "bytes")
  assert.equal(head.headers.get("content-length"), String(size))
  assert.equal(head.headers.get("cache-control"), "public, max-age=31536000, immutable")
  assert.equal(head.headers.get("cross-origin-resource-policy"), "same-origin")

  const part = await fetch(base + path, { headers: { range: "bytes=0-17" } })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get("content-range"), `bytes 0-17/${size}`)
  assert.equal(Buffer.from(await part.arrayBuffer()).toString(), "params_shard_8.bin")

  const tail = await fetch(base + path, { headers: { range: "bytes=-4" } })
  assert.equal(tail.status, 206)
  assert.equal(tail.headers.get("content-range"), `bytes ${size - 4}-${size - 1}/${size}`)
  assert.equal((await tail.arrayBuffer()).byteLength, 4)

  const open = await fetch(base + path, { headers: { range: `bytes=${size - 10}-` } })
  assert.equal(open.status, 206)
  assert.equal((await open.arrayBuffer()).byteLength, 10)

  for (const range of [`bytes=${size}-`, "bytes=5-2", "bytes=abc", "items=0-1", "bytes=0-1,4-5"]) {
    const refused = await fetch(base + path, { headers: { range } })
    assert.equal(refused.status, 416, range)
    assert.equal(refused.headers.get("content-range"), `bytes */${size}`)
    await refused.arrayBuffer()
  }
  assert.equal((await fetch(base + `/weights/${model.id}/tokenizer_config.json`)).headers.get("cache-control"), "no-cache, must-revalidate")
  // Without BRAIN_WEIGHTS_DIR no weight path exists at all.
  assert.equal((await fetch(devBase + path)).status, 404)
})

test("the mock engine exists only under BRAIN_DEV=1", async () => {
  assert.equal((await fetch(base + "/engine-mock.js")).status, 404)
  assert.equal((await fetch(devBase + "/engine-mock.js")).status, 200)
  assert.match(await (await fetch(devBase + "/frame.html")).text(), /&quot;dev&quot;:true/)
  assert.match(await (await fetch(base + "/frame.html")).text(), /&quot;dev&quot;:false/)
  const frame = readFileSync(new URL("frame.js", root), "utf8")
  assert.match(frame, /mock: \(\) => config\.dev \? import\("\/engine-mock\.js"\)/)
})

test("the contract accepts exactly the six message shapes", () => {
  const ids = [model.id, ...MOCK_MODELS.map(item => item.id)]
  const messages = [{ role: "system", content: "s" }, { role: "user", content: "u" }]
  const good = [
    { systemaBrain: CHANNEL, type: "hello" },
    { systemaBrain: CHANNEL, type: "load", modelId: model.id },
    { systemaBrain: CHANNEL, type: "generate", id: "g1.2", messages, temperature: 0.8, maxTokens: 512 },
    { systemaBrain: CHANNEL, type: "abort", id: "g1.2" },
    { systemaBrain: CHANNEL, type: "unload" },
    { systemaBrain: CHANNEL, type: "connect", endpoint: "http://127.0.0.1:8080", model: "", apiKey: "" },
    { systemaBrain: CHANNEL, type: "connect", endpoint: "http://localhost:1234/v1", model: "qwen2.5:0.5b instruct", apiKey: "sk-local-1" },
  ]
  for (const message of good) {
    const checked = validateMessage(message, ids)
    assert.equal(checked.ok, true, message.type)
    assert.deepEqual(checked.message, message)
    assert.notEqual(checked.message, message, "the frame works on its own copy")
  }
})

test("the contract refuses unknown fields, credentials under any name, and malformed values", () => {
  const ids = [model.id]
  const messages = [{ role: "user", content: "u" }]
  const generate = { systemaBrain: CHANNEL, type: "generate", id: "g1", messages, temperature: 0.2, maxTokens: 64 }
  const connect = { systemaBrain: CHANNEL, type: "connect", endpoint: "http://127.0.0.1:8080", model: "", apiKey: "" }
  const bad = [
    null, undefined, "hello", 7, [], [{ systemaBrain: CHANNEL, type: "hello" }], new Map(),
    {}, { type: "hello" }, { systemaBrain: 2, type: "hello" }, { systemaBrain: CHANNEL },
    { systemaBrain: CHANNEL, type: "eval" }, { systemaBrain: CHANNEL, type: "__proto__" }, { systemaBrain: CHANNEL, type: "toString" },
    { systemaBrain: CHANNEL, type: "hello", key: "sk-agent" },
    { systemaBrain: CHANNEL, type: "hello", authorization: "Bearer x" },
    { systemaBrain: CHANNEL, type: "load", modelId: model.id, accessKey: "x" },
    { systemaBrain: CHANNEL, type: "load", modelId: model.id, url: "https://evil.test/model" },
    { systemaBrain: CHANNEL, type: "load" },
    { systemaBrain: CHANNEL, type: "load", modelId: "not-in-manifest" },
    { systemaBrain: CHANNEL, type: "load", modelId: "https://evil.test/x" },
    { systemaBrain: CHANNEL, type: "load", modelId: 5 },
    { ...generate, session: "world-session" },
    { ...generate, cookies: "a=b" },
    { ...generate, model: "other" },
    { ...generate, id: "" }, { ...generate, id: "has space" }, { ...generate, id: "x".repeat(LIMITS.idLength + 1) }, { ...generate, id: 4 },
    { ...generate, messages: [] }, { ...generate, messages: "hi" },
    { ...generate, messages: [{ role: "user", content: "u", name: "x" }] },
    { ...generate, messages: [{ role: "tool", content: "u" }] },
    { ...generate, messages: [{ role: "user", content: "" }] },
    { ...generate, messages: [{ role: "user", content: ["u"] }] },
    { ...generate, messages: [{ role: "user" }] },
    { ...generate, messages: Array.from({ length: LIMITS.messages + 1 }, () => ({ role: "user", content: "u" })) },
    { ...generate, messages: [{ role: "user", content: "x".repeat(LIMITS.contentChars + 1) }] },
    { ...generate, temperature: "0.2" }, { ...generate, temperature: -1 }, { ...generate, temperature: 3 }, { ...generate, temperature: NaN },
    { ...generate, maxTokens: 0 }, { ...generate, maxTokens: 1.5 }, { ...generate, maxTokens: LIMITS.maxTokens + 1 }, { ...generate, maxTokens: "64" },
    { systemaBrain: CHANNEL, type: "generate", id: "g1", messages, temperature: 0.2 },
    { systemaBrain: CHANNEL, type: "abort" }, { systemaBrain: CHANNEL, type: "abort", id: "g1", reason: "x" },
    { systemaBrain: CHANNEL, type: "unload", force: true },
    // connect: exactly endpoint, model, apiKey; loopback only; nothing that could carry a Window credential
    { systemaBrain: CHANNEL, type: "connect" },
    { systemaBrain: CHANNEL, type: "connect", endpoint: "http://127.0.0.1:8080" },
    { systemaBrain: CHANNEL, type: "connect", endpoint: "http://127.0.0.1:8080", model: "" },
    { ...connect, headers: { authorization: "Bearer x" } }, { ...connect, authorization: "Bearer x" }, { ...connect, agentKey: "x" },
    { ...connect, cookie: "a=b" }, { ...connect, session: "s" }, { ...connect, body: "{}" }, { ...connect, method: "PUT" },
    { ...connect, endpoint: "http://192.168.1.20:8080" }, { ...connect, endpoint: "https://api.example.com/v1" },
    { ...connect, endpoint: "https://127.0.0.1:8080" }, { ...connect, endpoint: "http://[::1]:8080" },
    { ...connect, endpoint: "http://user:pw@127.0.0.1:8080" }, { ...connect, endpoint: "http://127.0.0.1:8080@evil.test/" },
    { ...connect, endpoint: "" }, { ...connect, endpoint: 8080 }, { ...connect, endpoint: ["http://127.0.0.1:8080"] },
    { ...connect, endpoint: "http://127.0.0.1:8080/" + "a".repeat(LIMITS.endpointLength) },
    { ...connect, model: 5 }, { ...connect, model: null }, { ...connect, model: "a\nb" }, { ...connect, model: "m".repeat(LIMITS.modelNameLength + 1) },
    { ...connect, apiKey: null }, { ...connect, apiKey: 7 }, { ...connect, apiKey: "has space" }, { ...connect, apiKey: "x\r\nHost: evil" },
    { ...connect, apiKey: "k".repeat(LIMITS.apiKeyLength + 1) }, { ...connect, apiKey: { toString: () => "k" } },
  ]
  for (const message of bad) {
    const checked = validateMessage(message, ids)
    assert.equal(checked.ok, false, JSON.stringify(message))
    assert.equal(typeof checked.code, "string")
  }
  class Fancy { constructor() { this.systemaBrain = CHANNEL; this.type = "hello" } }
  assert.equal(validateMessage(new Fancy(), ids).ok, false, "only plain objects are messages")
})

test("the frame answers only its direct parent from a listed origin", () => {
  const frame = readFileSync(new URL("frame.js", root), "utf8")
  const listener = frame.slice(frame.indexOf('window.addEventListener("message"'))
  const source = listener.indexOf("if (event.source !== window.parent) return")
  const origin = listener.indexOf("if (!isAllowedOrigin(event.origin, config.parentOrigins)) return")
  const validate = listener.indexOf("validateMessage(event.data")
  assert(source > 0 && origin > source && validate > origin, "source and origin are checked before the message is read")
  assert.doesNotMatch(frame, /postMessage\([^)]*["']\*["']\s*\)/, "the frame never posts to a wildcard origin")
  assert.match(frame, /window\.parent\.postMessage\(\{ systemaBrain: CHANNEL, \.\.\.body \}, origin\)/)
})

test("a local model server is accepted only at a plain-http loopback address", () => {
  const ok = {
    "http://127.0.0.1:8080": "http://127.0.0.1:8080/v1/chat/completions",
    "http://127.0.0.1:8080/": "http://127.0.0.1:8080/v1/chat/completions",
    "http://localhost:1234/v1": "http://localhost:1234/v1/chat/completions",
    "http://LOCALHOST:1234/v1/": "http://localhost:1234/v1/chat/completions",
    "http://127.0.0.1:8080/v1/chat/completions": "http://127.0.0.1:8080/v1/chat/completions",
    "http://127.0.0.1:11434/api": "http://127.0.0.1:11434/api/v1/chat/completions",
    "http://127.0.0.1": "http://127.0.0.1/v1/chat/completions",
    "  http://127.0.0.1:8080  ": "http://127.0.0.1:8080/v1/chat/completions",
  }
  for (const [typed, chatUrl] of Object.entries(ok)) {
    const parsed = parseLocalEndpoint(typed)
    assert.equal(parsed.ok, true, typed)
    assert.equal(parsed.chatUrl, chatUrl)
    assert.equal(parsed.modelsUrl, chatUrl.replace(/chat\/completions$/, "models"))
    assert.match(parsed.origin, /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/)
  }
  const refused = {
    // another machine on the LAN, and public hosts
    "http://192.168.1.20:8080": "not-loopback", "http://10.0.0.5:8080": "not-loopback", "http://phone.local:8080": "not-loopback",
    "http://example.com/v1": "not-loopback", "https://api.example.com/v1/chat/completions": "not-loopback",
    "http://127.0.0.1.evil.test:8080": "not-loopback", "http://localhost.evil.test": "not-loopback", "http://localhost.:8080": "not-loopback",
    "http://0.0.0.0:8080": "not-loopback", "http://[::1]:8080": "not-loopback", "http://[::ffff:192.168.1.2]:80": "not-loopback",
    // https to this device, credentials in the address, odd schemes and shapes
    "https://127.0.0.1:8080": "not-http", "https://localhost:8443/v1": "not-http", "ws://127.0.0.1:8080": "not-http", "ftp://localhost/x": "not-http",
    "http://user:pw@127.0.0.1:8080": "bad-endpoint", "http://key@localhost:8080": "bad-endpoint", "http://127.0.0.1:8080@evil.test/": "bad-endpoint",
    "http://127.0.0.1:8080/v1?key=x": "bad-endpoint", "http://127.0.0.1:8080/#x": "bad-endpoint",
    "127.0.0.1:8080": "bad-endpoint", "localhost": "bad-endpoint", "//127.0.0.1:8080": "bad-endpoint", "": "bad-endpoint",
    "javascript:alert(1)": "bad-endpoint", "data:text/plain,x": "bad-endpoint", "http://127.0.0.1:8080/a b": "bad-endpoint",
    "http://127.0.0.1:99999": "bad-endpoint", "http://127.0.0.1:8080\\@evil.test": "bad-endpoint", "http://127.0.0.1:8080/x//y": "bad-endpoint",
  }
  for (const [typed, code] of Object.entries(refused)) {
    const parsed = parseLocalEndpoint(typed)
    assert.equal(parsed.ok, false, typed)
    assert.equal(parsed.code, code, typed)
    assert(parsed.message.length > 10, "the refusal says why")
  }
  for (const odd of ["file:///etc/passwd", "blob:http://127.0.0.1/x", null, undefined, 5, {}]) assert.equal(parseLocalEndpoint(odd).ok, false, String(odd))
  // forms a URL parser would quietly turn into loopback are still only ever loopback
  for (const alias of ["http://2130706433:8080", "http://127.1:8080", "http://0x7f.0.0.1:8080"]) {
    const parsed = parseLocalEndpoint(alias)
    if (parsed.ok) assert.equal(parsed.origin, "http://127.0.0.1:8080", alias)
  }
  assert.match(parseLocalEndpoint("http://192.168.1.20:8080").message, /only a server on this device works.*secure page cannot reach a plain http address on another machine/i)
})

test("the local engine lists models, checks with one tiny generation, and sends only what it was given", async () => {
  // engine-local.js imports the contract by its served path; give Node the same file under a file URL.
  const dir = mkdtempSync(join(tmpdir(), "brain-local-"))
  const copy = join(dir, "engine-local.mjs")
  writeFileSync(copy, readFileSync(new URL("engine-local.js", root), "utf8").replace('"/contract.js"', JSON.stringify(new URL("contract.js", root).href)))
  const { createEngine, completionText } = await import(pathToFileURL(copy).href)

  const seen = []
  let mode = { models: ["tiny-a", "tiny-b"], chat: "ok", props: 8192, auth: "" }
  const server = createServer((req, res) => {
    let body = ""
    req.on("data", chunk => { body += chunk })
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null })
      const send = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(typeof data === "string" ? data : JSON.stringify(data)) }
      if (mode.auth && req.headers.authorization !== "Bearer " + mode.auth) return send(401, { error: { message: "key required" } })
      if (req.url === "/v1/models") return mode.models ? send(200, { object: "list", data: mode.models.map(id => ({ id })) }) : send(404, { error: "no" })
      if (req.url === "/props") return mode.props ? send(200, { default_generation_settings: { n_ctx: mode.props } }) : send(404, {})
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        if (mode.chat === "html") return send(200, "<html>hello</html>")
        if (mode.chat === "other") return send(200, { status: "ok" })
        if (mode.chat === "model") return send(404, { error: { message: "model 'x' not found" } })
        if (mode.chat === "boom") return send(500, { error: { message: "out of memory" } })
        const asked = seen[seen.length - 1].body
        return send(200, { choices: [{ index: 0, message: { role: "assistant", content: mode.chat }, ...(asked.logprobs && mode.lp ? { logprobs: { content: mode.lp } } : {}) }] })
      }
      send(404, { error: "not found" })
    })
  })
  const endpoint = await listen(server)
  try {
    // several models and none named: a choice comes back and nothing is generated
    let engine = createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" })
    assert.deepEqual(await engine.connect(), { needsChoice: true, models: ["tiny-a", "tiny-b"] })
    assert.equal(seen.some(call => call.method === "POST"), false)

    // a named model: one tiny check, then the running context from the server
    engine = createEngine({ id: "local" }, { endpoint, model: "tiny-b", apiKey: "" })
    const connected = await engine.connect()
    assert.deepEqual(connected, { needsChoice: false, model: "tiny-b", models: ["tiny-a", "tiny-b"], contextWindow: 8192, origin: endpoint })
    const check = seen.find(call => call.method === "POST")
    assert.equal(check.url, "/v1/chat/completions")
    assert.deepEqual(Object.keys(check.body).sort(), ["max_tokens", "messages", "model", "stream", "temperature"])
    assert.equal(check.body.stream, false)
    assert.equal(check.body.model, "tiny-b")
    assert(check.body.max_tokens <= 8)
    for (const call of seen) {
      assert.equal(call.headers.authorization, undefined, "no key is sent unless the person typed one")
      assert.equal(call.headers.cookie, undefined)
      assert.equal(call.headers.referer, undefined)
    }
    mode.chat = '{"move":"pass","why":"x"}'
    assert.equal(await engine.generate({ messages: [{ role: "user", content: "u" }], temperature: 0.3, maxTokens: 64 }), '{"move":"pass","why":"x"}')
    assert.deepEqual(seen.findLast(call => call.method === "POST").body, { model: "tiny-b", messages: [{ role: "user", content: "u" }], temperature: 0.3, max_tokens: 64, stream: false })

    // a phone-ladder model run by an app of its own (llama.cpp's server): thinking off, as it was
    // trained and measured, and asked how sure, the server's own numbers come back with the text
    const lp = [
      { id: 90, token: '{"', logprob: -0.01, bytes: [123, 34], top_logprobs: [{ id: 90, token: '{"', logprob: -0.01, bytes: [123, 34] }, { id: 91, token: "{", logprob: -5.2, bytes: [123] }] },
      { id: 92, token: "ADV", logprob: -0.08, bytes: [65, 68, 86], top_logprobs: [{ id: 92, token: "ADV", logprob: -0.08, bytes: [65, 68, 86] }, { id: 93, token: "ST", logprob: -2.6, bytes: [83, 84] }] },
    ]
    const ladderName = "systema-v7-qwen3-1.7b-e-Q8_0.gguf"
    mode = { models: [ladderName], chat: '{"move":"judge","vote":"ADVANCE"', props: 2048, auth: "", lp }
    const ladder = createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" })
    assert.equal((await ladder.connect()).model, ladderName)
    assert.deepEqual(seen.findLast(call => call.method === "POST").body.chat_template_kwargs, { enable_thinking: false }, "the check runs as the moves do")
    const words = [{ role: "user", content: "u" }]
    assert.deepEqual(await ladder.generate({ messages: words, temperature: 0, maxTokens: 16, logprobs: 5 }), { text: mode.chat, logprobs: lp })
    assert.deepEqual(seen.findLast(call => call.method === "POST").body, {
      model: ladderName, messages: words, temperature: 0, max_tokens: 16, stream: false,
      chat_template_kwargs: { enable_thinking: false }, logprobs: true, top_logprobs: 5,
    })
    // the frame keeps only the fields the contract names, from the shape llama.cpp's server sends
    assert.deepEqual(tokenLogprobs(lp, 5), [
      { token: '{"', logprob: -0.01, top: [{ token: '{"', logprob: -0.01 }, { token: "{", logprob: -5.2 }] },
      { token: "ADV", logprob: -0.08, top: [{ token: "ADV", logprob: -0.08 }, { token: "ST", logprob: -2.6 }] },
    ])
    // a reply not asked how sure asks for no numbers and is text, as before
    assert.equal(await ladder.generate({ messages: words, temperature: 0.3, maxTokens: 64 }), mode.chat)
    assert.equal("logprobs" in seen.findLast(call => call.method === "POST").body, false)
    // a server that sends no numbers: none are made up (the frame then answers no-logprobs)
    mode.lp = null
    assert.deepEqual(await ladder.generate({ messages: words, temperature: 0, maxTokens: 16, logprobs: 5 }), { text: mode.chat, logprobs: null })
    assert.equal(tokenLogprobs(null, 5), null)

    // a server with one model, no /props and no context report: that model, and 4,096 assumed
    mode = { models: ["only"], chat: "ok", props: 0, auth: "" }
    assert.deepEqual(await createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" }).connect(),
      { needsChoice: false, model: "only", models: ["only"], contextWindow: 4096, origin: endpoint })
    // a server with no model list at all is tolerated
    mode = { models: null, chat: "ok", props: 0, auth: "" }
    assert.equal((await createEngine({ id: "local" }, { endpoint: endpoint + "/v1", model: "", apiKey: "" }).connect()).model, "")
    assert.equal(seen.findLast(call => call.method === "POST").body.model, "default")

    // the person's own server key goes to that server as a bearer token, and nowhere else
    mode = { models: ["only"], chat: "ok", props: 0, auth: "sk-local-typed" }
    await assert.rejects(createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" }).connect(), error => error.code === "local-auth")
    seen.length = 0
    await createEngine({ id: "local" }, { endpoint, model: "", apiKey: "sk-local-typed" }).connect()
    assert(seen.length >= 2 && seen.every(call => call.headers.authorization === "Bearer sk-local-typed"))
    assert(seen.every(call => !JSON.stringify(call.body || {}).includes("sk-local-typed")))

    // it answered, but not with a chat completion
    for (const chat of ["html", "other"]) {
      mode = { models: ["only"], chat, props: 0, auth: "" }
      await assert.rejects(createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" }).connect(), error => error.code === "local-not-chat", chat)
    }
    mode = { models: ["only"], chat: "ok", props: 0, auth: "" }
    await assert.rejects(createEngine({ id: "local" }, { endpoint: endpoint + "/nothing/here", model: "m", apiKey: "" }).connect(), error => error.code === "local-not-chat")
    mode = { models: ["only"], chat: "model", props: 0, auth: "" }
    await assert.rejects(createEngine({ id: "local" }, { endpoint, model: "x", apiKey: "" }).connect(), error => error.code === "local-model")
    mode = { models: ["only"], chat: "boom", props: 0, auth: "" }
    await assert.rejects(createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" }).connect(), error => error.code === "local-http" && !/memory/.test(error.message))
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  // nothing listening at that address
  await assert.rejects(createEngine({ id: "local" }, { endpoint, model: "", apiKey: "" }).connect(), error => error.code === "local-unreachable")
  // an address that is not loopback never becomes an engine
  for (const bad of ["http://192.168.1.20:8080", "https://127.0.0.1:8080", "http://example.com"]) {
    assert.throws(() => createEngine({ id: "local" }, { endpoint: bad, model: "", apiKey: "" }), error => /^not-/.test(error.code))
  }
  assert.equal(completionText({ choices: [{ message: { content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] } }] }), "ab")
  assert.equal(completionText({ choices: [] }), null)
  const said = text => completionText({ choices: [{ message: { content: text } }] })
  assert.equal(said('<think>\nhm\n</think>\n\n{"move":"judge"}'), '{"move":"judge"}', "a thinking block is dropped")
  assert.equal(said('</think>\n\n{"move":"judge"}'), '{"move":"judge"}', "a stray closing tag is dropped")
  assert.equal(said('{"note":"a </think> in the answer"}'), '{"note":"a </think> in the answer"}', "an answer that mentions the tag is kept")
  assert.equal(completionText({ choices: [{ text: "legacy completion" }] }), null)
  rmSync(dir, { recursive: true, force: true })
})

// ---- one value for a model's files: what the record carries for a move that model writes ----

// A small model whose files exist only here: four the engine keeps, one it never fetches, and a
// model library. `value` is what `sha256sum <files> | LC_ALL=C sort -k2 | sha256sum` prints for
// the five it checks, worked out with node:crypto and none of the code under test.
function tinyModel() {
  const bytes = {
    "mlc-chat-config.json": Buffer.from('{"tiny":true}'),
    "params_shard_0.bin": Buffer.alloc(4096, 7),
    "tensor-cache.json": Buffer.from('{"records":[]}'),
    "tokenizer.json": Buffer.from('{"model":{}}'),
    "tokenizer_config.json": Buffer.from("{}"),
    "Tiny-webgpu.wasm": Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
  }
  const sha = name => createHash("sha256").update(bytes[name]).digest("hex")
  const file = (name, cache) => ({ name, bytes: bytes[name].length, sha256: sha(name), cache })
  const base = "/weights/tiny-model/resolve/" + "0".repeat(40) + "/"
  const tiny = {
    id: "tiny-model", label: "Tiny", protocol: "v6", engine: "webllm", context_window: 512, size_bytes: 0, required_features: ["shader-f16"],
    model_lib: { path: "/vendor/model-libs/Tiny-webgpu.wasm", bytes: bytes["Tiny-webgpu.wasm"].length, sha256: sha("Tiny-webgpu.wasm") },
    weights: {
      revision: "0".repeat(40), default_source: "local", sources: { local: { base, hosts: [] } },
      files: [file("mlc-chat-config.json", "webllm/config"), file("params_shard_0.bin", "webllm/model"), file("tensor-cache.json", "webllm/model"), file("tokenizer.json", "webllm/model"), file("tokenizer_config.json", null)],
    },
  }
  // in the order the engine checks them: the manifest's kept files, then the model library
  const checked = ["mlc-chat-config.json", "params_shard_0.bin", "tensor-cache.json", "tokenizer.json", "Tiny-webgpu.wasm"].map(name => ({ name, sha256: sha(name) }))
  const lines = checked.map(item => `${item.sha256}  ${item.name}\n`).sort((a, b) => Buffer.compare(Buffer.from(a.slice(66)), Buffer.from(b.slice(66))))
  return { tiny, bytes, base, checked, lines, value: createHash("sha256").update(lines.join("")).digest("hex") }
}

// As much of a browser as the engine and the frame use: Cache Storage, fetch and WebGPU, plus any
// other global a test names. restore() puts every global back.
function fakeBrowser(served, globals = {}) {
  const stores = new Map() // cache name -> Map(url -> Buffer)
  const fetched = []
  const saved = new Map()
  const set = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  set("caches", {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)
      return {
        match: async url => (store.has(url) ? new Response(store.get(url)) : undefined),
        put: async (url, response) => { store.set(url, Buffer.from(await response.arrayBuffer())) },
        delete: async url => store.delete(url),
      }
    },
  })
  set("fetch", async url => {
    const path = String(url).startsWith("/") ? String(url) : new URL(url).pathname
    fetched.push(path)
    const body = served(path)
    return body === undefined ? new Response("no such file", { status: 404 }) : new Response(body)
  })
  set("navigator", { gpu: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } })
  for (const [name, value] of Object.entries(globals)) set(name, value)
  return {
    stores, fetched,
    restore() {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else delete globalThis[name]
      }
    },
  }
}

// engine-webllm.js with a stand-in for the WebLLM runtime, which needs a GPU. Everything before
// the runtime (the fetching, the checking, the storing) is the real code.
function engineCopy(dir) {
  const runtime = join(dir, "runtime.mjs")
  // `asked` keeps each chat request the engine makes; `answers` is what the runtime says next (a test queues them)
  writeFileSync(runtime, [
    "export const built = []", "export const asked = []", "export const answers = []",
    "export class MLCEngine {",
    "  constructor(options) {",
    "    built.push(options)",
    "    this.chat = { completions: { create: async request => { asked.push(request); return answers.length ? answers.shift() : { choices: [{ message: { content: \"\" } }] } } } }",
    "  }",
    "  async reload() {}", "  async unload() {}", "  interruptGenerate() {}",
    "}", "",
  ].join("\n"))
  const source = readFileSync(new URL("engine-webllm.js", root), "utf8")
  assert(source.includes('"/vendor/web-llm-0.2.89/index.js"'))
  const copy = join(dir, "engine-webllm.mjs")
  writeFileSync(copy, source.replace('"/vendor/web-llm-0.2.89/index.js"', JSON.stringify(pathToFileURL(runtime).href)))
  return { copy: pathToFileURL(copy).href, runtime: pathToFileURL(runtime).href }
}

test("a model's files have one value: the SHA-256 of their sha256sum listing, in order of name", async () => {
  const { checked, lines, value } = tinyModel()
  const before = structuredClone(checked)
  const listing = filesListing(checked)
  assert.equal(listing, lines.join(""))
  for (const line of listing.split(/(?<=\n)/)) assert.match(line, /^[0-9a-f]{64} {2}[A-Za-z0-9][A-Za-z0-9._-]*\n$/)
  // byte order of name, as `LC_ALL=C sort` gives it: an upper-case letter before every lower-case one
  assert.deepEqual(listing.split("\n").filter(Boolean).map(line => line.slice(66)), ["Tiny-webgpu.wasm", "mlc-chat-config.json", "params_shard_0.bin", "tensor-cache.json", "tokenizer.json"])
  assert.equal(await filesSha256(checked), value)
  // the order the files were checked in does not change the value, and the caller's list is left alone
  assert.equal(filesListing([...checked].reverse()), listing)
  assert.equal(await filesSha256([...checked].reverse()), value)
  assert.deepEqual(checked, before)
  // one different byte in one file is another value; so is one file more or fewer
  const other = checked.map((item, index) => (index === 1 ? { ...item, sha256: createHash("sha256").update("x").digest("hex") } : item))
  assert.notEqual(await filesSha256(other), value)
  assert.notEqual(await filesSha256(checked.slice(1)), value)

  // no value is better than one nobody could reproduce
  const one = checked[0]
  for (const [why, files] of [
    ["no list", undefined], ["not a list", { 0: one }], ["an empty list", []],
    ["a name twice", [one, { ...one }]],
    ["a path for a name", [{ ...one, name: "weights/" + one.name }]],
    ["a name with a space", [{ ...one, name: "a b.bin" }]],
    ["a name sha256sum would escape", [{ ...one, name: "a\\b.bin" }]],
    ["a name with a line break", [{ ...one, name: "a\nb.bin" }]],
    ["a hidden name", [{ ...one, name: ".bin" }]],
    ["an empty name", [{ ...one, name: "" }]],
    ["an upper-case digest", [{ ...one, sha256: one.sha256.toUpperCase() }]],
    ["a short digest", [{ ...one, sha256: one.sha256.slice(1) }]],
    ["a digest that is not text", [{ ...one, sha256: 7 }]],
    ["an entry that is not a plain object", [one, "params_shard_0.bin"]],
  ]) {
    assert.equal(filesListing(files), null, why)
    assert.equal(await filesSha256(files), null, why)
  }
})

test("the in-browser engine leaves the runtime only files it checked, and names them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brain-webllm-"))
  const { tiny, bytes, base, checked, value } = tinyModel()
  const ORIGIN = "https://brain.example"
  let wrong = null // a file the network serves with other bytes
  const browser = fakeBrowser(path => {
    const name = path.split("/").pop()
    return name === wrong ? Buffer.from("not the file") : bytes[name]
  })
  try {
    const copies = engineCopy(dir)
    const { createEngine } = await import(copies.copy)
    const { built } = await import(copies.runtime)
    const context = { origin: ORIGIN, weightsBase: base }
    const fetchedNames = () => browser.fetched.map(path => path.split("/").pop())
    const shardUrl = ORIGIN + base + "params_shard_0.bin"

    // a first load: every kept file and the model library are fetched once, checked, and stored
    const engine = createEngine(tiny, context)
    assert.deepEqual(engine.checkedFiles(), [], "nothing is named before a load")
    await engine.load(() => {})
    assert.deepEqual(engine.checkedFiles(), checked)
    assert.equal(await filesSha256(engine.checkedFiles()), value)
    assert.deepEqual(fetchedNames(), checked.map(item => item.name), "each once, and never the file the frame does not keep")
    const stored = [...browser.stores].flatMap(([name, store]) => [...store.keys()].map(url => `${name} ${new URL(url).pathname.split("/").pop()}`)).sort()
    assert.deepEqual(stored, ["webllm/config mlc-chat-config.json", "webllm/model params_shard_0.bin", "webllm/model tensor-cache.json", "webllm/model tokenizer.json", "webllm/wasm Tiny-webgpu.wasm"])
    // the runtime is pointed at the checked copies, and told to refuse on its own check too
    assert.equal(built.length, 1)
    assert.equal(built[0].appConfig.model_list[0].model, ORIGIN + base)
    assert.equal(built[0].appConfig.model_list[0].integrity.onFailure, "error")
    // the answer is a copy: a caller cannot change what the engine says it checked
    engine.checkedFiles()[0].sha256 = "0".repeat(64)
    engine.checkedFiles().pop()
    assert.deepEqual(engine.checkedFiles(), checked)

    // a second load reads the stored copies, checks them again, and fetches nothing
    browser.fetched.length = 0
    const again = createEngine(tiny, context)
    await again.load(() => {})
    assert.deepEqual(browser.fetched, [])
    assert.deepEqual(again.checkedFiles(), checked)

    // a stored copy that no longer matches is discarded and fetched again
    browser.stores.get("webllm/model").set(shardUrl, Buffer.from("tampered"))
    const repaired = createEngine(tiny, context)
    await repaired.load(() => {})
    assert.deepEqual(fetchedNames(), ["params_shard_0.bin"])
    assert.deepEqual(repaired.checkedFiles(), checked)
    assert.deepEqual(browser.stores.get("webllm/model").get(shardUrl), bytes["params_shard_0.bin"])

    // other bytes from the network stop the load: no file is named, none is stored, no runtime starts
    browser.stores.get("webllm/model").delete(shardUrl)
    wrong = "params_shard_0.bin"
    const refused = createEngine(tiny, context)
    await assert.rejects(refused.load(() => {}), error => error.code === "digest-mismatch")
    assert.deepEqual(refused.checkedFiles(), [])
    assert.equal(browser.stores.get("webllm/model").has(shardUrl), false)
    assert.equal(built.length, 3)
    wrong = null

    // an unloaded engine names nothing
    await engine.unload()
    assert.deepEqual(engine.checkedFiles(), [])
  } finally {
    browser.restore()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the frame tells its parent which files it checked when a model is ready, and never a stale value", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brain-frame-"))
  const { tiny, bytes, base, value } = tinyModel()
  const ORIGIN = "https://brain.example", PARENT = "https://window.example"
  const replies = []
  const parent = { postMessage: (message, origin) => replies.push({ message, origin }) }
  let onMessage = null
  let wrong = null
  const browser = fakeBrowser(path => {
    if (path === "/models.json") return JSON.stringify({ schema: 1, models: [tiny] })
    const name = path.split("/").pop()
    return name === wrong ? Buffer.from("not the file") : bytes[name]
  }, {
    window: { parent, addEventListener: (type, listener) => { if (type === "message") onMessage = listener }, localStorage: { getItem: () => null, setItem: () => {} } },
    document: {
      getElementById: () => ({ textContent: "" }),
      querySelector: () => ({ content: JSON.stringify({ parentOrigins: [PARENT], dev: true, weightsSource: "local" }) }),
    },
    location: { origin: ORIGIN },
  })
  try {
    // frame.js as served, with its three absolute imports pointed at files Node can read
    const copies = engineCopy(dir)
    let source = readFileSync(new URL("frame.js", root), "utf8")
    for (const [from, to] of [
      ['from "/contract.js"', `from ${JSON.stringify(new URL("contract.js", root).href)}`],
      ['import("/engine-webllm.js")', `import(${JSON.stringify(copies.copy)})`],
      ['import("/engine-mock.js")', `import(${JSON.stringify(new URL("engine-mock.js", root).href)})`],
    ]) {
      assert(source.includes(from), from)
      source = source.replace(from, to)
    }
    writeFileSync(join(dir, "frame.mjs"), source)
    await import(pathToFileURL(join(dir, "frame.mjs")).href)
    assert.equal(typeof onMessage, "function")

    const ask = async body => {
      replies.length = 0
      onMessage({ source: parent, origin: PARENT, data: { systemaBrain: CHANNEL, ...body } })
      for (let i = 0; i < 1000; i++) {
        const done = replies.find(reply => ["ready", "error", "unloaded"].includes(reply.message.type))
        if (done) {
          assert(replies.every(reply => reply.origin === PARENT), "every answer goes to the listed parent")
          return done.message
        }
        await new Promise(resolve => setTimeout(resolve, 2))
      }
      throw new Error("the frame did not answer " + body.type)
    }
    const withValue = { systemaBrain: CHANNEL, type: "ready", modelId: "tiny-model", filesSha256: value }
    const shardUrl = ORIGIN + base + "params_shard_0.bin"

    // a model the engine checked: ready carries the one value for its files
    assert.deepEqual(await ask({ type: "load", modelId: "tiny-model" }), withValue)
    // asked again while it is loaded, the frame says the same
    assert.deepEqual(await ask({ type: "load", modelId: "tiny-model" }), withValue)
    // a model whose files nothing checks has no value: the field is absent, not empty
    assert.deepEqual(await ask({ type: "load", modelId: "mock-v6" }), { systemaBrain: CHANNEL, type: "ready", modelId: "mock-v6" })
    // and back: the value is worked out again from this load's checks
    assert.deepEqual(await ask({ type: "load", modelId: "tiny-model" }), withValue)

    // a load that fails its check says so and names no files
    assert.deepEqual(await ask({ type: "unload" }), { systemaBrain: CHANNEL, type: "unloaded" })
    browser.stores.get("webllm/model").delete(shardUrl)
    wrong = "params_shard_0.bin"
    const failed = await ask({ type: "load", modelId: "tiny-model" })
    assert.equal(failed.type, "error")
    assert.equal(failed.code, "digest-mismatch")
    assert.equal(failed.modelId, "tiny-model")
    assert.equal("filesSha256" in failed, false)
    // nothing of the model that failed is left to ride on the next one
    assert.deepEqual(await ask({ type: "load", modelId: "mock-v6" }), { systemaBrain: CHANNEL, type: "ready", modelId: "mock-v6" })
    wrong = null
    assert.deepEqual(await ask({ type: "load", modelId: "tiny-model" }), withValue)
  } finally {
    browser.restore()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ----------------------------- how sure a model was of its reply (the v7 cards) -----------------------------

test("a generate message may ask for the reply's log-probabilities, and only for a greedy reply", () => {
  const ids = [model.id]
  const messages = [{ role: "user", content: "u" }]
  const greedy = { systemaBrain: CHANNEL, type: "generate", id: "g1", messages, temperature: 0, maxTokens: 16 }
  assert.equal(LIMITS.topLogprobs, 5)
  for (const logprobs of [1, 2, 5]) {
    const checked = validateMessage({ ...greedy, logprobs }, ids)
    assert.equal(checked.ok, true, String(logprobs))
    assert.deepEqual(checked.message, { ...greedy, logprobs })
  }
  // without the field the message is the one it always was: no `logprobs` key at all
  assert.deepEqual(Object.keys(validateMessage(greedy, ids).message), ["systemaBrain", "type", "id", "messages", "temperature", "maxTokens"])
  for (const logprobs of [0, 6, -1, 1.5, "5", true, false, null, undefined, [5], { n: 5 }, NaN, Infinity]) {
    const checked = validateMessage({ ...greedy, logprobs }, ids)
    assert.equal(checked.ok, false, String(logprobs))
    assert.equal(checked.code, "bad-logprobs", String(logprobs))
  }
  // a sampled reply's numbers would be the sampler's, not the model's: refused
  for (const temperature of [0.2, 0.7, 1, 2]) {
    assert.equal(validateMessage({ ...greedy, temperature, logprobs: 5 }, ids).code, "bad-logprobs", String(temperature))
    assert.equal(validateMessage({ ...greedy, temperature }, ids).ok, true, "a sampled reply without them is as before")
  }
  // and no other message carries the field
  for (const other of [{ type: "hello" }, { type: "load", modelId: model.id }, { type: "abort", id: "g1" }, { type: "unload" }, { type: "connect", endpoint: "http://127.0.0.1:8080", model: "", apiKey: "" }]) {
    assert.equal(validateMessage({ systemaBrain: CHANNEL, ...other }, ids).ok, true, other.type)
    assert.equal(validateMessage({ systemaBrain: CHANNEL, ...other, logprobs: 5 }, ids).ok, false, other.type)
  }
})

test("a reply's log-probabilities are copied field by field, or not handed on at all", () => {
  const item = (token, logprob, top) => ({ token, logprob, bytes: [1, 2], top_logprobs: top.map(([other, value]) => ({ token: other, logprob: value, bytes: [3] })) })
  const content = [
    item('{"', -0.01, [['{"', -0.01], ["{", -5.2], [" {", -7]]),
    item("ADV", -0.2, [["ADV", -0.2], ["ST", -1.7], ["AD", -9]]),
  ]
  const before = structuredClone(content)
  assert.deepEqual(tokenLogprobs(content, 2), [
    { token: '{"', logprob: -0.01, top: [{ token: '{"', logprob: -0.01 }, { token: "{", logprob: -5.2 }] },
    { token: "ADV", logprob: -0.2, top: [{ token: "ADV", logprob: -0.2 }, { token: "ST", logprob: -1.7 }] },
  ], "only token, logprob and as many alternatives as were asked for")
  assert.deepEqual(tokenLogprobs(content, 5).map(token => token.top.length), [3, 3], "never more alternatives than the runtime gave")
  assert.deepEqual(content, before, "what the runtime handed over is not changed")
  // an alternative the model gave no chance at all is left out; a token's own number must be a real one
  assert.deepEqual(tokenLogprobs([item("a", -0.5, [["a", -0.5], ["b", -Infinity]])], 5), [{ token: "a", logprob: -0.5, top: [{ token: "a", logprob: -0.5 }] }])
  const one = item("a", -0.5, [["a", -0.5]])
  const refused = [
    [undefined, 5], [null, 5], ["text", 5], [{ 0: one, length: 1 }, 5], [[], 5],
    [Array.from({ length: LIMITS.maxTokens + 1 }, () => one), 5],
    [[one], 0], [[one], 6], [[one], 1.5], [[one], "5"], [[one], undefined],
    [[null], 5], [["a"], 5], [[[one]], 5],
    [[{ ...one, token: 5 }], 5], [[{ ...one, token: "t".repeat(LIMITS.tokenChars + 1) }], 5],
    [[{ ...one, logprob: "-0.5" }], 5], [[{ ...one, logprob: NaN }], 5], [[{ ...one, logprob: -Infinity }], 5], [[{ ...one, logprob: undefined }], 5],
    [[{ ...one, top_logprobs: undefined }], 5], [[{ ...one, top_logprobs: {} }], 5], [[{ ...one, top_logprobs: [] }], 5],
    [[{ ...one, top_logprobs: [null] }], 5], [[{ ...one, top_logprobs: [{ token: 5, logprob: -1 }] }], 5],
    [[{ ...one, top_logprobs: [{ token: "a", logprob: NaN }] }], 5], [[{ ...one, top_logprobs: [{ token: "a", logprob: "-1" }] }], 5],
    [[{ ...one, top_logprobs: [{ token: "a", logprob: -Infinity }] }], 5],
    [[one, { ...one, token: null }], 5],
  ]
  for (const [value, alternatives] of refused) assert.equal(tokenLogprobs(value, alternatives), null, JSON.stringify([value, alternatives]).slice(0, 120))
  assert.equal(tokenLogprobs([{ ...one, token: "t".repeat(LIMITS.tokenChars) }], 5).length, 1)
  class Token { constructor() { Object.assign(this, one) } }
  assert.equal(tokenLogprobs([new Token()], 5), null, "only plain objects are read")
})

test("a model's bars reach the parent as numbers from 0 to 1, and a model without them has none", () => {
  for (const none of [undefined, null, "0.7", 0.7, [], new Map()]) assert.equal(playOf(none), null)
  assert.deepEqual(playOf({}), { judgeLinkAdvance: null, judgeLinkStrike: null, selfCheck: null, ownWords: null, quoting: "refuse" })
  assert.deepEqual(playOf({ judge_link_advance: 0.774, self_check: 0.7, own_words: 8, quoting: "refuse" }),
    { judgeLinkAdvance: 0.774, judgeLinkStrike: null, selfCheck: 0.7, ownWords: 8, quoting: "refuse" })
  assert.deepEqual(playOf({ judge_link_advance: 0.98, judge_link_strike: 0.19, self_check: 0.7, own_words: 0, quoting: "credit", other: 1 }),
    { judgeLinkAdvance: 0.98, judgeLinkStrike: 0.19, selfCheck: 0.7, ownWords: 0, quoting: "credit" })
  assert.deepEqual(playOf({ judge_link_advance: 0, judge_link_strike: 1 }), { judgeLinkAdvance: 0, judgeLinkStrike: 1, selfCheck: null, ownWords: null, quoting: "refuse" })
  // a value that is not a bar is no bar: the parent then shows nothing for it
  assert.deepEqual(playOf({ judge_link_advance: 1.2, judge_link_strike: "0.1", self_check: -0.1, own_words: 2.5, quoting: "CREDIT" }),
    { judgeLinkAdvance: null, judgeLinkStrike: null, selfCheck: null, ownWords: null, quoting: "refuse" })
  assert.deepEqual(playOf({ judge_link_advance: NaN, self_check: Infinity, own_words: 1001, quoting: ["credit"] }),
    { judgeLinkAdvance: null, judgeLinkStrike: null, selfCheck: null, ownWords: null, quoting: "refuse" })
  // in the list a parent reads: there when the manifest gives a block, absent (not null) when it gives none
  const base = { id: "m", label: "M", protocol: "v7", engine: "webllm", context_window: 4096, size_bytes: 1, required_features: ["shader-f16"] }
  const [withBars, without] = summarizeModels([{ ...base, play: { judge_link_advance: 0.914, judge_link_strike: 0.065, self_check: 0.7, own_words: 8 } }, base])
  assert.deepEqual(withBars.play, { judgeLinkAdvance: 0.914, judgeLinkStrike: 0.065, selfCheck: 0.7, ownWords: 8, quoting: "refuse" })
  assert.equal("play" in without, false)
  assert.deepEqual(Object.keys(without), ["id", "label", "protocol", "engine", "contextWindow", "sizeBytes", "requiredFeatures"])
})

test("the in-browser engine asks for a greedy reply with the model's own probabilities, and otherwise asks as it always did", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brain-logprobs-"))
  const { tiny, bytes, base } = tinyModel()
  const browser = fakeBrowser(path => bytes[path.split("/").pop()])
  try {
    const copies = engineCopy(dir)
    const { createEngine } = await import(copies.copy)
    const { asked, answers } = await import(copies.runtime)
    const context = { origin: "https://brain.example", weightsBase: base }
    const messages = [{ role: "system", content: "s" }, { role: "user", content: "u" }]
    // a model told not to think, with a penalty on repeated tokens (models.json sets both per model)
    const engine = createEngine({ ...tiny, generation: { enable_thinking: false, repetition_penalty: 1.1 } }, context)
    await assert.rejects(engine.generate({ messages, temperature: 0, maxTokens: 16, logprobs: 5 }), error => error.code === "not-loaded")
    await engine.load(() => {})

    // a plain reply: the request and the answer are what they were before log-probabilities existed
    answers.push({ choices: [{ message: { content: "plain" }, logprobs: { content: [{ token: "plain", logprob: 0, top_logprobs: [] }] } }] })
    assert.equal(await engine.generate({ messages, temperature: 0.7, maxTokens: 420 }), "plain")
    assert.deepEqual(asked[0], { messages, temperature: 0.7, max_tokens: 420, stream: false, extra_body: { enable_thinking: false }, repetition_penalty: 1.1 })
    answers.push({ choices: [{ message: { content: "greedy" } }] })
    assert.equal(await engine.generate({ messages, temperature: 0, maxTokens: 200 }), "greedy")
    assert.deepEqual(asked[1], { messages, temperature: 0, max_tokens: 200, stream: false, extra_body: { enable_thinking: false }, repetition_penalty: 1.1 })

    // with log-probabilities: temperature 1 so the numbers are the model's own, one token kept so the
    // text is the greedy one, and no penalty of any kind to move a number
    const content = [{ token: "ADV", logprob: -0.1, bytes: [65], top_logprobs: [{ token: "ADV", logprob: -0.1 }, { token: "ST", logprob: -2.4 }] }]
    answers.push({ choices: [{ message: { content: "ADV" }, logprobs: { content } }] })
    assert.deepEqual(await engine.generate({ messages, temperature: 0, maxTokens: 16, logprobs: 5 }), { text: "ADV", logprobs: content })
    assert.deepEqual(asked[2], {
      messages, max_tokens: 16, stream: false, extra_body: { enable_thinking: false },
      temperature: 1, top_p: 1e-5, repetition_penalty: 1, presence_penalty: 0, frequency_penalty: 0, logprobs: true, top_logprobs: 5,
    })
    // a runtime that reports none: the engine says null, never a list of its own making
    answers.push({ choices: [{ message: { content: "ADV" } }] })
    assert.deepEqual(await engine.generate({ messages, temperature: 0, maxTokens: 16, logprobs: 3 }), { text: "ADV", logprobs: null })
    assert.equal(asked[3].top_logprobs, 3)
    answers.push({ choices: [] })
    assert.deepEqual(await engine.generate({ messages, temperature: 0, maxTokens: 16, logprobs: 1 }), { text: "", logprobs: null })

    // a model with no generation block sends neither of the two per-model settings, in either kind of request
    const bare = createEngine(tiny, context)
    await bare.load(() => {})
    asked.length = 0
    await bare.generate({ messages, temperature: 0.2, maxTokens: 64 })
    await bare.generate({ messages, temperature: 0, maxTokens: 16, logprobs: 2 })
    assert.deepEqual(asked[0], { messages, temperature: 0.2, max_tokens: 64, stream: false })
    assert.deepEqual(asked[1], { messages, max_tokens: 16, stream: false, temperature: 1, top_p: 1e-5, repetition_penalty: 1, presence_penalty: 0, frequency_penalty: 0, logprobs: true, top_logprobs: 2 })
  } finally {
    browser.restore()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the frame hands back how sure the model was only when asked, cleaned, and never a reply without it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brain-frame-logprobs-"))
  const { tiny, bytes } = tinyModel()
  const ORIGIN = "https://brain.example", PARENT = "https://window.example"
  const replies = []
  const parent = { postMessage: (message, origin) => replies.push({ message, origin }) }
  let onMessage = null
  const browser = fakeBrowser(path => (path === "/models.json" ? JSON.stringify({ schema: 1, models: [tiny] }) : bytes[path.split("/").pop()]), {
    window: { parent, addEventListener: (type, listener) => { if (type === "message") onMessage = listener }, localStorage: { getItem: () => null, setItem: () => {} } },
    document: {
      getElementById: () => ({ textContent: "" }),
      querySelector: () => ({ content: JSON.stringify({ parentOrigins: [PARENT], dev: true, weightsSource: "local" }) }),
    },
    location: { origin: ORIGIN },
  })
  try {
    const copies = engineCopy(dir)
    let source = readFileSync(new URL("frame.js", root), "utf8")
    for (const [from, to] of [
      ['from "/contract.js"', `from ${JSON.stringify(new URL("contract.js", root).href)}`],
      ['import("/engine-webllm.js")', `import(${JSON.stringify(copies.copy)})`],
      ['import("/engine-mock.js")', `import(${JSON.stringify(new URL("engine-mock.js", root).href)})`],
    ]) {
      assert(source.includes(from), from)
      source = source.replace(from, to)
    }
    writeFileSync(join(dir, "frame.mjs"), source)
    await import(pathToFileURL(join(dir, "frame.mjs")).href)
    const { asked, answers } = await import(copies.runtime)
    const ask = async (body, ends) => {
      replies.length = 0
      onMessage({ source: parent, origin: PARENT, data: { systemaBrain: CHANNEL, ...body } })
      for (let i = 0; i < 1000; i++) {
        const done = replies.find(reply => ends.includes(reply.message.type))
        if (done) {
          assert(replies.every(reply => reply.origin === PARENT), "every answer goes to the listed parent")
          return done.message
        }
        await new Promise(resolve => setTimeout(resolve, 2))
      }
      throw new Error("the frame did not answer " + body.type)
    }
    const load = modelId => ask({ type: "load", modelId }, ["ready", "error"])
    const generate = body => ask({ type: "generate", messages, temperature: 0, maxTokens: 16, ...body }, ["result", "error", "aborted"])
    const messages = [{ role: "system", content: "s" }, { role: "user", content: "u" }]
    const content = [
      { token: '{"move":"judge","vote":"', logprob: -0.001, bytes: [1], top_logprobs: [{ token: '{"move":"judge","vote":"', logprob: -0.001, bytes: [1] }, { token: "{", logprob: -7 }] },
      { token: "ADV", logprob: -0.1, bytes: [2], top_logprobs: [{ token: "ADV", logprob: -0.1 }, { token: "ST", logprob: -2.4 }, { token: "AD", logprob: -8 }] },
    ]
    assert.equal((await load("tiny-model")).type, "ready")

    // not asked: the reply is the text alone, even when the runtime volunteers numbers
    answers.push({ choices: [{ message: { content: "plain" }, logprobs: { content } }] })
    assert.deepEqual(await generate({ id: "g1" }), { systemaBrain: CHANNEL, type: "result", id: "g1", text: "plain" })
    assert.equal("logprobs" in asked[0], false)
    assert.equal(asked[0].temperature, 0)

    // asked: the numbers come back cleaned, with as many alternatives as were asked for
    answers.push({ choices: [{ message: { content: '{"move":"judge","vote":"ADV' }, logprobs: { content } }] })
    assert.deepEqual(await generate({ id: "g2", logprobs: 2 }), {
      systemaBrain: CHANNEL, type: "result", id: "g2", text: '{"move":"judge","vote":"ADV',
      logprobs: [
        { token: '{"move":"judge","vote":"', logprob: -0.001, top: [{ token: '{"move":"judge","vote":"', logprob: -0.001 }, { token: "{", logprob: -7 }] },
        { token: "ADV", logprob: -0.1, top: [{ token: "ADV", logprob: -0.1 }, { token: "ST", logprob: -2.4 }] },
      ],
    })
    assert.equal(asked[1].logprobs, true)
    assert.equal(asked[1].top_logprobs, 2)
    assert.equal(asked[1].temperature, 1)

    // asked, and the runtime gave none, or gave something that is not the shape: an error, never the bare text
    const none = { systemaBrain: CHANNEL, type: "error", code: "no-logprobs", message: "this model did not report how sure it was of its reply" }
    answers.push({ choices: [{ message: { content: "ADV" } }] })
    assert.deepEqual(await generate({ id: "g3", logprobs: 5 }), { ...none, id: "g3" })
    answers.push({ choices: [{ message: { content: "ADV" }, logprobs: { content: [{ token: "ADV", logprob: "-0.1", top_logprobs: [] }] } }] })
    assert.deepEqual(await generate({ id: "g4", logprobs: 5 }), { ...none, id: "g4" })
    answers.push({ choices: [{ message: { content: "ADV" }, logprobs: { content: [] } }] })
    assert.deepEqual(await generate({ id: "g5", logprobs: 5 }), { ...none, id: "g5" })
    // the frame is free again after each of those
    answers.push({ choices: [{ message: { content: "next" } }] })
    assert.deepEqual(await generate({ id: "g6" }), { systemaBrain: CHANNEL, type: "result", id: "g6", text: "next" })

    // a request the contract refuses never reaches the engine
    const before = asked.length
    assert.equal((await generate({ id: "g7", temperature: 0.7, logprobs: 5 })).code, "bad-logprobs")
    assert.equal((await generate({ id: "g8", logprobs: 6 })).code, "bad-logprobs")
    assert.equal(asked.length, before)

    // an engine that knows nothing of log-probabilities (it answers text): the same error
    assert.equal((await load("mock-v6")).type, "ready")
    assert.deepEqual(await generate({ id: "g9", logprobs: 5 }), { ...none, id: "g9" })
    assert.equal((await generate({ id: "g10" })).type, "result")
  } finally {
    browser.restore()
    rmSync(dir, { recursive: true, force: true })
  }
})
