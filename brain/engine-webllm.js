// WebLLM (MLC, WebGPU) behind the frame's engine interface:
//   createEngine(model, context) -> { name, load(onProgress), generate(request), abort(), unload() }
//
// Every byte the runtime will read is fetched and checked HERE first. For each file the manifest
// lists, this module reads it (from this origin's Cache Storage when already present, else from
// the network), checks its length and SHA-256 against the manifest, and only then leaves it in the
// Cache Storage entry the runtime looks up. The runtime therefore never fetches a weight file
// itself: it finds each one already cached under the exact URL it would have requested. The check
// runs on every load, cached or not. WebLLM's own integrity option repeats the check for the three
// artifacts it covers (config, model library, tokenizer).
//
// The engine also remembers which files passed, by name and SHA-256 (checkedFiles). The frame
// turns that list into the one value the record carries for a move this model writes.

const RUNTIME = "/vendor/web-llm-0.2.89/index.js"
// The runtime's sampler reads top_p as no less than this (its own floor).
const GREEDY_TOP_P = 1e-5

const fail = (code, message) => Object.assign(new Error(message), { code })

const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("")

function sri(sha256Hex) {
  let binary = ""
  for (let i = 0; i < sha256Hex.length; i += 2) binary += String.fromCharCode(parseInt(sha256Hex.slice(i, i + 2), 16))
  return "sha256-" + btoa(binary)
}

async function digestMatches(bytes, expected) {
  if (bytes.byteLength !== expected.bytes) return false
  return hex(await crypto.subtle.digest("SHA-256", bytes)) === expected.sha256
}

async function download(url, expectedBytes, signal, onChunk) {
  // No credentials, no referrer: the request carries nothing but its URL.
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "follow", signal })
  if (!response.ok) throw fail("fetch-failed", `could not fetch ${new URL(url).pathname.split("/").pop()} (HTTP ${response.status})`)
  if (!response.body) {
    const whole = await response.arrayBuffer()
    onChunk(whole.byteLength)
    return whole
  }
  const reader = response.body.getReader()
  const out = new Uint8Array(expectedBytes)
  let at = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.byteLength > expectedBytes) {
      try { await reader.cancel() } catch { /* already closed */ }
      throw fail("digest-mismatch", `${new URL(url).pathname.split("/").pop()} is longer than the manifest records`)
    }
    out.set(value, at)
    at += value.byteLength
    onChunk(value.byteLength)
  }
  return at === expectedBytes ? out.buffer : out.buffer.slice(0, at)
}

