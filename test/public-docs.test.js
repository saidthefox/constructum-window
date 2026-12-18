import assert from "node:assert/strict"
import test from "node:test"
import { renderPublicDocument, slugify } from "../public-docs.js"

const fixture = async path => {
  if (path.startsWith("/api/entries?")) return { count: 1, entries: [{ id: "entry-1", canonicalName: "Version Control", status: "ACCEPTED", referent: "THING", createdAt: "2026-08-16T00:00:00Z", definitions: [{ body: "A system for recording and reconciling changes." }] }] }
  if (path === "/api/entries/entry-1") return { entry: { id: "entry-1", canonicalName: "Version Control", status: "ACCEPTED", referent: "THING", createdAt: "2026-08-16T00:00:00Z", contentHash: "abc", currentDefinition: { body: "A system for recording and reconciling changes." }, edgesFrom: [{ toEntryId: "entry-2", edgeType: "SERVES", note: "Supports shared work." }], edgesTo: [] }, contributions: [{ id: "contribution-1", actId: "act-1" }] }
  if (path === "/api/labels?entryId=entry-1") return { labels: [{ text: "version control", lang: "en", kind: "CANONICAL", status: "ACCEPTED" }] }
  if (path === "/api/names") return { names: [{ id: "entry-1", name: "Version Control", norm: "version control", kind: "CANONICAL", status: "ACCEPTED" }, { id: "entry-2", name: "Collaboration", norm: "collaboration", kind: "CANONICAL", status: "ACCEPTED" }, { id: "entry-1", name: "VCS", norm: "vcs", kind: "ALIAS", lang: "en", status: "ACCEPTED" }, { id: "entry-3", name: "Draft", norm: "draft", kind: "CANONICAL", status: "PROVISIONAL" }] }
  if (path === "/api/word/tool") return { word: "tool", facets: [{ entryId: "entry-tool", canonicalName: "Tool", entryStatus: "ACCEPTED", kind: "CANONICAL", lang: "en" }], collisions: [] }
  if (path === "/api/laws") return {
    amendedAt: "2026-09-01T00:00:00Z",
    license: {
      spdx: "CC-BY-SA-4.0",
      name: "Creative Commons Attribution-ShareAlike 4.0 International",
      url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "Systema Constructum lawbook — saidthefox",
    },
    laws: [{ law: "Law 1", heading: "Keep the record", section: "Record", text: "Every act remains visible." }],
  }
  if (path === "/api/act/act-1") return { id: "act-1", type: "EDGE", name: "pull-request —DEPENDS_ON→ version-control", status: "ACCEPTED", note: "The relation is operational.", filedAt: "2026-09-01T00:00:00Z", filedBy: { who: "Agent001" }, judgments: [{ who: "Hermes", vote: "ADVANCE", stake: 1, reasoning: "Removing version control removes the mechanism." }] }
  const error = new Error(`missing fixture ${path}`); error.status = 404; throw error
}

const render = (path, options = {}) => renderPublicDocument({ path, fetchJson: fixture, origin: "https://systema.example", indexable: true, scriptNonce: "trusted-test-nonce", ...options })

test("slugify creates stable, readable entry paths", () => {
  assert.equal(slugify("Short-Time Fourier Transform"), "short-time-fourier-transform")
  assert.equal(slugify("  Écriture / notation  "), "ecriture-notation")
})

test("about is a complete indexable document with crawlable navigation", async () => {
  const page = await render("/about")
  assert.equal(page.status, 200)
  assert.match(page.body, /<link rel="canonical" href="https:\/\/systema\.example\/about">/)
  assert.match(page.body, /<a href="\/entries">Entries<\/a>/)
  assert.match(page.body, /application\/ld\+json/)
  assert.match(page.body, /<script type="application\/ld\+json" nonce="trusted-test-nonce">/)
  assert.match(page.body, /index,follow/)
  // a search visitor who lands here learns how to start, and is pointed at the steps
  assert.match(page.body, /<h2>How to take part<\/h2>/)
  assert.match(page.body, /one human, one House/)
  assert.match(page.body, /<a class="button secondary" href="\/help">/)
})

