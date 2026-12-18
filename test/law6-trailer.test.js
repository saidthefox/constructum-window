import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

// The window finds the Law 6 trailer exactly where the door does (filing fixes, 2026-10-14). The
// window's reader lives inline in index.html between law6 markers; this file holds it to the door.
// The window does not run the door's regex (it backtracks super-linearly: seconds on a run of
// spaces); law6Match reads the same language in linear time, and this file holds it to the regex.

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
const begin = html.indexOf("/* law6:begin */")
const end = html.indexOf("/* law6:end */")
assert(begin > 0 && end > begin, "index.html carries the law6 block")
const windowLaw6 = new Function(`${html.slice(begin, end)}\nreturn { law6Match, law6Trailer, LAW6_WORDS_A17 }`)()

// ── The door, verbatim: constructum src/core/definitions.ts at b6fc57e (production since
// release 45; Amendment 16 Part G). Types dropped; nothing else changed. This is the specification
// the window's reader is held to; with SYSTEMA_APP_DIR set, the last test holds it to the door's
// current behaviour as well.
const TRAILER = /\[\s*formal\s*:\s*([^|\]]*?)\s*\|\s*substrate\s*:\s*([^|\]]*?)\s*\|\s*horizon\s*:\s*([^|\]]*?)\s*\|\s*explicit\s*:\s*([^|\]]*?)\s*\|\s*epoch\s*:\s*([^|\]]*?)\s*\]\s*$/i
// Amendment 17 (Part G item 5): the same pattern without its epoch field, which the A17 core's one-pass
// finder reads (src/core/definitions.ts findTrailerA17; the trailer vectors hold it to the core's answers).
const TRAILER4 = /\[\s*formal\s*:\s*([^|\]]*?)\s*\|\s*substrate\s*:\s*([^|\]]*?)\s*\|\s*horizon\s*:\s*([^|\]]*?)\s*\|\s*explicit\s*:\s*([^|\]]*?)\s*\]\s*$/i
const SUBSTRATES = new Set(["mind", "behavior", "matter"])
const HORIZONS = new Set(["a moment", "hours", "a life", "generations", "centuries", "as-long-as-us"])
function trailerError(body) {
  const shape = "[formal: <latin> | substrate: mind|behavior|matter | horizon: a moment|hours|a life|generations|centuries|as-long-as-us | explicit: yes|no | epoch: 0.NN]"
  const m = TRAILER.exec(body)
  if (!m) return `a definition ends with the Law 6 trailer: ${shape}`
  const [, formal, substrate, horizon, explicit, epoch] = m
  if (!formal) return "the Law 6 trailer's formal name is empty"
  if (!SUBSTRATES.has(substrate.toLowerCase())) return `Law 6 substrate is mind, behavior or matter — not "${substrate}"`
  if (!HORIZONS.has(horizon.toLowerCase())) return `Law 6 horizon is one of: ${[...HORIZONS].join(", ")} — not "${horizon}"`
  if (!/^(yes|no)$/i.test(explicit)) return `Law 6 explicit is yes or no — not "${explicit}"`
  if (!/^0\.\d\d$/.test(epoch)) return `Law 6 epoch is 0.NN — not "${epoch}"`
  return null
}

// The split the window used before 2026-10-14, kept here only to show what changed.
const OLD_SPLIT = /\[formal:[^\]]*\]\s*$/

const PREFIXES = [
  "",
  "A ledger that persists by being copied.",
  "A ledger [with brackets] that persists.",
  "Earlier [formal: res prima | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10] then prose.",
  "A filter whose gain |H(jw)| and divergence D[P||Q] are named.",
  "First line.\nSecond line.\n\nThird paragraph.",
  "Prose ending in a pipe |",
  "Unicode — café, naïve, 漢字, עברית.",
]
const FIELD = {
  formal: ["res publica", "Res Publica", "", "  ", "<latin>", "a [b", "x\ny"],
  substrate: ["mind", "Mind", "BEHAVIOR", "matter", "language", "", "mind "],
  horizon: ["a moment", "A Moment", "as-long-as-us", "as long as us", "hours", "centuries", ""],
  explicit: ["yes", "No", "YES", "true", ""],
  epoch: ["0.01", "0.52", "1.00", "0.5", "0.123", ".12", "", "0.1O"],
}
const SUFFIXES = ["", "\n", "  \n\t", " trailing words", ".", "]", "\n[formal: x | substrate: mind | horizon: hours | explicit: yes | epoch: 0.01]"]
const SHAPES = [
  f => `[formal: ${f.formal} | substrate: ${f.substrate} | horizon: ${f.horizon} | explicit: ${f.explicit} | epoch: ${f.epoch}]`,
  f => `[formal:${f.formal}|substrate:${f.substrate}|horizon:${f.horizon}|explicit:${f.explicit}|epoch:${f.epoch}]`,
  f => `[ FORMAL : ${f.formal} | Substrate : ${f.substrate} | HORIZON: ${f.horizon} | Explicit: ${f.explicit} | Epoch: ${f.epoch} ]`,
  f => `[formal: ${f.formal} | substrate: ${f.substrate} | horizon: ${f.horizon} | explicit: ${f.explicit}]`,
  f => `[substrate: ${f.substrate} | formal: ${f.formal} | horizon: ${f.horizon} | explicit: ${f.explicit} | epoch: ${f.epoch}]`,
  f => `[formal: ${f.formal} | substrate: ${f.substrate} | horizon: ${f.horizon} | explicit: ${f.explicit} | epoch: ${f.epoch} | extra: 1]`,
  f => `(formal: ${f.formal} | substrate: ${f.substrate} | horizon: ${f.horizon} | explicit: ${f.explicit} | epoch: ${f.epoch})`,
  f => `[formal: ${f.formal}\n| substrate: ${f.substrate}\n| horizon: ${f.horizon}\n| explicit: ${f.explicit}\n| epoch: ${f.epoch}]`,
]

