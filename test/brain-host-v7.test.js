// The on-device panel with a model of the phone ladder (protocol "v7").
//
// test/brain-v7.test.js holds the cards themselves to the Python that trained and scored the
// models. This file holds the play around them: which replies a person is shown, what is sent
// when they approve, and what the model is never asked or told. The model is a stand-in that
// answers each card as a test scripts it; the page, the cards, the contract and the model list are
// the real ones.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"
import { CHANNEL, summarizeModels, validateMessage } from "../brain/contract.js"

const root = new URL("../", import.meta.url)
const cards = readFileSync(new URL("public/brain-v7.js", root), "utf8")
const host = readFileSync(new URL("public/brain-host.js", root), "utf8")
const html = readFileSync(new URL("public/index.html", root), "utf8")
const manifest = JSON.parse(readFileSync(new URL("brain/models.json", root), "utf8"))

const WINDOW_ORIGIN = "https://window.example"
const BRAIN_ORIGIN = "https://brain.example"
const SENTINEL = "SENTINEL-agent-access-key-7f3a9c"
const V6 = "systema-v6-qwen3-0.6b", Q06 = "systema-v7-qwen3-0.6b-e", Q17 = "systema-v7-qwen3-1.7b-e", Q40 = "systema-v7-qwen3-4b"
const FILES = "ab".repeat(32)

// The models as the model page lists them: the real manifest through the real contract, then four
// made-up v7 models that differ from the ladder only in what their list entry says of them. The
// ladder is listed at quoting "credit"; the made-up "v7-quote-refused" holds the switch's other position.
const made = (id, play, contextWindow = 2048) => ({ id, label: id, protocol: "v7", engine: "webllm", contextWindow, sizeBytes: 1, requiredFeatures: [], ...(play ? { play } : {}) })
const MODELS = [
  ...summarizeModels(manifest.models),
  made("v7-no-bars", null),
  made("v7-small-window", { judgeLinkAdvance: 0.9, judgeLinkStrike: null, selfCheck: 0.7, ownWords: 8, quoting: "refuse" }, 700),
  made("v7-own-words-off", { judgeLinkAdvance: 0.9, judgeLinkStrike: null, selfCheck: 0.7, ownWords: 0, quoting: "refuse" }),
  made("v7-quote-refused", { judgeLinkAdvance: 0.9, judgeLinkStrike: null, selfCheck: 0.7, ownWords: 8, quoting: "refuse" }),
].map(model => ({ ...model, cachedBytes: 0 }))

// Every message, answer and fetch of the stand-ins below, counted: how a test tells that the page
// has stopped working and is waiting for the person.
let activity = 0

/* A stand-in page: just enough DOM for the two scripts, and a stand-in model page that checks every
   message it is posted against the REAL contract before answering. `reply(message, n)` is the
   model: it returns the text of a reply, or { text, logprobs } when it can say how sure it was. */
function makeWorld({ reply = () => "{}", withCards = true, files = {}, localModel = "" } = {}) {
  const listeners = new Set()
  const posted = []          // every message the page posted to the model page, with its target origin
  const generated = []       // every prompt that crossed
  const problems = []        // a card the stand-in model had no script for
  let frameWindow = null

  const deliver = data => { activity++; for (const listener of [...listeners]) listener({ data, origin: BRAIN_ORIGIN, source: frameWindow }) }
  const answer = data => setTimeout(() => deliver({ systemaBrain: CHANNEL, ...data }), 0)

  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(), children: [], attributes: {}, listeners: {}, hidden: false, className: "", textContent: "", parentNode: null, value: "",
      setAttribute(name, value) { this.attributes[name] = String(value) },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) },
      append(...items) { for (const item of items) this.appendChild(item) },
      appendChild(child) {
        child.parentNode = this
        this.children.push(child)
        if (child.tagName === "IFRAME") setTimeout(() => (child.listeners.load || []).forEach(fn => fn()), 0)
        return child
      },
      insertBefore(child, before) { child.parentNode = this; const at = this.children.indexOf(before); this.children.splice(at < 0 ? 0 : at, 0, child); return child },
      removeChild(child) { this.children = this.children.filter(item => item !== child); child.parentNode = null },
      remove() { this.parentNode?.removeChild(this) },
      get firstChild() { return this.children[0] || null },
      get lastChild() { return this.children[this.children.length - 1] || null },
      click() { (this.listeners.click || []).forEach(fn => fn()) },
    }
    if (tag === "iframe") {
      frameWindow = {
        postMessage(message, targetOrigin) {
          activity++
          posted.push({ message: structuredClone(message), targetOrigin })
          if (targetOrigin !== BRAIN_ORIGIN) return
          const checked = validateMessage(structuredClone(message), MODELS.map(model => model.id))
          if (!checked.ok) return answer({ type: "error", code: checked.code, message: checked.message })
          const m = checked.message
          if (m.type === "hello") return answer({ type: "capabilities", webgpu: true, shaderF16: true, adapterInfo: null, storageEstimate: { quota: 1e11, usage: 0 }, models: MODELS })
          if (m.type === "load") return answer({ type: "ready", modelId: m.modelId, ...(Object.hasOwn(files, m.modelId) ? { filesSha256: files[m.modelId] } : {}) })
          if (m.type === "unload") return answer({ type: "unloaded" })
          // a model server on the device, as the real page reports one it reached
          if (m.type === "connect") return answer({ type: "connected", endpoint: m.endpoint, model: localModel, models: [localModel], contextWindow: 4096 })
          if (m.type !== "generate") return
          generated.push(m)
          let said
          try { said = reply(m, generated.length) } catch (error) {
            problems.push(String(error.message))
            return answer({ type: "error", id: m.id, code: "test-script", message: String(error.message) })
          }
          // a model page that misbehaves: the test hands over its whole answer
          if (said && typeof said === "object" && said.raw) return answer({ ...said.raw, id: m.id })
          const text = typeof said === "string" ? said : said.text
          if (!m.logprobs) return answer({ type: "result", id: m.id, text })
          // the real page's rule (brain/frame.js): asked how sure, a reply that cannot say is an error
          if (typeof said === "string" || !said.logprobs) return answer({ type: "error", id: m.id, code: "no-logprobs", message: "this model did not report how sure it was of its reply" })
          return answer({ type: "result", id: m.id, text, logprobs: said.logprobs })
        },
      }
      node.contentWindow = frameWindow
    }
    return node
  }

  const body = makeNode("body")
  const window = {
    location: { origin: WINDOW_ORIGIN },
    addEventListener(type, fn) { if (type === "message") listeners.add(fn) },
    removeEventListener(type, fn) { listeners.delete(fn) },
    get localStorage() { throw new Error("the page read localStorage") },
    get sessionStorage() { throw new Error("the page read sessionStorage") },
  }
  const document = { body, createElement: makeNode, get cookie() { throw new Error("the page read document.cookie") } }
  const context = vm.createContext({ window, document, URL, setTimeout, clearTimeout, crypto: globalThis.crypto, console })
  // as index.html loads them: the cards, then the panel
  if (withCards) vm.runInContext(cards, context, { filename: "brain-v7.js" })
  vm.runInContext(host, context, { filename: "brain-host.js" })
  return { SystemaBrain: window.SystemaBrain, V7: window.SystemaV7, posted, generated, problems, body, makeNode }
}

const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data })
const toolOf = call => (call.path === "/mcp" && call.body?.method === "tools/call" ? call.body.params.name : "")

function makeGame({ pending = {}, graph = { nodes: [], edges: [] }, names = null, orient = null } = {}) {
  const calls = { authed: [], public: [] }
  const you = orient || { you: { label: "phone-agent", reputationAvailable: 5 } }
  // `pending` as a function is a queue in pages: it is given what the page asked for (limit, offset)
  const queueFor = asked => (typeof pending === "function" ? pending(asked) : pending)
  const authedFetch = async (path, init = {}) => {
    // The caller's function is the only place the access key exists.
    const sent = { path, method: init.method || "GET", headers: { ...init.headers, authorization: "Bearer " + SENTINEL }, body: init.body ? JSON.parse(init.body) : null }
    activity++
    calls.authed.push(sent)
    const route = path.split("?")[0]
    if (route === "/api/orient") return json(200, you)
    if (route === "/api/pending") return json(200, queueFor({}))
    if (route === "/mcp") {
      const tool = sent.body.method === "tools/call" ? sent.body.params.name : sent.body.method
      const payload = tool === "orient" ? you : tool === "judge_queue" ? queueFor(sent.body.params.arguments || {}) : { ok: true }
      return json(200, { jsonrpc: "2.0", id: sent.body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } })
    }
    return json(200, { ok: true })
  }
  const publicFetch = async path => {
    activity++
    calls.public.push(path)
    if (path === "/api/names") return names ? json(200, { names }) : json(404, { error: "not found" })
    if (path === "/api/graph") return json(200, graph)
    if (path.startsWith("/api/pending")) return json(200, pending)
    return json(404, { error: "not found" })
  }
  return { calls, authedFetch, publicFetch }
}

async function ready(world, game, modelId, extra = {}) {
  const events = []
  const brain = world.SystemaBrain.create({
    brainOrigin: BRAIN_ORIGIN, authedFetch: game.authedFetch, publicFetch: game.publicFetch,
    onEvent: event => events.push(event), random: () => 0.5, pauseMs: 0, ...extra,
  })
  await brain.load(modelId)
  return { brain, events }
}

// What the page hands back is made inside its own script context; assert's strict comparison wants
// values of this one. A structured clone keeps every field, including one that is undefined.
const here = value => structuredClone(value)

function assertNothingLeaked(world) {
  assert.deepEqual(world.problems, [], "the stand-in model was shown a card it had no script for")
  assert(world.posted.length > 0)
  for (const { message, targetOrigin } of world.posted) {
    assert.equal(targetOrigin, BRAIN_ORIGIN, "a message was posted to another origin")
    assert(!JSON.stringify(message).includes(SENTINEL), "the access key crossed to the model origin")
    assert(!/authorization|bearer|cookie|session/i.test(Object.keys(message).join(",")), "a credential-shaped field crossed")
    assert.equal(validateMessage(message, MODELS.map(model => model.id)).ok, true, `off-contract message: ${JSON.stringify(message).slice(0, 120)}`)
  }
}

// ----------------------------- the stand-in model -----------------------------

/* What the model page reports for the opening of a greedy judge reply whose two votes stand at
   P(ADVANCE) = p: the tokens written, each with the most probable tokens at its place. */
function voteTokens(p, { other = true, vote } = {}) {
  const advance = p >= 0.5, own = advance ? p : 1 - p
  const word = vote || (advance ? "ADV" : "ST")
  const sure = token => ({ token, logprob: -0.001, top: [{ token, logprob: -0.001 }, { token: " ", logprob: -8 }] })
  const place = { token: word, logprob: Math.log(own), top: [{ token: word, logprob: Math.log(own) }] }
  if (other && own < 1) place.top.push({ token: advance ? "ST" : "ADV", logprob: Math.log(1 - own) })
  return [sure('{"'), sure("move"), sure('":"'), sure("judge"), sure('","'), sure("vote"), sure('":"'), place, sure(advance ? "ANCE" : "RIKE")]
}
const opening = (p, options) => ({ text: '{"move":"judge","vote":"' + (p >= 0.5 ? "ADVANCE" : "STRIKE"), logprobs: voteTokens(p, options) })
const HOLDS = "The type fits, the direction is right and the note states the test with its result."
const FAILS = "[3 test] the note names the two entries and never states the test its type asks"
/* A judge of links: `p` is its P(ADVANCE) for a card (a number, or a function of the card). The
   short reading reports the vote's probability; the long one gives the vote with its reason. */
