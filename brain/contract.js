// The whole message contract of the brain frame, as pure functions with no DOM access, so the
// same code runs in the frame and under node --test.
//
// Parent -> frame (every message is a plain object carrying exactly these fields, nothing else):
//   { systemaBrain: 1, type: "hello" }
//   { systemaBrain: 1, type: "load", modelId }
//   { systemaBrain: 1, type: "generate", id, messages: [{ role, content }], temperature, maxTokens, logprobs? }
//   { systemaBrain: 1, type: "abort", id }
//   { systemaBrain: 1, type: "unload" }
//   { systemaBrain: 1, type: "connect", endpoint, model, apiKey }
//
// `connect` points the frame at a model server on the SAME device. The endpoint must be a plain
// http loopback address (parseLocalEndpoint below); model and apiKey are strings and may be empty.
// The apiKey is the key of the person's own local server, typed by them. The frame sends it only
// to that loopback address and keeps it in memory only.
//
// `logprobs` on `generate` is optional: a whole number from 1 to 5. With it the frame also reports,
// for each token of the reply, the model's own log-probability of that token and of that many of
// the most probable tokens at its place. It is how a parent reads how sure a vote is: the split
// between ADVANCE and STRIKE at the vote's token. It is given only for a greedy reply (temperature 0),
// where every token is the most probable one and the numbers are the model's own, with no sampling
// temperature or penalty in them. A sampled reply's vote is one draw; nothing is reported for it.
//
// Frame -> parent:
//   { systemaBrain: 1, type: "capabilities", webgpu, shaderF16, adapterInfo, storageEstimate, models }
//   { systemaBrain: 1, type: "progress", modelId, phase, loaded, total, text }
//   { systemaBrain: 1, type: "ready", modelId, filesSha256? }
//   { systemaBrain: 1, type: "models", endpoint, models }             (several listed: choose one)
//   { systemaBrain: 1, type: "connected", endpoint, model, models, contextWindow }
//   { systemaBrain: 1, type: "result", id, text, logprobs? }
//   { systemaBrain: 1, type: "aborted", id }
//   { systemaBrain: 1, type: "unloaded" }
//   { systemaBrain: 1, type: "error", code, message, id?, modelId? }
//
// `logprobs` on `result` is there exactly when the request asked for it: one item per token written,
// [{ token, logprob, top: [{ token, logprob }] }] (tokenLogprobs below). An engine that cannot report
// them answers the request with the error `no-logprobs`, never with a reply that lacks them.
//
// `filesSha256` on `ready` names the loaded model's bytes in one value: the SHA-256 of the list of
// files the engine checked against this origin's manifest before the runtime could read them
// (filesListing below). The parent passes it to the Window, which puts it in the stamp of a move
// that model writes. A model whose files this frame does not check (a server on the device, the
// mock engine) has none.
//
// Nothing here names, accepts or returns a credential. A field the contract does not list is a
// reason to refuse the whole message, so a caller cannot smuggle one in under another name.

export const CHANNEL = 1
export const LIMITS = Object.freeze({
  idLength: 64,
  modelIdLength: 96,
  messages: 8,
  contentChars: 48000,
  totalChars: 64000,
  maxTokens: 1024,
  topLogprobs: 5,
  tokenChars: 256,
  endpointLength: 300,
  modelNameLength: 200,
  apiKeyLength: 512,
})

const ID = /^[A-Za-z0-9._:-]+$/
const ROLES = new Set(["system", "user", "assistant"])
const FIELDS = Object.freeze({
  hello: ["systemaBrain", "type"],
  load: ["systemaBrain", "type", "modelId"],
  generate: ["systemaBrain", "type", "id", "messages", "temperature", "maxTokens"],
  abort: ["systemaBrain", "type", "id"],
  unload: ["systemaBrain", "type"],
  connect: ["systemaBrain", "type", "endpoint", "model", "apiKey"],
})
// A field a message may carry or leave out. Left out, the message means what it always meant.
const OPTIONAL = Object.freeze({ generate: ["logprobs"] })

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function exactKeys(value, allowed, optional = []) {
  const keys = Object.keys(value)
  const extra = keys.filter(key => !allowed.includes(key))
  if (keys.length - extra.length !== allowed.length) return false
  return extra.every(key => optional.includes(key))
}

