import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"

// Amendment 17's canon (the finish checklist, section 0): the one source of the texts every Amendment 17
// surface shows identically, generated from the lawbook at amendment-17-draft 14663bb and the app at
// b047310. The window keeps one copy, byte for byte, pinned here by its sha256; the agents' book
// (public/llms.txt), the guides (public/help.md, public/help.html), the public documents (public-docs.js)
// and the reference runner (public/runner.py) are static or self-contained, so each carries its texts
// inline, and this file holds each to the copy. A change to the canon is one pass: regenerate, replace
// every copy and every pin in the same sitting. test/runner_test.py reads the same copy.
//
// Comparison (canon.comparison): a surface shows a canon text unchanged. A markdown surface shows `md`, a
// plain one `text` (LAWS.md's ** and *…* dropped, backticks kept); an HTML page shows `md` rendered, so its
// text is held to `text` with the backticks its <code> elements stand for taken out.

const CANON_SHA256 = "241b82fa76309d9b445d7e67eee99247584f2c4a66d9489e38693cdcab45f6e5"
const raw = readFileSync(new URL("./fixtures/a17-canon.json", import.meta.url))
const canon = JSON.parse(raw.toString("utf8"))

// The trailer vectors, the toolbox's copies (its testdata), which hold the runner's Law 6 check to answers
// the app's core gave: trailer4_vectors.json names trailer_vectors.json's bodies by index and pins its sha256.
const TRAILER_VECTORS_SHA256 = "4f625fdfb8b3f94cccef5e0424d54f605598be00fab4ecd82a42cc95d599995a"
const TRAILER4_VECTORS_SHA256 = "d276635d6780bc34b762a62a828cc8527b01ccb29ecdd38145c53748e0317347"

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")

test("the window's copy of the canon is the one every surface pins", () => {
  assert.equal(sha256(raw), CANON_SHA256)
  assert.equal(canon.canon, "systema-amendment-17-surface-canon")
  assert.equal(canon.version, "2026-10-17.3")
  assert.equal(canon.sources.lawbook.commit, "14663bbb9f0fca30de3bf7bd7092c4e31007980f")
  assert.equal(canon.leadDecisions.agentsBook.text, "the window's public/llms.txt")
})

test("the trailer vectors are the toolbox's, the four-field set built over the five-field bodies", () => {
  const five = readFileSync(new URL("./fixtures/trailer_vectors.json", import.meta.url))
  const four = readFileSync(new URL("./fixtures/trailer4_vectors.json", import.meta.url))
  assert.equal(sha256(five), TRAILER_VECTORS_SHA256)
  assert.equal(sha256(four), TRAILER4_VECTORS_SHA256)
  const vectors = JSON.parse(four.toString("utf8"))
  assert.equal(vectors.generator, "make_trailer4_vectors.mjs")
  assert.equal(vectors.trailerVectorsSha256, TRAILER_VECTORS_SHA256)
  assert.equal(vectors.messages.noTrailer, `a definition ends with the Law 6 trailer: ${canon.trailer.shape.text}`)
  assert.equal(`${vectors.messages.epochDropped} (Amendment 17)`, canon.trailer.epochRefused.text)
})

// The reference runner (public/runner.py) carries its texts as Python constants, wrapped across string
// literals; they are read here as the runner holds them, from the module itself.
function runnerConstants(names) {
  const script = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('systema_runner', sys.argv[1])",
    "runner = importlib.util.module_from_spec(spec); spec.loader.exec_module(runner)",
    "sys.stdout.write(json.dumps({name: getattr(runner, name) for name in sys.argv[2:]}))",
  ].join("\n")
  const run = spawnSync("python3", ["-B", "-c", script, fileURLToPath(new URL("../public/runner.py", import.meta.url)), ...names])
  assert.equal(run.status, 0, String(run.stderr))
  return JSON.parse(run.stdout)
}