const judgeAt = p => (card, m) => {
  const at = typeof p === "function" ? p(card) : p
  return m.logprobs ? opening(at) : JSON.stringify({ move: "judge", vote: at >= 0.5 ? "ADVANCE" : "STRIKE", reasoning: at >= 0.5 ? HOLDS : FAILS })
}
const KINDS = [
  ["look", "Name up to 6 other human-made kinds"], ["link", "Two entries on the map."],
  ["judge", "Judge this pending EDGE."], ["entry", "File one NEW entry for this name"],
]
/* A stand-in ladder model. It tells the cards apart by their first words and answers each kind
   as the test scripts it. A card it has no script for is a failure of the test. */
function ladderModel(script) {
  return m => {
    assert.equal(m.messages.length, 2)
    const card = m.messages[1].content
    const kind = (KINDS.find(([, start]) => card.startsWith(start)) || [""])[0]
    if (!kind || !script[kind]) throw new Error("no script for this card: " + card.slice(0, 80))
    return script[kind](card, m)
  }
}
const kindOf = m => (KINDS.find(([, start]) => m.messages[1].content.startsWith(start)) || [""])[0]

// ----------------------------- a small map -----------------------------

const DEFINITION = {
  "navigation-instrument": "A tool made to find a position or a course at sea, on land or in the air.",
  octant: "A reflecting instrument with a forty-five degree arc, made to measure the height of a star above the horizon.",
  "nautical-almanac": "A yearly book of tables that gives the places of the sun, the moon and the stars for each day.",
  mirror: "A polished surface made to reflect an image.",
  sextant: "A hand-held instrument with a sixty degree arc that measures the angle between two visible objects.",
  chronometer: "A clock made to keep the time of a home port aboard a ship.",
}
const node = (id, name, status = "ACCEPTED") => ({ id, name, status, definition: DEFINITION[name] })
// in the order the game gives them: oldest first. The octant is linked already; the chronometer is still pending.
const GRAPH = {
  nodes: [node("c-nav", "navigation-instrument"), node("c-oct", "octant"), node("c-alm", "nautical-almanac"), node("c-mir", "mirror"), node("c-sex", "sextant"), node("c-chr", "chronometer", "PENDING")],
  edges: [{ from: "c-oct", to: "c-nav", type: "INSTANCE_OF", status: "ACCEPTED" }],
}
const LINK = {
  id: "cedge0000000000000000001", from: "sextant", to: "navigation-instrument", edgeType: "INSTANCE_OF",
  note: "A sextant is a specific kind of navigation instrument: it is made to find a position at sea.",
  youAuthored: false, youVoted: false, votes: { judges: 1 }, createdAt: "2026-12-01",
}
const ENTRY = {
  id: "centry000000000000000001", name: "abacus", scope: "People made it to count faster than fingers allow.", referent: "THING",
  definition: { body: "A frame of rods and beads moved by hand to add and subtract. e.g.: the suanpan; the soroban | not: a slide rule [formal: abacus calculatorius | substrate: matter | horizon: centuries | explicit: yes]" },
  youAuthored: false, youVoted: false, votes: { judges: 2 }, createdAt: "2026-12-01",
}
const UNSURE = "No pending link drew a vote this model is sure enough of."
const NONE_WAITING = "No link is waiting for judgment."
const ALL_OWN = "This agent has already filed or voted on every pending link."
const NONE_OPEN = "No pending link is open to this agent's vote right now."
const UNREADABLE = "No pending link is one this model can read."

// ----------------------------- the page -----------------------------

test("the cards are a script of their own, loaded before the panel; without them a ladder model cannot be loaded", async () => {
  const cardsAt = html.indexOf('<script src="/brain-v7.js?v=1"></script>')
  const panelAt = html.indexOf('<script src="/brain-host.js?v=')
  assert(cardsAt > 0 && panelAt > cardsAt, "index.html loads /brain-v7.js before /brain-host.js")
  assert.match(cards, /^[\x00-\x7f]*$/, "plain ASCII, like the panel")
  assert.doesNotMatch(cards, /localStorage|sessionStorage|document\.|fetch\(|XMLHttpRequest|innerHTML|\beval\(|new Function/, "the cards read no page, no store and no network")

  const world = makeWorld({ withCards: false })
  const game = makeGame()
  const brain = world.SystemaBrain.create({ brainOrigin: BRAIN_ORIGIN, authedFetch: game.authedFetch, publicFetch: game.publicFetch })
  await assert.rejects(brain.load(Q06), error => error.code === "bad-protocol")
  assert.equal(world.posted.some(item => item.message.type === "load"), false, "nothing is downloaded for a model the page cannot talk to")
  // the model the page offers first is still the v6 one, and it loads either way
  assert.equal(MODELS[0].id, V6)
  assert.equal((await brain.capabilities()).models[0].id, V6)
  assert.equal((await brain.load(V6)).protocol, "v6")
})

test("the v6 model plays as it did: its own cards, no question of how sure it was, and the panel's v6 controls", async () => {
  const world = makeWorld({ reply: () => '{"move":"judge","vote":"ADVANCE","reasoning":"A counting frame is a made thing with a stated purpose."}' })
  const game = makeGame({ pending: { entries: [ENTRY], edges: [LINK] }, graph: GRAPH })
  const { brain } = await ready(world, game, V6)
  assert.deepEqual(here(brain.abilities()), { judge: true, entry: true, edge: "named", unattended: false })
  const caps = await brain.capabilities()
  assert.equal(caps.models.find(m => m.id === V6).play, null, "the v6 entry lists no bars")
  const proposal = await brain.proposeTurn()
  assert.equal(proposal.kind, "judge")
  assert.match(proposal.summary, /^Judge entry "abacus": ADVANCE, staking 1\./, "a v6 model still votes on a new entry")
  assert.equal(proposal.detail.sure, undefined)
  assert.equal(world.generated.length, 1)
  assert.equal("logprobs" in world.generated[0], false)
  assert.equal(kindOf(world.generated[0]), "", "the card is the v6 one, not one of the ladder's")
  assert.equal(world.generated[0].temperature, 0.2)
  await assert.rejects(async () => brain.decide(proposal, { vote: "STRIKE", items: [3] }), error => error.code === "not-submittable")
  assertNothingLeaked(world)
})

// ----------------------------- judge: a pending link -----------------------------

test("a vote on a pending link is shown only when the model's own probability of it clears that model's bar", async () => {
  // each ladder model's bars as the real manifest lists them
  const bars = Object.fromEntries(MODELS.filter(m => m.play).map(m => [m.id, m.play]))
  assert.deepEqual([bars[Q06].judgeLinkAdvance, bars[Q06].judgeLinkStrike], [0.774, null])
  assert.deepEqual([bars[Q17].judgeLinkAdvance, bars[Q17].judgeLinkStrike], [0.914, 0.065])
  assert.deepEqual([bars[Q40].judgeLinkAdvance, bars[Q40].judgeLinkStrike], [0.98, 0.19])
  const cases = [
    // model, the model's P(ADVANCE), the vote shown (null: nothing is shown)
    [Q06, 0.999, "ADVANCE"], [Q06, 0.776, "ADVANCE"], [Q06, 0.772, null], [Q06, 0.6, null],
    [Q06, 0.2, null], [Q06, 0.001, null],                       // the smallest shows no STRIKE, however sure
    [Q17, 0.916, "ADVANCE"], [Q17, 0.912, null], [Q17, 0.063, "STRIKE"], [Q17, 0.067, null], [Q17, 0.4, null],
    [Q40, 0.982, "ADVANCE"], [Q40, 0.978, null], [Q40, 0.188, "STRIKE"], [Q40, 0.192, null],
    ["v7-no-bars", 0.999, null], ["v7-no-bars", 0.001, null],  // a model with no measured bar shows no vote at all
  ]
  for (const [id, p, vote] of cases) {
    const world = makeWorld({ reply: ladderModel({ judge: judgeAt(p) }) })
    const game = makeGame({ pending: { edges: [LINK] }, graph: GRAPH })
    const { brain } = await ready(world, game, id)
    const proposal = await brain.proposeTurn({ move: "judge" })
    const label = `${id} at ${p}`
    if (!vote) {
      // a model with no bar is not "unsure": it read nothing, and the page says so
      const why = id === "v7-no-bars" ? "This model has no measured bar for its votes on links, so none is shown." : UNSURE
      assert.deepEqual(here(proposal), { id: "", kind: "unavailable", summary: why, detail: { move: "judge" }, submittable: false }, label)
      // the vote's probability is read once; the reason is never asked for
      assert.equal(world.generated.length, id === "v7-no-bars" ? 0 : 1, label)
    } else {
      assert.equal(proposal.kind, "judge", label)
      assert.equal(proposal.submittable, true, label)
      assert.deepEqual(here(proposal.detail), {
        targetType: "EDGE", target: "edge sextant INSTANCE_OF navigation-instrument", vote, stake: 1,
        reasoning: vote === "ADVANCE" ? HOLDS : FAILS, sure: Math.round((vote === "ADVANCE" ? p : 1 - p) * 1000) / 1000,
      }, label)
      assert.equal(world.generated.length, 2, label)
    }
    assert.equal(game.calls.authed.filter(call => call.method === "POST").length, 0, "nothing is sent before approval")
    assertNothingLeaked(world)
  }
})

test("a ladder model on a server of its own plays the v7 cards, at its size's bars only when it is the measured build", async () => {
  const typed = { endpoint: "http://127.0.0.1:8080", model: "", apiKey: "" }
  const cases = [
    // the name the server reports, whether the page asks first what the model page lists, P(ADVANCE), the vote shown
    ["systema-v7-qwen3-1.7b-e-Q4_0.gguf", true, 0.916, "ADVANCE"], ["systema-v7-qwen3-1.7b-e-Q4_0.gguf", true, 0.912, null],
    ["systema-v7-qwen3-1.7b-e-Q4_0.gguf", true, 0.063, "STRIKE"],
    ["SYSTEMA-V7-QWEN3-4B-Q4_0.GGUF", true, 0.982, "ADVANCE"], ["SYSTEMA-V7-QWEN3-4B-Q4_0.GGUF", true, 0.978, null],
    ["/m/systema-v7-qwen3-0.6b-e-Q4_0.gguf", true, 0.776, "ADVANCE"],    // llama.cpp's server reports the path
    ["systema-v7-qwen3-0.6b-e-Q4_0", true, 0.001, null],                 // the GGUF's own name; the smallest shows no STRIKE
    // the same sizes in other builds: their weights are not the measured ones, so no bars and no vote
    ["systema-v7-qwen3-4b-F16.gguf", true, 0.999, null], ["systema-v7-qwen3-1.7b-e-Q8_0.gguf", true, 0.999, null],
    ["systema-v7-qwen3-1.7b-e-Q8_0.gguf", true, 0.001, null], ["systema-v7-qwen3-0.6b-e-Q4_K_M.gguf", true, 0.999, null],
    ["systema-v7-qwen3-8b-Q4_0.gguf", true, 0.999, null],                 // a size nobody measured: v7 cards, no vote
    ["systema-v7-qwen3-1.7b-e-Q4_0.gguf", false, 0.999, null],            // the model page's list unread: no bars
  ]
  for (const [name, asked, p, vote] of cases) {
    const world = makeWorld({ reply: ladderModel({ judge: judgeAt(p) }), localModel: name })
    const game = makeGame({ pending: { edges: [LINK] }, graph: GRAPH })
    const brain = world.SystemaBrain.create({ brainOrigin: BRAIN_ORIGIN, authedFetch: game.authedFetch, publicFetch: game.publicFetch, onEvent: () => {}, random: () => 0.5, pauseMs: 0 })
    if (asked) await brain.capabilities()
    const result = await brain.connectLocal(typed)
    const label = `${name} (${asked ? "list read" : "list unread"}) at ${p}`
    assert.equal(result.protocol, "v7", label)
    const proposal = await brain.proposeTurn({ move: "judge" })
    if (!vote) {
      assert.equal(proposal.kind, "unavailable", label)
      assert.equal(proposal.submittable, false, label)
    } else {
      assert.equal(proposal.kind, "judge", label)
      assert.equal(proposal.detail.vote, vote, label)
      // the short reading asked the server how sure the model was, as the in-browser path does
      assert.equal(world.generated[0].logprobs > 0, true, label)
      assert.equal(world.generated[0].temperature, 0, label)
    }
    assert.equal(game.calls.authed.filter(call => call.method === "POST").length, 0, "nothing is sent before approval")
    assertNothingLeaked(world)
  }
})

test("the link's card is the trained one, read twice: sixteen tokens for the vote's probability, then the reply with its reason", async () => {
  const world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.95) }), files: { [Q17]: FILES } })
  const game = makeGame({ pending: { edges: [LINK], entries: [ENTRY] }, graph: GRAPH })
  const { brain } = await ready(world, game, Q17, { transport: "mcp" })
  const proposal = await brain.proposeTurn({ move: "judge" })
  assert.equal(proposal.summary, "Judge edge sextant INSTANCE_OF navigation-instrument: ADVANCE, staking 1. Reason: " + HOLDS)

  const card = world.V7.judgeEdgeCard({ from: "sextant", to: "navigation-instrument", edgeType: "INSTANCE_OF", note: LINK.note, fromDefinition: DEFINITION.sextant, toDefinition: DEFINITION["navigation-instrument"] })
  assert(card.startsWith("Judge this pending EDGE.\nsextant -INSTANCE_OF-> navigation-instrument\n"))
  const [short, long] = world.generated
  for (const m of [short, long]) {
    assert.deepEqual(m.messages, [{ role: "system", content: world.V7.SYSTEM }, { role: "user", content: card }], "the system line and the card, and nothing added to either")
    assert.equal(m.temperature, 0)
  }
  assert.deepEqual([short.maxTokens, short.logprobs], [16, 5])
  assert.deepEqual([long.maxTokens, "logprobs" in long], [200, false])
  // the card carries no act id, no author, no votes so far and no law text beyond its one check line
  for (const hidden of [LINK.id, "phone-agent", "judges", "createdAt"]) assert(!card.includes(hidden), hidden)

  // approved: one judge call on the code's own target, stamped with the model that voted
  const result = await brain.submit(proposal)
  assert.equal(result.ok, true)
  const sent = game.calls.authed.filter(call => toolOf(call) === "judge")
  assert.equal(sent.length, 1)
  const { idempotencyKey, ...args } = sent[0].body.params.arguments
  assert.deepEqual(args, { targetType: "EDGE", targetId: LINK.id, vote: "ADVANCE", stake: 1, reasoning: HOLDS })
  assert.match(idempotencyKey, /^window-brain:[0-9a-f]{18}:1$/)
  assert.equal(sent[0].headers["x-window-device-runtime"], "browser")
  assert.equal(sent[0].headers["x-window-device-model"], Q17)
  assert.equal(sent[0].headers["x-window-device-files"], FILES)
  assert.equal(sent[0].headers["x-window-device-vote"], "model")
  await assert.rejects(brain.submit(proposal), error => error.code === "not-submittable", "one proposal, one submission")
  assertNothingLeaked(world)
})