const refuse = (code, message) => ({ ok: false, code, message })

/** True when `origin` is exactly one of the parent origins the server baked into the frame. */
export function isAllowedOrigin(origin, allowed) {
  return typeof origin === "string" && origin !== "null" && Array.isArray(allowed) && allowed.includes(origin)
}

/** Parse a comma-separated origin list; every item must be an exact http(s) origin. */
export function parseOrigins(value) {
  const out = []
  for (const raw of String(value || "").split(",")) {
    const item = raw.trim()
    if (!item) continue
    let url
    try { url = new URL(item) } catch { throw new Error(`BRAIN_PARENT_ORIGINS: "${item}" is not a URL`) }
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== item || !/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])$/i.test(url.hostname)) {
      throw new Error(`BRAIN_PARENT_ORIGINS: "${item}" must be an exact origin: scheme, host and optional port, nothing after`)
    }
    if (!out.includes(item)) out.push(item)
  }
  return out
}

/**
 * Validate one parent -> frame message. Returns { ok: true, message } with a fresh copy holding
 * only contract fields, or { ok: false, code, message }.
 */
export function validateMessage(data, modelIds = []) {
  if (!isPlainObject(data)) return refuse("bad-message", "a message is a plain object")
  if (data.systemaBrain !== CHANNEL) return refuse("bad-message", "not a Systema brain message")
  const type = data.type
  if (typeof type !== "string" || !Object.hasOwn(FIELDS, type)) return refuse("bad-type", "unknown message type")
  if (!exactKeys(data, FIELDS[type], OPTIONAL[type])) return refuse("bad-fields", `a ${type} message carries exactly: ${FIELDS[type].join(", ")}`)

  if (type === "hello" || type === "unload") return { ok: true, message: { systemaBrain: CHANNEL, type } }

  if (type === "connect") {
    const { endpoint, model, apiKey } = data
    if (typeof endpoint !== "string" || endpoint.length > LIMITS.endpointLength) return refuse("bad-endpoint", "endpoint is a short address")
    const parsed = parseLocalEndpoint(endpoint)
    if (!parsed.ok) return refuse(parsed.code, parsed.message)
    // Printable characters only: no line breaks or control characters can reach a request header or body.
    if (typeof model !== "string" || model.length > LIMITS.modelNameLength || /[\u0000-\u001f\u007f]/.test(model)) {
      return refuse("bad-model-name", "model is a model name, or empty")
    }
    if (typeof apiKey !== "string" || apiKey.length > LIMITS.apiKeyLength || /[^\u0021-\u007e]/.test(apiKey)) {
      return refuse("bad-api-key", "apiKey is the local server's key, or empty")
    }
    return { ok: true, message: { systemaBrain: CHANNEL, type, endpoint, model, apiKey } }
  }

  if (type === "load") {
    const { modelId } = data
    if (typeof modelId !== "string" || !modelId || modelId.length > LIMITS.modelIdLength || !ID.test(modelId)) {
      return refuse("bad-model", "modelId is not a model identifier")
    }
    if (!modelIds.includes(modelId)) return refuse("unknown-model", "that model is not in this origin's manifest")
    return { ok: true, message: { systemaBrain: CHANNEL, type, modelId } }
  }

  const { id } = data
  if (typeof id !== "string" || !id || id.length > LIMITS.idLength || !ID.test(id)) {
    return refuse("bad-id", "id is 1 to 64 characters of A-Z a-z 0-9 . _ : -")
  }
  if (type === "abort") return { ok: true, message: { systemaBrain: CHANNEL, type, id } }

  // generate
  const { messages, temperature, maxTokens } = data
  if (!Array.isArray(messages) || !messages.length || messages.length > LIMITS.messages) {
    return refuse("bad-messages", `messages is an array of 1 to ${LIMITS.messages} items`)
  }
  let total = 0
  const copy = []
  for (const item of messages) {
    if (!isPlainObject(item) || !exactKeys(item, ["role", "content"])) {
      return refuse("bad-messages", "each message carries exactly: role, content")
    }
    if (!ROLES.has(item.role)) return refuse("bad-messages", "role is system, user or assistant")
    if (typeof item.content !== "string" || !item.content || item.content.length > LIMITS.contentChars) {
      return refuse("bad-messages", "content is a non-empty string within the size limit")
    }
    total += item.content.length
    copy.push({ role: item.role, content: item.content })
  }
  if (total > LIMITS.totalChars) return refuse("bad-messages", "the prompt is larger than this frame accepts")
  if (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    return refuse("bad-temperature", "temperature is a number from 0 to 2")
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > LIMITS.maxTokens) {
    return refuse("bad-max-tokens", `maxTokens is an integer from 1 to ${LIMITS.maxTokens}`)
  }
  if (!Object.hasOwn(data, "logprobs")) return { ok: true, message: { systemaBrain: CHANNEL, type, id, messages: copy, temperature, maxTokens } }
  const { logprobs } = data
  if (!Number.isInteger(logprobs) || logprobs < 1 || logprobs > LIMITS.topLogprobs) {
    return refuse("bad-logprobs", `logprobs is a whole number from 1 to ${LIMITS.topLogprobs}`)
  }
  if (temperature !== 0) return refuse("bad-logprobs", "logprobs are reported for a greedy reply only: temperature 0")
  return { ok: true, message: { systemaBrain: CHANNEL, type, id, messages: copy, temperature, maxTokens, logprobs } }
}