// A deterministic spread over the cross product: every shape, prefix and suffix meets every value
// of every field at least once, without the full 8 × 7^5 × … product.
function* bodies() {
  const keys = Object.keys(FIELD)
  let n = 0
  for (const shape of SHAPES) {
    for (const prefix of PREFIXES) {
      for (const suffix of SUFFIXES) {
        for (const key of keys) {
          for (const value of FIELD[key]) {
            const fields = Object.fromEntries(keys.map((k, i) => [k, FIELD[k][(n + i) % FIELD[k].length]]))
            fields[key] = value
            n++
            for (const join of [" ", "\n", ""]) yield `${prefix}${prefix ? join : ""}${shape(fields)}${suffix}`
          }
        }
      }
    }
  }
}

// Random bodies built from the trailer's own tokens, for shapes nobody thought to write down.
function* fuzz(count) {
  let seed = 0x5eed
  const rand = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const tokens = ["[", "]", "|", ":", " ", "  ", "\n", "formal", "FORMAL", "substrate", "horizon", "explicit", "epoch",
    "mind", "Matter", "behavior", "a moment", "hours", "as-long-as-us", "yes", "no", "0.", "01", "0.42", "1.00",
    "res", "word", "e.g.", ";", "not", "é", "ß"]
  for (let i = 0; i < count; i++) {
    const length = 1 + rand(40)
    let body = ""
    for (let t = 0; t < length; t++) body += tokens[rand(tokens.length)]
    if (rand(3) === 0) body += `[formal: ${["res", ""][rand(2)]} | substrate: ${["mind", "Mind", "x"][rand(3)]} | horizon: ${["hours", "a life"][rand(2)]} | explicit: ${["yes", "no", "maybe"][rand(3)]} | epoch: ${["0.01", "1.00"][rand(2)]}]${["", " ", "x"][rand(3)]}`
    yield body
  }
}

// ── bodies ──────────────────────────────────────────────────────────────────────────────────
// JavaScript's \s (ASCII and Unicode), and, rarely, characters near it that are not \s to
// JavaScript (U+180E, U+200B, U+0085, U+001C); letters whose case partner is an ASCII keyword letter only
// under Unicode folding (dotless i, dotted I, long s, Kelvin sign); astral and lone surrogates.
const SPACES = [" ", " ", " ", "\t", "\n", "\r", "\v", "\f", "\u00a0", "\u1680", "\u2000", "\u2007", "\u200a",
  "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"]
const NOT_SPACES = ["\u180e", "\u200b", "\u0085", "\u001c"]
const ODD = ["ı", "İ", "ſ", "\u212a", "K", "k", "é", "ß", "ﬁ", "𝐀", "\ud800", "\udc00"]
const KEYWORDS = ["formal", "substrate", "horizon", "explicit", "epoch"]
// per field, values the door accepts and values it refuses
const RIGHT = [["res publica", "Res", "a [b"], ["mind", "Matter", "BEHAVIOR"], ["a moment", "A Life", "hours", "as-long-as-us"],
  ["yes", "No"], ["0.42", "0.07"]]
const WRONG = [[""], ["language", "mind|behavior"], ["forever"], ["maybe", "ye\u017f"], ["1.00", "0.5", ".12"]]
const VALUES = ["res publica", "Res", "mind", "Matter", "BEHAVIOR", "language", "a moment", "A Life", "hours",
  "as-long-as-us", "yes", "No", "maybe", "yeſ", "0.42", "0.07", "1.00", "0.5", "e.g.: a; b", "not: c"]

function generator(seed) {
  const rand = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n }
  const pick = list => list[rand(list.length)]
  const mixCase = word => [...word].map(c => (rand(3) === 0 ? c.toUpperCase() : c)).join("")
  const unfold = word => {
    const swap = { s: "ſ", i: "ı", I: "İ", S: "ſ" }
    const at = [...word].findIndex(c => swap[c])
    return at === -1 ? `${word}\u212a` : word.slice(0, at) + swap[word[at]] + word.slice(at + 1)
  }
  // at most two spaces at a time: the regex's time grows with the product of its fields' space
  // runs, and every body here is also put to the regex
  const ws = () => {
    let s = ""
    for (let i = [0, 0, 1, 1, 2][rand(5)]; i > 0; i--) s += rand(60) === 0 ? pick(NOT_SPACES) : pick(SPACES)
    return s
  }
  const atom = () => {
    const r = rand(20)
    if (r < 4) return "[]|:"[rand(4)]
    if (r < 7) return ws() || " "
    if (r < 9) return mixCase(pick(KEYWORDS))
    if (r < 10) return pick([...ODD, ...NOT_SPACES])
    if (r < 14) return "abcxyz019.-;"[rand(12)]
    return pick(VALUES)
  }
  const junk = max => { let s = ""; for (let i = rand(max); i > 0; i--) s += atom(); return s }
  // something shaped like a trailer: each separator, keyword and colon is sometimes wrong, and
  // each value is usually one the field takes (or nearly)
  const trailerish = noise => {
    const odds = n => rand(Math.max(2, Math.floor(n / noise))) === 0
    const fair = rand(2) === 0 // mostly values the door takes
    let s = odds(40) ? pick(["(", "", "[["]) : "["
    for (let f = 0; f < 5; f++) {
      if (f > 0) s += odds(40) ? pick(["]", "", "||", ";"]) : "|"
      let key = odds(60) ? pick(KEYWORDS) : KEYWORDS[f]
      if (rand(3) === 0) key = mixCase(key)
      if (odds(60)) key = unfold(key)
      if (odds(80)) key = key.slice(0, -1)
      s += ws() + key + ws() + (odds(60) ? pick(["", ";", "|"]) : ":")
      const r = rand(10)
      const value = fair ? pick(rand(16) ? RIGHT[f] : WRONG[f])
        : r < 6 ? pick(rand(2) ? RIGHT[f] : WRONG[f]) : r < 8 ? pick(VALUES) : junk(4).replace(odds(20) ? /$^/ : /[|\]]/g, "x")
      s += ws() + value + ws()
    }
    if (odds(50)) s += "| extra: 1"
    return s + (odds(40) ? pick(["|", "", "]]", ")"]) : "]") + ws()
  }
  return () => {
    const noise = pick([1, 1, 2, 4, 8])
    let s = ""
    for (let parts = rand(3); parts > 0; parts--) s += rand(3) === 0 ? junk(10) : trailerish(noise)
    s += rand(8) === 0 ? junk(6) : trailerish(noise)
    if (rand(10) === 0) s += junk(3)
    return s + (rand(3) === 0 ? ws() : "")
  }
}