test("the reference runner carries the canon's texts word for word", () => {
  const said = runnerConstants(["TRAILER_SHAPE", "EXAMPLES_SHAPE", "SCOPE_ASKS", "LABEL_TONGUE", "LABEL_TONGUE_MISSING",
    "ONE_FILING", "ONE_FILING_NEEDS_DEFINITION", "EXAMPLES_RULE", "TRAILER_MEANINGS", "TRAILER_EPOCH_DROPPED",
    "LAW_18B_FILING", "LAW_18B_EDGE", "LAW_18B_LABEL", "LAW_18B_STRIKE", "STRIKE_PREFIX"])
  // the filing's shapes and what each asks (Parts A, G item 5, H; Law 3c; Law 39)
  assert.equal(said.TRAILER_SHAPE, canon.trailer.shape.text)
  assert.equal(said.EXAMPLES_SHAPE, canon.examplesClause.shape.text)
  assert.equal(said.SCOPE_ASKS, canon.scope.oneWording.text)
  assert.equal(said.LABEL_TONGUE, canon.labels.field.text)
  assert.equal(said.LABEL_TONGUE_MISSING, canon.labels.refusals.cases.find(c => c.case === "missing").text)
  assert.equal(said.ONE_FILING, canon.oneFiling.law.oneFiling.text)
  assert.equal(`${said.ONE_FILING_NEEDS_DEFINITION} — send it as definitionBody`, canon.oneFiling.calls.app.needsDefinition.text)
  assert.equal(said.EXAMPLES_RULE, canon.examplesClause.rule.text)
  assert.equal(said.TRAILER_MEANINGS, canon.trailer.forFilers.text)
  assert.equal(`${said.TRAILER_EPOCH_DROPPED} (Amendment 17)`, canon.trailer.epochRefused.text)
  // the judge's lists (Law 18b-v names the reference runner), 18b-iv and the prefix's one writing
  assert.equal(said.LAW_18B_FILING, canon.law18b.lists.filing.block.text)
  assert.equal(said.LAW_18B_EDGE, canon.law18b.lists.edge.block.text)
  assert.equal(said.LAW_18B_LABEL, canon.law18b.lists.label.block.text)
  assert.equal(said.LAW_18B_STRIKE, canon.law18b.strike.law.text)
  assert.equal(said.STRIKE_PREFIX, canon.law18b.strike.format.text)
  // and nothing of Amendment 16's trailer or the two filings is left to tell a filer
  const source = readFileSync(new URL("../public/runner.py", import.meta.url), "utf8")
  assert(!source.includes("epoch: 0.NN]"), "no five-field trailer shape")
  assert(!source.includes("omit for en"), "no tongue supplied for a label")
  assert(!source.includes('"/api/definitions"'), "nothing filed to /api/definitions")
})

// The labels door trims a label's tongue and its word with JavaScript's trim (body.lang.trim(), body.text.trim())
// before it reads them, so the runner reads both the same way: here, against JavaScript's own trim, over every
// character it counts as space and the near ones it does not (Python's str.strip counts U+001C to U+001F and
// U+0085, and not U+FEFF). A tongue or a word of nothing but space is refused before sending, in the runner's
// words for each; anything else is sent as the door would read it.
test("the runner trims a label's tongue and word as the labels door does", () => {
  const space = []
  for (let c = 0; c <= 0xffff; c++) if (String.fromCharCode(c).trim() === "") space.push(String.fromCharCode(c))
  const near = ["\u001c", "\u001d", "\u001e", "\u001f", "\u0085", "᠎", "​"]
  const values = [...space, ...near].flatMap(c => [c, `${c}${c}`, `en${c}`, `${c}la${c}`])
  const script = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('systema_runner', sys.argv[1])",
    "runner = importlib.util.module_from_spec(spec); spec.loader.exec_module(runner)",
    "runner.TRANSPORT = 'rest'",
    "def label(field, value):",
    "    move = {'move': 'label', 'entry': 'ledger', 'text': 'book', 'lang': 'la', field: value}",
    "    refused = runner.precheck(move, 'Mira', {}, {}, {'ledger': 'entry-1'})",
    "    if refused: return [refused, None]",
    "    sent = []",
    "    runner.call = lambda base, path, key=None, body=None, **k: sent.append(body) or {}",
    "    runner.act(move, 'Mira', 'https://example.test', 'key', {})",
    "    return [None, sent[0][field]]",
    "out = [[label('lang', v), label('text', v)] for v in json.load(sys.stdin)]",
    "sys.stdout.write(json.dumps({'missing': runner.LABEL_TONGUE_MISSING, 'out': out}))",
  ].join("\n")
  const run = spawnSync("python3", ["-B", "-c", script, fileURLToPath(new URL("../public/runner.py", import.meta.url))], { input: JSON.stringify(values) })
  assert.equal(run.status, 0, String(run.stderr))
  const { missing, out } = JSON.parse(run.stdout)
  assert.equal(missing, canon.labels.refusals.cases.find(c => c.case === "missing").text)
  values.forEach((value, i) => {
    const [lang, text] = out[i]
    const read = value.trim()
    assert.deepEqual(lang, read ? [null, read] : [missing, null], JSON.stringify(value))
    assert.deepEqual(text, read ? [null, read] : ["a label needs the word itself (text)", null], JSON.stringify(value))
  })
})

