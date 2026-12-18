// The Systema brain frame. It runs a small language model for a parent page on another origin and
// hands back text. That is all it does.
//
// It holds no credential and has no field through which one could be handed to it (contract.js).
// It answers only its direct parent, and only when the parent's origin is in the list the server
// baked into this page. It keeps no cookie and writes nothing to web storage or to a
// database; the only thing it stores is the model's own files, in this origin's Cache Storage.
// Its network requests go to this origin and, when the server selected a remote weight source, to
// that source's hosts (the Content-Security-Policy enforces the same list).
//
// One more thing it can do: talk to a model server on the same device (engine-local.js), at a
// loopback address the person typed. It remembers that address and the model's name for next
// time in THIS origin's own storage, never the Window's, and never the server key.

import { CHANNEL, MOCK_MODELS, filesSha256, isAllowedOrigin, summarizeModels, tokenLogprobs, validateMessage } from "/contract.js"

const statusLine = document.getElementById("status")
const say = text => { if (statusLine) statusLine.textContent = "Systema brain frame: " + text }

const config = (() => {
  try {
    const parsed = JSON.parse(document.querySelector('meta[name="systema-brain-config"]').content)
    return {
      parentOrigins: Array.isArray(parsed.parentOrigins) ? parsed.parentOrigins.filter(item => typeof item === "string") : [],
      dev: parsed.dev === true,
      weightsSource: typeof parsed.weightsSource === "string" ? parsed.weightsSource : "local",
    }
  } catch {
    return { parentOrigins: [], dev: false, weightsSource: "local" }
  }
})()

const ENGINES = {
  webllm: () => import("/engine-webllm.js"),
  local: () => import("/engine-local.js"),
  mock: () => config.dev ? import("/engine-mock.js") : Promise.reject(new Error("the mock engine exists only in development")),
}

let models = null
async function manifest() {
  if (models) return models
  const response = await fetch("/models.json", { credentials: "omit", cache: "no-cache" })
  if (!response.ok) throw new Error("this origin's model manifest could not be read")
  const body = await response.json()
  models = [...body.models, ...(config.dev ? MOCK_MODELS : [])]
  return models
}

async function capabilities() {
  let webgpu = false, shaderF16 = false, adapterInfo = null, storageEstimate = null
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter()
      if (adapter) {
        webgpu = true
        shaderF16 = adapter.features.has("shader-f16")
        const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : null)
        if (info) {
          adapterInfo = {}
          for (const key of ["vendor", "architecture", "device", "description"]) adapterInfo[key] = String(info[key] || "").slice(0, 120)
        }
      }
    } catch { /* reported as no WebGPU */ }
  }
  try {
    const estimate = await navigator.storage.estimate()
    storageEstimate = {
      quota: Number.isFinite(estimate.quota) ? estimate.quota : null,
      usage: Number.isFinite(estimate.usage) ? estimate.usage : null,
    }
  } catch { /* unknown */ }
  const list = await manifest()
  const summary = summarizeModels(list)
  for (let i = 0; i < list.length; i++) summary[i].cachedBytes = await cachedBytes(list[i])
  return { type: "capabilities", webgpu, shaderF16, adapterInfo, storageEstimate, models: summary, local: remembered() }
}

// The last local server this device connected to: its address and model name, nothing else.
const REMEMBER = "systemaBrain.localServer"
function remembered() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(REMEMBER) || "null")
    if (saved && typeof saved.endpoint === "string" && typeof saved.model === "string") {
      return { endpoint: saved.endpoint.slice(0, 300), model: saved.model.slice(0, 200) }
    }
  } catch { /* no storage here, or nothing saved */ }
  return { endpoint: "", model: "" }
}
function remember(endpoint, model) {
  try { window.localStorage.setItem(REMEMBER, JSON.stringify({ endpoint, model })) } catch { /* not remembered */ }
}