const VALID = "[formal: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]"
const TARGETED = [
  "", " ", "[", "]", "[]", "|", ":", "\u2028", VALID, ` ${VALID} `, `${VALID}\n\t\u3000\ufeff`, `${VALID} x`, `${VALID}.`,
  // several "[" starts: the leftmost that walks to the end is the match
  `[[[${VALID.slice(1)}`, `[ [${VALID.slice(1)}`, `[formal: x ${VALID}`, `[formal: x [formal: y | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]`,
  // a broken trailer before a valid one, and a valid one before text
  `[formal: a | substrate: b] ${VALID}`, `${VALID} [formal: a | substrate: b]`, `${VALID}]`, `${VALID}]]`, `${VALID}|`,
  `[formal: a | substrate: b | horizon: c | explicit: d | epoch: e|]`, `[formal: a | substrate: b | horizon: c | explicit: d | epoch: e`,
  // empty and space-only fields, no spaces at all, spaces everywhere the pattern allows them
  "[formal:|substrate:|horizon:|explicit:|epoch:]", "[formal: \u2028 |substrate:\t|horizon:\u00a0|explicit:\ufeff|epoch:\u3000]",
  "[formal:res|substrate:mind|horizon:hours|explicit:yes|epoch:0.10]",
  "[ \u2029FORMAL\u3000:\u00a0res publica\ufeff|\nSubStrate\t: MIND \r|\v hOrIzOn\f:a moment| EXPLICIT :No |Epoch :0.99\u205f]\u2028\u2029 ",
  // four fields, six fields, out of order, a keyword cut short or folded
  "[formal: res | substrate: mind | horizon: hours | explicit: yes]",
  "[formal: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10 | extra: 1]",
  "[substrate: mind | formal: res | horizon: hours | explicit: yes | epoch: 0.10]",
  "[forma: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal: res | ſubstrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal: res | substrate: mind | horızon: hours | explicit: yes | epoch: 0.10]",
  "[formal: res | substrate: mind | horİzon: hours | explicit: yes | epoch: 0.10]",
  "[formal: res | substrate: mind | horizon: hours | explicit: yeſ | epoch: 0.10]",
  "[formal res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal:: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  // characters that are not \s to JavaScript, around the keywords and in the fields
  "[\u200bformal: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal\u180e: res | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal: \u0085res\u0085 | substrate: \u001cmind | horizon: hours | explicit: yes | epoch: 0.10\u200b]",
  "[formal: 𝐀 \ud800 | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  // brackets and colons inside fields
  "[formal: a [b: c | substrate: mind | horizon: hours | explicit: yes | epoch: 0.10]",
  "[formal: a: b | substrate: mind: x | horizon: hours | explicit: yes | epoch: 0.10: 0.11]",
]

// m.index and m[1..5] of the door's regex, in law6Match's shape
const byRegex = body => {
  const m = TRAILER.exec(body)
  return m ? { index: m.index, fields: m.slice(1) } : null
}


test("the window reads the door's trailer: the same match, index and captures as the door's regex", () => {
  const stats = { bodies: 0, matched: 0, emptyField: 0, spacedField: 0, laterStart: 0, accepted: 0 }
  const next = generator(0x1a56)
  for (const body of [...TARGETED, ...bodies(), ...fuzz(20000), ...Array.from({ length: 40000 }, next)]) {
    const expected = byRegex(body)
    assert.deepEqual(windowLaw6.law6Match(body), expected, JSON.stringify(body))
    stats.bodies++
    if (!expected) continue
    stats.matched++
    if (expected.fields.includes("")) stats.emptyField++
    if (expected.fields.some(field => /\s/.test(field))) stats.spacedField++
    if (body.indexOf("[") < expected.index) stats.laterStart++
    if (trailerError(body) === null) stats.accepted++
  }
  // a real spread: matches and misses, empty fields, inner spaces, matches that are not the first "["
  assert(stats.matched > 10000 && stats.bodies - stats.matched > 30000, JSON.stringify(stats))
  assert(stats.emptyField > 1000 && stats.spacedField > 1000 && stats.laterStart > 1000 && stats.accepted > 2000, JSON.stringify(stats))
})

