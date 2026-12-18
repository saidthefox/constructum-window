import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { isPublicAssetPath } from "../public-assets.js"

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8")
const help = read("public/help.html")
const list = JSON.parse(read("public/play-models.json"))
const i18nSource = read("public/i18n.js")
const brainModels = JSON.parse(read("brain/models.json")).models
const deviceModels = read("device-models.js")
const TIERS = ["tiny", "small", "medium", "large"]
const LANGS = ["es", "pt", "th", "ja", "ko"]

test("the models list is a served, well-formed data file that still carries the published minion", () => {
  assert.equal(isPublicAssetPath("/play-models.json"), true)
  assert(Array.isArray(list.models) && list.models.length >= 1)
  const ids = new Set()
  for (const model of list.models) {
    assert(typeof model.name === "string" && model.name.trim(), "a model has a name")
    if (model.id !== undefined) { assert(!ids.has(model.id), `duplicate id ${model.id}`); ids.add(model.id) }
    if (model.tier !== undefined) assert(TIERS.includes(model.tier), `${model.name}: tier`)
    if (model.status !== undefined) assert(["published", "pending", "site"].includes(model.status), `${model.name}: status`)
    if (model.status === "published") assert.match(String(model.link), /^https:\/\//, `${model.name}: a published model has an https link`)
    if (model.status === "site") {
      // served by this site's own model origin, so there is no outside link to give
      assert.equal(model.link, undefined, `${model.name}: a site model has no link`)
      assert(brainModels.some(m => m.id === model.id), `${model.name}: the model origin lists ${model.id}`)
      assert(deviceModels.includes(`"${model.id}": Object.freeze(`), `${model.name}: device-models.js stamps ${model.id}`)
    }
    for (const [lang, own] of Object.entries(model.i18n || {})) {
      assert(LANGS.includes(lang), `${model.name}: ${lang}`)
      for (const [key, value] of Object.entries(own)) {
        assert(["sizeLabel", "goodAt", "note"].includes(key) && typeof value === "string" && value.trim(), `${model.name}: ${lang}.${key}`)
      }
    }
  }
  assert.deepEqual({ ...list.models.find(m => m.id === "systema-minion-0.6b-v4"), i18n: undefined }, {
    id: "systema-minion-0.6b-v4",
    name: "Systema Minion 0.6B (v4)",
    base: "Qwen3 0.6B",
    sizeLabel: "About 400 MB download",
    tier: "tiny",
    goodAt: "Judging and relating entries; it cannot file new entries",
    scores: { note: "Trained in July 2026 on older game formats" },
    link: "https://huggingface.co/saidthefox/systema-minion-0.6b-v4-GGUF",
    status: "published",
    i18n: undefined,
  })
  assert.deepEqual(Object.keys(list.models[0].i18n), LANGS, "the seeded entry reads in every interface language")
})

test("help names every model of the phone ladder the model origin serves, in every interface language", () => {
  const ladder = brainModels.filter(m => m.protocol === "v7").map(m => m.id)
  assert.deepEqual(ladder, ["systema-v7-qwen3-0.6b-e", "systema-v7-qwen3-1.7b-e", "systema-v7-qwen3-4b"])
  for (const id of ladder) {
    const model = list.models.find(m => m.id === id)
    assert(model && model.status === "site", `${id} is listed as a model this site serves`)
    assert.deepEqual(Object.keys(model.i18n), LANGS, `${id} reads in every interface language`)
  }
  // the sizes are REPORT.md's (the weights each build downloads), never a guess
  assert.deepEqual(ladder.map(id => list.models.find(m => m.id === id).sizeLabel),
    ["347 MB download, from Hugging Face", "980 MB download, from Hugging Face", "2.27 GB download, from Hugging Face"])
  // "from Hugging Face" is said only of a model the model origin can fetch from there, pinned to a commit
  const origin = JSON.parse(read("brain/models.json")).models
  for (const id of ladder) assert.match(origin.find(m => m.id === id).weights.sources.huggingface?.base || "", /^https:\/\/huggingface\.co\/saidthefox\/[^/]+\/resolve\/[0-9a-f]{40}\/$/, id)
  assert(help.includes("A v7 model shows you each move before anything is sent and never plays on its own, and it never votes on an entry still being judged: you judge those yourself."))
  assert(read("public/help.md").includes("A v7 model shows you each move before anything is sent and never plays on its own, and it never votes on an entry still being judged: you judge those yourself."))
})

// A document small enough to run help's own script against: elements, text nodes, a tree walker.
function fakeDocument(lang) {
  const node = (tag, text) => ({
    tag, children: [], className: "", attrs: {}, _text: text,
    appendChild(child) { child.parent = this; this.children.push(child); return child },
    contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false },
    get textContent() { return this.tag === "#text" ? this._text : this.children.map(c => c.textContent).join("") },
    set textContent(value) { if (this.tag === "#text") this._text = value; else { this.children = []; if (value) this.appendChild(node("#text", String(value))) } },
    get nodeValue() { return this._text },
    set nodeValue(value) { this._text = value },
  })
  const host = node("div"), section = node("div"), heading = node("h3"), head = node("head")
  heading.textContent = "Models"
  const intro = section.appendChild(node("p"))
  intro.textContent = "How to use one on your phone"
  section.appendChild(host)
  host.textContent = "Loading the list of models…"
  const scripts = []
  const document = {
    head: { appendChild(script) { scripts.push(script) } },
    getElementById: id => ({ "play-models": host, "models-section": section, models: heading })[id] || null,
    createElement: tag => node(tag),
    createTextNode: text => node("#text", text),
    createTreeWalker(root) {
      const texts = []
      const walk = n => { if (n.tag === "#text") texts.push(n); else n.children.forEach(walk) }
      walk(root)
      let at = -1
      return { nextNode: () => texts[++at] || null }
    },
  }
  return { document, host, section, heading, intro, scripts, localStorage: { uiLang: lang } }
}