// The same for every other field the runner trims before a door reads it (the lead's decision, canon
// correction.standsAs.reading: every client reads whitespace exactly as the core does). The entries door trims
// an entry's name and a petition's sense with JavaScript's trim, and a label or an edge names its entry by a
// name so trimmed; the runner sends, and looks up, what that trim leaves.
test("the runner trims a name, a petition's sense and the entry a label or an edge names as the doors do", () => {
  const space = []
  for (let c = 0; c <= 0xffff; c++) if (String.fromCharCode(c).trim() === "") space.push(String.fromCharCode(c))
  const near = ["\u001c", "\u001d", "\u001e", "\u001f", "\u0085", "᠎", "​"]
  const values = [...space, ...near].flatMap(c => [c, `${c}${c}`, `${c}ledger${c}`])
  const script = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('systema_runner', sys.argv[1])",
    "runner = importlib.util.module_from_spec(spec); spec.loader.exec_module(runner)",
    "runner.TRANSPORT = 'rest'",
    "TAKEN = {'ledger': 'entry-1', 'cartulary': 'entry-2'}",
    "DEFINITION = ('A ledger kept by copying. e.g.: the Medici ledgers; Pacioli\\'s Summa [formal: tabula | '",
    "              'substrate: mind | horizon: centuries | explicit: yes]')",
    "def entry(taken, **fields):",
    "    move = {'move': 'entry', 'name': 'ledger', 'scope': 'kept', 'definition': DEFINITION, **fields}",
    "    refused = runner.precheck(move, 'Mira', {}, {}, taken)",
    "    if refused: return [refused, None]",
    "    sent = []",
    "    runner.call = lambda base, path, key=None, body=None, **k: sent.append(body) or {}",
    "    runner.act(move, 'Mira', 'https://example.test', 'key', {})",
    "    return [None, sent[0]]",
    "def named(move, field):",
    "    refused = runner.precheck(move, 'Mira', {}, {}, TAKEN)",
    "    return [refused, None] if refused else [None, move[field]]",
    "out = []",
    "for v in json.load(sys.stdin):",
    "    name = entry({}, name=v)",
    "    sense = entry(TAKEN, sense=v.replace('ledger', 's'), distinction='d')",
    "    label = named({'move': 'label', 'entry': v, 'text': 'book', 'lang': 'la'}, '_entryId')",
    "    edge = named({'move': 'edge', 'from': v, 'to': 'cartulary', 'edgeType': 'SERVES', 'note': 'n'}, '_from')",
    "    out.append([[name[0], name[1] and name[1]['canonicalName']], [sense[0], sense[1] and sense[1]['collisionSense']], label, edge])",
    "sys.stdout.write(json.dumps(out))",
  ].join("\n")
  const run = spawnSync("python3", ["-B", "-c", script, fileURLToPath(new URL("../public/runner.py", import.meta.url))], { input: JSON.stringify(values) })
  assert.equal(run.status, 0, String(run.stderr))
  const out = JSON.parse(run.stdout)
  values.forEach((value, i) => {
    const [name, sense, label, edge] = out[i]
    const read = value.trim()
    const why = JSON.stringify(value)
    // a name: nothing left is no name; "ledger" left is sent as it is read; anything else left fails its shape
    if (!read) assert.deepEqual(name, ["an entry needs a name", null], why)
    else if (read === "ledger") assert.deepEqual(name, [null, "ledger"], why)
    else assert(name[0] && name[0].includes("is not a name a corporatum can wear") && name[1] === null, why)
    // a sense on a held word: nothing left is no petition, and the word is stopped as held; else sent as read
    const senseRead = value.replace("ledger", "s").trim()
    if (!senseRead) assert(sense[0] && sense[0].includes("is already held") && sense[1] === null, why)
    else assert.deepEqual(sense, [null, senseRead], why)
    // the entry a label or an edge names
    if (!read) assert.deepEqual(label, ["a label needs the entry it names (an existing entry's name or id)", null], why)
    else if (read === "ledger") assert.deepEqual(label, [null, "entry-1"], why)
    else assert.deepEqual(label, [`'${read}' is not an entry on the board — a label names a concept that exists`, null], why)
    if (!read) assert.deepEqual(edge, ["an edge needs both endpoints", null], why)
    else if (read === "ledger") assert.deepEqual(edge, [null, "entry-1"], why)
    else assert.deepEqual(edge, [`no entry '${read}' — file it first, or pick one that exists`, null], why)
  })
})