test("the window reads every JavaScript space as the regex does, one character at a time", () => {
  for (let code = 0; code < 0x10000; code++) {
    const c = String.fromCharCode(code)
    for (const after of ["", c]) {
      const body = `[formal:${c}res${c}|${c}substrate${c}:mind|horizon:hours|explicit:yes|epoch:0.10]${after}`
      assert.deepEqual(windowLaw6.law6Match(body), byRegex(body), `U+${code.toString(16)}`)
    }
  }
})

test("the keywords match in ASCII case only, as /i without u does", () => {
  // every code unit whose case mapping touches a keyword letter, and the usual suspects besides
  const letters = new Set(KEYWORDS.join(""))
  const related = c => [c.toLowerCase(), c.toUpperCase(), c.toUpperCase().toLowerCase(), c.toLowerCase().toUpperCase()]
    .some(x => letters.has(x) || letters.has(x.toLowerCase()))
  const suspects = []
  for (let code = 0; code < 0x10000; code++) if (related(String.fromCharCode(code))) suspects.push(String.fromCharCode(code))
  suspects.push(...ODD)
  assert(suspects.includes("ſ") && suspects.includes("ı") && suspects.includes("E"), suspects.join(""))
  for (const c of suspects) {
    for (const word of KEYWORDS) {
      for (let at = 0; at < word.length; at++) {
        const fields = KEYWORDS.map(k => (k === word ? k.slice(0, at) + c + k.slice(at + 1) : k))
        const body = `[${fields.map(k => `${k}: x`).join(" | ")}]`
        assert.deepEqual(windowLaw6.law6Match(body), byRegex(body), `${word} with U+${c.charCodeAt(0).toString(16)} at ${at}`)
      }
    }
  }
})

test("the window splits every body where the door finds its trailer, and nowhere else", () => {
  let accepted = 0, refusedWithTrailer = 0, noTrailer = 0, count = 0
  for (const body of [...bodies(), ...fuzz(20000)]) {
    const read = windowLaw6.law6Trailer(body)
    // Amendment 16's five fields, or Amendment 17's four (below)
    const m = TRAILER.exec(body) || TRAILER4.exec(body)
    assert.equal(Boolean(read.trailer), Boolean(m), `split disagreement on ${JSON.stringify(body)}`)
    if (m) {
      assert.equal(read.trailer, m[0].trim())
      assert.equal(read.body, body.slice(0, m.index).trim())
    } else {
      assert.equal(read.body, body.trim())
    }
    // Whatever the door says of the fields, it has read the same trailer the window shows.
    const door = trailerError(body)
    if (door === null) accepted++
    else if (TRAILER.exec(body)) refusedWithTrailer++
    else noTrailer++
    count++
  }
  assert(count > 20000 && accepted > 500 && refusedWithTrailer > 500 && noTrailer > 500,
    `a real spread: ${count} bodies, ${accepted} accepted, ${refusedWithTrailer} refused on a field, ${noTrailer} with no trailer`)
})

test("a trailer the door accepts is shown as the trailer, whatever its case or spacing", () => {
  const read = windowLaw6.law6Trailer("A ledger.\n[Formal: Res Publica | Substrate: Mind | Horizon: A Moment | Explicit: Yes | Epoch: 0.07]\n")
  assert.equal(trailerError("A ledger.\n[Formal: Res Publica | Substrate: Mind | Horizon: A Moment | Explicit: Yes | Epoch: 0.07]\n"), null)
  assert.deepEqual(read, {
    body: "A ledger.",
    trailer: "[Formal: Res Publica | Substrate: Mind | Horizon: A Moment | Explicit: Yes | Epoch: 0.07]",
  })
  assert.deepEqual(windowLaw6.law6Trailer("no trailer here"), { body: "no trailer here", trailer: "" })
  assert.deepEqual(windowLaw6.law6Trailer(undefined), { body: "", trailer: "" })
})

test("the cases the old split got wrong now read as the door reads them", () => {
  // Accepted by the door (amendment16.test.ts proves this shape), shown as body text before.
  const capitalised = "A thing.\n[Formal: Res | Substrate: Mind | Horizon: Hours | Explicit: Yes | Epoch: 0.10]"
  assert.equal(trailerError(capitalised), null)
  assert.equal(OLD_SPLIT.test(capitalised), false)
  assert.equal(windowLaw6.law6Trailer(capitalised).trailer, "[Formal: Res | Substrate: Mind | Horizon: Hours | Explicit: Yes | Epoch: 0.10]")
  const spaced = "A thing. [ formal : res | substrate : mind | horizon : hours | explicit : yes | epoch : 0.10 ]"
  assert.equal(trailerError(spaced), null)
  assert.equal(OLD_SPLIT.test(spaced), false)
  assert.equal(windowLaw6.law6Trailer(spaced).body, "A thing.")
  // Not a Law 6 trailer to the door (fields out of order, a list where one word belongs, a sixth
  // field — the last two shapes stand in the record): no longer split off as one.
  for (const body of [
    "A thing. [formal: res | horizon: hours | substrate: mind | explicit: yes | epoch: 0.10]",
    "A thing. [formal: res | substrate: mind|behavior | horizon: generations | explicit: yes | epoch: 0.01]",
    "A thing. [formal: res | substrate: mind | horizon: centuries | as-long-as-us: no | explicit: yes | epoch: 0.71]",
  ]) {
    assert.notEqual(trailerError(body), null)
    assert.equal(OLD_SPLIT.test(body), true)
    assert.equal(windowLaw6.law6Trailer(body).trailer, "")
    assert.equal(windowLaw6.law6Trailer(body).body, body)
  }
  // No epoch was no trailer to Amendment 16's door; it is Amendment 17's trailer, and is split off as one.
  assert.deepEqual(windowLaw6.law6Trailer("A thing. [formal: res | substrate: mind | horizon: hours | explicit: yes]"),
    { body: "A thing.", trailer: "[formal: res | substrate: mind | horizon: hours | explicit: yes]" })
})