test("a vote is shown only when the reason stands behind it: the same vote, in words, a STRIKE naming what failed", async () => {
  const cases = [
    ["the long reading votes the other way", 0.99, () => JSON.stringify({ move: "judge", vote: "STRIKE", reasoning: FAILS })],
    ["no reason", 0.99, () => JSON.stringify({ move: "judge", vote: "ADVANCE", reasoning: "" })],
    ["a reason that is the card's own placeholder", 0.99, () => JSON.stringify({ move: "judge", vote: "ADVANCE", reasoning: "..." })],
    ["a reply that is not a judgment", 0.99, () => JSON.stringify({ move: "pass", why: "unsure" })],
    ["a reply that is no JSON", 0.99, () => "ADVANCE, clearly"],
    ["a reply that repeats itself", 0.99, () => '{"move":"judge","vote":"ADVANCE","reasoning":"' + "holds ".repeat(60) + '"}'],
    ["a STRIKE that names no failed item", 0.01, () => JSON.stringify({ move: "judge", vote: "STRIKE", reasoning: "The note is too thin." })],
    ["a STRIKE that names an item by another list's word", 0.01, () => JSON.stringify({ move: "judge", vote: "STRIKE", reasoning: "[3 name] wrong" })],
    ["a STRIKE that names an item the list does not have", 0.01, () => JSON.stringify({ move: "judge", vote: "STRIKE", reasoning: "[6 trailer] wrong" })],
  ]
  for (const [label, p, long] of cases) {
    const world = makeWorld({ reply: ladderModel({ judge: (card, m) => (m.logprobs ? opening(p) : long()) }) })
    const game = makeGame({ pending: { edges: [LINK] }, graph: GRAPH })
    const { brain } = await ready(world, game, Q40)
    const proposal = await brain.proposeTurn({ move: "judge" })
    assert.equal(proposal.kind, "unavailable", label)
    assert.equal(proposal.summary, UNSURE, label)
    assert.equal(world.generated.length, 2, label)
    assertNothingLeaked(world)
  }
})

test("a probability nobody measured shows nothing: no numbers, numbers of a sampled reply, or a vote the page cannot read", async () => {
  const withTokens = change => () => { const said = opening(0.99); change(said.logprobs); return said }
  const quiet = [
    // the reply was not the most probable one at some place: a sample, not the model's reading
    ["an alternative more probable than the token written", withTokens(tokens => { tokens[2].top.push({ token: "x", logprob: -0.0001 }) })],
    ["an alternative more probable than the vote itself", withTokens(tokens => { tokens[7].top[1].logprob = -0.001 })],
    ["a vote token that is neither of the two", () => opening(0.99, { vote: "AD" })],
    ["words before the vote that are not the reply's opening", withTokens(tokens => { tokens[0].token = '{ "' })],
    ["a reply that never reaches the vote", () => ({ text: '{"move":"judge"', logprobs: voteTokens(0.99).slice(0, 4) })],
  ]
  for (const [label, short] of quiet) {
    const world = makeWorld({ reply: ladderModel({ judge: (card, m) => (m.logprobs ? short() : JSON.stringify({ move: "judge", vote: "ADVANCE", reasoning: HOLDS })) }) })
    const { brain } = await ready(world, makeGame({ pending: { edges: [LINK] }, graph: GRAPH }), Q06)
    const proposal = await brain.proposeTurn({ move: "judge" })
    assert.equal(proposal.kind, "unavailable", label)
    assert.equal(world.generated.length, 1, label + ": the reason is not asked for")
    assertNothingLeaked(world)
  }
  // the other vote too improbable to be listed: it is taken at the least listed probability, never at zero
  const bounded = makeWorld({ reply: ladderModel({ judge: (card, m) => (m.logprobs ? opening(0.9, { other: false }) : JSON.stringify({ move: "judge", vote: "ADVANCE", reasoning: HOLDS })) }) })
  const lone = await (await ready(bounded, makeGame({ pending: { edges: [LINK] }, graph: GRAPH }), Q06)).brain.proposeTurn({ move: "judge" })
  assert.equal(lone.kind, "unavailable", "ADVANCE at 0.9 against an unlisted STRIKE reads as one half, not as certainty")

  // a model page that cannot say how sure the model was: the turn fails with that reason, shows nothing, and sets nothing aside
  const loud = [
    ["the model page reports none", () => "ADVANCE"],
    ["a reply handed back without the numbers it was asked with", () => ({ raw: { type: "result", text: '{"move":"judge","vote":"ADV' } })],
    ["numbers that are not numbers", () => ({ raw: { type: "result", text: "x", logprobs: [{ token: "ADV", logprob: "-0.1", top: [{ token: "ADV", logprob: -0.1 }] }] } })],
    ["more alternatives than were asked for", () => ({ raw: { type: "result", text: "x", logprobs: [{ token: "ADV", logprob: -0.1, top: Array.from({ length: 6 }, () => ({ token: "ADV", logprob: -0.1 })) }] } })],
  ]
  for (const [label, short] of loud) {
    let answers = 0
    const world = makeWorld({ reply: ladderModel({ judge: (card, m) => (m.logprobs && answers++ === 0 ? short() : judgeAt(0.99)(card, m)) }) })
    const { brain } = await ready(world, makeGame({ pending: { edges: [LINK] }, graph: GRAPH }), Q06)
    await assert.rejects(brain.proposeTurn({ move: "judge" }), error => error.code === "no-logprobs", label)
    assert.equal(world.generated.length, 1, label)
    // the link was not read, so it is still there to read
    assert.equal((await brain.proposeTurn({ move: "judge" })).kind, "judge", label)
    assertNothingLeaked(world)
  }
})

test("the code picks the links to read: not the agent's own, not one without a card, four in a turn, each once in a visit", async () => {
  const link = (n, more = {}) => ({ ...LINK, id: "cedge000000000000000000" + n, ...more })
  const queue = [
    link(1, { youAuthored: true }), link(2, { youVoted: true }),
    link(3, { from: "astrolabe" }),                          // an end the map shows no definition for
    link(4, { edgeType: "COLLIDES_WITH" }),                  // a type the five tests do not cover
    link(5, { note: "   " }),                                // no note to read
    link(6, { eligibility: { available: false } }),
    link(7, { from: "chronometer" }),                        // a pending entry's definition is read from the map too
    link(8, { from: "octant" }), link(9, { from: "mirror" }), link("a", { from: "nautical-almanac" }), link("b", { from: "octant", to: "mirror" }),
  ]
  const world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.5) }) })
  const game = makeGame({ pending: { edges: queue }, graph: GRAPH })
  const { brain } = await ready(world, game, Q17)
  const heads = () => world.generated.map(m => m.messages[1].content.split("\n")[1])
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, UNSURE)
  assert.deepEqual(heads(), ["chronometer -INSTANCE_OF-> navigation-instrument", "octant -INSTANCE_OF-> navigation-instrument", "mirror -INSTANCE_OF-> navigation-instrument", "nautical-almanac -INSTANCE_OF-> navigation-instrument"])
  // the next turn reads what is left, and never the same link again
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, UNSURE)
  assert.deepEqual(heads().slice(4), ["octant -INSTANCE_OF-> mirror"])
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, UNSURE)
  assert.equal(world.generated.length, 5)
  assert(world.generated.every(m => m.logprobs === 5 && m.maxTokens === 16))
  // an agent with too little reputation to stake reads nothing
  const poor = makeWorld({ reply: ladderModel({ judge: judgeAt(0.99) }) })
  const { brain: broke } = await ready(poor, makeGame({ pending: { edges: [LINK] }, graph: GRAPH, orient: { you: { label: "phone-agent", reputationAvailable: 0 } } }), Q17)
  assert.equal((await broke.proposeTurn({ move: "judge" })).summary, "This agent holds too little reputation to judge.")
  assert.equal(poor.generated.length, 0)
  assertNothingLeaked(world)
})