const script = /<script>\s*(\/\* The Models list is data[\s\S]*?)<\/script>/.exec(help)?.[1]

async function render(models, lang = "en", { fail = false } = {}) {
  const world = fakeDocument(lang)
  const window = {}
  const fetch = async url => {
    assert.equal(url, "/play-models.json")
    if (fail) throw new Error("offline")
    return { ok: true, json: async () => models }
  }
  new Function("document", "localStorage", "navigator", "window", "fetch", "URL", script)(world.document, world.localStorage, { language: lang }, window, fetch, URL)
  if (lang !== "en") {
    assert.equal(world.scripts.length, 1)
    assert.match(world.scripts[0].src, /^\/i18n\.js\?v=\d+$/)
    new Function("window", "globalThis", i18nSource)(window, window)
    world.scripts[0].onload()
  }
  await new Promise(resolve => setTimeout(resolve, 5))
  const flat = n => n.tag === "#text" ? [] : [n, ...n.children.flatMap(flat)]
  return { ...world, cards: world.host.children.filter(c => c.className === "card model"), all: flat(world.host), text: world.host.textContent }
}

test("help's Models section is there, and its script is the only thing that draws the list", () => {
  assert(script, "the section's script is in help.html")
  assert(help.includes('<h3 id="models">Models</h3>'))
  assert(help.includes("These are small models trained on the game's own public record. They are optional: any model app on your phone or computer can be used instead."))
  assert(help.includes("<b>How to use one on your phone</b>"))
  assert.equal((help.match(/<div id="models-section">[\s\S]*?<ol>([\s\S]*?)<\/ol>/)[1].match(/<li>/g) || []).length, 3)
  assert(!script.includes("innerHTML"), "nothing from the data file is written as markup")
  assert(read("public/help.md").includes("/play-models.json"), "the markdown twin points at the same list")
})

test("the seeded list renders its name, size, strengths, score note and link", async () => {
  const { cards, text } = await render(list)
  assert.equal(cards.length, list.models.length)
  for (const part of ["Systema Minion 0.6B (v4)", "Tiny · Qwen3 0.6B", "About 400 MB download", "Good at: Judging and relating entries; it cannot file new entries", "How it scored: Trained in July 2026 on older game formats", "Open the model's page"]) {
    assert(text.includes(part), part)
  }
  const links = cards.map(card => card.children.find(c => c.tag === "a")).filter(Boolean).map(a => a.href)
  assert(links.includes("https://huggingface.co/saidthefox/systema-minion-0.6b-v4-GGUF"))
  assert.deepEqual(links, list.models.map(m => m.status === "published" ? m.link : m.file))
  assert(!text.includes("Coming soon"))
  // a model this site serves says where to choose it, and links its one file for a model app: a
  // phone whose browser cannot run the model in the page reaches it from here
  const site = list.models.filter(m => m.status === "site")
  assert(site.length >= 3)
  assert.equal(text.split("Choose it in the House tab: Connect an agent, Play on this phone, Which model.").length - 1, site.length)
  for (const model of site) assert.match(String(model.file), /^https:\/\/huggingface\.co\/saidthefox\/[a-z0-9.-]+-GGUF$/, `${model.name}: its file page`)
  // a site model without a file keeps its card and gets no link; an unsafe file is not followed
  const bare = await render({ models: [{ name: "No file", status: "site" }, { name: "Bad file", status: "site", file: "javascript:alert(1)" }, { name: "Plain file", status: "site", file: "http://models.example/x" }] })
  assert.equal(bare.cards.length, 3)
  assert.equal(bare.cards.filter(card => card.children.some(c => c.tag === "a")).length, 0)
})