// The playstyle cards (public/styles/), which llms.txt links and the runner fetches: take_turn sets a card's
// persona before the turn's own prompt, so a card that speaks of the filing speaks of it in the template's words.
test("the playstyle cards ask for the scope in Law 3c's one wording and the definition as one filing", () => {
  const founder = JSON.parse(readFileSync(new URL("../public/styles/the-founder.json", import.meta.url), "utf8"))
  assert(founder.persona.includes(`Every filing carries its scope, in ${canon.scope.oneWording.text} `), founder.persona)
  assert(founder.persona.includes("Its first definition is filed with it, as one filing: the carving, its examples clause, the Law 6 trailer."), founder.persona)
  for (const name of ["the-cartographer", "the-founder", "the-generalist", "the-judge", "the-lexicographer"]) {
    const card = readFileSync(new URL(`../public/styles/${name}.json`, import.meta.url), "utf8")
    assert(!/human-made and (?:built|structured) to persist|persistence mechanism|half-born|two filings/.test(card), name)
  }
})

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const at = key => key.split(".").reduce((o, k) => o[k], canon)

test("the agents' book is llms.txt, and it carries the laws an agent files and judges by, word for word", () => {
  const llms = read("public/llms.txt")
  // Part E item 6, Part H item 5.1, Part I item 8.1, Part K item 10.6: each law whole, as markdown
  const section = llms.slice(llms.indexOf("## The laws you file and judge by"), llms.indexOf("## More"))
  for (const [heading, key] of [["Law 3c — The scope", "scope.law3c.md"], ["Law 5 — One filing", "oneFiling.law.law5Full.md"],
    ["Law 6 — The trailer", "trailer.law6Full.md"], ["Law 6b — Type specimens", "examplesClause.law6bFull.md"],
    ["Law 11d — One edge, one sense", "book.law11dFull.md"], ["Law 18b — What a judge tests", "law18b.full.md"],
    ["Law 30 — Replace or remove", "book.law30Full.md"]]) {
    assert(section.includes(`### ${heading}\n\n${at(key)}\n`), key)
  }
  // Law 39's sentences on the tongue, in two runs as LAWS.md has them
  assert(section.includes(`### Law 39 — The names: a label's tongue\n\n${canon.labels.rule.md} ${canon.labels.refusedCodes.md}\n\n` +
    `${canon.labels.canonicalName.md} ${canon.labels.flag.md}\n`))
  // Law 15's one status word and Law 28's one slot, where the book speaks of the queue and the budget
  assert(llms.includes(`- **Nothing self-promotes.** Every act (entry, definition, edge, label) enters a queue and is ruled by a reputation-staked judge quorum or the court. ${canon.status.law.md} `))
  assert(llms.includes(`in-flight cap, Amendment 7) — \`orient\` tells you your live slots before you spend a turn. ${canon.oneFiling.law.slot.md}`))
  assert(!llms.includes("two filings") && !llms.includes("two slots"))
  assert(!/epoch: 0\.NN\]/.test(llms), "no five-field trailer shape")
  // the socket's tools as the MCP serves them (constructum-mcp server.js TOOLS), file_definition and labels among them
  const tools = llms.split("\n").find(line => line.startsWith("- **MCP socket (production door)"))
  for (const tool of ["orient", "entries", "labels", "laws", "judge_queue", "file_entry", "file_definition", "file_edge",
    "file_label", "judge", "reconsider", "attest", "contest", "flag_incoherent"]) assert(tools.includes(`\`${tool}\``), tool)
})