test("a turn with no pending link to vote on says what stood in the way, not that the model was unsure", async () => {
  const link = (n, more = {}) => ({ ...LINK, id: "cedge000000000000000000" + n, ...more })
  const { youAuthored: _a, youVoted: _v, ...BARE } = LINK
  const bare = (n, more = {}) => ({ ...BARE, id: "cedge000000000000000000" + n, ...more })
  const sealed = { available: false, reason: "your sealed side is committed in this round; it is revealed for you when the reveal opens (Amendment 16, Part B)" }
  const revealing = { available: false, reason: "this market is revealing its sealed round; judge it when the round ends (Amendment 16, Part B)" }
  const cases = [
    ["no link is pending", { edges: [] }, NONE_WAITING],
    ["the agent's own filing, its own vote, its own sealed side", { edges: [link(1, { youAuthored: true }), link(2, { youVoted: true }), link(3, { youCommitted: true, eligibility: sealed })] }, ALL_OWN],
    ["the same, told from a queue that carries no flags", { edges: [bare(1, { author: "phone-agent" }), bare(2, { votes: { judges: 1, voters: [{ who: "phone-agent" }] } })] }, ALL_OWN],
    ["one of them is closed for another reason", { edges: [link(1, { youVoted: true }), link(2, { eligibility: revealing })] }, NONE_OPEN],
    ["more links wait than the queue gave", { edges: [link(1, { youVoted: true })], totals: { edges: 3 } }, NONE_OPEN],
    ["links wait and the queue gave none of them", { edges: [], totals: { edges: 2 } }, NONE_OPEN],
    ["open, with no card the model can read", { edges: [link(3, { from: "astrolabe" }), link(4, { edgeType: "COLLIDES_WITH" })] }, UNREADABLE],
  ]
  for (const [label, pending, why] of cases) {
    const world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.99) }) })
    const { brain } = await ready(world, makeGame({ pending, graph: GRAPH }), Q06)
    assert.deepEqual(here(await brain.proposeTurn({ move: "judge" })), { id: "", kind: "unavailable", summary: why, detail: { move: "judge" }, submittable: false }, label)
    assert.equal(world.generated.length, 0, label + ": the model was asked nothing")
    assertNothingLeaked(world)
  }
  // a turn nobody steered gives that reason first, then the link move's own
  const world = makeWorld({ reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const { brain } = await ready(world, makeGame({ pending: { edges: [link(1, { youVoted: true })] }, graph: GRAPH }), Q06)
  assert.equal((await brain.proposeTurn()).summary, ALL_OWN + " Nothing the model asked for is an entry this one could still be linked to.")
  assertNothingLeaked(world)
})

test("a ladder turn reads the whole queue: a link behind the first page is found, and 'every' is said only of all of them", async () => {
  const link = (n, more = {}) => ({ ...LINK, id: "cedge000000000000000000" + n, ...more })
  const paged = (pages, asked) => a => {
    const offset = a.offset || 0
    asked.push([a.limit, offset])
    return pages[offset]
  }
  const page = (edges, total, nextOffset) => ({ edges, entries: [], totals: { edges: total, entries: 0 }, page: { hasMore: nextOffset != null, nextOffset } })
  // the game's page holds every kind together, newest first: the one open link is on the third page
  let asked = []
  let world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.9) }) })
  let game = makeGame({ graph: GRAPH, pending: paged({
    0: page([link(1, { youVoted: true })], 3, 20),
    20: page([link(2, { youVoted: true }), link(1, { youVoted: true })], 3, 60),   // a link the first page already gave is not counted twice
    60: page([link(3, { from: "mirror" })], 3, null),
  }, asked) })
  let { brain } = await ready(world, game, Q06, { transport: "mcp" })
  let proposal = await brain.proposeTurn({ move: "judge" })
  assert.equal(proposal.kind, "judge")
  assert.equal(proposal.detail.target, "edge mirror INSTANCE_OF navigation-instrument")
  assert.deepEqual(asked, [[20, 0], [40, 20], [40, 60]])
  assertNothingLeaked(world)

  // the agent's hand is on all of them, over two pages: that is said, and reading stops when every link is in hand
  asked = []
  world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.9) }) })
  game = makeGame({ graph: GRAPH, pending: paged({
    0: page([link(1, { youVoted: true })], 2, 20),
    20: page([link(2, { youAuthored: true })], 2, 60),
    60: page([], 2, null),
  }, asked) });
  ({ brain } = await ready(world, game, Q06, { transport: "mcp" }))
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, ALL_OWN)
  assert.deepEqual(asked, [[20, 0], [40, 20]])
  // a link the person starts from a name reads no further page
  asked.length = 0
  await assert.rejects(brain.proposeTurn({ move: "edge", from: "astrolabe" }), error => error.code === "unknown-entry")
  assert.deepEqual(asked, [[20, 0]])

  // a queue that never ends is read four pages further and no more; nothing is then said of "every" link
  asked = []
  world = makeWorld({ reply: ladderModel({ judge: judgeAt(0.9) }) })
  game = makeGame({ graph: GRAPH, pending: a => { asked.push(a.offset || 0); return page([link(1, { youVoted: true })], 9, (a.offset || 0) + 40) } });
  ({ brain } = await ready(world, game, Q06, { transport: "mcp" }))
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, NONE_OPEN)
  assert.equal(asked.length, 5)
  assert.equal(world.generated.length, 0)
  assertNothingLeaked(world)
})

// ----------------------------- judge: a pending entry -----------------------------

test("a new entry is never voted on by the model: the person reads the filing against the seven checks and chooses", async () => {
  // a model that, asked for names to look up, gives none: the only card this test lets it see
  const world = makeWorld({ reply: ladderModel({ look: () => '{"move":"look","names":[]}' }), files: { [Q06]: FILES } })
  const own = { ...ENTRY, id: "centry-own", name: "own-entry", youAuthored: true }
  const petition = { ...ENTRY, id: "centry-petition", name: "petition", collision: { with: "abacus" } }
  const bare = { ...ENTRY, id: "centry-bare", name: "bare", definition: null }
  const second = { ...ENTRY, id: "centry000000000000000002", name: "slide-rule", votes: { judges: 1 } }
  const game = makeGame({ pending: { entries: [own, petition, bare, ENTRY, second], edges: [] }, graph: GRAPH })
  const { brain } = await ready(world, game, Q06, { transport: "mcp" })
  assert.deepEqual(here(brain.abilities()), { judge: true, entry: false, edge: "own", unattended: false, byHand: true })

  // asked for a judgment, the model reads links only: with none pending there is nothing to show
  assert.equal((await brain.proposeTurn({ move: "judge" })).summary, NONE_WAITING)
  // the person asks for an entry to judge themself
  const shown = await brain.proposeTurn({ move: "judge-entry" })
  assert.equal(shown.kind, "judge")
  assert.equal(shown.submittable, false, "it is not a move until the person has chosen")
  assert.equal(shown.summary, 'Your judgment on entry "abacus" is not chosen yet.')
  const { checks, guide, ...filing } = here(shown.detail)
  assert.deepEqual(filing, {
    targetType: "ENTRY", target: 'entry "abacus"', byHand: true, name: "abacus", referent: "THING", scope: ENTRY.scope, definition: ENTRY.definition.body,
    vote: "", items: [], reasoning: "", stake: 1,
  })
  // the seven checks in the law's own words, as the page holds them for every judge
  const law = world.SystemaBrain._internals.constants.LAW_18B_FILING.split("\n")
  assert.equal(checks.length, 7)
  checks.forEach((line, index) => { assert(line.startsWith(index + 1 + ". "), line); assert(law.includes(line), line) })
  // each check opens with the word a STRIKE names it by ("4. Not a duplicate ..." for the fourth)
  here(world.V7.CHECKS.ENTRY).forEach((word, index) => assert.match(checks[index], new RegExp("^" + (index + 1) + "\\. (?:Not a )?" + word + "\\b", "i")))
  assert.equal(guide.length, 2)
  for (const line of guide) assert(law.includes(line), line)
  assert.equal(world.generated.length, 0, "the model is asked nothing about a new entry")
  await assert.rejects(brain.submit(shown), error => error.code === "not-submittable")

  // turning an entry down names what failed; accepting it names nothing
  const refused = (choice, pattern) => assert.throws(() => brain.decide(shown, choice), error => error.code === "bad-input" && pattern.test(error.message))
  refused({ vote: "STRIKE" }, /^Tick each check this entry fails\./)
  refused({ vote: "STRIKE", items: [] }, /^Tick each check/)
  refused({ vote: "STRIKE", items: [8] }, /^Tick each check/)
  refused({ vote: "STRIKE", items: [3, 0] }, /^Tick each check/)
  refused({ vote: "ADVANCE", items: [3] }, /^You ticked a check as failed\./)
  for (const nothing of [undefined, null, {}, { vote: "MAYBE" }, { vote: "advance" }]) assert.equal(brain.decide(shown, nothing).submittable, false)

  const struck = brain.decide(shown, { vote: "STRIKE", items: [5, 3], words: "  The name is a maker's brand,\n and the carving covers a slide rule too. " })
  assert.equal(struck.submittable, true)
  assert.equal(struck.summary, 'Your judgment on entry "abacus": STRIKE, staking 1.')
  assert.equal(struck.detail.reasoning, "[3 name; 5 carving] The name is a maker's brand, and the carving covers a slide rule too.")
  assert.deepEqual(here(struck.detail.items), [3, 5])
  // a choice that cannot be sent leaves the entry undecided again, and the person may change their mind
  refused({ vote: "ADVANCE", items: [3] }, /^You ticked/)
  await assert.rejects(brain.submit(shown), error => error.code === "not-submittable")
  const accepted = brain.decide(shown, { vote: "ADVANCE", items: [], words: "" })
  assert.equal(accepted.detail.reasoning, "", "a reason is the person's to give or not")
  assert.deepEqual([accepted.detail.vote, here(accepted.detail.items), accepted.submittable], ["ADVANCE", [], true])
  const again = brain.decide(shown, { vote: "STRIKE", items: [7] })
  assert.equal(again.detail.reasoning, "[7 examples]")

  // approved: the person's vote, stamped as the person's
  assert.equal((await brain.submit(again)).ok, true)
  const sent = game.calls.authed.filter(call => toolOf(call) === "judge")
  assert.equal(sent.length, 1)
  const { idempotencyKey, ...args } = sent[0].body.params.arguments
  assert.deepEqual(args, { targetType: "ENTRY", targetId: ENTRY.id, vote: "STRIKE", stake: 1, reasoning: "[7 examples]" })
  assert.equal(sent[0].headers["x-window-device-vote"], "person")
  assert.equal(sent[0].headers["x-window-device-model"], Q06)
  assert.equal(sent[0].headers["x-window-device-files"], FILES)
  assert.throws(() => brain.decide(shown, { vote: "ADVANCE" }), error => error.code === "not-submittable", "a judgment that was sent is not chosen again")

  // an entry turned away unread is not shown again in this visit; then the queue is empty
  const next = await brain.proposeTurn({ move: "judge-entry" })
  assert.equal(next.detail.name, "abacus", "a judgment the game has not confirmed leaves the entry in the queue the game gives")
  brain.skip(next)
  assert.equal((await brain.proposeTurn({ move: "judge-entry" })).detail.name, "slide-rule")
  brain.skip(await brain.proposeTurn({ move: "judge-entry" }))
  assert.equal((await brain.proposeTurn({ move: "judge-entry" })).summary, "No new entry is waiting for your judgment.")
  assert.equal(world.generated.length, 0)
  // a turn nobody steered does not put an entry in front of the model either
  const steered = await brain.proposeTurn()
  assert.equal(steered.kind, "unavailable")
  assert(world.generated.every(m => kindOf(m) !== "entry" && !m.messages[1].content.includes("abacus")))

  const poor = makeWorld({ reply: ladderModel({}) })
  const { brain: broke } = await ready(poor, makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH, orient: { you: { label: "phone-agent", reputationAvailable: 0 } } }), Q06)
  assert.equal((await broke.proposeTurn({ move: "judge-entry" })).summary, "This agent holds too little reputation to judge.")
})

// ----------------------------- link -----------------------------

/* A model that asks for names and draws links as scripted. `sure` is its self-check: P(ADVANCE)
   for its own link, by the pair the card shows. */
function linker({ names, draw, sure }) {
  const pairOf = card => {
    const a = /^a: (\S+) = /m.exec(card)[1], b = /^b: (\S+) = /m.exec(card)[1]
    return [a, b]
  }
  return ladderModel({
    look: () => JSON.stringify({ move: "look", names }),
    link: card => JSON.stringify(draw(pairOf(card)) || { move: "pass", why: "none of the five tests holds between them" }),
    judge: (card, m) => {
      assert.equal(m.logprobs, 5, "a link the model drew is read for the vote's probability only")
      return opening(sure(card.split("\n")[1]))
    },
  })
}
const INSTANCE = { move: "edge", from: "sextant", to: "navigation-instrument", edgeType: "INSTANCE_OF", note: "A sextant is a specific kind of navigation instrument: it is made to find a position." }
const DERIVED = { move: "edge", from: "sextant", to: "octant", edgeType: "DERIVED_FROM", note: "The octant existed first and fed into the sextant, which widened its arc." }
const drawFor = pair => (pair.includes("navigation-instrument") ? INSTANCE : pair.includes("octant") ? DERIVED : null)

