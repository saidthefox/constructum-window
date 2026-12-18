// A model server on the SAME device, behind the frame's engine interface.
//
// It speaks the OpenAI chat-completions shape that small local servers share (llama.cpp's server,
// and the phone apps built on it): POST <base>/v1/chat/completions with { model, messages,
// temperature, max_tokens, stream: false }. Whether the model can call tools does not matter: it
// is only ever asked for text.
//
// The address is a plain-http loopback address and nothing else (contract.js parseLocalEndpoint;
// the Content-Security-Policy allows the same and no more). An optional key is the person's own
// local server's key: it lives in this closure, is sent only to that loopback address, and is
// never stored, logged or echoed back to the parent.

import { parseLocalEndpoint } from "/contract.js"

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra })

const PROBE_MS = 8000
const CHECK_MS = 90000
const GENERATE_MS = 240000
const CONTEXT_DEFAULT = 4096

function contextOf(value) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 512 ? Math.min(Math.floor(n), 131072) : 0
}

/** The text of a chat completion, or null when the body is not one. */
export function completionText(body) {
  const choice = body && Array.isArray(body.choices) ? body.choices[0] : null
  const message = choice && typeof choice === "object" ? choice.message : null
  if (!message || typeof message !== "object") return null
  const content = message.content
  if (typeof content === "string") return withoutThinking(content)
  if (Array.isArray(content)) return withoutThinking(content.map(part => (part && typeof part.text === "string" ? part.text : "")).join(""))
  if (content == null) return ""
  return null
}

/**
 * The answer without the model's private reasoning. Some servers leave a `<think>...</think>`
 * block (or only its closing tag) at the start of the content; the game reads only what follows.
 */
export function withoutThinking(text) {
  const close = text.indexOf("</think>")
  if (close === -1) return text
  const head = text.slice(0, close)
  if (head.trimStart().startsWith("<think>") || !/[{}]/.test(head)) return text.slice(close + "</think>".length).trimStart()
  return text
}