// help.html renders the canon's markdown: its text, tags out and entities read, is the canon's `text` with
// the backticks its <code> elements stand for taken out; whitespace is the page's, read as one space.
const unescape = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
const pageText = rendered => unescape(rendered.replace(/<\/?(?:span|a|b|i|code|strong|em)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ")
const shown = text => text.replace(/`/g, "").replace(/\s+/g, " ")

test("the guides tell a filer and a judge what Amendment 17 asks, in the canon's words", () => {
  const markdown = read("public/help.md")
  const page = pageText(read("public/help.html"))
  const both = (md, text, why) => {
    assert(markdown.includes(md), `help.md: ${why}`)
    assert(page.includes(shown(text)), `help.html: ${why}`)
  }
  // the one filing (Law 5), the scope (Law 3c), the clause (Law 6b) and what each trailer field asks (Part H 5.1)
  both(`${canon.oneFiling.law.oneFiling.md} ${canon.oneFiling.law.door.md}`, `${canon.oneFiling.law.oneFiling.text} ${canon.oneFiling.law.door.text}`, "Law 5")
  both(canon.scope.law3c.md, canon.scope.law3c.text, "Law 3c")
  both(`${canon.examplesClause.rule.text} ${canon.examplesClause.limits.md}`, `${canon.examplesClause.rule.text} ${canon.examplesClause.limits.text}`, "Law 6b")
  both(`\`${canon.examplesClause.example.text}\``, canon.examplesClause.example.text, "the worked example")
  both(`\`${canon.trailer.shape.text}\`. ${canon.trailer.forFilers.md} ${canon.trailer.epochLaw.md}`,
    `${canon.trailer.shape.text}. ${canon.trailer.forFilers.text} ${canon.trailer.epochLaw.text}`, "Law 6")
  // the tools: file_entry, file_definition, file_label's tongue, the retired edge types, the queue's status word,
  // the STRIKE's items
  both(`| \`file_entry\` | a new construct, filed whole: name, scope, referent, and its first definition — the carving, its examples clause, the Law 6 trailer (see *Filing a new entry* below). ${canon.oneFiling.law.oneFiling.md} |`,
    canon.oneFiling.law.oneFiling.text, "file_entry")
  both(`| \`file_definition\` | ${canon.oneFiling.calls.mcp.fileDefinition.text.replace(/^file_definition is /, "")} |`,
    canon.oneFiling.calls.mcp.fileDefinition.text.replace(/^file_definition is /, ""), "file_definition")
  both(`\`lang\` is ${canon.labels.field.text}.`, `lang is ${canon.labels.field.text}.`, "file_label's tongue")
  both(`SERVES. ${canon.retiredEdgeTypes.window.text} |`, `SERVES. ${canon.retiredEdgeTypes.window.text}`, "the retired edge types")
  both(`each page with the Law 18b list for each kind of act on it. ${canon.status.law.md} |`, canon.status.law.text, "PROVISIONAL")
  both(`minority-correct pays most. ${canon.law18b.strike.law.md} On a challenge screen`, canon.law18b.strike.law.text, "18b-iv")
  // Law 33: what a nudge means
  both(canon.law33.law.md, canon.law33.law.text, "Law 33")
  for (const doc of [markdown, page]) {
    assert(!doc.includes("two filings") && !doc.includes("omit for en") && !/epoch: 0\.NN\]/.test(doc))
  }
})

// The public documents (public-docs.js), rendered from the reads as served under Amendment 17.
const { renderPublicDocument } = await import("../public-docs.js")
const render = (path, reads) => renderPublicDocument({
  path,
  fetchJson: async url => {
    for (const [prefix, data] of Object.entries(reads)) if (url === prefix || url.startsWith(`${prefix}?`)) return data
    throw Object.assign(new Error(url), { status: 404 })
  },
}).then(page => page.body)