test("a link starts from one entry: the model asks for names, the code looks them up, the model reads each pair and then its own link", async () => {
  const world = makeWorld({ reply: linker({
    names: ["navigation instrument", "Octant", "quadrant", "sextant", "almanac", "mirror", "telescope"],
    draw: drawFor,
    sure: head => (head.includes("navigation-instrument") ? 0.93 : 0.81),
  }) })
  const game = makeGame({ pending: {}, graph: GRAPH })
  const { brain, events } = await ready(world, game, Q06)
  const proposal = await brain.proposeTurn()
  assert.equal(proposal.kind, "edge")
  assert.equal(proposal.submittable, true)
  assert.equal(proposal.summary, "Draw edge: sextant INSTANCE_OF navigation-instrument. Note: " + INSTANCE.note)
  assert.deepEqual(here(proposal.detail), { from: "sextant", to: "navigation-instrument", edgeType: "INSTANCE_OF", note: INSTANCE.note, sure: 0.93 }, "of the links that clear the bar, the one the model is surest of")

  // 1. the look-up card shows the model one entry and no other name on the map
  const look = world.generated[0]
  assert.equal(kindOf(look), "look")
  assert.equal(look.messages[0].content, world.V7.SYSTEM)
  assert.equal(look.messages[1].content, world.V7.lookCard({ name: "sextant", definition: DEFINITION.sextant }))
  assert.deepEqual([look.temperature, look.maxTokens, "logprobs" in look], [0, 80, false])
  for (const other of ["navigation-instrument", "octant", "nautical-almanac", "mirror", "chronometer"]) assert(!look.messages[1].content.includes(other), other)
  // the entry it starts from is the newest accepted one no link touches: an order to work through
  assert(events.some(event => event.type === "log" && event.text === "Looked up 6 names for sextant. Entries to read: 4."), "six names at most are looked up")

  // 2. the pairs the model reads are the entry and what its own names found: an exact name, or one that shares a word
  const pairs = world.generated.filter(m => kindOf(m) === "link").map(m => [/^a: (\S+) = /m.exec(m.messages[1].content)[1], /^b: (\S+) = /m.exec(m.messages[1].content)[1]])
  assert.equal(pairs.length, 4)
  for (const pair of pairs) assert(pair.includes("sextant"), pair.join(" "))
  assert.deepEqual(pairs.map(pair => pair.find(name => name !== "sextant")).sort(), ["mirror", "nautical-almanac", "navigation-instrument", "octant"])
  // which of the two is `a` is the cards' own fixed order, not the order found
  for (const pair of pairs) assert.deepEqual(pair, here(world.V7.pairOrder({ name: "sextant" }, { name: pair.find(name => name !== "sextant") })).map(entry => entry.name))
  for (const m of world.generated.filter(m => kindOf(m) === "link")) {
    const [a, b] = [/^a: (\S+) = /m.exec(m.messages[1].content)[1], /^b: (\S+) = /m.exec(m.messages[1].content)[1]]
    assert.equal(m.messages[1].content, world.V7.linkCard({ name: a, definition: DEFINITION[a] }, { name: b, definition: DEFINITION[b] }))
    assert.deepEqual([m.temperature, m.maxTokens, "logprobs" in m], [0, 240, false])
  }
  // a pending entry is not something a link can be drawn to, and nothing the model did not ask for is read
  assert(world.generated.every(m => !m.messages[1].content.includes("chronometer")))

  // 3. each link it drew is read again as a judge would read a pending link, for the vote's probability
  const checks = world.generated.filter(m => kindOf(m) === "judge")
  assert.equal(checks.length, 2, "a pair it passed on is not read again")
  assert.equal(checks[0].messages[1].content.includes("filer's note: "), true)
  const own = checks.find(m => m.messages[1].content.includes("navigation-instrument"))
  assert.equal(own.messages[1].content, world.V7.judgeEdgeCard({ from: "sextant", to: "navigation-instrument", edgeType: "INSTANCE_OF", note: INSTANCE.note, fromDefinition: DEFINITION.sextant, toDefinition: DEFINITION["navigation-instrument"] }))
  assert.deepEqual([own.temperature, own.maxTokens, own.logprobs], [0, 16, 5])
  assert.equal(world.generated.length, 1 + 4 + 2)

  // approved: one filing, by the map's ids, signed with the agent's name
  assert.equal(game.calls.authed.filter(call => call.method === "POST").length, 0)
  assert.equal((await brain.submit(proposal)).ok, true)
  const filed = game.calls.authed.filter(call => call.method === "POST")
  assert.equal(filed.length, 1)
  assert.equal(filed[0].path, "/api/edges")
  assert.deepEqual(filed[0].body, { fromEntryId: "c-sex", toEntryId: "c-nav", edgeType: "INSTANCE_OF", note: INSTANCE.note, provenance: { agentLabel: "phone-agent" } })

  // asked again from the same entry, the pair just linked is not read a second time
  world.generated.length = 0
  const second = await brain.proposeTurn({ move: "edge", from: "Sextant" })
  assert.equal(second.detail.to, "octant")
  assert.equal(second.detail.sure, 0.81)
  assert(world.generated.filter(m => kindOf(m) === "link").every(m => !m.messages[1].content.includes("navigation-instrument")))
  assertNothingLeaked(world)
})

test("a link is shown only above the model's self-check bar, and a pair the map already links is not read", async () => {
  const play = id => MODELS.find(m => m.id === id).play
  for (const id of [Q06, Q17, Q40]) assert.equal(play(id).selfCheck, 0.7, id)
  const cases = [[Q06, 0.71, true], [Q06, 0.69, false], [Q17, 0.71, true], [Q17, 0.69, false], [Q40, 0.71, true], [Q40, 0.69, false], [Q40, 0.2, false]]
  for (const [id, p, shown] of cases) {
    const world = makeWorld({ reply: linker({ names: ["navigation instrument"], draw: drawFor, sure: () => p }) })
    const { brain } = await ready(world, makeGame({ graph: GRAPH }), id)
    const proposal = await brain.proposeTurn({ move: "edge", from: "sextant" })
    assert.equal(proposal.kind, shown ? "edge" : "unavailable", `${id} at ${p}`)
    if (!shown) assert.equal(proposal.summary, "The model drew no link it was sure enough of.")
    else assert.equal(proposal.detail.sure, p)
    assertNothingLeaked(world)
  }
  // a model whose list entry gives no bar for its own links draws none: nothing is asked
  const bare = makeWorld({ reply: linker({ names: ["octant"], draw: drawFor, sure: () => 0.99 }) })
  const { brain: none } = await ready(bare, makeGame({ graph: GRAPH }), "v7-no-bars")
  assert.equal((await none.proposeTurn({ move: "edge", from: "sextant" })).summary, "This model has no measured bar for its own links, so none is shown.")
  assert.equal(bare.generated.length, 0)

  // the octant is linked to the navigation instrument already, in either direction: that pair is not read
  const world = makeWorld({ reply: linker({ names: ["navigation instrument", "sextant", "octant"], draw: () => DERIVED, sure: () => 0.9 }) })
  const { brain, events } = await ready(world, makeGame({ graph: GRAPH }), Q17)
  const proposal = await brain.proposeTurn({ move: "edge", from: "octant" })
  assert(events.some(event => event.type === "log" && event.text === "Looked up 3 names for octant. Entries to read: 1."))
  assert.deepEqual([proposal.detail.from, proposal.detail.to], ["sextant", "octant"])
  assert.equal(world.generated.filter(m => kindOf(m) === "link").length, 1)

  // what the model may get wrong, and what the person is told
  const reasons = [
    [{ names: [], draw: drawFor, sure: () => 0.9 }, "The model named nothing to look for."],
    [{ names: ["telescope", "star chart"], draw: drawFor, sure: () => 0.9 }, "Nothing the model asked for is an entry this one could still be linked to."],
    [{ names: ["sextant"], draw: drawFor, sure: () => 0.9 }, "Nothing the model asked for is an entry this one could still be linked to."],
    [{ names: ["mirror"], draw: () => null, sure: () => 0.9 }, "The model drew no link it was sure enough of."],
    // a link between other entries than the two on the card, a type that is not one of the five, a note that is the placeholder
    [{ names: ["mirror"], draw: () => ({ ...INSTANCE }), sure: () => 0.9 }, "The model drew no link it was sure enough of."],
    [{ names: ["mirror"], draw: () => ({ move: "edge", from: "sextant", to: "mirror", edgeType: "USES", note: "A sextant uses mirrors." }), sure: () => 0.9 }, "The model drew no link it was sure enough of."],
    [{ names: ["mirror"], draw: () => ({ move: "edge", from: "sextant", to: "mirror", edgeType: "CONTAINS", note: "..." }), sure: () => 0.9 }, "The model drew no link it was sure enough of."],
  ]
  for (const [script, reason] of reasons) {
    const quiet = makeWorld({ reply: linker(script) })
    const { brain: asked } = await ready(quiet, makeGame({ graph: GRAPH }), Q06)
    const answer = await asked.proposeTurn({ move: "edge", from: "sextant" })
    assert.deepEqual(here(answer), { id: "", kind: "unavailable", summary: reason, detail: { move: "edge" }, submittable: false }, reason)
    assert.equal(quiet.generated.filter(m => kindOf(m) === "judge").length, 0, "a reply that is not a link is not read again")
    assertNothingLeaked(quiet)
  }
  // the person's own typing: a name the map does not hold is theirs to correct
  const typed = makeWorld({ reply: linker({ names: ["octant"], draw: drawFor, sure: () => 0.9 }) })
  const { brain: typist } = await ready(typed, makeGame({ graph: GRAPH }), Q06)
  await assert.rejects(typist.proposeTurn({ move: "edge", from: "sextent" }), error => error.code === "unknown-entry" && error.message === '"sextent" is not an accepted entry. Type its name as the map shows it.')
  await assert.rejects(typist.proposeTurn({ move: "edge", from: "chronometer" }), error => error.code === "unknown-entry", "a pending entry is not yet one to link from")
  assert.equal(typed.generated.length, 0)
})

test("a turn nobody steered reads pending links first, then works through the entries no link touches, each once", async () => {
  const world = makeWorld({ reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const game = makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH })
  const { brain } = await ready(world, game, Q40)
  const anchors = () => world.generated.filter(m => kindOf(m) === "look").map(m => /^anchor: (\S+) = /m.exec(m.messages[1].content)[1])
  const nothing = "Nothing the model asked for is an entry this one could still be linked to."
  // no link is pending at all, and the turn says that, not that the model was unsure
  assert.equal((await brain.proposeTurn()).summary, NONE_WAITING + " " + nothing)
  assert.equal((await brain.proposeTurn()).summary, NONE_WAITING + " " + nothing)
  assert.equal((await brain.proposeTurn()).summary, NONE_WAITING + " " + nothing)
  assert.deepEqual(anchors(), ["sextant", "mirror", "nautical-almanac"], "newest first; the two a link already touches are left to the person")
  assert.equal((await brain.proposeTurn()).summary, NONE_WAITING + " Every accepted entry has a link already. Name one to start from.")
  assert.equal(anchors().length, 3)
  // it never plays unattended
  await assert.rejects(brain.autoPlay(3), error => error.code === "ask-first")
  assertNothingLeaked(world)
})

// ----------------------------- entry -----------------------------