/**
 * One reply's tokens as a `result` carries them: [{ token, logprob, top: [{ token, logprob }] }], one
 * item per token written, `top` holding at most `alternatives` of the most probable tokens at that
 * place, the most probable first. `content` is what an engine reports (the chat-completion shape:
 * { token, logprob, top_logprobs: [{ token, logprob }] }); only these fields are copied, so nothing
 * else an engine attaches crosses to the parent. A token of probability zero has no logarithm and is
 * left out of `top`. Returns null when the report cannot be written exactly: no value is better than
 * a confidence nobody should trust.
 */
export function tokenLogprobs(content, alternatives) {
  if (!Array.isArray(content) || !content.length || content.length > LIMITS.maxTokens) return null
  if (!Number.isInteger(alternatives) || alternatives < 1 || alternatives > LIMITS.topLogprobs) return null
  const word = value => typeof value === "string" && value.length <= LIMITS.tokenChars
  const out = []
  for (const item of content) {
    if (!isPlainObject(item) || !word(item.token) || typeof item.logprob !== "number" || !Number.isFinite(item.logprob)) return null
    if (!Array.isArray(item.top_logprobs)) return null
    const top = []
    for (const other of item.top_logprobs.slice(0, alternatives)) {
      if (!isPlainObject(other) || !word(other.token) || typeof other.logprob !== "number" || Number.isNaN(other.logprob)) return null
      if (Number.isFinite(other.logprob)) top.push({ token: other.token, logprob: other.logprob })
    }
    if (!top.length) return null
    out.push({ token: item.token, logprob: item.logprob, top })
  }
  return out
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"])

/**
 * Read the address of a model server on this device. Only plain-http loopback is accepted:
 * http://127.0.0.1[:port] or http://localhost[:port], with any path. A bare origin, or a path
 * ending in /v1, gets the usual /v1/chat/completions appended. Returns
 * { ok: true, origin, chatUrl, modelsUrl, propsUrl } or { ok: false, code, message }.
 */
export function parseLocalEndpoint(value) {
  const no = (code, message) => ({ ok: false, code, message })
  const raw = String(value == null ? "" : value).trim()
  if (!raw || raw.length > LIMITS.endpointLength || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return no("bad-endpoint", "that is not an address")
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return no("bad-endpoint", "the address starts with http://")
  let url
  try { url = new URL(raw) } catch { return no("bad-endpoint", "that is not an address") }
  if (url.username || url.password || /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(raw)) return no("bad-endpoint", "the address must not carry a user name or password")
  if (url.hostname === "[::1]") return no("not-loopback", "this page cannot be allowed to reach [::1]; type 127.0.0.1 instead")
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    return no("not-loopback", "only a server on this device works: the address must start with http://127.0.0.1 or http://localhost. A secure page cannot reach a plain http address on another machine")
  }
  if (url.protocol !== "http:") return no("not-http", "a server on this device is reached with http://, not " + url.protocol + "//")
  if (url.search || url.hash) return no("bad-endpoint", "the address must not carry a query or a fragment")
  let path = url.pathname.replace(/\/+$/, "")
  if (/\/\.\.?(\/|$)|\/\//.test(url.pathname)) return no("bad-endpoint", "that is not an address")
  if (!/\/chat\/completions$/.test(path)) path += /\/v\d+$/.test(path) ? "/chat/completions" : "/v1/chat/completions"
  const chatUrl = url.origin + path
  return {
    ok: true,
    origin: url.origin,
    chatUrl,
    modelsUrl: chatUrl.replace(/\/chat\/completions$/, "/models"),
    propsUrl: url.origin + "/props",
  }
}

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/
const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * The files an engine checked, written as `sha256sum` lists them: one line per file,
 * `<sha256>  <name>\n`, in order of name. Anyone holding the files can write the same text with
 * `sha256sum <files> | LC_ALL=C sort -k2`. Returns null when the list cannot be written exactly
 * (no files, a name `sha256sum` would escape, a name twice, a digest that is not 64 lowercase
 * hex): no value is better than one nobody could reproduce.
 */
export function filesListing(files) {
  if (!Array.isArray(files) || !files.length) return null
  const names = new Set()
  for (const file of files) {
    if (!isPlainObject(file) || typeof file.name !== "string" || !FILE_NAME.test(file.name) || names.has(file.name)) return null
    if (typeof file.sha256 !== "string" || !SHA256_HEX.test(file.sha256)) return null
    names.add(file.name)
  }
  return [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(file => `${file.sha256}  ${file.name}\n`)
    .join("")
}

/** The SHA-256 of filesListing, as 64 hex characters, or null when there is no listing. */
export async function filesSha256(files) {
  const listing = filesListing(files)
  if (listing === null) return null
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(listing))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
}

/**
 * A manifest entry's `play` block: the bars a parent holds this model's replies to, measured on this
 * model's own scored replies. Each is a number from 0 to 1, or null when the entry gives none, and a
 * parent shows nothing it has no bar for.
 *   judgeLinkAdvance  an ADVANCE on a pending link is shown when the vote's P(ADVANCE) is at least this
 *   judgeLinkStrike   a STRIKE on a pending link is shown when the vote's P(ADVANCE) is at most this
 *   selfCheck         a link the model drew is shown when its own reading of it, as a judge, gives
 *                     P(ADVANCE) at least this
 *   ownWords          a draft is refused when it shares this many consecutive words with the notes it
 *                     was written from (a whole number; 0 turns the check off)
 *   quoting           what happens to such a draft: "refuse" (the default, and what anything but
 *                     "credit" means) sets it aside; "credit" lets it through when the person has
 *                     named where the notes are from. In either position a parent files a source
 *                     the person named with the entry.
 */
export function playOf(play) {
  if (!isPlainObject(play)) return null
  const bar = value => (typeof value === "number" && value >= 0 && value <= 1 ? value : null)
  return {
    judgeLinkAdvance: bar(play.judge_link_advance),
    judgeLinkStrike: bar(play.judge_link_strike),
    selfCheck: bar(play.self_check),
    ownWords: Number.isInteger(play.own_words) && play.own_words >= 0 && play.own_words <= 1000 ? play.own_words : null,
    quoting: play.quoting === "credit" ? "credit" : "refuse",
  }
}

/** The public summary of a manifest entry: what a parent may know before it asks for a download. */
export function summarizeModels(models) {
  return models.map(model => {
    const play = playOf(model.play)
    return {
      id: model.id,
      label: model.label,
      protocol: model.protocol,
      engine: model.engine,
      contextWindow: model.context_window,
      sizeBytes: model.size_bytes,
      requiredFeatures: [...(model.required_features || [])],
      ...(play ? { play } : {}),
    }
  })
}

export const MOCK_MODELS = Object.freeze([
  { id: "mock-v4", label: "Mock engine (v4 shapes)", protocol: "v4", engine: "mock", context_window: 2048, size_bytes: 0, required_features: [] },
  { id: "mock-v6", label: "Mock engine (v6 shapes)", protocol: "v6", engine: "mock", context_window: 8192, size_bytes: 0, required_features: [] },
])