export function createEngine(model, context) {
  const endpoint = parseLocalEndpoint(context.endpoint)
  if (!endpoint.ok) throw fail(endpoint.code, endpoint.message)
  const apiKey = typeof context.apiKey === "string" ? context.apiKey : ""
  let modelName = typeof context.model === "string" ? context.model.trim() : ""
  let controller = null

  // Nothing but the URL and, when the person typed one, their local server's key.
  const request = (url, init, ms, signal) => {
    const timer = new AbortController()
    const timeout = setTimeout(() => timer.abort(), ms)
    const signals = signal ? [timer.signal, signal] : [timer.signal]
    const merged = new AbortController()
    for (const one of signals) one.addEventListener("abort", () => merged.abort(), { once: true })
    return fetch(url, {
      ...init,
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error",
      signal: merged.signal,
      headers: { ...(init.headers || {}), ...(apiKey ? { authorization: "Bearer " + apiKey } : {}) },
    }).catch(error => {
      if (signal && signal.aborted) throw fail("aborted", "stopped")
      if (timer.signal.aborted) throw fail("local-timeout", "the server on this device did not answer in time")
      throw error
    }).finally(() => clearTimeout(timeout))
  }

  // A failed fetch says nothing about why: a closed port, a server that does not allow
  // cross-origin requests and a browser that allows no local reach all look the same from here
  // (and this document's embedder policy rules out a no-cors probe to tell them apart). So the
  // person is told all the likely causes at once.
  const unreachable = () => fail("local-unreachable", "the browser could not reach a server at that address")

  async function listModels() {
    let response
    try { response = await request(endpoint.modelsUrl, { method: "GET", headers: { accept: "application/json" } }, PROBE_MS) }
    catch (error) {
      if (error.code === "local-timeout") throw error
      throw unreachable()
    }
    if (response.status === 401 || response.status === 403) throw fail("local-auth", "the server on this device asks for a key")
    if (!response.ok) return { ids: [], contexts: {} }        // a server without a model list is fine
    let body
    try { body = await response.json() } catch { return { ids: [], contexts: {} } }
    const rows = Array.isArray(body && body.data) ? body.data : Array.isArray(body && body.models) ? body.models : []
    const ids = [], contexts = {}
    for (const row of rows) {
      const id = typeof row === "string" ? row : row && typeof row === "object" ? (row.id || row.name || row.model) : ""
      if (typeof id !== "string" || !id || id.length > 200 || /[\u0000-\u001f\u007f]/.test(id) || ids.includes(id)) continue
      ids.push(id)
      if (row && typeof row === "object") {
        contexts[id] = contextOf(row.context_length) || contextOf(row.max_context_length) || contextOf(row.context_window) ||
          contextOf(row.n_ctx) || contextOf(row.meta && row.meta.n_ctx)
      }
      if (ids.length >= 50) break
    }
    return { ids, contexts }
  }

  // llama.cpp's server reports the context it is actually running with at /props.
  async function runningContext() {
    try {
      const response = await request(endpoint.propsUrl, { method: "GET", headers: { accept: "application/json" } }, PROBE_MS)
      if (!response.ok) return 0
      const body = await response.json()
      return contextOf(body && body.default_generation_settings && body.default_generation_settings.n_ctx) || contextOf(body && body.n_ctx)
    } catch { return 0 }
  }

  // A phone-ladder model (its name says "systema-v7-") was trained and measured with thinking off,
  // as the in-browser build runs it: the server is asked for the same (llama.cpp's server reads
  // chat_template_kwargs; a server that ignores it leaves a think block, which is cut from the text
  // and leaves the vote's probability unreadable, so no vote is shown).
  const ladder = () => /systema-v7-/i.test(modelName)

  async function chat({ messages, temperature, maxTokens, logprobs }, ms, signal) {
    let response
    try {
      response = await request(endpoint.chatUrl, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          model: modelName || "default", messages, temperature, max_tokens: maxTokens, stream: false,
          ...(ladder() ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          // the model's own probability of each token written, and of the most probable others at its place
          ...(logprobs ? { logprobs: true, top_logprobs: logprobs } : {}),
        }),
      }, ms, signal)
    } catch (error) {
      if (error.code) throw error
      throw unreachable()
    }
    if (response.status === 401 || response.status === 403) throw fail("local-auth", "the server on this device asks for a key")
    let body = null
    try { body = await response.json() } catch { body = null }
    if (!response.ok) {
      const said = body && body.error ? String(body.error.message || body.error).slice(0, 160) : ""
      if (response.status === 404 && !/model/i.test(said)) throw fail("local-not-chat", "the server has no chat endpoint at that address")
      if ((response.status === 400 || response.status === 404 || response.status === 422) && /model/i.test(said)) throw fail("local-model", "the server did not accept that model name")
      throw fail("local-http", "the server on this device answered with an error", { status: response.status })
    }
    const text = completionText(body)
    if (text === null) throw fail("local-not-chat", "the server answered, but not with a chat completion")
    if (!logprobs) return text
    // { text, logprobs } as the in-browser engine answers; the frame checks the list's shape and
    // answers no-logprobs when the server sent none
    const choice = body.choices[0]
    return { text, logprobs: choice && choice.logprobs && Array.isArray(choice.logprobs.content) ? choice.logprobs.content : null }
  }

  return {
    name: "local",

    /** List the server's models; when a choice is still needed, return it instead of connecting. */
    async connect() {
      const listed = await listModels()
      if (!modelName && listed.ids.length > 1) return { needsChoice: true, models: listed.ids }
      if (!modelName && listed.ids.length === 1) modelName = listed.ids[0]
      controller = new AbortController()
      // One tiny generation: proof that this address really writes chat replies.
      await chat({ messages: [{ role: "user", content: "Reply with the single word: ok" }], temperature: 0, maxTokens: 8 }, CHECK_MS, controller.signal)
      const contextWindow = (await runningContext()) || (listed.contexts && listed.contexts[modelName]) || CONTEXT_DEFAULT
      return { needsChoice: false, model: modelName, models: listed.ids, contextWindow, origin: endpoint.origin }
    },

    async load() { /* connect() is this engine's load */ },

    async generate(input) {
      controller = new AbortController()
      return chat(input, GENERATE_MS, controller.signal)
    },

    abort() { try { controller?.abort() } catch { /* nothing in flight */ } },

    async unload() { try { controller?.abort() } catch { /* nothing in flight */ } },
  }
}