const NOTES = "An astrolabe is an instrument used to make astronomical measurements, typically of the altitudes of celestial bodies, and in navigation for calculating latitude, before the development of the sextant. It was widely used in classical antiquity and through the Islamic Golden Age."
const EXAMPLES = "the Chaucer astrolabe;  a mariner's astrolabe of 1600 "
const DRAFT = {
  move: "entry", referent: "THING", scope: "People made it to measure how high a star stands, and from that to tell the hour and their latitude.",
  definition: "A flat brass disc with a turning sight rule, read against a ring of degrees on its rim; it persists through instrument makers, treatises on its use and museum collections.",
  not: ["a sextant"], formal: "astrolabium planisphaerium", substrate: "matter", horizon: "centuries", explicit: "yes",
}
const BODY = DRAFT.definition + " e.g.: the Chaucer astrolabe; a mariner's astrolabe of 1600 | not: a sextant [formal: astrolabium planisphaerium | substrate: matter | horizon: centuries | explicit: yes]"
const QUOTING = { ...DRAFT, definition: "An instrument used to make astronomical measurements, typically of the altitudes of celestial bodies, kept by instrument makers and museums." }
const given = (more = {}) => ({ move: "entry", entry: { name: "Astrolabe", examples: EXAMPLES, notes: NOTES, source: "", ...more } })

test("an entry is written from the person's name, examples and notes; the code holds the draft to the door", async () => {
  const world = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  const game = makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH, names: [{ name: "sextant", id: "c-sex" }, { name: "octant", id: "c-oct" }] })
  const { brain } = await ready(world, game, Q17)
  const proposal = await brain.proposeTurn(given({ source: " Wikipedia, Astrolabe " }))
  assert.equal(proposal.kind, "entry")
  assert.equal(proposal.submittable, true)
  assert.deepEqual(here(proposal.detail), { name: "astrolabe", referent: "THING", scope: DRAFT.scope, definition: BODY, notes: NOTES, source: "Wikipedia, Astrolabe" })
  assert.equal(proposal.summary, 'File entry "astrolabe" (THING). Scope: ' + DRAFT.scope + " Definition: " + BODY)

  // the card: the name, the notes and the examples as the person gave them, and the first draft greedy
  assert.equal(world.generated.length, 1)
  const [asked] = world.generated
  assert.deepEqual(asked.messages, [
    { role: "system", content: world.V7.SYSTEM },
    { role: "user", content: world.V7.entryCard("astrolabe", NOTES, ["the Chaucer astrolabe", "a mariner's astrolabe of 1600"]) },
  ])
  assert.deepEqual([asked.temperature, asked.maxTokens, "logprobs" in asked], [0, 420, false])
  assert(!asked.messages[1].content.includes("Wikipedia"), "where the notes are from is for the person and the card, not for the model")

  // approved: the entry as the game's door takes it. The examples in it are the person's, character for character
  assert.equal((await brain.submit(proposal)).ok, true)
  const filed = game.calls.authed.filter(call => call.method === "POST")
  assert.equal(filed.length, 1)
  assert.equal(filed[0].path, "/api/entries")
  // Where the notes are from goes with the filing whenever the person said, though this draft quotes
  // nothing: it is what the notes were, so it is a source consulted. On the direct door it rides
  // in the filing's provenance, beside the agent's name.
  assert.deepEqual(filed[0].body, { canonicalName: "astrolabe", referent: "THING", scopeJustification: DRAFT.scope, definitionBody: BODY, provenance: { agentLabel: "phone-agent", sourcesConsulted: ["Wikipedia, Astrolabe"] } })
  assertNothingLeaked(world)

  // the phone's door: the MCP file_entry tool takes it as `sources`, a list of the one line
  const mcp = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  const socket = makeGame({ graph: GRAPH })
  const { brain: phone } = await ready(mcp, socket, Q17, { transport: "mcp" })
  assert.equal((await phone.submit(await phone.proposeTurn(given({ source: "Wikipedia, Astrolabe" })))).ok, true)
  const call = socket.calls.authed.find(item => toolOf(item) === "file_entry")
  const { idempotencyKey, ...args } = call.body.params.arguments
  assert.deepEqual(args, { me: "phone-agent", name: "astrolabe", referent: "THING", scope: DRAFT.scope, definition: BODY, sources: ["Wikipedia, Astrolabe"] })
  assert.equal(call.headers["x-window-device-model"], Q17)
  assert.equal("x-window-device-vote" in call.headers, false)
  assert(!mcp.generated.some(m => JSON.stringify(m).includes("Wikipedia")), "the model is never shown where the notes are from")

  // no source named: nothing is sent for it, through either door. Not an empty list, not an empty line.
  for (const source of ["", "   ", " \n\t "]) {
    const quiet = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
    const direct = makeGame({ graph: GRAPH })
    const { brain: plain } = await ready(quiet, direct, Q06)
    const unsourced = await plain.proposeTurn(given({ source }))
    assert.equal(unsourced.detail.source, "")
    assert.equal((await plain.submit(unsourced)).ok, true)
    assert.deepEqual(direct.calls.authed.find(item => item.method === "POST").body.provenance, { agentLabel: "phone-agent" })
    const still = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
    const door = makeGame({ graph: GRAPH })
    const { brain: pocket } = await ready(still, door, Q06, { transport: "mcp" })
    assert.equal((await pocket.submit(await pocket.proposeTurn(given({ source })))).ok, true)
    const { idempotencyKey: _key, ...bare } = door.calls.authed.find(item => toolOf(item) === "file_entry").body.params.arguments
    assert.deepEqual(bare, { me: "phone-agent", name: "astrolabe", referent: "THING", scope: DRAFT.scope, definition: BODY })
  }
})

test("where the notes are from is one line the game's door takes: no more than 300, and never half a character", async () => {
  // what the page shows on the card is, character for character, what it sends
  const kept = async source => {
    const world = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
    const game = makeGame({ graph: GRAPH })
    const { brain } = await ready(world, game, Q17, { transport: "mcp" })
    const proposal = await brain.proposeTurn(given({ source }))
    assert.equal((await brain.submit(proposal)).ok, true)
    const { sources } = game.calls.authed.find(item => toolOf(item) === "file_entry").body.params.arguments
    assert.deepEqual(sources, [proposal.detail.source])
    assert(sources[0].length <= 300 && sources[0] === sources[0].trim() && sources[0].isWellFormed(), JSON.stringify(sources[0]))
    return sources[0]
  }
  const compass = String.fromCodePoint(0x1F9ED)
  assert.equal(compass.length, 2)
  // one line: every run of white space is one space
  assert.equal(await kept("  https://en.wikipedia.org/wiki/Astrolabe \n\t Wikipedia  (CC BY-SA 4.0) "), "https://en.wikipedia.org/wiki/Astrolabe Wikipedia (CC BY-SA 4.0)")
  // other scripts and marks are kept as typed
  assert.equal(await kept("«Astrolabe», Wikipédia · アストロラーベ " + compass), "«Astrolabe», Wikipédia · アストロラーベ " + compass)
  // exactly as long as the door takes is kept whole; one more is cut
  assert.equal(await kept("x".repeat(300)), "x".repeat(300))
  assert.equal(await kept("x".repeat(301)), "x".repeat(300))
  // a cut falls between characters: a character that would straddle the end is left out whole
  assert.equal(await kept("x".repeat(298) + compass + "tail"), "x".repeat(298) + compass)
  assert.equal(await kept("x".repeat(299) + compass + "tail"), "x".repeat(299))
  // a cut leaves no space at the end
  assert.equal(await kept("x".repeat(299) + " and more"), "x".repeat(299))
  // half a character is not text, wherever it is
  assert.equal(await kept("Wiki" + compass[0] + "pedia" + compass[1]), "Wikipedia")
})

test("what the person typed is checked before the model is asked anything", async () => {
  const world = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  const game = makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH, names: [{ name: "sextant", id: "c-sex" }] })
  const { brain } = await ready(world, game, Q06)
  const refused = async (more, pattern) => {
    await assert.rejects(brain.proposeTurn(given(more)), error => error.code === "bad-input" && pattern.test(error.message), JSON.stringify(more))
  }
  for (const name of ["", "   ", "astro_labe", "an astrolabe of brass and iron", "astrolabe!", "a".repeat(81)]) await refused({ name }, /^That name cannot be an entry's\./)
  await refused({ name: "Sextant" }, /^"sextant" is already in the taxonomy$/)
  await refused({ name: "abacus" }, /^"abacus" is already in the taxonomy$/)   // a pending entry holds its name too
  for (const examples of ["", "the Chaucer astrolabe", "one; two; three; four; five; six; seven", "one; one", "one | two; three", "one [1600]; two"]) await refused({ examples }, /^Give two to six real examples/)
  for (const notes of ["", "   \n "]) await refused({ notes }, /^Paste a few sentences about it first\./)
  await refused({ notes: "A river is a natural stream of fresh water that flows toward a sea, a lake or another river." }, /^These notes do not mention that name\./)
  for (const examples of ["...; ---", "the Chaucer astrolabe; ???"]) await refused({ examples }, /^Give two to six real examples/)
  assert.equal(world.generated.length, 0, "the model was asked nothing")
  // a card that would not leave the model room to answer is not sent
  const small = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  const { brain: cramped } = await ready(small, makeGame({ graph: GRAPH }), "v7-small-window")
  await assert.rejects(cramped.proposeTurn(given()), error => error.code === "bad-input" && /^That is more than this model can read at once\./.test(error.message))
  assert.equal(small.generated.length, 0)
  // with no entry given at all there is no name to check
  await assert.rejects(brain.proposeTurn({ move: "entry" }), error => error.code === "bad-input")
  // an agent whose name the page does not know cannot sign a filing
  const nameless = makeWorld({ reply: ladderModel({}) })
  const { brain: anonymous } = await ready(nameless, makeGame({ graph: GRAPH, orient: { you: {} } }), Q06)
  assert.equal((await anonymous.proposeTurn(given())).summary, "This agent's name is not known to this page, so it cannot sign a filing.")
})

test("a draft the door would refuse is asked for again, three times at most, and the person sees why", async () => {
  const drafts = [
    [{ ...DRAFT, substrate: "metal" }, "the trailer's substrate is not mind, behavior or matter"],
    [{ ...DRAFT, scope: "" }, "the entry has no scope"],
    [{ ...DRAFT, not: ["the Chaucer astrolabe"] }, "the examples or the near-misses are not written as the game reads them"],
    [{ ...DRAFT, definition: "<what it is>" }, "the definition is still the prompt's placeholder text, not an answer"],
    // the "..." of the card's own reply line, handed back where words belong
    [{ ...DRAFT, definition: "..." }, "the entry has no definition"],
    [{ ...DRAFT, scope: "..." }, "the entry has no scope"],
    [{ ...DRAFT, formal: "..." }, "the trailer's formal name is empty or too long"],
    [{ ...DRAFT, not: ["..."] }, "the examples or the near-misses are not written as the game reads them"],
    [{ ...DRAFT, referent: "..." }, "the referent is not THING, CONCEPT or WORD"],
    [{ ...DRAFT, horizon: "..." }, "the trailer's horizon is not one of the game's six"],
    [{ ...DRAFT, explicit: "..." }, "the trailer's explicit field is not yes or no"],
  ]
  let n = 0
  const world = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(n < 3 ? drafts[n++][0] : DRAFT) }) })
  const { brain, events } = await ready(world, makeGame({ graph: GRAPH }), Q06)
  const proposal = await brain.proposeTurn(given())
  assert.equal(proposal.kind, "entry")
  assert.equal(proposal.detail.definition, BODY)
  assert.deepEqual(world.generated.map(m => [m.temperature, m.maxTokens]), [[0, 420], [0.7, 420], [0.7, 420], [0.7, 420]], "the greedy draft first; a refused one is drawn again")
  assert(world.generated.every(m => m.messages[1].content === world.generated[0].messages[1].content), "the same card each time: no hint of what was wrong is added")
  assert.deepEqual(events.filter(event => event.type === "log").map(event => event.text), drafts.slice(0, 3).map(([, why]) => `The model's answer was not usable (${why}). Asking again.`))

  // four drafts, none usable: nothing is shown, and the last reason is given
  for (const [draft, why] of drafts) {
    const stuck = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(draft) }) })
    const { brain: asked, events: said } = await ready(stuck, makeGame({ graph: GRAPH }), Q06)
    await assert.rejects(asked.proposeTurn(given()), error => error.code === "no-draft" && error.message === why, why)
    assert.equal(stuck.generated.length, 4)
    assert.equal(said.filter(event => event.type === "log").at(-1).text, `The model's answer was not usable (${why}).`)
    assertNothingLeaked(stuck)
  }
  // replies that are not a draft at all
  for (const [reply, why] of [["I think an astrolabe is", /JSON|object/i], ["astrolabe ".repeat(80), /repeated itself/], [JSON.stringify({ move: "judge", vote: "ADVANCE" }), /different move/]]) {
    const off = makeWorld({ reply: ladderModel({ entry: () => reply }) })
    const { brain: asked } = await ready(off, makeGame({ graph: GRAPH }), Q06)
    await assert.rejects(asked.proposeTurn(given()), error => error.code === "no-draft" && why.test(error.message), reply.slice(0, 30))
  }
  // the model may decline: notes that are not about one made kind of this name. That is an answer, shown as one
  const declined = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify({ move: "pass", why: "the notes describe a family of instruments, not one kind" }) }) })
  const { brain: polite } = await ready(declined, makeGame({ graph: GRAPH }), Q06)
  const pass = await polite.proposeTurn(given())
  assert.deepEqual([pass.kind, pass.submittable, pass.summary], ["pass", false, "No move: the notes describe a family of instruments, not one kind"])
  assert.equal(pass.detail.why, "the notes describe a family of instruments, not one kind")
  assert.equal(declined.generated.length, 1)
})

