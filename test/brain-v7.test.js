import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"

// The v7 cards (public/brain-v7.js) against the training set's own fixtures.
//
// test/fixtures/v7-cards.json is finetune/v7/fixtures/v7-cards.json of the training set, byte for byte: the cards the
// ladder models were trained and scored on, with the reply each should give. test/fixtures/v7-port.json is
// built beside it by fixtures/make_port_fixtures.py from the same scripts, and holds what v7-cards.json does
// not carry the inputs for: the map a look-up searches, shared-word look-ups, route B's candidate lists and
// pair order, judge cards with their inputs, the door's reading of real entry replies, the cut of a pasted
// text into notes. A port is right when it builds the same strings from the same inputs and reads the replies
// to the same values.

const root = new URL("../", import.meta.url)
const source = readFileSync(new URL("public/brain-v7.js", root), "utf8")
const rawCards = readFileSync(new URL("test/fixtures/v7-cards.json", root))
const rawPort = readFileSync(new URL("test/fixtures/v7-port.json", root))
const cards = JSON.parse(rawCards.toString("utf8"))
const port = JSON.parse(rawPort.toString("utf8"))
const canon = JSON.parse(readFileSync(new URL("test/fixtures/a17-canon.json", root), "utf8"))
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")

// Nothing but `window` is in reach: no document, no fetch, no storage, no timer. The script must load.
const page = { window: {} }
vm.runInNewContext(source, page)
const V7 = page.window.SystemaV7
// values made inside the script's own realm, as plain data of this one
const plain = value => JSON.parse(JSON.stringify(value))
const parse = text => JSON.parse(text)
const theMap = V7.makeMap(port.map_names.map((name, at) => ({ id: "e" + at, name, definition: "a definition" })))

test("the fixtures are the training folder's own files", () => {
  assert.equal(sha256(rawCards), "603b3e7b9c1317ab9efaefd393453c1f86f97c7e11a5e9fa559688d6862fe0e7")
  assert.equal(sha256(rawPort), "1873c5f4de9b55f9dd0ef8a133766d71e54cb6c47d06aebcfd5bff50d80d3954")
  assert.equal(cards.cards.length, 13)
  assert.equal(port.map_names.length, 3760)
})