test("the page splits every definition with the door's parser, and no other", () => {
  assert(!html.includes(".match(/\\[formal:"), "the old case-sensitive split is gone")
  assert(html.includes("law6Trailer(v.body)"), "the construct page's versions use the door's parser")
  assert(html.includes("law6Trailer(def.body)"), "the entry panel uses the door's parser")
})

// ── time ────────────────────────────────────────────────────────────────────────────────────
// Each shape is a function of the body's length: at a few dozen characters the regex still
// answers quickly and the window must agree with it; at the door's 8,000 the window must answer
// in well under 50 ms (a stored definition is at most that long; the page reads many).
const LIMIT = 8000
const fill = (size, head, unit, tail = "") => {
  const room = Math.max(0, size - head.length - tail.length)
  return head + unit.repeat(Math.ceil(room / unit.length)).slice(0, room) + tail
}
const S16 = " ".repeat(16)
const spaceFields = size => {
  const each = " ".repeat(Math.max(0, Math.floor((size - 46) / 5)))
  return `[formal:${each}|substrate:${each}|horizon:${each}|explicit:${each}|epoch:${each}]`
}
const PATHOLOGICAL = {
  "spaces after substrate:": size => fill(size, "[formal: a | substrate: ", " "),
  "spaces after epoch:": size => fill(size, "[formal: a | substrate: b | horizon: c | explicit: d | epoch: ", " "),
  "Unicode spaces after formal:": size => fill(size, "[formal:", "\u2028\u00a0\u3000\ufeff\t"),
  "runs of 16 spaces between the parts": size => fill(size, "", `[formal:${S16}a${S16}|${S16}substrate:${S16}b${S16}|${S16}horizon:${S16}`),
  "runs of 16 spaces around every part, no end": size => fill(size, "", `[${S16}formal${S16}:${S16}|${S16}substrate${S16}:${S16}|${S16}horizon${S16}:${S16}|${S16}explicit${S16}:${S16}|${S16}epoch${S16}:${S16}`),
  "a trailer of space-only fields": spaceFields,
  "a trailer of space-only fields, then a letter": size => `${spaceFields(size - 1)}x`,
  "a trailer followed by spaces and a letter": size => fill(size, VALID, " ", "x"),
  "broken trailers before a valid one": size => fill(size, "", "[formal: a | substrate: b | horizon: c ", VALID),
  "valid trailers, each followed by text": size => fill(size, "", `${VALID} x `),
  "only [": size => "[".repeat(size),
  "only [formal:": size => fill(size, "", "[formal:"),
  "only |": size => "|".repeat(size),
  "only ]": size => "]".repeat(size),
  "only spaces": size => " ".repeat(size),
  "spaces then ]": size => fill(size, "", " ", "]"),
}

test("on the shapes that froze the regex, the window still gives the regex's answer", () => {
  for (const [shape, make] of Object.entries(PATHOLOGICAL)) {
    for (const size of [1, 20, 40, 60]) { // the space-only trailer and a letter: 2.6 s at 90
      const body = make(size)
      assert.deepEqual(windowLaw6.law6Match(body), byRegex(body), `${shape} at ${size}: ${JSON.stringify(body)}`)
    }
  }
})

function slowest(fn, body) {
  fn(body) // warm
  let worst = 0
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now()
    fn(body)
    worst = Math.max(worst, performance.now() - t0)
  }
  return worst
}

test("the window reads those shapes in linear time at the door's 8,000-character bound", () => {
  for (const [shape, make] of Object.entries(PATHOLOGICAL)) {
    const body = make(LIMIT)
    assert(body.length > LIMIT - 50 && body.length <= LIMIT, `${shape}: ${body.length}`)
    const ms = slowest(windowLaw6.law6Trailer, body)
    assert(ms < 50, `law6Trailer on "${shape}" took ${ms.toFixed(1)} ms`)
  }
  assert.deepEqual(windowLaw6.law6Match(PATHOLOGICAL["a trailer of space-only fields"](LIMIT)), { index: 0, fields: ["", "", "", "", ""] })
  assert.equal(windowLaw6.law6Match(PATHOLOGICAL["a trailer of space-only fields, then a letter"](LIMIT)), null)
  // far past the bound too: a body the door would refuse for its length is still read quickly
  assert(slowest(windowLaw6.law6Trailer, PATHOLOGICAL["spaces after substrate:"](200000)) < 200)
  assert(slowest(windowLaw6.law6Trailer, PATHOLOGICAL["runs of 16 spaces around every part, no end"](200000)) < 200)
})

// ── the window under Amendment 17: the four-field trailer ──────────────────────────────────────
// A definition filed under Amendment 17 ends with four fields; the page splits it off as it splits a
// five-field one (law6Trailer tries both; no body ends with both).
const byRegex4 = body => {
  const m = TRAILER4.exec(body)
  return m ? { index: m.index, fields: m.slice(1) } : null
}
const EPOCH_FIELD = /\s*\|\s*epoch\s*:[^|\]]*/gi
const both = list => list.flatMap(body => { const four = body.replace(EPOCH_FIELD, ""); return four === body ? [body] : [body, four] })