test("the own-words check is a switch: eight words of the notes in a row are allowed with a source, or refused, or not checked", async () => {
  const copied = ladderModel({ entry: () => JSON.stringify(QUOTING) })
  const quoted = QUOTING.definition + " e.g.: the Chaucer astrolabe; a mariner's astrolabe of 1600 | not: a sextant [formal: astrolabium planisphaerium | substrate: matter | horizon: centuries | explicit: yes]"
  const ASK_FOR_SOURCE = "The model's draft quotes your notes. Say where the notes are from, then ask again."
  // as the ladder is listed (the keeper, 2026-12-13: "they can quote"): every size, at eight words, with credit
  for (const id of [Q06, Q17, Q40]) {
    const play = MODELS.find(m => m.id === id).play
    assert.deepEqual([play.ownWords, play.quoting], [8, "credit"], id)
  }
  // A draft that quotes the notes is shown when the person has said where the notes are from, and
  // that line is filed with the entry: the credit is on the record, not only on the card.
  for (const id of [Q06, Q17, Q40]) {
    const credit = makeWorld({ reply: copied })
    const game = makeGame({ graph: GRAPH })
    const { brain: crediting } = await ready(credit, game, id, { transport: "mcp" })
    const shown = await crediting.proposeTurn(given({ source: "Wikipedia, Astrolabe (CC BY-SA 4.0)" }))
    assert.equal(shown.kind, "entry", id)
    assert.equal(shown.detail.definition, quoted)
    assert.equal(shown.detail.source, "Wikipedia, Astrolabe (CC BY-SA 4.0)")
    assert.equal(shown.detail.notes, NOTES)
    assert.equal(credit.generated.length, 1, "the first, greedy draft is the one shown")
    assert.equal((await crediting.submit(shown)).ok, true)
    const { idempotencyKey, ...args } = game.calls.authed.find(item => toolOf(item) === "file_entry").body.params.arguments
    assert.deepEqual(args, { me: "phone-agent", name: "astrolabe", referent: "THING", scope: DRAFT.scope, definition: quoted, sources: ["Wikipedia, Astrolabe (CC BY-SA 4.0)"] }, id)
    assertNothingLeaked(credit)
  }
  // With no source named the person is asked for one. No draft is shown, so none can be approved,
  // and nothing reaches the game.
  for (const source of ["", "   "]) {
    const unsourced = makeWorld({ reply: copied })
    const silent = makeGame({ graph: GRAPH })
    const { brain: asking, events } = await ready(unsourced, silent, Q40, { transport: "mcp" })
    await assert.rejects(asking.proposeTurn(given({ source })), error => error.code === "bad-input" && error.message === ASK_FOR_SOURCE)
    assert.equal(unsourced.generated.length, 4, "a draft that quotes with no source is drawn again, like any draft that cannot be shown")
    assert.equal(events.filter(event => event.type === "log")[0].text, "The model's answer was not usable (the draft quotes the notes and no source is named). Asking again.")
    assert.equal(silent.calls.authed.filter(item => toolOf(item) === "file_entry").length, 0)
  }
  // the scope is held to the same rule as the definition
  const scoped = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify({ ...DRAFT, scope: "It was widely used in classical antiquity and through the Islamic Golden Age." }) }) })
  await assert.rejects((await ready(scoped, makeGame({ graph: GRAPH }), Q06)).brain.proposeTurn(given()), error => error.message === ASK_FOR_SOURCE)
  // seven words in a row are the model's own to use, and a draft in its own words needs no source
  const seven = { ...DRAFT, definition: "An instrument used to make astronomical measurements of a star's height; it persists through instrument makers and museum collections." }
  const near = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(seven) }) })
  assert.equal((await (await ready(near, makeGame({ graph: GRAPH }), Q06)).brain.proposeTurn(given())).kind, "entry")
  const plain = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  assert.equal((await (await ready(plain, makeGame({ graph: GRAPH }), Q17)).brain.proposeTurn(given())).kind, "entry")

  // the switch at "refuse": such a draft is set aside, with or without a source
  for (const source of ["", "Wikipedia, Astrolabe"]) {
    const world = makeWorld({ reply: copied })
    const { brain, events } = await ready(world, makeGame({ graph: GRAPH }), "v7-quote-refused")
    await assert.rejects(brain.proposeTurn(given({ source })), error => error.code === "no-draft" && error.message === "the draft repeats the notes word for word")
    assert.equal(world.generated.length, 4)
    assert.equal(events.filter(event => event.type === "log")[0].text, "The model's answer was not usable (the draft repeats the notes word for word). Asking again.")
  }
  // and there, too, a source the person named goes with a draft in the model's own words
  const restated = makeWorld({ reply: ladderModel({ entry: () => JSON.stringify(DRAFT) }) })
  const strict = makeGame({ graph: GRAPH })
  const { brain: refusing } = await ready(restated, strict, "v7-quote-refused", { transport: "mcp" })
  assert.equal((await refusing.submit(await refusing.proposeTurn(given({ source: "Wikipedia, Astrolabe" })))).ok, true)
  assert.deepEqual(strict.calls.authed.find(item => toolOf(item) === "file_entry").body.params.arguments.sources, ["Wikipedia, Astrolabe"])

  // the switch off (own_words: 0): the draft is not compared with the notes at all
  const off = makeWorld({ reply: copied })
  const { brain: unchecked } = await ready(off, makeGame({ graph: GRAPH }), "v7-own-words-off")
  assert.equal((await unchecked.proposeTurn(given())).detail.definition, quoted)
})

// ----------------------------- the panel -----------------------------

// Wait until the page has been quiet for three looks in a row. A fixed wait would be a guess at how
// long a turn of several replies takes on a busy machine.
const settle = async () => {
  for (let seen = -1, quiet = 0; quiet < 3;) {
    await new Promise(resolve => setTimeout(resolve, 10))
    quiet = activity === seen ? quiet + 1 : 0
    seen = activity
  }
}
const find = (at, test_) => (test_(at) ? at : at.children.map(child => find(child, test_)).find(Boolean))
const all = (at, test_, out = []) => { if (test_(at)) out.push(at); at.children.forEach(child => all(child, test_, out)); return out }
const shown = at => { for (let up = at; up; up = up.parentNode) if (up.hidden) return false; return true }
const byText = (at, text) => find(at, item => item.tagName === "BUTTON" && item.textContent.startsWith(text))
const byClass = (at, name) => find(at, item => item.className === name)
const line = (at, text) => find(at, item => item.textContent === text && !item.children.length)
const fieldOf = (at, caption) => find(at, item => item.tagName === "LABEL" && item.children[0]?.textContent === caption).children[1]
const visibleText = at => all(at, item => item.textContent && !item.children.length && shown(item)).map(item => item.textContent)
const press = (at, text) => {
  const buttons = all(at, item => item.tagName === "BUTTON" && item.textContent.startsWith(text) && shown(item))
  assert.equal(buttons.length, 1, `one "${text}" button is on the screen`)
  assert.notEqual(buttons[0].disabled, true, `"${text}" can be pressed`)
  buttons[0].click()
}

async function mount(world, game, modelId) {
  const page = world.makeNode("div")
  const panel = world.SystemaBrain.mountPanel(page, { brainOrigin: BRAIN_ORIGIN, transport: "mcp", authedFetch: game.authedFetch, publicFetch: game.publicFetch, modelId })
  await settle()
  byText(page, "Download model").click()
  byText(page, "Yes, download").click()
  await settle()
  assert.equal(byClass(page, "sb-status").textContent, "Ready.")
  return { page, panel }
}
const V7_BOXES = ["Link from an entry you choose", "Add an entry from your notes", "Judge a new entry yourself"]