test("the script is pure: plain ASCII, no page, no network, no storage, no clock, no chance", () => {
  assert.doesNotMatch(source, /[^\x00-\x7f]/)
  assert.doesNotMatch(source, /document|fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|cookie|navigator|postMessage|import\(|require\(|\beval\(|new Function|Date\.now|new Date|Math\.random|setTimeout|https?:\/\//)
  // older phone browsers cannot parse a look-behind, and a script that does not parse takes the panel with it
  assert.doesNotMatch(source, /\(\?<[!=]/)
  assert.deepEqual(Object.keys(page.window), ["SystemaV7"])
})

test("the system message, the constants and the templates are the training set's", () => {
  assert.equal(V7.SYSTEM, cards.system)
  assert.deepEqual(plain(V7.EDGE_TYPES), cards.constants.EDGE_TYPES)
  assert.deepEqual(plain(V7.TESTS), cards.constants.TESTS)
  assert.equal(V7.TYPES_LINE, cards.constants.TYPES_LINE)
  assert.equal(V7.LOOK_MAX, cards.constants.LOOK_MAX)
  assert.equal(V7.LOOK_DEF_CHARS, cards.constants.LOOK_DEF_CHARS)
  assert.deepEqual(plain(V7.HORIZONS), cards.constants.HORIZONS)
  assert.deepEqual(plain(V7.SUBSTRATES), cards.constants.SUBSTRATES)
  assert.deepEqual(plain(V7.TEMPLATES), cards.templates)
  const d = cards.decoding
  assert.deepEqual(plain(V7.DECODING), {
    judge: { temperature: d.temperature, maxTokens: d.judge_max_tokens },
    link: { temperature: d.temperature, maxTokens: d.link_max_tokens },
    look: { temperature: d.temperature, maxTokens: d.look_max_tokens },
    entry: { temperature: d.temperature, maxTokens: d.entry_max_tokens },
    entryAgain: { temperature: 0.7, maxTokens: d.entry_max_tokens, tries: 3 },
  })
})

test("there is no card that asks the model about a pending entry", () => {
  assert.deepEqual(Object.keys(V7.TEMPLATES).sort(), ["ENTRY", "JUDGE_EDGE", "LINK", "LOOK", "PICK"])
  assert.doesNotMatch(source, /Judge this pending ENTRY/)
})

test("one-line text is Python's: its space characters, not JavaScript's", () => {
  assert.equal(V7.clean("  a \t\n b\u00a0c\u2003d\u3000e  "), "a b c d e")
  for (const space of ["\x1c", "\x1d", "\x1e", "\x1f", "\x85", "\u1680", "\u2028", "\u2029", "\u202f", "\u205f"]) assert.equal(V7.clean("a" + space + "b"), "a b")
  assert.equal(V7.clean("a\ufeffb"), "a\ufeffb", "U+FEFF is a space to JavaScript only")
  for (const nothing of [null, undefined, "", 0, false]) assert.equal(V7.clean(nothing), "")
  assert.equal(V7.clean(12), "12")
})

// ── every card of v7-cards.json, prompt text in and parsed move out ──────────────────────────────────────

const judgeInputs = new Map(port.judge_cards.map(j => [j.act, j]))
const card = j => V7.judgeEdgeCard({ from: j.from, to: j.to, edgeType: j.edge_type, note: j.note, fromDefinition: j.from_definition, toDefinition: j.to_definition })

test("judge cards: the card for a pending link, and the vote read from the reply", () => {
  const judged = cards.cards.filter(c => c.move.startsWith("judge"))
  assert.equal(judged.length, 3)
  for (const c of judged) {
    const inputs = judgeInputs.get(c.act)
    assert(inputs, `the port fixture carries the inputs of ${c.act}`)
    assert.equal(card(inputs), c.user)
    const reply = parse(c.reply_example)
    assert.deepEqual(plain(V7.readJudge(reply)), { vote: reply.vote, reasoning: V7.clean(reply.reasoning) })
  }
  // an ADVANCE may come without a word of reasoning: the scorer counts it, and so does the game's door
  assert.deepEqual(plain(V7.readJudge({ move: "judge", vote: "ADVANCE", reasoning: "" })), { vote: "ADVANCE", reasoning: "" })
  for (const j of port.judge_cards) assert.equal(card(j), j.card, j.act)
  assert.equal(port.judge_cards.length, 40)
})

test("a judge reply is a vote only in the game's own two words", () => {
  for (const not of [null, "ADVANCE", [], {}, { move: "judge" }, { move: "judge", vote: "advance" }, { move: "judge", vote: "INCOHERENT" }, { move: "vote", vote: "ADVANCE" }]) {
    assert.equal(V7.readJudge(not), null)
  }
})

test("no judge card when the map shows no definition for an end, or the type has no test", () => {
  const j = port.judge_cards[0]
  assert.equal(V7.judgeEdgeCard({ from: j.from, to: j.to, edgeType: j.edge_type, note: j.note, fromDefinition: "", toDefinition: j.to_definition }), "")
  assert.equal(V7.judgeEdgeCard({ from: j.from, to: j.to, edgeType: j.edge_type, note: j.note, fromDefinition: j.from_definition, toDefinition: " \n " }), "")
  assert.equal(V7.judgeEdgeCard({ from: j.from, to: j.to, edgeType: "NAME_COLLISION_WITH", note: j.note, fromDefinition: j.from_definition, toDefinition: j.to_definition }), "")
})

test("link cards: the card for two entries, and a link read only when its ends are the two shown", () => {
  const links = cards.cards.filter(c => c.move === "link")
  assert.equal(links.length, 3)
  for (const c of links) {
    const { a, b } = c.inputs
    assert.equal(V7.linkCard(a, b), c.user)
    const reply = parse(c.reply_example), read = plain(V7.readLink(reply, a.name, b.name))
    if (reply.move === "edge") assert.deepEqual(read, { kind: "edge", from: reply.from, to: reply.to, edgeType: reply.edgeType, note: V7.clean(reply.note) })
    else assert.deepEqual(read, { kind: "pass", why: V7.clean(reply.why), invalid: false })
  }
  const edge = { move: "edge", from: "loom", to: "weaving", edgeType: "SERVES", note: "built for it" }
  assert.equal(V7.readLink(edge, "loom", "weaving").kind, "edge")
  assert.equal(V7.readLink(edge, "weaving", "loom").kind, "edge", "either way round")
  for (const changed of [{ from: "Loom" }, { to: "cloth" }, { from: "weaving", to: "weaving" }, { edgeType: "PART_OF" }, { edgeType: "serves" }, { note: "  " }, { note: undefined }, { move: "link" }]) {
    assert.deepEqual(plain(V7.readLink({ ...edge, ...changed }, "loom", "weaving")), { kind: "pass", why: "", invalid: true })
  }
  // the card's own placeholders, echoed back, are not the two names
  assert.equal(V7.readLink({ ...edge, from: "<a or b>", to: "<the other>" }, "loom", "weaving").kind, "pass")
  assert.equal(V7.readLink(null, "loom", "weaving").invalid, true)
})

test("look cards: the card for an anchor, and the names it asks for", () => {
  const looks = cards.cards.filter(c => c.move === "look")
  assert.equal(looks.length, 2)
  for (const c of looks) {
    assert.equal(V7.lookCard(c.inputs.anchor), c.user)
    assert.deepEqual(plain(V7.readLook(parse(c.reply_example))), parse(c.reply_example).names)
  }
  assert.deepEqual(plain(V7.readLook({ move: "look", names: [" a  b ", "", "c", "d", "e", "f", "g", "h"] })), ["a b", "c", "d", "e", "f", "g"], "cleaned, empty ones dropped, six at most")
  for (const not of [null, {}, { move: "look" }, { move: "look", names: "loom" }, { move: "look", names: ["loom", 3] }, { move: "names", names: ["loom"] }]) assert.equal(V7.readLook(not), null)
  // the definition is cut by character, as Python cuts it
  const long = { name: "x", definition: "\u{1f600}".repeat(600) }
  assert(V7.lookCard(long).includes("x = " + "\u{1f600}".repeat(500) + "\n"))
})

test("pick cards: rebuilt from their own text, and a pick read only from the list", () => {
  const picks = cards.cards.filter(c => c.move.startsWith("pick"))
  assert.equal(picks.length, 2)
  for (const c of picks) {
    const [, name, definition, list] = /\nanchor: (.*?) = (.*)\nlist: (.*)\nTypes: /s.exec(c.user)
    const names = list.split("; ")
    assert.equal(V7.pickCard({ name, definition }, names), c.user)
    const reply = parse(c.reply_example)
    assert.deepEqual(plain(V7.readPick(reply, names)), { name: reply.with === "none" ? "" : reply.with })
    assert.equal(V7.readPick({ move: "pick", with: "something-else" }, names), null)
  }
  assert.equal(V7.readPick({ move: "pick" }, ["a"]), null)
})

test("entry cards: the card from the player's name, notes and examples, and the body the code files", () => {
  const entries = cards.cards.filter(c => c.move === "entry")
  assert.equal(entries.length, 3)
  for (const c of entries) {
    const { name, notes, examples } = c.inputs
    assert.equal(V7.entryCard(name, notes, examples), c.user)
    const reply = parse(c.reply_example), read = V7.readEntry(reply, examples)
    if (reply.move === "pass") { assert.deepEqual(plain(read), { kind: "pass", why: V7.clean(reply.why) }); continue }
    assert.equal(read.kind, "entry")
    assert.equal(V7.entryDoorError(name, read), "", name)
    const body = cards.bodies.find(b => b.reply.definition === reply.definition)
    assert(body, `the fixture holds the body of ${name}`)
    assert.equal(read.body, body.body)
  }
  assert.equal(cards.bodies.length, 2)
  for (const b of cards.bodies) assert.equal(V7.assembleBody({ ...b.reply, examples: b.examples }), b.body)
  assert.deepEqual(plain(V7.readEntry({ move: "judge" }, [])), { kind: "invalid" })
  assert.deepEqual(plain(V7.readEntry("entry", [])), { kind: "invalid" })
})

// ── the search box ─────────────────────────────────────────────────────────────────────────────────────

test("a look-up finds the exact name or its plural, else up to three names that share a word", () => {
  for (const l of [...cards.lookups, ...port.lookups]) {
    assert.deepEqual(plain(theMap.lookup(l.asked)), { found: l.found, exact: l.exact }, JSON.stringify(l.asked))
  }
  const kinds = port.lookups.reduce((count, l) => { count[l.exact ? "exact" : l.found.length ? "shared" : "none"]++; return count }, { exact: 0, shared: 0, none: 0 })
  assert(kinds.exact > 100 && kinds.shared > 100 && kinds.none > 10, JSON.stringify(kinds))
})

test("what a model asked to see is listed as the scorer lists it, and route B reads the first six", () => {
  assert(port.route.length > 150)
  for (const r of port.route) {
    assert.deepEqual(plain(theMap.asked(r.anchor, r.names)), { exact: r.exact, near: r.near }, r.anchor)
    assert.deepEqual(plain(V7.candidates(theMap, r.anchor, r.names)).map(c => c.name), r.candidates, r.anchor)
  }
  const some = port.route.find(r => r.exact.length && r.near.length)
  const listed = plain(V7.candidates(theMap, some.anchor, some.names))
  assert.deepEqual(listed.map(c => c.exact), [...some.exact.map(() => true), ...some.near.map(() => false)].slice(0, 6))
})

test("an entry the map shows no definition for is not read, and the anchor is never its own candidate", () => {
  const map = V7.makeMap([{ name: "loom", definition: "a frame" }, { name: "looms-of-old", definition: "" }, { name: "hand-loom", definition: "small" }])
  assert.deepEqual(plain(V7.candidates(map, "loom", ["loom", "hand-loom", "looms of old"])), [{ name: "hand-loom", exact: true }])
  assert.deepEqual(plain(map.lookup("...")), { found: [], exact: false })
  assert.equal(map.size, 3)
  assert.equal(map.get("nothing"), null)
})

test("which of a pair is shown first is route B's hash of the two names", () => {
  assert(port.orders.length > 100)
  for (const o of port.orders) {
    const [first] = V7.pairOrder({ name: o.anchor }, { name: o.found })
    assert.equal(first.name, o.first, `${o.anchor} | ${o.found}`)
  }
  const firsts = port.orders.filter(o => o.first === o.anchor).length
  assert(firsts > 40 && firsts < port.orders.length - 40, "both orders occur")
  for (const text of ["", "abc", "loom|weaving", "clich\u00e9|proverb", "\u65e5\u672c\u8a9e \u{1f600}", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000)]) {
    assert.equal(V7.sha1Hex(text), createHash("sha1").update(text, "utf8").digest("hex"), JSON.stringify(text.slice(0, 20)))
  }
})

// ── the door, own words, the right notes ─────────────────────────────────────────────────────────────────

test("the door reads real entry replies as the scorer read them", () => {
  const seen = new Set()
  for (const d of port.doors) {
    const read = V7.readEntry(d.reply, d.given)
    assert.equal(read.kind, "entry")
    if (d.body != null) assert.equal(read.body, d.body, d.model + " " + d.name)
    const why = V7.entryDoorError(d.name, read)
    seen.add(String(d.door))
    if (d.model === "made: empty definition") {
      // the one case this port refuses and the scorer did not: a draft with no carving at all
      assert.equal(d.door, null)
      assert.equal(why, "no definition")
      continue
    }
    assert.equal(!!why, !!d.door, `${d.model} ${d.name}: ${why} / ${d.door}`)
    if (!d.door) continue
    // the scorer's own words, except where they are the game's long sentence about the trailer
    if (/Law 6/.test(d.door)) assert.match(why, /^(substrate|horizon|explicit|empty formal name)$/)
    else assert.equal(why, d.door, d.model)
    assert.equal(V7.copiedRun(d.reply.definition, d.notes), d.copied_run)
    assert.equal(V7.copiedRun(d.reply.scope, d.notes), d.copied_run_scope)
  }
  for (const word of ["null", "item twice", "empty item", "name", "referent", "scope", "placeholder", "clause inside the definition", "item over 120 characters", "1 examples (2 to 6)", "7 examples (2 to 6)", "4 near-misses (at most 3)"]) {
    assert(seen.has(word), `the fixture holds a draft the door answers "${word}"`)
  }
})

test("the examples clause is checked as the game's door checks it", () => {
  const tail = " [formal: res ficta | substrate: mind | horizon: centuries | explicit: yes]"
  const of = clause => V7.examplesError("It is a thing." + clause + tail)
  assert.equal(of(" e.g.: one; two"), "")
  assert.equal(of(" e.g.: one; two | not: three"), "")
  assert.equal(of(" E.G. : one; two"), "")
  assert.equal(of(""), "no examples clause")
  assert.equal(of(" image.g.: one; two"), "no examples clause", "a letter right before the mark makes it another word")
  assert.equal(of(" e.g.: one; two | not: a | not: b"), 'more than one "|" in the clause')
  assert.equal(of(" e.g.: one; two | also: three"), 'a "|" that is not "| not:"')
  assert.equal(of(" e.g.: one; not: two"), "near-miss after ;")
  assert.equal(of(" e.g.: one; two;"), "empty item")
  assert.equal(of(" e.g.: one; two | not: "), "empty item")
  assert.equal(of(" e.g.: one; One"), "item twice")
  assert.equal(of(" e.g.: one; two | not: ONE"), "item twice")
  assert.equal(of(" e.g.: old; e.g.: one; two"), "", "the last mark opens the clause")
  assert.equal(V7.examplesError("It is a thing. e.g.: one; two"), "no Law 6 trailer")
  assert.equal(V7.definitionDoorError("x".repeat(8001) + tail), "definition over 8000 characters")
  assert.equal(V7.definitionDoorError("It is. e.g.: a; b [formal: " + "x".repeat(201) + " | substrate: mind | horizon: hours | explicit: no]"), "formal name over 200 characters")
  assert.equal(V7.definitionDoorError("   "), "empty definition")
})

test("a name an entry can carry: letters, digits, hyphens and apostrophes, four parts at most", () => {
  for (const ok of ["loom", "printing-press", "rock-n-roll", "o'clock", "a-b-c-d", "clich\u00e9", "4x4"]) assert.equal(V7.nameError(ok), "", ok)
  for (const bad of ["", "printing press", "a-b-c-d-e", "-loom", "loom-", "a--b", "loom!", "a_b", null, 3]) assert.equal(V7.nameError(bad), "name", String(bad))
})

test("the copied run is the longest stretch of the notes' own words, in a row", () => {
  for (const r of port.runs) assert.equal(V7.copiedRun(r.text, r.notes), r.run, r.text.slice(0, 30))
  assert.equal(V7.copiedRun("The quick brown fox", "a quick brown dog and the quick brown fox"), 4)
  assert.equal(V7.copiedRun("", "anything"), 0)
  assert.equal(V7.copiedRun("anything", ""), 0)
  assert.equal(V7.copiedRun(null, undefined), 0)
  assert.equal(V7.copiedRun("constructor prototype", "constructor prototype hasOwnProperty"), 2, "any word is only a word")
})

test("the name check: one of the name's words appears in the notes", () => {
  assert.equal(port.name_checks.length, 60)
  for (const n of port.name_checks) assert.equal(V7.nameInNotes(n.name, n.notes), n.in_notes, n.name)
  // measured by the fixture's builder on every entry card of the set
  assert.deepEqual(port.name_check_measured, {
    "good cards": 518, "good cards flagged": 0, "wrong-notes cards": 53, "wrong-notes cards flagged": 53, "not-a-kind cards": 13, "not-a-kind cards flagged": 0,
  })
  assert.deepEqual(plain(V7.tokens("justice-of-the-peace")), ["justice", "peace"])
  assert.deepEqual(plain(V7.tokens("looms")), ["loom"])
  assert.deepEqual(plain(V7.tokens("gas")), ["gas"])
  assert.deepEqual(plain(V7.tokens("a-b")), ["a", "b"])
  assert.equal(V7.nameInNotes("justice-of-the-peace", "One of the judges of the lower courts."), false)
  assert.equal(V7.nameInNotes("justice-of-the-peace", "A Justice of the Peace is a judicial officer."), true)
  assert.equal(V7.nameInNotes("loom", ""), false)
})

test("pasted text is cut into notes as the training set's notes were cut", () => {
  assert.equal(port.notes.length, 25)
  for (const n of port.notes) assert.equal(V7.makeNotes(n.text), n.notes, n.title || JSON.stringify(n.text.slice(0, 40)))
  // real article openings and written edge cases both, and both kinds of result
  assert(port.notes.filter(n => n.title).length >= 12)
  assert(port.notes.some(n => n.notes.includes(" ... ")) && port.notes.some(n => n.text && !n.notes.includes(" ... ")))
  assert(port.notes.some(n => n.text && n.notes === ""), "a text that is all headings leaves no notes")
  // the opening is whole sentences up to 800 characters; a first sentence longer than that is cut at 1,000
  for (const n of port.notes) assert(Array.from(n.notes.split(" ... ")[0]).length <= 1000, n.title)
  assert.equal(V7.makeNotes(null), "")
  assert.equal(V7.makeNotes(undefined), "")
  assert.equal(V7.makeNotes("A sextant measures the angle between two visible objects."), "A sextant measures the angle between two visible objects.")
  // a word of the list counts only as a word of its own: Python's boundary, for every script's letters
  const opening = Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1} says a little more about the made thing and how people keep it.`).join(" ")
  const picked = last => V7.makeNotes(opening + " " + last).includes(" ... ")
  assert.equal(picked("Later models were built by Troughton in London and copied by others."), true)
  assert.equal(picked("Later models were rebuilt by Troughton in London and copied by others."), false)
  assert.equal(picked("Later models were built\u00e9 by Troughton in London and copied by others."), false)
  assert.equal(picked("It is used for many things, e.g. measuring angles between two landmarks."), false)
  assert.equal(picked("Others, e.g.Hadley and Godfrey, are credited with the first octants."), true)
  assert.equal(picked("Short one built here."), false, "a sentence under forty characters is not picked")
})

// ── how sure a vote is ───────────────────────────────────────────────────────────────────────────────────

const PREFIX_TOKENS = ['{"', "move", '":"', "judge", '","', "vote", '":"']
const sure = token => ({ token, logprob: -0.001, top: [{ token, logprob: -0.001 }, { token: "x", logprob: -9 }] })
/** A greedy reply's tokens: the opening, the vote's token with what else stood there, then the rest. */
function reply(voteToken, top, rest = ["ANCE", '","', "reasoning", '":"', "fine", '"}']) {
  const own = top.find(t => t.token === voteToken)
  return [...PREFIX_TOKENS.map(sure), { token: voteToken, logprob: own.logprob, top }, ...rest.map(sure)]
}

test("the vote's confidence is the scorer's number: P(ADVANCE) against P(STRIKE) at the vote's token", () => {
  assert.equal(PREFIX_TOKENS.join(""), V7.VOTE_PREFIX)
  assert.deepEqual(plain(V7.VOTE_TOKENS), { ADVANCE: "ADV", STRIKE: "ST" })
  assert.equal(port.votes.length, 12)
  for (const v of port.votes) {
    const advance = v.lp_advance >= v.lp_strike
    const top = [{ token: "ADV", logprob: v.lp_advance }, { token: "ST", logprob: v.lp_strike }].sort((a, b) => b.logprob - a.logprob)
    const read = V7.voteConfidence(reply(advance ? "ADV" : "ST", top, advance ? undefined : ["RIKE", '","', "reasoning", '":"', "[3 test] none", '"}']))
    assert.equal(read.vote, advance ? "ADVANCE" : "STRIKE")
    assert.equal(read.bound, false)
    assert(Math.abs(read.pAdvance - v.p_advance) < 1e-12, `${read.pAdvance} / ${v.p_advance}`)
  }
})

test("a vote whose other side was too improbable to be listed is read no surer than the truth", () => {
  const top = [{ token: "ADV", logprob: Math.log(0.97) }, { token: "AD", logprob: Math.log(0.02) }, { token: "Adv", logprob: Math.log(0.004) }, { token: "A", logprob: Math.log(0.003) }, { token: "adv", logprob: Math.log(0.002) }]
  const advance = V7.voteConfidence(reply("ADV", top))
  assert.equal(advance.vote, "ADVANCE")
  assert.equal(advance.bound, true)
  // STRIKE stood below every listed token, so at most 0.002: the true number is at least this one
  assert(Math.abs(advance.pAdvance - 0.97 / (0.97 + 0.002)) < 1e-12)
  const strike = V7.voteConfidence(reply("ST", top.map(t => ({ ...t, token: t.token === "ADV" ? "ST" : t.token === "adv" ? "st" : t.token })), ["RIKE", '"}']))
  assert.equal(strike.vote, "STRIKE")
  assert.equal(strike.bound, true)
  // and for a STRIKE the true number is at most this one
  assert(Math.abs(strike.pAdvance - 0.002 / (0.002 + 0.97)) < 1e-12)
})

test("no confidence is read from a reply that was sampled, that opens another way, or that votes in another token", () => {
  const top = [{ token: "ADV", logprob: Math.log(0.6) }, { token: "ST", logprob: Math.log(0.4) }]
  assert.equal(V7.voteConfidence(reply("ADV", top)).vote, "ADVANCE")
  // one token anywhere that was not the most probable one at its place
  const sampled = reply("ADV", top)
  sampled[sampled.length - 2] = { token: "fine", logprob: -2, top: [{ token: "good", logprob: -0.2 }, { token: "fine", logprob: -2 }] }
  assert.equal(V7.voteConfidence(sampled), null)
  assert.equal(V7.voteConfidence(reply("ST", top)), null, "the less probable vote was written: not greedy")
  // the opening is not the trained one
  assert.equal(V7.voteConfidence([sure('{"move": "judge", "vote": "'), { token: "ADV", logprob: top[0].logprob, top }]), null)
  assert.equal(V7.voteConfidence([sure('{"vote":"'), { token: "ADV", logprob: top[0].logprob, top }]), null)
  // the token at the vote's place is neither vote
  const other = [{ token: "INC", logprob: Math.log(0.9) }, { token: "ADV", logprob: Math.log(0.1) }]
  assert.equal(V7.voteConfidence(reply("INC", other)), null)
  // white space before the object is not part of the opening
  assert.equal(V7.voteConfidence([sure("\n"), ...reply("ADV", top)]).vote, "ADVANCE")
  for (const not of [null, [], "tokens", [{ token: "x" }], [{ token: "x", logprob: -1, top: [] }], [{ token: "x", logprob: -1, top: [{ token: "x" }] }]]) assert.equal(V7.voteConfidence(not), null)
  // the reply was cut before its vote
  assert.equal(V7.voteConfidence(PREFIX_TOKENS.map(sure)), null)
})

// ── what a STRIKE names ──────────────────────────────────────────────────────────────────────────────────

test("the lists' words and the grammar of a STRIKE's opening are the canon's", () => {
  const words = canon.law18b.strike.words
  assert.deepEqual(plain(V7.CHECKS.EDGE), Object.values(words.edge))
  assert.deepEqual(plain(V7.CHECKS.ENTRY), Object.values(words.filing))
  assert.deepEqual(Object.keys(words.edge), ["1", "2", "3", "4", "5"])
  assert.deepEqual(Object.keys(words.filing), ["1", "2", "3", "4", "5", "6", "7"])
  assert.equal(V7.STRIKE_HEAD.source, canon.law18b.strike.pattern.text)
  // the judge card names the same items in the same order
  assert(V7.TEMPLATES.JUDGE_EDGE.includes("Check (Law 18b-ii): " + V7.CHECKS.EDGE.map((word, at) => `${at + 1} ${word}`).join("; ") + "."))
})

test("a STRIKE's opening is read by the canon's grammar, on the act's own list, in the list's own words", () => {
  for (const s of port.strikes) {
    const items = V7.strikeItems(s.kind, V7.clean(s.reasoning))
    assert.deepEqual(items && plain(items), s.items, s.reasoning)
  }
  assert.equal(V7.strikeItems("EDGE", "[2 way] the wrong word for item 2"), null)
  assert.equal(V7.strikeItems("EDGE", "[2 direction: horizon] only the trailer takes a field"), null)
  assert.equal(V7.strikeItems("ENTRY", "[6 trailer: epoch] no such field"), null)
  assert.equal(V7.strikeItems("LABEL", "[1 word] no card, no list here"), null)
  assert.deepEqual(plain(V7.strikeItems("EDGE", "[4 object level; 5 sense] both")), [4, 5])
})

test("the code writes a STRIKE's opening from item numbers: ascending, each once, the list's words", () => {
  assert.equal(V7.strikeHead("ENTRY", [5]), "[5 carving]")
  assert.equal(V7.strikeHead("ENTRY", [7, 3, 7, 4]), "[3 name; 4 duplicate; 7 examples]")
  assert.equal(V7.strikeHead("EDGE", [4, 1]), "[1 type; 4 object level]")
  for (const [kind, numbers] of [["ENTRY", []], ["ENTRY", [8]], ["ENTRY", [0]], ["ENTRY", [1.5]], ["EDGE", [6]], ["LABEL", [1]], ["ENTRY", "5"], ["ENTRY", null]]) {
    assert.equal(V7.strikeHead(kind, numbers), "", JSON.stringify([kind, numbers]))
  }
  for (const [kind, numbers] of [["ENTRY", [1, 2, 3, 4, 5, 6, 7]], ["EDGE", [1, 2, 3, 4, 5]], ["ENTRY", [6]]]) {
    const head = V7.strikeHead(kind, numbers)
    assert.match(head, V7.STRIKE_HEAD)
    assert.deepEqual(plain(V7.strikeItems(kind, head + " words")), numbers)
  }
})