test("the window reads Amendment 17's trailer as the door's pattern does, and splits it off", () => {
  const stats = { bodies: 0, four: 0, five: 0 }
  for (const body of both([...TARGETED, ...bodies(), ...fuzz(20000), ...Array.from({ length: 30000 }, generator(0x417))])) {
    const four = byRegex4(body), five = byRegex(body)
    assert.deepEqual(windowLaw6.law6Match(body, windowLaw6.LAW6_WORDS_A17), four, JSON.stringify(body))
    assert(!(four && five), `both trailers end ${JSON.stringify(body)}`)
    const read = windowLaw6.law6Trailer(body)
    const m = TRAILER.exec(body) || TRAILER4.exec(body)
    assert.equal(read.trailer, m ? m[0].trim() : "", JSON.stringify(body))
    assert.equal(read.body, m ? body.slice(0, m.index).trim() : body.trim(), JSON.stringify(body))
    stats.bodies++
    if (four) stats.four++
    if (five) stats.five++
  }
  assert(stats.four > 10000 && stats.five > 10000, JSON.stringify(stats))
  for (const [shape, make] of Object.entries(PATHOLOGICAL)) {
    for (const body of both([1, 20, 40, 60].map(make))) {
      assert.deepEqual(windowLaw6.law6Match(body, windowLaw6.LAW6_WORDS_A17), byRegex4(body), `${shape}: ${JSON.stringify(body)}`)
    }
    for (const body of both([make(LIMIT)])) assert(slowest(windowLaw6.law6Trailer, body) < 50, shape)
  }
  const filed = "A ledger kept by copying. e.g.: the Medici ledgers; Pacioli's Summa | not: a tally stick\n[Formal: Tabula | Substrate: Mind | Horizon: Centuries | Explicit: Yes]\n"
  assert.deepEqual(windowLaw6.law6Trailer(filed), {
    body: "A ledger kept by copying. e.g.: the Medici ledgers; Pacioli's Summa | not: a tally stick",
    trailer: "[Formal: Tabula | Substrate: Mind | Horizon: Centuries | Explicit: Yes]",
  })
})

test("the window finds the four-field trailer where the A17 core did (the trailer vectors)", () => {
  const five = JSON.parse(readFileSync(new URL("./fixtures/trailer_vectors.json", import.meta.url), "utf8")).vectors.map(v => v[0])
  const { vectors } = JSON.parse(readFileSync(new URL("./fixtures/trailer4_vectors.json", import.meta.url), "utf8"))
  let found = 0
  for (const [source, start, fields] of vectors) {
    const body = source[0] === "t" ? five[source[1]] : source[1]
    // the vectors count code points (Python's indexes); the page counts UTF-16 units
    const index = start === null ? null : [...body].slice(0, start).join("").length
    assert.deepEqual(windowLaw6.law6Match(body, windowLaw6.LAW6_WORDS_A17), start === null ? null : { index, fields }, JSON.stringify(body).slice(0, 300))
    if (start !== null) found++
  }
  assert(found > 800, found)
})

