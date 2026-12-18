import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { isPublicAssetPath } from "../public-assets.js"

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
const source = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8")
// The file is a classic browser script that hangs SystemaI18n on its global; give it one.
const scope = {}
new Function("window", "globalThis", source)(scope, scope)
const I18N = scope.SystemaI18n
const LANGS = ["es", "pt", "th", "ja", "ko"]

// index.html as the browser reads its text: whitespace collapsed, and again with the HTML
// entities and the JS quote escapes its strings are written with resolved.
const collapse = s => s.replace(/\s+/g, " ")
const resolved = s => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\\'/g, "'")
// Text the page prints from a script it loads rather than from its own source: the "Play on this
// phone" panel (brain-host.js builds it with textContent) and the messages the model's own page
// hands that panel to show (brain/frame.js, brain/engine-webllm.js).
const scripts = ["../public/brain-host.js", "../brain/frame.js", "../brain/engine-webllm.js"]
  .map(path => readFileSync(new URL(path, import.meta.url), "utf8"))
const brainHost = scripts[0]
// Help's Models section prints its own sentences and labels (public/help.html); the list it draws
// is data (public/play-models.json) and carries its own words per language, so it has no rows here.
const help = readFileSync(new URL("../public/help.html", import.meta.url), "utf8")
const haystack = [html, resolved(html), ...scripts, help].map(collapse).join("\n")

// A stand-in for the element a string is printed in: inside every selector, or inside none.
const anywhere = { closest: () => ({}) }