export function createEngine(model, context) {
  let engine = null
  let controller = null
  let checked = [] // the files the last load checked, as { name, sha256 }

  const files = () => {
    const base = new URL(context.weightsBase, context.origin).href
    const list = model.weights.files
      .filter(file => file.cache)
      .map(file => ({ ...file, url: new URL(file.name, base).href }))
    list.push({
      name: "model library",
      bytes: model.model_lib.bytes,
      sha256: model.model_lib.sha256,
      cache: "webllm/wasm",
      url: new URL(model.model_lib.path, context.origin).href,
    })
    return { base, list }
  }

  async function verifyAndSeed(onProgress, signal) {
    if (!globalThis.crypto || !crypto.subtle) throw fail("insecure-context", "this page cannot compute digests (it is not a secure context)")
    if (!globalThis.caches) throw fail("no-storage", "this browser gives the model no storage to keep its files in")
    const { base, list } = files()
    const total = list.reduce((sum, file) => sum + file.bytes, 0)
    let loaded = 0
    const report = (phase, text) => onProgress({ phase, loaded, total, text })
    const passed = []
    for (const file of list) {
      // Named as the file is fetched: the last segment of its address.
      const named = { name: new URL(file.url).pathname.split("/").pop(), sha256: file.sha256 }
      const cache = await caches.open(file.cache)
      const hit = await cache.match(file.url)
      if (hit) {
        report("verify", `Checking ${file.name}`)
        if (await digestMatches(await hit.arrayBuffer(), file)) {
          loaded += file.bytes
          report("verify", `Checked ${file.name}`)
          passed.push(named)
          continue
        }
        await cache.delete(file.url) // a stored copy that no longer matches is discarded, never used
      }
      const before = loaded
      report("download", `Downloading ${file.name}`)
      const bytes = await download(file.url, file.bytes, signal, size => {
        loaded += size
        report("download", `Downloading ${file.name}`)
      })
      if (!await digestMatches(bytes, file)) {
        loaded = before
        throw fail("digest-mismatch", `${file.name} does not match the digest in this origin's manifest; nothing was loaded`)
      }
      await cache.put(file.url, new Response(bytes, {
        headers: { "content-type": "application/octet-stream", "content-length": String(file.bytes) },
      }))
      loaded = before + file.bytes
      report("download", `Stored ${file.name}`)
      passed.push(named)
    }
    checked = passed
    return base
  }

  return {
    name: "webllm",

    async load(onProgress) {
      if (!navigator.gpu) throw fail("no-webgpu", "this browser does not offer WebGPU to this page")
      const adapter = await navigator.gpu.requestAdapter()
      if (!adapter) throw fail("no-webgpu", "WebGPU is present but gave no graphics adapter")
      for (const feature of model.required_features || []) {
        if (!adapter.features.has(feature)) throw fail("missing-feature", `this device's WebGPU lacks ${feature}, which this model needs`)
      }
      controller = new AbortController()
      checked = []
      const base = await verifyAndSeed(onProgress, controller.signal)
      const digestOf = name => sri(model.weights.files.find(file => file.name === name).sha256)
      const record = {
        model: base,
        model_id: model.id,
        model_lib: new URL(model.model_lib.path, context.origin).href,
        overrides: { context_window_size: model.context_window },
        required_features: [...(model.required_features || [])],
        integrity: {
          config: digestOf("mlc-chat-config.json"),
          model_lib: sri(model.model_lib.sha256),
          tokenizer: { "tokenizer.json": digestOf("tokenizer.json") },
          onFailure: "error",
        },
      }
      onProgress({ phase: "init", loaded: 0, total: 1, text: "Starting the model runtime" })
      const runtime = await import(RUNTIME)
      const next = new runtime.MLCEngine({
        appConfig: { model_list: [record], cacheBackend: "cache" },
        initProgressCallback: progress => onProgress({
          phase: "init",
          loaded: Number(progress.progress) || 0,
          total: 1,
          text: String(progress.text || "").slice(0, 200),
        }),
        logLevel: "WARN",
      })
      await next.reload(model.id)
      engine = next
    },

    async generate({ messages, temperature, maxTokens, logprobs }) {
      if (!engine) throw fail("not-loaded", "no model is loaded")
      const extra = model.generation && typeof model.generation.enable_thinking === "boolean"
        ? { extra_body: { enable_thinking: model.generation.enable_thinking } } : {}
      // A small model can loop on a word until it runs out of room; a mild penalty on tokens it
      // has already written makes that much less likely. Set per model in models.json.
      const penalty = model.generation && Number(model.generation.repetition_penalty)
      if (penalty > 1 && penalty <= 2) extra.repetition_penalty = penalty
      if (logprobs) {
        // A greedy reply together with the model's own probability of each token: { text, logprobs }.
        // The runtime reports what its sampler drew from, after the temperature is applied, so a
        // temperature near zero would report every token at 1. The request therefore runs at
        // temperature 1 with no penalty, where those numbers are the model's own, and is made
        // greedy by top_p: at the runtime's smallest value the sampler keeps one token, the most
        // probable. The caller holds the reply to that (each token no less probable than any other
        // listed at its place) before it reads anything from the numbers.
        const reply = await engine.chat.completions.create({
          messages, max_tokens: maxTokens, stream: false, ...extra,
          temperature: 1, top_p: GREEDY_TOP_P, repetition_penalty: 1, presence_penalty: 0, frequency_penalty: 0,
          logprobs: true, top_logprobs: logprobs,
        })
        const choice = reply.choices?.[0]
        return { text: String(choice?.message?.content || ""), logprobs: choice?.logprobs?.content || null }
      }
      const reply = await engine.chat.completions.create({ messages, temperature, max_tokens: maxTokens, stream: false, ...extra })
      return String(reply.choices?.[0]?.message?.content || "")
    },

    abort() {
      try { controller?.abort() } catch { /* nothing in flight */ }
      try { engine?.interruptGenerate() } catch { /* nothing in flight */ }
    },

    /** The files the loaded model was checked against, as { name, sha256 }; empty when none is loaded. */
    checkedFiles() {
      return engine ? checked.map(file => ({ name: file.name, sha256: file.sha256 })) : []
    },

    async unload() {
      const current = engine
      engine = null
      checked = []
      if (current) await current.unload()
    },
  }
}