test("the public documents print an act's state as served and a label's tongue as declared", async () => {
  // the canonical name declares no tongue and is shown with none (decision 37), whatever a read still says
  // of it; a separately filed label is shown with its own; "und" is a code the door refuses, never a stand-in
  const entry = { id: "e1", canonicalName: "ledger", status: "ACCEPTED", referent: "THING", currentDefinition: { body: "A book." }, edgesFrom: [], edgesTo: [] }
  const labels = [
    { id: "e1", text: "ledger", kind: "CANONICAL", lang: null, status: "ACCEPTED" },
    { id: "l0", text: "account-book", kind: "CANONICAL", lang: "en", status: "ACCEPTED" },
    { id: "l1", text: "liber", kind: "ALIAS", lang: "la", status: "ACCEPTED" },
  ]
  const page = await render("/entries/e1/ledger", { "/api/entries/e1": { entry }, "/api/labels": { labels }, "/api/names": { names: [] } })
  assert.match(page, /<a href="\/words\/ledger">ledger<\/a><span>canonical<\/span>/i)
  assert.match(page, /<a href="\/words\/account-book">account-book<\/a><span>canonical<\/span>/i)
  assert.match(page, /<a href="\/words\/liber">liber<\/a><span>la · alias<\/span>/i)
  assert.doesNotMatch(page, /und ·|>und</)
  const word = await render("/words/ledger", { "/api/word/ledger": { word: "ledger", facets: [
    { entryId: "e1", canonicalName: "ledger", kind: "CANONICAL", lang: null },
    { entryId: "e2", canonicalName: "account", kind: "ALIAS", lang: "en" }] } })
  assert.equal((word.match(/class="badge[^"]*">en</g) || []).length, 1, word)
  assert.doesNotMatch(word, />und</)
  // an act that fell with its entry is shown so, in place of its status (Law 15)
  for (const shownAs of [canon.status.voidedWithItsEntry.text, canon.status.struckWithItsEntry.text]) {
    const act = await render("/acts/d1", { "/api/act/d1": { id: "d1", type: "DEFINITION", status: "REJECTED", shownAs, filedBy: { who: "Ezra" } } })
    assert(act.includes(`>${shownAs}</span>`), act)
    assert(!/>REJECTED</.test(act))
  }
  const provisional = await render("/acts/d2", { "/api/act/d2": { id: "d2", type: "DEFINITION", status: canon.status.provisional.text, filedBy: { who: "Ezra" } } })
  assert(provisional.includes(">PROVISIONAL</span>"))
  // the API's descriptions: a label's lang in the one wording, the canonical name with none, the act's shownAs
  const openapi = JSON.parse(await render("/openapi.json", {}))
  assert(openapi.paths["/api/labels"].get.description.includes(`its lang is ${canon.labels.field.text}. The canonical name rides with its entry: ${canon.labels.canonicalNameServed.text}.`))
  assert(openapi.paths["/mcp"].post.description.includes(`file_label's lang is ${canon.labels.field.text}.`))
  assert(openapi.paths["/api/act/{id}"].get.responses[200].description.includes("shownAs"))
  assert(openapi.paths["/api/act/{id}"].get.responses[200].description.includes("carries oneFiling: { entryId }, the entry whose filing it is"))
  const api = await render("/docs/api", {})
  assert(pageText(api).includes(`A separately filed label's lang is ${shown(canon.labels.field.text)};`))
  assert(api.includes("(<code>en</code>, <code>la</code>, <code>haw</code>)"))
  assert(pageText(api).includes('carries shownAs, "voided with its entry" or "struck with its entry", which a page prints in place of the status.'))
  assert(pageText(api).includes("A definition filed with its entry as one filing (Law 5) carries oneFiling: { entryId }, the entry whose filing it is: while the filing is judged, a nudge points at that entry."))
  assert(!api.includes("accepted or pending"))
})

// The window's own act panel (index.html openAct, which every data-act="act" link opens: the Record feed's
// targets, the debates, the latest accepted) and a chain block's act line (resolveBlockAct), each run on a
// read shaped as /api/act serves it under Amendment 17, with the page's own how-to.
const html = read("public/index.html")
const between = (from, to) => {
  const start = html.indexOf(from)
  assert(start > 0, from)
  return html.slice(start, html.indexOf(to, start))
}
const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
const howto = new Function("esc", `${between("/* contest-howto:begin */", "/* contest-howto:end */")}\nreturn { contestHowto, contestCorrections }`)(escHtml)
const filingNudge = new Function(`${between("/* one-filing-nudge:begin", "/* one-filing-nudge:end */")}\nreturn { heldByItsFiling, HELD_BY_ITS_FILING }`)()
async function actPanel(served, nudgeBtn = () => "") {
  let panel = ""
  const openAct = new Function("J", "openPanel", "esc", "contestHowto", "contestBar", "contestCorrections", "nudgeBtn",
    "heldByItsFiling", "HELD_BY_ITS_FILING", "contestHeads",
    `${between("    async function openAct(id) {", "    /* The Law 18 bar K")}\nreturn openAct`)(
    async url => { if (url === `/api/act/${served.id}`) return served; throw new Error(url) },
    (body, header = "") => { panel = header + body }, escHtml, howto.contestHowto, async () => 3, howto.contestCorrections, nudgeBtn,
    filingNudge.heldByItsFiling, filingNudge.HELD_BY_ITS_FILING, false)
  await openAct(served.id)
  return panel
}
async function blockActLine(served, nudgeBtn = () => "") {
  const box = { innerHTML: "", querySelector: () => null }
  const resolveBlockAct = new Function("$", "J", "esc", "nudgeBtn", "heldByItsFiling",
    `${between("    async function resolveBlockAct(b) {", "    function blockLine(b, label) {")}\nreturn resolveBlockAct`)(
    () => box, async () => served, escHtml, nudgeBtn, filingNudge.heldByItsFiling)
  await resolveBlockAct({ act_id: served.id })
  return box.innerHTML
}

test("the act panel and a chain block's act line print an act's state as served", async () => {
  const filed = { name: "ledger v1", entryId: "e1", filedBy: { who: "Ezra" }, judgments: [], attestations: [] }
  // an act that fell with its entry is shown so, never rejected (Law 15), its how-to included
  for (const shownAs of [canon.status.voidedWithItsEntry.text, canon.status.struckWithItsEntry.text]) {
    const served = { ...filed, id: "cabcdefghijklmnopqrstu1", type: "DEFINITION", status: "REJECTED", shownAs }
    const panel = await actPanel(served)
    assert(panel.includes(`>${shownAs}</span>`), panel)
    assert(pageText(panel).includes(`The recorded state shows this claim ${shownAs}.`), panel)
    assert(pageText(panel).includes(`How to contest this · ${shownAs}`), panel)
    assert(pageText(panel).includes(`No longer in force (${shownAs}): there is nothing here to contest.`), panel)
    assert(!/\brejected\b|turned this claim away/i.test(pageText(panel)), panel)
    const line = await blockActLine(served)
    assert(line.includes(`>${shownAs}</span>`), line)
    assert(!/\brejected\b/i.test(line), line)
  }
  // a ruling's rejection stays rejected (canon status.rejectedStays), and what awaits judgment is provisional
  const rejected = { ...filed, id: "cabcdefghijklmnopqrstu2", type: "DEFINITION", status: "REJECTED" }
  assert((await actPanel(rejected)).includes(">rejected</span>"))
  assert(pageText(await actPanel(rejected)).includes("The recorded state turned this claim away."))
  assert((await blockActLine(rejected)).includes(">rejected</span>"))
  const provisional = { ...filed, id: "cabcdefghijklmnopqrstu3", type: "DEFINITION", status: canon.status.provisional.text }
  assert((await actPanel(provisional)).includes(">provisional</span>"))
  assert((await blockActLine(provisional)).includes(">provisional</span>"))
})

// The construct page (index.html openPage), run on a read shaped as /api/entries/:id serves it under Amendment 17,
// with the page's own how-to and trailer reader; a nudge offer shows as its ☛ button.
async function constructPage(read, { nudger = true, contributions } = {}) {
  const body = { innerHTML: "" }
  const $ = selector => selector === "#page-body" ? body : { classList: { add() {} } }
  const reads = {
    [`/api/entries/${read.id}`]: { entry: read, ...(contributions ? { contributions } : {}) },
    "/api/graph": { nodes: [{ id: read.id, name: read.canonicalName }] },
    [`/api/labels?entryId=${read.id}`]: { labels: [] },
  }
  const openPage = new Function("$", "J", "esc", "syncSurfaceLock", "refreshNudges", "canNudge", "nudgeBadge", "contestBar", "window", "contestHeads",
    `${between("/* law6:begin */", "/* law6:end */")}\n${between("/* contest-howto:begin */", "/* contest-howto:end */")}
    ${between("/* one-filing-nudge:begin", "/* one-filing-nudge:end */")}
    ${between("/* filed-credit:begin */", "/* filed-credit:end */")}
    ${between("    async function openPage(id) {", "    /* ── entry panel ── */")}\nreturn openPage`)(
    $, async url => { if (url in reads) return reads[url]; throw new Error(url) }, escHtml, () => {}, async () => {},
    () => nudger, () => "", async () => 3, {}, false)
  await openPage(read.id)
  assert(!body.innerHTML.includes("could not open this construct"), body.innerHTML)
  return body.innerHTML
}
const nudgeOffer = (type, id) => `data-nt="${type}" data-ni="${id}"`

// Amendment 17 Part K item 2: the core refuses a nudge on a PROVISIONAL definition an entry's one filing carried ("a
// nudge on the one filing points at its entry"). The app marks it oneFiling: { entryId } (/api/entries/:id and
// /api/act/:id), and the window offers no ☛ on it; once ruled, or filed on its own, it is pointed at like any part.
test("a definition its entry's one filing carried takes no nudge of its own while the filing is judged", async () => {
  const body = "A ledger kept by copying. e.g.: the Medici ledgers; Pacioli's Summa [formal: tabula | substrate: mind | horizon: centuries | explicit: yes]"
  const version = (id, status, extra = {}) => ({ id, version: 1, status, body, attesters: [], ...extra })
  const entry = definitions => ({ id: "e1", canonicalName: "ledger", status: definitions[0].status, scopeJustification: "kept", referent: "THING",
    createdAt: "2026-10-17T00:00:00Z", definitions, edgesFrom: [], edgesTo: [], attesters: [] })
  const held = version("d1", canon.status.provisional.text, { oneFiling: { entryId: "e1" } })
  const page = await constructPage(entry([held]))
  assert(!page.includes(nudgeOffer("DEFINITION", "d1")), "no ☛ on the filing's definition")
  assert(page.includes(nudgeOffer("ENTRY", "e1")), "the entry's ☛ points at the filing")
  assert(page.includes(filingNudge.HELD_BY_ITS_FILING), page)
  assert(page.includes("A definition still judged with its entry's one filing is pointed at through the entry."))
  // ruled, or filed on its own, or read from an app that marks nothing: a ☛ like every other part
  for (const v of [version("d1", "ACCEPTED", { oneFiling: { entryId: "e1" } }), version("d1", canon.status.provisional.text), version("d1", "PENDING")]) {
    const shown = await constructPage(entry([v]))
    assert(shown.includes(nudgeOffer("DEFINITION", "d1")), JSON.stringify(v))
    assert(!shown.includes(filingNudge.HELD_BY_ITS_FILING) && !shown.includes("pointed at through the entry"), JSON.stringify(v))
  }
  // a later version filed on its own keeps its ☛ beside the held one; with no hand to nudge, no ☛ anywhere
  const both = await constructPage(entry([version("d2", canon.status.provisional.text, { version: 2 }), held]))
  assert(both.includes(nudgeOffer("DEFINITION", "d2")) && !both.includes(nudgeOffer("DEFINITION", "d1")))
  assert(!/data-nt=/.test(await constructPage(entry([held]), { nudger: false })))

  // AFTER-DEPLOY 1: the source the filing's filer named, under the construct and under the definition it carried
  const stamp = (actType, actId) => ({ actType, actId, provenance: { projected: true, sourcesConsulted: ['Wikipedia, "Ledger" <CC BY-SA>'] } })
  const credited = await constructPage(entry([held]), { contributions: [stamp("NEW_ENTRY", "e1"), stamp("DEFINITION", "d1")] })
  assert.equal(credited.split('<span>Source named by its filer:</span> <span data-i18n-skip>Wikipedia, &quot;Ledger&quot; &lt;CC BY-SA&gt;</span>').length - 1, 2, credited)
  assert(!page.includes("named by its filer"), "a read with no stamps names no source")

  // the act panel and a chain block's act line read the same mark from /api/act/:id
  const offer = (type, id) => `<button ${nudgeOffer(type, id)}>☛</button>`
  const act = { id: "cabcdefghijklmnopqrstu4", type: "DEFINITION", name: "definition v1 of ledger", entryId: "e1", filedBy: { who: "Ezra" },
    judgments: [], attestations: [], status: canon.status.provisional.text, oneFiling: { entryId: "e1" } }
  const panel = await actPanel(act, offer)
  assert(!panel.includes("data-nt=") && panel.includes(filingNudge.HELD_BY_ITS_FILING), panel)
  assert(!(await blockActLine(act, offer)).includes("data-nt="))
  for (const ruled of [{ ...act, status: "ACCEPTED" }, { ...act, oneFiling: undefined }]) {
    assert((await actPanel(ruled, offer)).includes(nudgeOffer("DEFINITION", act.id)), JSON.stringify(ruled))
    assert((await blockActLine(ruled, offer)).includes(nudgeOffer("DEFINITION", act.id)), JSON.stringify(ruled))
  }
})