// Run with SYSTEMA_APP_DIR pointing at a constructum checkout (with its node_modules) to hold
// the copy above to the door's current behaviour: the door's own trailerError, loaded from its
// source, answers every body here as the copy does. Behaviour, not text: the door may read the
// trailer without its regex (it backtracks), and must still give the regex's answers. Every body is
// short enough for a regex-reading door to answer quickly.
const appDir = process.env.SYSTEMA_APP_DIR || ""
const appDefinitions = appDir ? join(appDir, "src/core/definitions.ts") : ""
async function loadDoor() {
  let esbuild
  try {
    esbuild = createRequire(join(appDir, "package.json"))("esbuild")
  } catch (error) {
    assert.fail(`the door is TypeScript, loaded with the checkout's own esbuild: run npm ci in ${appDir} (${error.message})`)
  }
  const built = esbuild.buildSync({
    entryPoints: [appDefinitions], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent",
  })
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`)
}
test("the door's current trailerError answers every body as the copy does", { skip: !appDefinitions || !existsSync(appDefinitions) ? "set SYSTEMA_APP_DIR to compare" : false }, async () => {
  const door = await loadDoor()
  assert.equal(typeof door.trailerError, "function", "the door still exports trailerError")
  const next = generator(0xd00f)
  const answers = new Set()
  for (const body of [...TARGETED, ...bodies(), ...fuzz(20000), ...Array.from({ length: 40000 }, next),
    ...Object.values(PATHOLOGICAL).flatMap(make => [1, 20, 40, 60].map(make))]) {
    const said = trailerError(body)
    assert.equal(door.trailerError(body), said, JSON.stringify(body))
    answers.add(said === null ? "accepted" : said.split(/ — | is | trailer[:']/)[0])
  }
  assert.equal(answers.size, 7, [...answers].join(" / "))
})

// ── the reference runner under Amendment 17 ──────────────────────────────────────────────────
// public/runner.py files a new entry and its first definition as one filing (Law 5): one call, which the
// door checks whole and refuses whole, free. Its precheck still asks the door's questions about the
// definition (runner.definition_door_error), so a lost filing costs no turn, and must answer every body as
// POST /api/entries does, in its words (app b047310 src/app/api/entries/route.ts): a non-empty
// definitionBody of at most 8,000 characters (JavaScript's length); then, on the body trimmed, the A17
// core's trailerError(body, 4) — the four-field trailer, one that still carries an epoch refused with its fix
// (Part G item 5) — wrapped " (Amendment 17)"; then the app's guard, a formal name of at most 200 characters
// (the lead's decision: the guard keeps TRAILER_FORMAL_MAX in four-field mode). Law 6b's clause is the door's
// alone. The runner is held to the core's own answers (test/fixtures/trailer4_vectors.json, the toolbox's
// copy) and, on every body generated above, to the core's pattern: the expression above without its epoch
// field, which is what the A17 core's one-pass finder reads (src/core/definitions.ts findTrailerA17).
const canon = JSON.parse(readFileSync(new URL("./fixtures/a17-canon.json", import.meta.url), "utf8"))
const RUNNER = fileURLToPath(new URL("../public/runner.py", import.meta.url))
const EPOCH_DROPPED = 'Law 6: the trailer no longer carries an epoch — drop "| epoch: 0.NN"'
function trailerError4(body) {
  const m = TRAILER4.exec(body)
  if (!m) return TRAILER.exec(body) ? EPOCH_DROPPED : `a definition ends with the Law 6 trailer: ${canon.trailer.shape.text}`
  const [, formal, substrate, horizon, explicit] = m
  if (!formal) return "the Law 6 trailer's formal name is empty"
  if (!SUBSTRATES.has(substrate.toLowerCase())) return `Law 6 substrate is mind, behavior or matter — not "${substrate}"`
  if (!HORIZONS.has(horizon.toLowerCase())) return `Law 6 horizon is one of: ${[...HORIZONS].join(", ")} — not "${horizon}"`
  if (!/^(yes|no)$/i.test(explicit)) return `Law 6 explicit is yes or no — not "${explicit}"`
  return null
}
const EMPTY = "definitionBody must be a non-empty string — the full definition text (parameters + persistence mechanism) ending with the Law 6 display trailer" +
  `, with the Law 6b examples clause immediately before it: ${canon.examplesClause.shape.text}`
const tooLong = body => body.length <= 8000 ? null
  : `definitionBody is ${body.length} characters; the limit is 8000. Say it shorter — the record keeps what you file, exactly as you file it.`
const formalBound = formal => formal.length <= 200 ? null : canon.leadDecisions.formalBound.text.replace("{n}", formal.length)
function route(body) {
  if (typeof body !== "string" || !body.trim()) return EMPTY
  const big = tooLong(body)
  if (big) return big
  const filed = body.trim()
  const why = trailerError4(filed)
  return why ? `${why} (Amendment 17)` : formalBound(TRAILER4.exec(filed)[1])
}

// Every body is answered in one Python process: JSON in, JSON out (lone surrogates survive both ways).
function runnerAnswers(list) {
  const script = [
    "import importlib.util, json, sys",
    "spec = importlib.util.spec_from_file_location('systema_runner', sys.argv[1])",
    "runner = importlib.util.module_from_spec(spec); spec.loader.exec_module(runner)",
    "bodies = json.loads(sys.stdin.buffer.read().decode('utf-8'))",
    "sys.stdout.write(json.dumps([runner.definition_door_error(b) for b in bodies]))",
  ].join("\n")
  const run = spawnSync("python3", ["-B", "-c", script, RUNNER], { input: JSON.stringify(list), maxBuffer: 1 << 28 })
  assert.equal(run.status, 0, String(run.stderr))
  const answers = JSON.parse(run.stdout)
  assert.equal(answers.length, list.length)
  return answers
}

const VALID4 = "[formal: res | substrate: mind | horizon: hours | explicit: yes]"
const CLAUSE = "e.g.: the Medici ledgers; Pacioli's Summa | not: a tally stick"
const astral = "\u{1d400}"
const GUARDED = [
  // the epoch kept, whatever its fields hold; and the same bodies without it
  `A ledger. ${CLAUSE} ${VALID}`, `A ledger. ${CLAUSE} [formal: | substrate: rock | horizon: never | explicit: maybe | epoch: 1]`,
  `A ledger. ${CLAUSE} ${VALID4}`, `A ledger. ${CLAUSE} [formal: | substrate: rock | horizon: never | explicit: maybe]`,
  // two openings: the five-field guard's rule, which the four-field door does not keep
  `[formal: x ${VALID4}`, `Unlike ${VALID4}, a ledger. ${VALID4}`, `Unlike [ FORMAL :x], a ledger. ${CLAUSE} ${VALID4}`,
  // formal names at the guard's bound, in JavaScript's length (an astral letter counts two)
  ...[199, 200, 201].map(n => `A ledger. ${CLAUSE} [formal: ${"t".repeat(n)} | substrate: mind | horizon: hours | explicit: yes]`),
  ...[99, 100, 101].map(n => `A ledger. ${CLAUSE} [formal: ${astral.repeat(n)} | substrate: mind | horizon: hours | explicit: yes]`),
  `A ledger. [formal: ${"t ".repeat(100)}t | substrate: mind | horizon: hours | explicit: yes]`,
  `A ledger. [formal:${" ".repeat(300)}t${"　".repeat(300)}| substrate: mind | horizon: hours | explicit: yes]`,
  // bodies at the route's bound, before and after trimming
  ...[7999, 8000, 8001].map(n => fill(n, "", "A ledger. ", VALID4)),
  fill(8000, "", "A ledger. ", VALID4).slice(1) + astral, `${" ".repeat(7990)}${VALID4}`, `${fill(8000, "", "A ledger. ", VALID4)} `,
  // the clause is the door's: none, one example, a near-miss after ";"
  `A ledger. ${VALID4}`, `A ledger. e.g.: one ${VALID4}`, `A ledger. e.g.: a; b; not: c ${VALID4}`,
  // empty, JavaScript-only and Python-only spaces
  "", " ", "﻿ 　", "\u0085", "\u001c", `\u0085${VALID4}`, `﻿${VALID4}﻿`, `\u001c${VALID4}\u001c`,
]
// Each generated body above is put to the runner as it is and with its epoch field taken out (both).

const ANSWERS = ["definitionBody must be a non-empty string", "definitionBody is", "a definition ends with the Law 6 trailer",
  "Law 6: the trailer no longer carries an epoch", "the Law 6 trailer's formal name is empty", "Law 6 substrate", "Law 6 horizon",
  "Law 6 explicit", "the Law 6 trailer's formal name is"]
test("the runner refuses every definition the one filing's route refuses, in the route's words, and no other", () => {
  const list = [...GUARDED, ...both([...TARGETED, ...bodies(), ...fuzz(20000), ...Array.from({ length: 30000 }, generator(0x7e57))])]
  const answers = runnerAnswers(list)
  const seen = new Map()
  list.forEach((body, i) => {
    const said = route(body)
    assert.equal(answers[i], said, JSON.stringify(body).slice(0, 400))
    const kind = said === null ? "accepted" : ANSWERS.find(prefix => said.startsWith(prefix))
    seen.set(kind, (seen.get(kind) || 0) + 1)
  })
  // every answer the route gives, each more than once
  assert.deepEqual(new Set(seen.keys()), new Set(["accepted", ...ANSWERS]), JSON.stringify([...seen]))
  for (const [kind, count] of seen) assert(count > 1, `${kind}: ${count}`)
})

test("the runner answers every body as the A17 core did (the trailer vectors), the route's words restated", () => {
  const five = JSON.parse(readFileSync(new URL("./fixtures/trailer_vectors.json", import.meta.url), "utf8")).vectors.map(v => v[0])
  const { messages, vectors } = JSON.parse(readFileSync(new URL("./fixtures/trailer4_vectors.json", import.meta.url), "utf8"))
  assert.equal(messages.noTrailer, `a definition ends with the Law 6 trailer: ${canon.trailer.shape.text}`)
  assert.equal(messages.epochDropped, EPOCH_DROPPED)
  assert.equal(`${EPOCH_DROPPED} (Amendment 17)`, canon.trailer.epochRefused.text)
  const list = vectors.map(([source]) => (source[0] === "t" ? five[source[1]] : source[1]))
  const answers = runnerAnswers(list)
  const counts = { blank: 0, long: 0, trailer: 0, formal: 0, passes: 0, restated: 0 }
  vectors.forEach(([, , fields, trailer, , definitions], i) => {
    const body = list[i], said = answers[i], where = JSON.stringify(body).slice(0, 400)
    const trailerSaid = trailer === 0 ? messages.noTrailer : trailer === 1 ? messages.epochDropped : trailer
    if (definitions === "BLANK") { counts.blank++; assert.equal(said, EMPTY, where) }
    else if (typeof definitions === "string" && definitions.startsWith("body is ")) { counts.long++; assert.equal(said, `definitionBody${definitions.slice(4)}`, where) }
    else if (definitions === 1) { counts.trailer++; assert.equal(said, `${trailerSaid} (Amendment 17)`, where) }
    else {
      assert(definitions === null || definitions === 2, where)
      const bound = formalBound(fields[0])
      counts[bound ? "formal" : "passes"]++
      assert.equal(said, bound, where)
    }
    // the restatement above gives the core's answers too, where its expression answers quickly
    if (body.length <= 300) { counts.restated++; assert.equal(route(body), said, where) }
  })
  assert(counts.blank > 10 && counts.long >= 4 && counts.trailer > 5000 && counts.formal >= 2 && counts.passes > 300 &&
    counts.restated > 5000, JSON.stringify(counts))
})

test("the runner reads the shapes that froze the door's pattern as the route does", () => {
  const list = both(Object.values(PATHOLOGICAL).flatMap(make => [1, 20, 40, 60].map(make)))
  runnerAnswers(list).forEach((answer, i) => assert.equal(answer, route(list[i]), JSON.stringify(list[i])))
})

test("the runner's check answers every body as the app's own core does", { skip: !appDefinitions || !existsSync(appDefinitions) ? "set SYSTEMA_APP_DIR to compare" : false }, async () => {
  let esbuild
  try {
    esbuild = createRequire(join(appDir, "package.json"))("esbuild")
  } catch (error) {
    assert.fail(`the app is TypeScript, loaded with the checkout's own esbuild: run npm ci in ${appDir} (${error.message})`)
  }
  const load = async file => import(`data:text/javascript;base64,${Buffer.from(esbuild.buildSync({
    entryPoints: [join(appDir, file)], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent",
    tsconfig: join(appDir, "tsconfig.json"),
  }).outputFiles[0].text).toString("base64")}`)
  const [{ trailerError: coreTrailerError, findTrailerA17 }, { tooLong: coreTooLong, LIMITS }] =
    await Promise.all(["src/core/definitions.ts", "src/core/limits.ts"].map(load))
  // POST /api/entries's checks on a definitionBody, in its order, with the guard's formal bound
  const app = body => {
    if (typeof body !== "string" || !body.trim()) return EMPTY
    const big = coreTooLong("definitionBody", body, LIMITS.DEFINITION_BODY)
    if (big) return big
    const why = coreTrailerError(body.trim(), 4)
    return why ? `${why} (Amendment 17)` : formalBound(findTrailerA17(body.trim()).formal)
  }
  const list = [...GUARDED, ...both([...TARGETED, ...bodies(), ...fuzz(20000), ...Array.from({ length: 30000 }, generator(0xa99))]),
    ...both(Object.values(PATHOLOGICAL).flatMap(make => [1, 20, 40, 60, LIMIT].map(make)))]
  const answers = runnerAnswers(list)
  list.forEach((body, i) => assert.equal(answers[i], app(body), JSON.stringify(body).slice(0, 400)))
})