async function connect(message, reply) {
  if (state.loading) return reply({ type: "error", code: "busy", message: "a model is already loading", connect: true })
  if (state.generating) return reply({ type: "error", code: "busy", message: "a reply is being written", connect: true })
  state.loading = true
  try {
    await unload()
    const { createEngine } = await ENGINES.local()
    const engine = createEngine({ id: "local" }, { endpoint: message.endpoint, model: message.model, apiKey: message.apiKey })
    say("connecting to the server on this device")
    const result = await engine.connect()
    if (result.needsChoice) {
      say("the server lists several models")
      return reply({ type: "models", endpoint: message.endpoint, models: result.models })
    }
    state.engine = engine
    state.modelId = "local"
    remember(message.endpoint, result.model)
    say("connected to the server on this device")
    reply({ type: "connected", endpoint: message.endpoint, model: result.model, models: result.models, contextWindow: result.contextWindow })
  } catch (error) {
    state.engine = null
    state.modelId = null
    say("could not connect to the server on this device")
    reply({ type: "error", connect: true, ...errorOf(error, "local-failed") })
  } finally {
    state.loading = false
  }
}

// How much of a model is already in this origin's Cache Storage, by presence only (the digests
// are checked when the model is loaded). It lets the parent say "already on this device".
async function cachedBytes(model) {
  if (!model.weights || !globalThis.caches) return 0
  try {
    const source = model.weights.sources[config.weightsSource] || model.weights.sources[model.weights.default_source]
    const base = new URL(source.base, location.origin).href
    const wanted = model.weights.files.filter(file => file.cache).map(file => ({ ...file, url: new URL(file.name, base).href }))
    wanted.push({ cache: "webllm/wasm", bytes: model.model_lib.bytes, url: new URL(model.model_lib.path, location.origin).href })
    let total = 0
    for (const file of wanted) {
      if (await (await caches.open(file.cache)).match(file.url)) total += file.bytes
    }
    return total
  } catch {
    return 0
  }
}

const state = { modelId: null, engine: null, filesSha256: null, loading: false, generating: null, stopped: new Set() }

// What the parent is told when a model is ready. `filesSha256` is one value for the bytes the
// engine checked on this load (contract.js); a model whose files this frame does not check has none.
const readyMessage = modelId => ({ type: "ready", modelId, ...(state.filesSha256 ? { filesSha256: state.filesSha256 } : {}) })

const errorOf = (error, fallback) => ({
  code: typeof error?.code === "string" ? error.code : fallback,
  message: String(error?.message || error || "failed").slice(0, 400),
})

async function unload() {
  const engine = state.engine
  state.engine = null
  state.modelId = null
  state.filesSha256 = null
  if (engine) { try { await engine.unload() } catch { /* already gone */ } }
}

async function load(modelId, reply) {
  if (state.loading) return reply({ type: "error", code: "busy", message: "a model is already loading", modelId })
  if (state.generating) return reply({ type: "error", code: "busy", message: "a reply is being written", modelId })
  if (state.engine && state.modelId === modelId) return reply(readyMessage(modelId))
  state.loading = true
  try {
    await unload()
    const model = (await manifest()).find(item => item.id === modelId)
    const loader = ENGINES[model.engine]
    if (!loader) throw Object.assign(new Error("this frame has no engine for that model"), { code: "no-engine" })
    const source = model.weights ? (model.weights.sources[config.weightsSource] || model.weights.sources[model.weights.default_source]) : null
    const { createEngine } = await loader()
    const engine = createEngine(model, { origin: location.origin, weightsBase: source ? source.base : null })
    state.engine = engine
    state.modelId = modelId
    let last = 0
    await engine.load(progress => {
      const now = performance.now()
      const finished = progress.total > 0 && progress.loaded >= progress.total
      if (!finished && now - last < 150) return
      last = now
      say(String(progress.text || progress.phase))
      reply({
        type: "progress", modelId,
        phase: String(progress.phase),
        loaded: Number(progress.loaded) || 0,
        total: Number(progress.total) || 0,
        text: String(progress.text || "").slice(0, 200),
      })
    })
    if (state.engine !== engine) throw Object.assign(new Error("the load was cancelled"), { code: "aborted" })
    // The model is usable either way; without the value its moves are recorded by name alone.
    try { state.filesSha256 = engine.checkedFiles ? await filesSha256(engine.checkedFiles()) : null } catch { state.filesSha256 = null }
    if (state.engine !== engine) throw Object.assign(new Error("the load was cancelled"), { code: "aborted" })
    say("ready (" + modelId + ")")
    reply(readyMessage(modelId))
  } catch (error) {
    state.engine = null
    state.modelId = null
    state.filesSha256 = null
    say("could not load the model")
    reply({ type: "error", modelId, ...errorOf(error, "load-failed") })
  } finally {
    state.loading = false
  }
}