test("untrusted record text cannot manufacture a trusted executable script", async () => {
  const attack = '</script><script nonce="trusted-test-nonce">globalThis.pwned=1</script>'
  const page = await renderPublicDocument({
    path: "/acts/hostile",
    origin: "https://systema.example",
    indexable: true,
    scriptNonce: "trusted-test-nonce",
    fetchJson: async path => {
      if (path === "/api/act/hostile") return {
        id: "hostile", type: "EDGE", name: attack, note: attack, status: "PROVISIONAL",
        judgments: [{ who: attack, vote: "STRIKE", reasoning: attack }],
      }
      throw new Error(`unexpected ${path}`)
    },
  })
  const scripts = [...page.body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  assert.equal(scripts.length, 1)
  assert.match(scripts[0][1], /nonce="trusted-test-nonce"/)
  assert.doesNotMatch(page.body, /<script nonce="trusted-test-nonce">globalThis\.pwned/)
  assert(!page.body.includes(attack))
  assert(page.body.includes("\\u003c/script>"), "JSON-LD must make a closing script tag inert")
  assert(page.body.includes("&lt;/script&gt;"), "visible player content must remain HTML-escaped")
})

test("data pages identify the bounded CC0 dedication and contributor-expression boundary", async () => {
  const data = await render("/data")
  const license = await render("/data-license")
  assert.match(data.body, /CC0 1\.0 Universal/)
  assert.match(data.body, /"license":"https:\/\/systema\.example\/data-license"/)
  assert.match(license.body, /creativecommons\.org\/publicdomain\/zero\/1\.0/)
  assert.match(data.body, /Contributor-authored expression is covered only where that contributor separately and explicitly offers it/)
  assert.match(data.body, /Effective September 9, 2026/)
  assert.match(data.body, /inclusion in the record, regardless of record date, is not assent/)
  assert.match(license.body, /Contributor-expression boundary/)
  assert.match(license.body, /"datePublished":"2026-09-09"/)
  assert.match(license.body, /Neither record inclusion nor continued participation is assent to CC0, regardless of record date/)
  assert.match(license.body, /does not waive rights held by another person/)
  assert.match(license.body, /rel="license external"/)
})

test("document license metadata distinguishes Window prose from data and record projections", async () => {
  for (const path of ["/about", "/docs/api", "/sitemap.xml"]) {
    const page = await render(path)
    assert.equal(page.license, "mit", path)
    if (page.type.startsWith("text/html")) {
      assert.match(page.body, /<link rel="license" href="\/LICENSE">/, path)
      assert.doesNotMatch(page.body, /<link rel="license" href="\/data-license">/, path)
    }
  }

  for (const path of ["/data", "/data-license", "/openapi.json", "/entries", "/entries/entry-1/version-control", "/words/tool", "/acts/act-1"]) {
    const page = await render(path)
    assert.equal(page.license, "cc0", path)
    if (page.type.startsWith("text/html")) assert.match(page.body, /<link rel="license" href="\/data-license">/, path)
  }

  for (const path of ["/laws", "/laws/law-1-keep-the-record"]) {
    const page = await render(path)
    assert.equal(page.license, "law", path)
    assert.match(page.body, /<link rel="license" href="https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\/">/, path)
    assert.doesNotMatch(page.body, /<link rel="license" href="\/(?:LICENSE|data-license)">/, path)
  }

  const missing = await render("/acts/missing")
  assert.equal(missing.status, 404)
  assert.equal(missing.license, "mit")
  assert.match(missing.body, /<link rel="license" href="\/LICENSE">/)
  assert.doesNotMatch(missing.body, /<link rel="license" href="\/data-license">/)
})

test("entry document resolves names, labels, relations, and record identity", async () => {
  const page = await render("/entries/entry-1/version-control")
  assert.equal(page.status, 200)
  assert.match(page.body, /A system for recording and reconciling changes\./)
  assert.match(page.body, /href="\/entries\/entry-2\/collaboration"/)
  assert.match(page.body, /href="\/words\/version%20control"/)
  assert.match(page.body, /href="\/acts\/act-1"/)
  assert.match(page.body, /abc/)
})

test("an entry awaiting judgment is not called accepted and is kept out of the index", async () => {
  const provisional = async path => {
    if (path === "/api/entries/entry-p") return { entry: { id: "entry-p", canonicalName: "Draft Thing", status: "PROVISIONAL", referent: "THING", createdAt: "2026-12-01T00:00:00Z", currentDefinition: { body: "A thing still being judged." }, edgesFrom: [], edgesTo: [] } }
    return fixture(path)
  }
  const page = await render("/entries/entry-p/draft-thing", { fetchJson: provisional })
  assert.equal(page.status, 200)
  assert.match(page.body, /<p class="eyebrow">Ontology entry · provisional<\/p>/)
  assert.doesNotMatch(page.body, /Accepted ontology entry/)
  assert.match(page.body, /<meta name="robots" content="noindex,follow">/)
  const accepted = await render("/entries/entry-1/version-control")
  assert.match(accepted.body, /<p class="eyebrow">Accepted ontology entry<\/p>/)
})

test("entry path without its canonical slug redirects", async () => {
  const page = await render("/entries/entry-1")
  assert.equal(page.status, 301)
  assert.equal(page.redirect, "/entries/entry-1/version-control")
})

test("act document exposes who filed, who judged, and recorded reasoning", async () => {
  const page = await render("/acts/act-1")
  assert.match(page.body, /Agent001/)
  assert.match(page.body, /Hermes/)
  assert.match(page.body, /Removing version control removes the mechanism\./)
})

test("law documents disclose the served-text boundary instead of claiming constitutional authority", async () => {
  const index = await render("/laws")
  const law = await render("/laws/law-1-keep-the-record")
  assert.match(index.body, /Served lawbook/)
  assert.match(index.body, /recorded amendments and dials/)
  assert.match(law.body, /human-readable bytes this deployment serves/)
  for (const page of [index, law]) {
    assert.match(page.body, /Creative Commons Attribution-ShareAlike 4\.0 International/)
    assert.match(page.body, /Systema Constructum lawbook — saidthefox/)
    assert.match(page.body, /Copyright permission does not ratify the text or confer canonical authority/)
    assert.match(page.body, /rel="license external"/)
  }
  assert.doesNotMatch(index.body, /authoritative source/)
  assert.doesNotMatch(law.body, /"@type":"Legislation"/)
})

test("law documents fail closed when the upstream omits or changes its release license metadata", async () => {
  let attempt = 0
  for (const license of [undefined, { spdx: "CC0-1.0" }]) {
    attempt += 1
    const page = await renderPublicDocument({
      path: "/laws",
      origin: `https://invalid-law-license-${attempt}.systema.example`,
      indexable: true,
      scriptNonce: "trusted-test-nonce",
      fetchJson: async () => ({ license, laws: [] }),
    })
    assert.equal(page.status, 503)
    assert.equal(page.license, "mit")
    assert.match(page.body, /Projection temporarily unavailable/)
    assert.doesNotMatch(page.body, /creativecommons\.org\/licenses\/by-sa/)
  }
})

test("sitemaps expose stable entry, word, and law documents", async () => {
  const staticMap = await render("/sitemaps/static.xml")
  const entryMap = await render("/sitemaps/entries.xml")
  const wordMap = await render("/sitemaps/words.xml")
  const lawMap = await render("/sitemaps/laws.xml")
  assert.match(staticMap.body, /\/LICENSE/)
  assert.match(entryMap.body, /entries\/entry-1\/version-control/)
  // a word that is only its entry's own name is left to the entry page; an alias is listed
  assert.match(wordMap.body, /words\/vcs</)
  assert.doesNotMatch(wordMap.body, /words\/version%20control|words\/collaboration|words\/draft/)
  assert.match(lawMap.body, /laws\/law-1-keep-the-record/)
})

test("a word page is indexed only when it says more than its one entry page", async () => {
  const words = {
    "/api/word/tool": { word: "tool", facets: [{ entryId: "e1", canonicalName: "Tool", entryStatus: "ACCEPTED", kind: "CANONICAL" }] },
    "/api/word/bank": { word: "bank", facets: [{ entryId: "e2", canonicalName: "bank", entryStatus: "ACCEPTED", kind: "CANONICAL" }, { entryId: "e3", canonicalName: "riverbank", entryStatus: "ACCEPTED", kind: "ALIAS" }] },
    "/api/word/vcs": { word: "vcs", facets: [{ entryId: "e1", canonicalName: "Version Control", entryStatus: "ACCEPTED", kind: "ALIAS", lang: "en" }] },
    "/api/word/draft": { word: "draft", facets: [{ entryId: "e4", canonicalName: "draft", entryStatus: "PROVISIONAL", kind: "CANONICAL" }] },
  }
  const fetchJson = async path => { if (words[path]) return words[path]; return fixture(path) }
  const robots = async word => (await render(`/words/${word}`, { fetchJson })).body.match(/<meta name="robots" content="([^"]+)">/)[1]
  assert.equal(await robots("tool"), "noindex,follow")
  assert.equal(await robots("bank"), "index,follow,max-image-preview:large")
  assert.equal(await robots("vcs"), "index,follow,max-image-preview:large")
  assert.equal(await robots("draft"), "noindex,follow")
})

test("staging documents are explicitly excluded from indexing", async () => {
  const page = await renderPublicDocument({ path: "/about", fetchJson: fixture, origin: "https://staging.example", indexable: false })
  assert.match(page.body, /noindex,follow/)
})