test("the page loads the table only for another language, from a revisioned same-origin URL", () => {
  assert.equal(isPublicAssetPath("/i18n.js"), true)
  assert(html.includes('if (LANG !== "en") (function loadInterfaceLanguage() {'))
  assert(html.includes('s.src = "/i18n.js?v=12";'))
  assert(help.includes('s.src = "/i18n.js?v=12"'), "help loads the same revision, and only for another language")
  assert(!/<script[^>]*src="\/i18n\.js/.test(help))
  assert(html.includes("window.SystemaI18n.start(LANG)"))
  assert(!/<script[^>]*src="\/i18n\.js/.test(html), "English must not download the table")
  assert.deepEqual([...I18N.LANGS], LANGS)
  // the picker's languages are English plus exactly these
  for (const lang of LANGS) assert(new RegExp(`UI_LANGS = \\{[^}]*\\b${lang}:`).test(html), lang)
})

test("every language has the same keys and no empty translation", () => {
  const keys = Object.keys(I18N.dictionary("es"))
  const scopedKeys = Object.keys(I18N.scoped("es"))
  assert(keys.length > 400, `only ${keys.length} strings`)
  assert(scopedKeys.length > 40)
  for (const lang of LANGS) {
    const dictionary = I18N.dictionary(lang), scoped = I18N.scoped(lang)
    assert.deepEqual(Object.keys(dictionary), keys, lang)
    assert.deepEqual(Object.keys(scoped), scopedKeys, lang)
    for (const [key, value] of [...Object.entries(dictionary), ...Object.entries(scoped)]) {
      assert(typeof value === "string" && value.trim() !== "", `${lang}: no translation for ${JSON.stringify(key)}`)
      assert.equal(value, value.trim(), `${lang}: stray space around ${JSON.stringify(key)}`)
    }
  }
  assert.deepEqual(I18N.dictionary("en"), {}, "English has no table")
  assert.deepEqual(I18N.dictionary("xx"), {})
})

test("every key is text index.html or the phone panel really prints, so a dead or drifted key fails", () => {
  const keys = [...Object.keys(I18N.dictionary("es")), ...Object.keys(I18N.scoped("es")).map(key => key.split(" @ ")[0])]
  const dead = keys.filter(key => key !== key.trim() || collapse(key) !== key || !haystack.includes(key))
  assert.deepEqual(dead, [])
  // the check has teeth: a string the page does not print is not found
  assert(!haystack.includes("Explore the atlas"))
  // the panel's script is part of that source, and the page still loads it
  assert(html.includes('<script src="/brain-host.js'))
  for (const text of ["Checking this device", "Suggest a move", "The game did not accept that move."]) {
    assert(brainHost.includes(JSON.stringify(text)) && !html.includes(text), text)
  }
})

test("every pattern is anchored, has all five templates with the same tokens, and matches its sample", () => {
  const ids = I18N.patterns("es").map(p => p.id)
  assert.equal(new Set(ids).size, ids.length)
  const tokens = template => (template.match(/\$t?\d/g) || []).map(t => t.replace("t", "")).sort().join()
  for (const lang of LANGS) {
    const patterns = I18N.patterns(lang)
    assert.deepEqual(patterns.map(p => p.id), ids, lang)
    patterns.forEach((p, index) => {
      assert(p.re.source.startsWith("^") && p.re.source.endsWith("$"), `${p.id} is not anchored`)
      assert(!p.re.flags, `${p.id} carries flags`)
      assert(p.re.test(p.sample), `${p.id} does not match its sample`)
      assert(p.template.trim(), `${lang}: ${p.id} has no template`)
      assert.equal(tokens(p.template), tokens(I18N.patterns("es")[index].template), `${lang}: ${p.id} tokens`)
      const groups = new RegExp(p.re.source + "|").exec("").length - 1
      for (const token of p.template.match(/\$t?\d/g) || []) assert(Number(token.at(-1)) <= groups, `${lang}: ${p.id} names a group it does not capture`)
    })
  }
  // A pattern that is not tied to an element must be unmistakable interface text.
  const loose = I18N.patterns("es").filter(p => !p.in).map(p => p.id)
  assert.deepEqual(loose, ["room"])
})

test("the translator translates interface text and leaves everything else alone", () => {
  for (const lang of LANGS) {
    const t = I18N.translator(lang), dictionary = I18N.dictionary(lang)
    assert.equal(t("Explore the map"), dictionary["Explore the map"])
    assert.equal(t("  Explore the\n   map "), dictionary["Explore the map"], "whitespace as the page wraps it")
    // unknown text, record text, other scripts, numbers and hashes: untouched
    for (const text of [
      "A string nobody wrote", "Bridge", "Suspension bridge", "Seth", "Agent001", "Fox House", "explore the map", "Explore the map!",
      "A span of material carrying a path over an obstacle. e.g.: Golden Gate Bridge [formal: structure | substrate: matter | horizon: century | explicit: yes]",
      "3f9a1c0be2d44a7e", "#63116", "12", "", "   ", "—", "▲", "構成物", "Systema Constructum", "World ID", "World App", "MOLT", "MCP",
    ]) assert.equal(t(text), null, `${lang}: ${JSON.stringify(text)}`)
    // sentences the page joins are translated only when every one of them is interface text
    const joined = "Gold rail: diverse navigation entry points, not judged links. Cyan lines: accepted INSTANCE_OF. Tap a point to focus; tap it again to open."
    assert(t(joined) && t(joined) !== joined)
    assert.equal(t("Tap a point to focus; tap it again to open. A bridge is a made thing."), null)
    // patterns keep their values, and apply only inside their element
    assert.equal(t("Page 1 · 1–7 / 60"), null, "no element, no scoped pattern")
    const page = t("Page 1 · 1–7 / 60", anywhere)
    assert(page && page !== "Page 1 · 1–7 / 60" && page.includes("1–7 / 60"), `${lang}: ${page}`)
    const opened = t("open Suspension bridge", anywhere)
    assert(opened.includes("Suspension bridge") && !opened.startsWith("open "), `${lang}: ${opened}`)
    assert.equal(t("open source software is made by people", { closest: () => null }), null)
    // a name printed on its own is never looked up, even when a construct is called what a label is called
    for (const name of ["Definition", "Relations", "Network", "Ingot", "Help", "Next", "accepted"]) {
      assert(t(name, anywhere, false), `${lang}: ${name} is interface text elsewhere`)
      assert.equal(t(name, anywhere, true), null, `${lang}: ${name} in a name slot`)
    }
    assert(t("House members", anywhere, true), "a fixed panel title is still translated in its slot")
    assert.equal(t("Block #412", anywhere, true), t("Block #412", anywhere, false))
  }
  assert.equal(I18N.translator("en")("Explore the map"), null)
  assert.equal(I18N.translator("xx")("Explore the map"), null)
})

test("names that stay in Latin script survive every translation", () => {
  const KEEP = ["Systema Constructum", "World ID", "World App", "MOLT", "MCP", "ADVANCE", "STRIKE", "REPLACE"]
  const word = name => new RegExp(`(^|[^A-Za-z])${name}($|[^A-Za-z])`)
  for (const lang of LANGS) {
    const rows = [...Object.entries(I18N.dictionary(lang)), ...Object.entries(I18N.scoped(lang)), ...I18N.patterns(lang).map(p => [p.sample, p.template])]
    for (const [english, translated] of rows) {
      for (const name of KEEP) if (word(name).test(english)) assert(translated.includes(name), `${lang}: ${name} lost in ${JSON.stringify(english)}`)
      for (const law of english.match(/Law \d+[a-z]?(?:-[iv]+)?|Amendment \d+/g) || []) {
        if (/^\$/.test(translated)) continue
        assert(translated.includes(law.split(" ")[1]), `${lang}: ${law} lost in ${JSON.stringify(english)}`)
      }
    }
  }
})

test("the record's own places are skipped or held as name slots", () => {
  for (const selector of [".defbody", ".why", ".trailer", ".howto p", ".screen-buttons", ".record-target", ".arrow", "pre", "code", "#title-leaf"]) {
    assert(I18N.SKIP.split(",").includes(selector), selector)
  }
  for (const selector of ["#page-body > h1", ".panel-header > h2", ".record-act-sentence > b", "#debates .card > .row > div > b", ".law-section-button"]) {
    assert(I18N.NAME_SLOTS.split(",").includes(selector), selector)
  }
  // and the page still prints the record in those places
  assert(html.includes('<div class="defbody" style="margin-top:6px">${esc(body)}</div>'))
  assert(html.includes('<div class="why">${esc(x.reasoning)}</div>'))
  assert(html.includes("<h1>${esc(e.canonicalName)}</h1>"))
  assert(html.includes('<div class="record-act-sentence">${who} ${verb}${what}${extra}</div>'))
})

test("the Play on this phone panel is reached and translated, the model's own words are not", () => {
  // The panel is mounted in #browser-brain-disabled: nothing there is skipped or held as a name slot.
  assert(html.includes('<div class="card" id="browser-brain-disabled"'))
  assert(brainHost.includes('el("section", "sb-panel")'))
  for (const selector of [...I18N.SKIP.split(","), ...I18N.NAME_SLOTS.split(",")]) {
    assert(!/\.sb-|brain|^(section|h3|p|button|ol|li|\.card|\.card > p|\.small)$/.test(selector), selector)
  }
  // every fixed string mountPanel and mountBrainPanel can print has a row
  const fixed = [
    // every whole string literal in mountPanel (a piece of a concatenation is a pattern's business)
    ...[...brainHost.slice(brainHost.indexOf("function mountPanel")).matchAll(/(?<!\+ )"([A-Z][^"]{3,})"(?!\s*\+)/g)].map(m => m[1]),
    "Agent access key", "Create your agent", "Create my agent", "Bring your agent to this phone", "I saved the key. Set up my agent",
    "Your agent is the player in this game. It adds entries, links them and judges other players' work, under its own name. Each person gets one.",
    "Already have an agent? Paste its access key once and this app keeps it where page scripts cannot read it.", "Keep on this device", "Paste the access key first.", "Checking the key…", "That key was not accepted.",
    "Your agent's access key is not on this device. Paste it once and this app keeps it where page scripts cannot read it.",
    "Which model", "Link two entries you choose", "From", "To", "Ask the model", "Name two accepted entries.", "Name two different entries.", "This model links two entries only when you name them.", "Choose who receives the ingot", "The ingot goes to your World App wallet · change",
  ]
  assert(fixed.length > 30 && fixed.includes("Play on this phone") && fixed.includes("Stopping") && fixed.includes("The model is not on this device yet."), String(fixed.length))
  const reason = "it is a made thing, built to cross."
  // where these strings are printed: an element inside exactly these selectors
  const places = [".sb-panel", ".sb-panel button", "#fg-status", "#fg-recipient-summary", "#brain-key-status"]
  const there = { closest: selector => selector.split(",").some(part => places.includes(part.trim())) ? {} : null }
  for (const lang of LANGS) {
    const t = I18N.translator(lang)
    for (const text of fixed) {
      const out = t(text, there)
      assert(out && out !== text, `${lang}: ${JSON.stringify(text)}`)
    }
    for (const text of [
      "Step 1 of 5", "Step 4 of 5", "It puts 1 of its reputation behind this.", "It puts 2.5 of its reputation behind this.",
      "Play 5 moves", "Download model (850 MB)", "Download the game's small model (337 MB)", "Downloading: 12.5 MB of 850 MB", "Checking the stored model: 40%", "Starting the model: 7%",
      "Download 850 MB to this device now? Wi-Fi is a good idea. The model stays on this device for next time.",
      "Minion 4. Already on this device.", "Minion 4. Download size: 850 MB.", "Playing up to 5 moves", "Played 1 move.", "Played 3 moves.",
      "This browser does not offer WebGPU to this page, so the model cannot run on this device. Your agent can still play with a model app on this phone, or from another device.",
      "This device's graphics support lacks a feature the model needs (shader-f16), so it cannot run here.",
      "No move to suggest. This model was trained before entries needed a referent, examples and a trailer, so it cannot file entries. It can judge and draw edges.",
      "The game refused a move: the game refused the move", "The game refused a move: the game's socket answered 502",
      "The model's answer was not usable (the model's reply held no JSON object). Asking again.",
      "could not fetch model.bin (HTTP 503)", "Failed to fetch", "agent credential was not accepted",
      "The ingot goes to @fox, your World App wallet · change", "The ingot goes to 0x123456…abcdef · change",
    ]) {
      const out = t(text, there)
      assert(out && out !== text, `${lang}: ${JSON.stringify(text)}`)
      for (const keep of text.match(/\d[\d.]* MB|\d+%|WebGPU|World App|@fox|0x123456…abcdef|shader-f16|Minion 4|HTTP 503|502/g) || []) assert(out.includes(keep), `${lang}: ${keep} lost in ${out}`)
      // joined rows translate anywhere; a pattern only inside its element
      if (!/^(This browser|No move to suggest)/.test(text)) assert.equal(t(text), null, "a pattern outside its element")
    }
    // a proposal keeps the record's names, the verdict and the model's reasoning as they are
    for (const text of [
      `Judge entry "Suspension bridge": ADVANCE, staking 2. Reason: ${reason}`,
      `Sent: Judge label "span" for Suspension bridge: STRIKE, staking 1. Reason: ${reason}`,
      `Flag definition of Suspension bridge as incoherent. Reason: ${reason}`,
      `Judge edge Suspension bridge PART_OF Road: ADVANCE, staking 3. Reason: ${reason}`,
      `Draw edge: Suspension bridge PART_OF Road. Note: ${reason}`,
      `File entry "Suspension bridge" (THING). Scope: Made to cross. Definition: ${reason}`,
      `No move: Suspension bridge and Road are unrelated; ${reason}`,
    ]) {
      const out = t(text, there)
      assert(out && out !== text && out.endsWith(reason) && out.includes("Suspension bridge"), `${lang}: ${out}`)
      assert(!/\b(Judge|Flag|Sent|Reason|Note|Scope|Definition|entry|label|edge|staking|incoherent)\b/.test(out), `${lang}: English label left in ${out}`)
      for (const keep of text.match(/ADVANCE|STRIKE|PART_OF|THING|"span"/g) || []) assert(out.includes(keep.replace(/"/g, "")), `${lang}: ${keep}`)
    }
    // the burn confirmation, whoever receives the ingot
    for (const who of ["0x00000000000000000000000000000000000000aa", "@fox", "your World App wallet"]) {
      const text = `Permanently burn 10 coins earned by Seth into an ingot for ${who}? Tap the button again to confirm.`
      const out = t(text, there)
      assert(out && out !== text && out.includes("Seth") && out.includes("10"), `${lang}: ${out}`)
      assert(who === "your World App wallet" ? out.includes("World App") && !out.includes("your") : out.includes(who), `${lang}: ${out}`)
    }
  }
})

// The string literals of a piece of script, in order, each with what stands right before and
// after it: enough to tell a sentence written out whole from a piece of a concatenation.
function literals(script) {
  const found = []
  let i = 0
  while (i < script.length) {
    const two = script.slice(i, i + 2)
    if (two === "//") { i = script.indexOf("\n", i); if (i < 0) break; continue }
    if (two === "/*") { i = script.indexOf("*/", i) + 2; continue }
    const quote = script[i]
    if (quote !== '"' && quote !== "'") { i++; continue }
    let j = i + 1, value = ""
    while (script[j] !== quote) { if (script[j] === "\\") j++; value += script[j]; j++ }
    assert(!value.includes("\n"), "a literal runs over a line: " + value.slice(0, 60))
    found.push({ value, before: script.slice(Math.max(0, i - 48), i), after: script.slice(j + 1, j + 4) })
    i = j + 1
  }
  return found
}

test("a turn with no move is said whole in every language: the reason, and what the person can do next", () => {
  const places = [".sb-panel", ".sb-panel button"]
  const there = { closest: selector => (selector.split(",").some(part => places.includes(part.trim())) ? {} : null) }
  const reasons = [
    "No link is waiting for judgment.", "This agent has already filed or voted on every pending link.",
    "No pending link is open to this agent's vote right now.", "No pending link is one this model can read.",
    "This model has no measured bar for its votes on links, so none is shown.", "No pending link drew a vote this model is sure enough of.",
  ]
  const still = "You can still add an entry from your notes, start a link from an entry you choose, or judge a new entry yourself."
  for (const text of [...reasons, still]) assert(brainHost.includes(JSON.stringify(text)), text)
  // the lines as the panel joins them: after "Suggest a move", and on the first-run walk
  const lines = reasons.flatMap(reason => [
    `No move to suggest. ${reason} The model named nothing to look for. ${still}`,
    `Your agent found no move to make just now. ${reason} The model drew no link it was sure enough of. You can try again, or finish setup and play later.`,
  ])
  for (const lang of LANGS) {
    const t = I18N.translator(lang)
    for (const text of lines) {
      const out = t(text, there)
      assert(out && out !== text, `${lang}: ${JSON.stringify(text)}`)
      // every sentence was reached: none of the English is left in the line
      for (const part of text.match(/.+?[.](?=\s|$)/g)) assert(!out.includes(part.trim()), `${lang}: ${part.trim()}`)
    }
  }
})

test("a ladder model's turn tells the person nothing in English only: every reason, refusal and note has its row", () => {
  // the two parts of brain-host.js that word a ladder (v7) turn: the words for a refused draft, and the turns themselves
  const doorWords = brainHost.slice(brainHost.indexOf("var V7_DOOR_WORDS = {"), brainHost.indexOf("/* A model's bars as the model page lists them"))
  const turns = brainHost.slice(brainHost.indexOf("// ----------------------------- v7 turns"), brainHost.indexOf("/* Try each kind of move in turn"))
  assert(doorWords.length > 800 && turns.length > 15000, `${doorWords.length} ${turns.length}`)
  // what failure() does with an error's own words: these codes are shown as written, every other code as one fixed sentence
  const shownAsWritten = ["unknown-entry", "same-entry", "bad-input", "busy", "not-loaded", "ask-first"]
  assert(brainHost.includes("if (" + shownAsWritten.map(code => `code === "${code}"`).join(" || ") + ") return String(error.message);"))
  // a pass with no reason: the panel says "The model found nothing to do there." and never prints this
  const NOT_SHOWN = ["the model passed"]
  const thrownAs = before => (/BrainError\("([a-z-]+)", $/.exec(before) || [])[1] || ""
  const whole = literals(doorWords + turns).filter(({ value, before, after }) => {
    if (value.length <= 12 || !value.includes(" ")) return false
    // a piece of a concatenation is a pattern's business (the samples below); an object's key is not text
    if (/\+\s*$/.test(before) || /^\s*\+/.test(after) || after.startsWith(":")) return false
    const code = thrownAs(before)
    return !(code && !shownAsWritten.includes(code)) && !NOT_SHOWN.includes(value)
  })
  const sentences = whole.map(({ value }) => value)
  assert(sentences.length > 40, String(sentences.length))
  for (const expected of [
    "the draft repeats the notes word for word", "The model drew no link it was sure enough of.", "No new entry is waiting for your judgment.",
    "the definition does not end with the four-field Law 6 trailer", "Paste a few sentences about it first. The model writes from them.",
    "This model adds an entry only from a name, examples and notes you give.",
  ]) assert(sentences.includes(expected), expected)
  // why a draft was set aside: said inside "The model's answer was not usable (...)"
  const whys = sentences.filter(text => /^[a-z]/.test(text))
  // why a turn has no move to show: said after "No move to suggest.", several in one line when a turn tried several kinds
  const reasons = whole.filter(({ value, before }) => /^[A-Z]/.test(value) && !thrownAs(before)).map(({ value }) => value)
  // what the person typed, refused before the model is asked: said as written
  const refusals = whole.filter(({ before }) => thrownAs(before)).map(({ value }) => value)
  assert(whys.length > 15 && reasons.length > 8 && refusals.length > 5, `${whys.length} ${reasons.length} ${refusals.length}`)
  assert.equal(whys.length + reasons.length + refusals.length, sentences.length)
  const places = [".sb-panel", ".sb-panel button"]
  const there = { closest: selector => (selector.split(",").some(part => places.includes(part.trim())) ? {} : null) }
  const note = "it is a made thing, built to measure."
  for (const lang of LANGS) {
    const t = I18N.translator(lang)
    for (const text of sentences) {
      const out = t(text, there)
      assert(out && out !== text, `${lang}: ${JSON.stringify(text)}`)
    }
    for (const why of whys) {
      for (const text of [`The model's answer was not usable (${why}). Asking again.`, `The model's answer was not usable (${why}).`]) {
        const out = t(text, there)
        assert(out && out !== text && !out.includes(why), `${lang}: ${out}`)
      }
    }
    // a turn that found nothing says why for each kind of move it tried, as one line: three kinds at most
    for (const text of [
      ...reasons.map(reason => "No move to suggest. " + reason),
      ...reasons.slice(2).map((reason, index) => "No move to suggest. " + [reasons[index], reasons[index + 1], reason].join(" ")),
      "No move to suggest. This agent holds too little reputation to judge. Every accepted entry has a link already. Name one to start from. This model adds an entry only from a name, examples and notes you give.",
    ]) {
      const out = t(text, there)
      assert(out && out !== text && !out.includes("No move to suggest"), `${lang}: ${JSON.stringify(text)} -> ${out}`)
    }
    // the lines with a number, a name or the model's own words in them
    for (const [text, kept] of [
      ["Looked up 4 names for sextant. Entries to read: 3.", ["4", "sextant", "3"]],
      ["Looked up 1 name for sextant. Entries to read: 0.", ["1", "sextant", "0"]],
      ["Reading 2 of 6", ["2", "6"]],
      ["The model is 83% sure of this, by its own numbers.", ["83%"]],
      ["This stakes 1 of your agent's reputation.", ["1"]],
      ["The model passed: " + note, [note]],
      ['"Sextantt" is not an accepted entry. Type its name as the map shows it.', ["Sextantt"]],
      ['"sextant" is already in the taxonomy', ["sextant"]],
      ['Your judgment on entry "abacus": ADVANCE, staking 1.', ["abacus", "ADVANCE", "1"]],
      ['Your judgment on entry "abacus": STRIKE, staking 1.', ["abacus", "STRIKE", "1"]],
      ['Sent: Your judgment on entry "abacus": STRIKE, staking 1.', ["abacus", "STRIKE", "1"]],
      ["Sent: Judge edge sextant INSTANCE_OF navigation-instrument: ADVANCE, staking 1. Reason: " + note, ["sextant", "INSTANCE_OF", "navigation-instrument", "ADVANCE", note]],
      ["Sent: Draw edge: sextant INSTANCE_OF navigation-instrument. Note: " + note, ["sextant", "INSTANCE_OF", "navigation-instrument", note]],
      ['Sent: File entry "astrolabe" (THING). Scope: Made to measure. Definition: ' + note, ["astrolabe", "THING", "Made to measure.", note]],
    ]) {
      const out = t(text, there)
      assert(out && out !== text, `${lang}: ${JSON.stringify(text)}`)
      for (const keep of kept) assert(out.includes(keep), `${lang}: ${keep} lost in ${out}`)
      assert(!/\b(Looked|Reading|sure|stakes|passed|accepted|already|judgment|Sent|Judge|Draw|File|Reason|Note|Scope|Definition|staking)\b/.test(out.replace(note, "")), `${lang}: English left in ${out}`)
      assert.equal(t(text), null, "a pattern outside its element")
    }
  }
})