async function generate(message, reply) {
  const { id } = message
  if (!state.engine || state.loading) return reply({ type: "error", id, code: "not-loaded", message: "no model is loaded" })
  if (state.generating) return reply({ type: "error", id, code: "busy", message: "one reply at a time" })
  state.generating = id
  try {
    // `logprobs` reaches an engine only when the parent asked for it. An engine that reports them
    // answers { text, logprobs }; one that cannot answers its text alone, as it always did, and the
    // parent is told so: a reply is never handed back without the numbers it was asked with.
    const wanted = message.logprobs
    const answer = await state.engine.generate({
      messages: message.messages, temperature: message.temperature, maxTokens: message.maxTokens, ...(wanted ? { logprobs: wanted } : {}),
    })
    if (state.stopped.has(id)) reply({ type: "aborted", id })
    else if (!wanted) reply({ type: "result", id, text: String(answer) })
    else {
      const tokens = answer && typeof answer === "object" ? tokenLogprobs(answer.logprobs, wanted) : null
      if (tokens) reply({ type: "result", id, text: String(answer.text), logprobs: tokens })
      else reply({ type: "error", id, code: "no-logprobs", message: "this model did not report how sure it was of its reply" })
    }
  } catch (error) {
    if (state.stopped.has(id) || error?.code === "aborted") reply({ type: "aborted", id })
    else reply({ type: "error", id, ...errorOf(error, "generate-failed") })
  } finally {
    state.stopped.delete(id)
    state.generating = null
  }
}

if (window.parent === window) {
  say("this page works only inside the Systema window.")
} else {
  say(config.parentOrigins.length ? "waiting for the window." : "no parent origin is configured.")
  window.addEventListener("message", event => {
    // Only the direct parent, and only from an origin the server listed. Anything else gets no
    // answer at all, so an unlisted page cannot even learn that this frame is listening.
    if (event.source !== window.parent) return
    if (!isAllowedOrigin(event.origin, config.parentOrigins)) return
    const origin = event.origin
    const reply = body => { try { window.parent.postMessage({ systemaBrain: CHANNEL, ...body }, origin) } catch { /* parent went away */ } }
    ;(async () => {
      let known
      try { known = (await manifest()).map(model => model.id) } catch (error) {
        return reply({ type: "error", ...errorOf(error, "manifest-failed") })
      }
      const checked = validateMessage(event.data, known)
      if (!checked.ok) return reply({ type: "error", code: checked.code, message: checked.message })
      const message = checked.message
      if (message.type === "hello") return reply(await capabilities())
      if (message.type === "load") return load(message.modelId, reply)
      if (message.type === "connect") return connect(message, reply)
      if (message.type === "generate") return generate(message, reply)
      if (message.type === "abort") {
        if (state.generating === message.id) {
          state.stopped.add(message.id)
          try { state.engine?.abort() } catch { /* nothing in flight */ }
        }
        return
      }
      if (message.type === "unload") {
        if (state.loading) { try { state.engine?.abort() } catch { /* nothing in flight */ } }
        await unload()
        say("idle.")
        return reply({ type: "unloaded" })
      }
    })().catch(error => reply({ type: "error", ...errorOf(error, "frame-failed") }))
  })
}