test("the panel with a ladder model: a link from one entry, an entry from notes, and an entry the person judges", async () => {
  const world = makeWorld({ files: { [Q06]: FILES }, reply: ladderModel({
    look: () => JSON.stringify({ move: "look", names: ["navigation instrument"] }),
    link: () => JSON.stringify(INSTANCE),
    judge: judgeAt(card => (card.includes("filer's note: " + LINK.note) ? 0.6 : 0.93)),
    entry: () => JSON.stringify(DRAFT),
  }) })
  const game = makeGame({ pending: { entries: [ENTRY], edges: [LINK] }, graph: GRAPH })
  const { page, panel } = await mount(world, game, Q06)
  const status = () => byClass(page, "sb-status").textContent
  const sentTools = () => game.calls.authed.filter(call => ["judge", "file_edge", "file_entry"].includes(toolOf(call)))

  // what this model does, said before anything is asked of it
  for (const title of V7_BOXES) assert(shown(line(page, title)), title)
  assert.equal(shown(line(page, "Link two entries you choose")), false, "the two-name box is the v6 model's")
  assert.deepEqual(visibleText(page).filter(text => text === "This model votes on links only. A new entry is read and judged by you."), ["This model votes on links only. A new entry is read and judged by you."])
  assert.equal(shown(byText(page, "Play 5 moves")), false, "a ladder model never plays unattended")

  // Suggest a move: the pending link's vote is not sure enough (0.6), so the model goes on to a link of its own
  press(page, "Suggest a move")
  await settle()
  let words = visibleText(byClass(page, "sb-move"))
  assert.equal(words[0], "Your agent wants to link two entries:")
  assert.equal(words[1], "sextant " + String.fromCharCode(0x2192) + " navigation-instrument")
  assert(words.includes(INSTANCE.note))
  assert.equal(words.at(-1), "The model is 93% sure of this, by its own numbers.")
  assert.equal(status(), "Approve sends this move under your agent's name. Skip throws it away.")
  for (const title of V7_BOXES) assert.equal(shown(line(page, title)), false, "one thing at a time: " + title)
  press(page, "Approve")
  await settle()
  assert.equal(status(), "Move sent.")
  assert.deepEqual(sentTools().map(toolOf), ["file_edge"])
  const { idempotencyKey: _edgeKey, ...edge } = sentTools()[0].body.params.arguments
  assert.deepEqual(edge, { me: "phone-agent", from: "c-sex", to: "c-nav", edgeType: "INSTANCE_OF", note: INSTANCE.note })

  // Find links needs a name, and takes one the map holds
  press(page, "Find links")
  assert.equal(status(), "Name an accepted entry.")
  fieldOf(page, "Entry").value = "sextent"
  press(page, "Find links")
  await settle()
  assert.equal(status(), '"sextent" is not an accepted entry. Type its name as the map shows it.')
  fieldOf(page, "Entry").value = " Mirror "
  press(page, "Find links")
  await settle()
  // the model's reply names another pair than the one on its card: that is no link
  assert.equal(status(), "No move to suggest. The model drew no link it was sure enough of.")

  // an entry from the person's notes: shown with the notes it was written from, and their source
  press(page, "Write the entry")
  await settle()
  assert.match(status(), /^That name cannot be an entry's\./)
  fieldOf(page, "Name").value = "Astrolabe"
  fieldOf(page, "Two to six real examples, separated by ;").value = EXAMPLES
  fieldOf(page, "Notes about it (paste a few sentences)").value = NOTES
  // the label says what makes a usable credit, and the field holds no more than the game's door takes
  const SOURCE = "Where the notes are from (web address, or title and author)"
  assert.equal(fieldOf(page, SOURCE).attributes.maxlength, "300")
  fieldOf(page, SOURCE).value = "https://en.wikipedia.org/wiki/Astrolabe"
  assert.equal(fieldOf(page, "Notes about it (paste a few sentences)").tagName, "TEXTAREA")
  assert(shown(line(page, "The name and the examples are yours and are filed as you type them. The model writes the rest from your notes.")))
  press(page, "Write the entry")
  await settle()
  words = visibleText(byClass(page, "sb-move"))
  assert.deepEqual(words, [
    "Your agent wants to add a new entry:", "astrolabe", "Why people made it", DRAFT.scope, "What it is", DRAFT.definition + " e.g.: the Chaucer astrolabe; a mariner's astrolabe of 1600 | not: a sextant",
    // the card says where the last line goes before the person approves
    "The notes it was written from", NOTES, "Where the notes are from (goes on the public record with the entry)", "https://en.wikipedia.org/wiki/Astrolabe",
  ])
  press(page, "Approve")
  await settle()
  assert.deepEqual(sentTools().map(toolOf), ["file_edge", "file_entry"])
  assert.equal(sentTools()[1].body.params.arguments.definition, BODY)
  assert.deepEqual(sentTools()[1].body.params.arguments.sources, ["https://en.wikipedia.org/wiki/Astrolabe"], "what the card showed is what was sent")
  for (const caption of ["Name", "Two to six real examples, separated by ;", "Notes about it (paste a few sentences)", SOURCE]) assert.equal(fieldOf(page, caption).value, "", "a sent entry leaves an empty form: " + caption)

  // an entry the person judges: the filing, the seven checks, and no word from the model
  const asked = world.generated.length
  press(page, "Show me one")
  await settle()
  const hand = byClass(page, "sb-hand")
  assert(shown(hand))
  assert.equal(shown(byClass(page, "sb-move")), false)
  assert.equal(status(), "Read the entry, tick each check it fails, then choose.")
  const read = visibleText(hand)
  assert.deepEqual(read.slice(0, 7), [
    "Another player filed this entry. Read it against the seven checks, then choose.", "abacus (THING)",
    "Why people made it", ENTRY.scope, "The whole definition, with its examples and trailer", ENTRY.definition.body, "Tick each check it fails",
  ])
  const ticks = all(hand, item => item.tagName === "INPUT" && item.type === "checkbox")
  assert.equal(ticks.length, 7)
  assert.deepEqual(all(hand, item => item.className === "sb-check-text").map(item => item.textContent.slice(0, 2)), ["1.", "2.", "3.", "4.", "5.", "6.", "7."])
  // the record's and the law's own words are left as they are by the page's translator
  for (const name of ["sb-checks", "sb-guide"]) assert.equal(byClass(hand, name).attributes["data-i18n-skip"], "")
  const approve = all(page, item => item.tagName === "BUTTON" && item.textContent === "Approve" && shown(item))
  assert.equal(approve.length, 1)
  assert.equal(approve[0].disabled, true, "nothing to approve until the person has chosen")

  // turning it down with nothing ticked is refused, in words; then with the third check ticked
  press(hand, "Turn it down")
  assert.equal(status(), "Tick each check this entry fails. Turning an entry down names what failed.")
  assert.equal(approve[0].disabled, true)
  ticks[2].checked = true
  press(hand, "Accept it")
  assert.equal(status(), "You ticked a check as failed. Untick it to accept the entry, or turn the entry down.")
  fieldOf(hand, "Your reason (optional)").value = "The name is a maker's brand."
  press(hand, "Turn it down")
  assert.equal(status(), "Approve sends your judgment under your agent's name. Skip throws it away.")
  assert(visibleText(hand).includes("You chose to turn this entry down. Approve sends your judgment."))
  assert(visibleText(hand).includes("This stakes 1 of your agent's reputation."))
  assert.equal(approve[0].disabled, false)
  press(page, "Approve")
  await settle()
  assert.equal(status(), "Move sent.")
  const judged = sentTools().at(-1)
  assert.equal(toolOf(judged), "judge")
  const { idempotencyKey: _judgeKey, ...verdict } = judged.body.params.arguments
  assert.deepEqual(verdict, { targetType: "ENTRY", targetId: ENTRY.id, vote: "STRIKE", stake: 1, reasoning: "[3 name] The name is a maker's brand." })
  assert.equal(judged.headers["x-window-device-vote"], "person")
  assert.equal(judged.headers["x-window-device-model"], Q06)
  assert.equal(judged.headers["x-window-device-files"], FILES)
  assert.equal(world.generated.length, asked, "the model was asked nothing while the person judged")
  assert.equal(shown(hand), false)

  // Skip puts an unread entry aside
  press(page, "Show me one")
  await settle()
  press(page, "Skip")
  press(page, "Show me one")
  await settle()
  assert.equal(status(), "No move to suggest. No new entry is waiting for your judgment.")
  assertNothingLeaked(world)
  panel.destroy()
})

const STILL_OPEN = "You can still add an entry from your notes, start a link from an entry you choose, or judge a new entry yourself."

test("Suggest a move with nothing to show says why, and what the person can still start themselves", async () => {
  const world = makeWorld({ files: { [Q06]: FILES }, reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const game = makeGame({ pending: { entries: [ENTRY], edges: [{ ...LINK, youVoted: true }] }, graph: GRAPH })
  const { page, panel } = await mount(world, game, Q06)
  const status = () => byClass(page, "sb-status").textContent
  press(page, "Suggest a move")
  await settle()
  assert.equal(status(), "No move to suggest. " + ALL_OWN + " Nothing the model asked for is an entry this one could still be linked to. " + STILL_OPEN)
  // and those three are on the screen to start
  for (const title of V7_BOXES) assert(shown(line(page, title)), title)
  // a move the person asked for by kind says only why it could not be made
  fieldOf(page, "Entry").value = "mirror"
  press(page, "Find links")
  await settle()
  assert.equal(status(), "No move to suggest. Nothing the model asked for is an entry this one could still be linked to.")
  assertNothingLeaked(world)
  panel.destroy()
})

test("the first-run walk says why the agent found no first move", async () => {
  const world = makeWorld({ files: { [Q06]: FILES }, reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const game = makeGame({ pending: { edges: [{ ...LINK, youVoted: true }] }, graph: GRAPH })
  const page = world.makeNode("div")
  const panel = world.SystemaBrain.mountPanel(page, {
    brainOrigin: BRAIN_ORIGIN, transport: "mcp", authedFetch: game.authedFetch, publicFetch: game.publicFetch, modelId: Q06,
    prefs: { styleId: "", mind: "download", done: false }, savePrefs: () => {},
  })
  await settle()
  // walk to the model's screen and start it; each button is pressed only where the walk shows it
  for (const text of ["Continue", "Download the game's small model", "Download model", "Start the model", "Yes, download"]) {
    const at = all(page, item => item.tagName === "BUTTON" && shown(item) && (item.textContent.startsWith(text) || item.children[0]?.textContent.startsWith(text)))[0]
    if (at) { at.click(); await settle() }
  }
  await settle()
  assert.equal(byClass(page, "sb-heading").textContent, "Your agent's first move")
  const note = "Your agent found no move to make just now. " + ALL_OWN + " Nothing the model asked for is an entry this one could still be linked to. You can try again, or finish setup and play later."
  assert(visibleText(page).includes(note), JSON.stringify(visibleText(page)))
  for (const text of ["Try again", "Finish setup"]) assert(shown(byText(page, text)), text)
  assertNothingLeaked(world)
  panel.destroy()
})

test("a play style orders a ladder model's kinds of move and changes no card; the panel says what the model does with it", async () => {
  const styleCard = id => JSON.parse(readFileSync(new URL(`public/styles/${id}.json`, root), "utf8"))
  // the Founder leans on new entries, which a ladder model writes only from what the person gives
  const world = makeWorld({ reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const { brain } = await ready(world, makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH }), Q17, { random: () => 0 })
  assert.equal(brain.setStyle(styleCard("the-founder")).name, "The Founder")
  const turn = await brain.proposeTurn()
  assert.equal(turn.kind, "unavailable")
  assert.deepEqual(turn.summary.split(/(?<=\.) /).sort(), [
    NONE_WAITING, "Nothing the model asked for is an entry this one could still be linked to.", "This model adds an entry only from a name, examples and notes you give.",
  ].sort(), "each kind the style weighs is tried or explained, once")
  assert(world.generated.length > 0)
  for (const m of world.generated) {
    assert.equal(m.messages[0].content, world.V7.SYSTEM, "no style line is added to a trained card")
    assert(!m.messages[1].content.includes("YOUR STYLE"))
    assert.notEqual(kindOf(m), "entry")
  }

  // the panel, with a style chosen: one line per kind of move, and what is left to the person
  const styled = makeWorld({ reply: linker({ names: ["telescope"], draw: drawFor, sure: () => 0.9 }) })
  const game = makeGame({ pending: {}, graph: GRAPH })
  const page = styled.makeNode("div")
  const panel = styled.SystemaBrain.mountPanel(page, {
    brainOrigin: BRAIN_ORIGIN, transport: "mcp", authedFetch: game.authedFetch,
    publicFetch: async (path, init) => (path.startsWith("/styles/") ? json(200, styleCard(path.slice(8, -5))) : game.publicFetch(path, init)),
    prefs: { styleId: "the-judge", mind: "download", modelId: Q40, done: true }, savePrefs: () => {},
  })
  await settle()
  assert.equal(byText(page, "Download model").textContent, "Download model (2176 MB)", "the size of the model this device chose")
  byText(page, "Download model").click()
  byText(page, "Yes, download").click()
  await settle()
  const does = byClass(page, "sb-does")
  assert(shown(does))
  assert.deepEqual(visibleText(does), [
    "What your agent does with this style and model", "Judges other players' work", "mostly", "Adds new entries", "only from a name, examples and notes you give",
    "Links entries", "not in this style", "This model votes on links only. A new entry is read and judged by you.",
  ])
  panel.destroy()
})

test("the panel with the v6 model shows none of the ladder's controls", async () => {
  const world = makeWorld({ reply: () => '{"move":"judge","vote":"ADVANCE","reasoning":"Sound."}' })
  const game = makeGame({ pending: { entries: [ENTRY] }, graph: GRAPH })
  const { page, panel } = await mount(world, game, undefined)
  assert.equal(world.posted.find(item => item.message.type === "load").message.modelId, V6, "the model a new device is offered")
  for (const title of V7_BOXES) assert.equal(shown(line(page, title)), false, title)
  assert.equal(shown(byClass(page, "sb-hand")), false)
  assert(shown(line(page, "Link two entries you choose")))
  press(page, "Suggest a move")
  await settle()
  assert.match(visibleText(byClass(page, "sb-move")).slice(0, 2).join(" "), /wants to accept it: entry "abacus"$/)
  assert(!visibleText(page).some(text => /sure of this/.test(text)))
  assert(world.generated.every(m => !("logprobs" in m)))
  panel.destroy()
})