test("any number of entries, with optional fields missing, and a pending or unsafe link shows Coming soon", async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ id: "m" + i, name: "Model " + i, status: "published", link: "https://example.org/m" + i }))
  assert.equal((await render({ models: many })).cards.length, 40)

  const { cards, text } = await render({ models: [
    { name: "Bare" },
    { id: "only-an-id" },
    { name: "Pending one", tier: "small", link: "https://example.org/x", status: "pending" },
    { name: "Unsafe", link: "javascript:alert(1)", status: "published" },
    { name: "Plain http", link: "http://example.org/x", status: "published" },
    { name: "Served here", link: "https://example.org/never-followed", status: "site" },
    { name: "Odd", tier: "colossal", scores: "high", goodAt: 7, sizeLabel: null, i18n: "ja", status: "published", link: 5 },
    { name: "<img src=x onerror=alert(1)>", goodAt: "<b>bold</b>" },
    null, 7, "text", {},
  ] })
  assert.equal(cards.length, 8, "a row with no name and no id is left out")
  assert.equal(cards.filter(c => c.children.some(x => x.tag === "a")).length, 0, "a site model's link, if one were given, is not followed")
  assert.equal(text.split("Coming soon").length - 1, 7)
  assert.equal(text.split("Choose it in the House tab").length - 1, 1)
  assert(text.includes("Small") && !text.includes("colossal"))
  assert(cards[7].children[0].textContent === "<img src=x onerror=alert(1)>", "a name is text, never markup")

  for (const empty of [{ models: [] }, {}, null, { models: "none" }]) assert.equal((await render(empty)).text, "No models are listed yet.")
  assert.equal((await render(list, "en", { fail: true })).text, "The list of models could not be loaded. Try again later.")
})

test("another interface language translates the section and reads the entry's own words in that language", async () => {
  for (const lang of LANGS) {
    const { text, heading, intro } = await render(list, lang)
    for (const model of list.models) {
      const own = model.i18n[lang]
      for (const part of [own.sizeLabel, own.goodAt, own.note, model.name, model.base]) assert(text.includes(part), `${lang}: ${part}`)
    }
    for (const english of ["Good at:", "How it scored:", "Open the model's page", "Tiny", "About 400 MB download", "Choose it in the House tab", "from Hugging Face", "from this site"]) assert(!text.includes(english), `${lang}: ${english}`)
    assert.notEqual(heading.textContent, "Models", lang)
    assert.notEqual(intro.textContent, "How to use one on your phone", lang)
  }
  // an entry with no words of its own in that language reads in English, under translated labels
  const { text } = await render({ models: [{ name: "Later", goodAt: "Filing entries", status: "pending" }] }, "ja")
  assert(text.includes("Filing entries") && text.includes("得意なこと:") && text.includes("近日公開"))
})

test("the help's model-app paragraph names the GGUF build the panel gives bars to, in every language", () => {
  const md = read("public/help.md")
  const start = help.indexOf("<p>Each v7 model also comes as one file for a model app")
  assert(start > 0, "help.html carries the paragraph")
  const english = help.slice(start + 3, help.indexOf("</p>", start))
  assert(md.includes(english), "help.md carries the same words")
  // the file name the help tells players to keep is the one brain-host.js gives a size's bars to: the id and q4_0
  assert.match(english, /-Q4_0\.gguf/)
  assert.match(read("public/brain-host.js"), /\/q4_0\/\.test\(named\)/)
  const row = i18nSource.split("\n").find(line => line.includes(JSON.stringify(english)))
  assert(row, "i18n.js has a row for it")
  const words = JSON.parse(row.trim().replace(/,$/, ""))
  assert.equal(words.length, 1 + LANGS.length)
  for (const translated of words.slice(1)) assert(translated.includes("-Q4_0.gguf") && translated.includes("huggingface.co/saidthefox"))
})
