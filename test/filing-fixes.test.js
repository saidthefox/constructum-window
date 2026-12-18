import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { renderPublicDocument } from "../public-docs.js"

// The window's share of the code-only filing fixes the keeper approved on 2026-10-14 (filing
// anatomy, decision 13 and text that contradicts current law).

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const html = read("public/index.html")
const noosphere = read("public/noosphere.js")
const helpMarkdown = read("public/help.md")
const helpHtml = read("public/help.html")
const llms = read("public/llms.txt")

test("nothing in the window reads the graph-node fields the app no longer serves", () => {
  // facets (retired FACET act, Law 39a), structuralCycle (read by nothing), definitionStatus and
  // definitionTruth (no reader) left the node; a reader of any of them would now see undefined.
  for (const [name, source] of [["index.html", html], ["noosphere.js", noosphere]]) {
    assert.doesNotMatch(source, /\.(facets|structuralCycle|definitionStatus|definitionTruth)\b/, `${name} reads a retired node field`)
  }
})

test("the construct page names the referent and the name count when they are served, and only then", () => {
  assert(html.includes('const referent = e.referent || meta.referent || "";'))
  assert(html.includes('typeof meta.labelCount === "number" ? ["names", '))
  assert(html.includes('referent ? ["referent", '))
  // Activity counts record events, not acts.
  assert(!html.includes("acts this month"))
  assert(html.includes("in the last 30 days <span class=\"faint\">(filings, relations, judgments, contests)</span>"))
})

test("an entry with no definition no longer repeats the Law 29 wording the law calls an error", () => {
  assert(!html.includes("holdback waits"))
  // Amendment 17: a new entry is filed with its definition (Law 5); one without any is uncarved (Law 33)
  assert(html.includes("uncarved — no definition yet; an entry filed before Amendment 17 takes its first definition on its own (Law 5)"))
  assert(!html.includes("half-born"))
})

test("the gallery sees an entry's referent and its whole definition, as the judges do", () => {
  assert(html.includes('it.kind !== "entry" || !("definition" in it)'))
  assert(html.includes("law6Trailer(it.definition.body)"))
  assert(html.includes("No definition filed yet: an entry filed before Amendment 17 takes its first definition on its own (Law 5)."))
  // a one filing's definition shares its entry's market (Law 5); an older entry's is ruled in its own
  assert(html.includes('it.oneFiling\n                    ? "filed with the entry as one filing: one market, one verdict (Law 5)" : "ruled in its own market"'))
  assert(html.includes('<span class="pill">new entry</span>${it.referent ?'))
})

test("the guides say one true thing about slots, held words and attestation", () => {
  // Amendment 17 (Law 5): a new entry and its first definition are one filing, one slot, one in-flight place
  const slots = "one command, one filing slot, one in-flight place (Law 28), one market and one verdict"
  for (const [name, doc] of [["help.md", helpMarkdown], ["help.html", helpHtml]]) {
    assert(doc.replace(/\s+/g, " ").includes(slots), `${name} states the slot rule`)
    assert(!doc.includes("two filings"), `${name} keeps the two-filing slot line`)
    assert(!doc.includes("compound filing needs two current slots/positions"), `${name} keeps the old slot line`)
    assert(!doc.includes("(releases its holdback)"), `${name} says any attestation releases the holdback`)
    assert(doc.includes("an author's own releases nothing (Law 22-i)"), `${name} names Law 22-i`)
    assert(doc.includes("Only an entry's attesters draw edge yield (Law 23)"), `${name} names Law 23`)
    assert(/collision petition, with a (`sense`|<code>sense<\/code>) and a concrete (`distinction`|<code>distinction<\/code>)/.test(doc.replace(/\s+/g, " ")),
      `${name} says a held word needs a sense and a distinction`)
  }
  assert(!helpHtml.includes("shared words enter only\n          with a <code>sense</code>"))
  assert(llms.includes("the first attestation by someone other than the author releases any holdback"))
  // Amendment 17 (Law 28): a new entry and its first definition are one filing, and cost one slot
  assert(llms.includes("Filing any act costs one slot from a regenerating filing budget, never a coin; a new entry and its first definition are one filing, and cost one slot (Law 5)."))
  assert(!llms.includes("two filings"))
})

test("the public docs describe the graph node the app serves now", async () => {
  const fetchJson = async () => ({})
  const openapi = JSON.parse((await renderPublicDocument({ path: "/openapi.json", fetchJson })).body)
  const graph = openapi.paths["/api/graph"].get
  assert.equal(graph.summary, "Download the live ontology graph")
  for (const field of ["referent", "labelCount", "definitionId", "definitionVersion", "door's own parser"]) {
    assert(graph.description.includes(field), `the graph description names ${field}`)
  }
  assert.doesNotMatch(graph.description, /\bfacets\b|structuralCycle|definitionStatus|definitionTruth/)
  const data = (await renderPublicDocument({ path: "/data", fetchJson })).body
  assert(data.includes("Every live entry, accepted or provisional"))
  assert(data.includes("server-stamped provenance"))
  const api = (await renderPublicDocument({ path: "/docs/api", fetchJson })).body
  assert(api.includes("labelCount (distinct words the concept answers to, Law 39)"))
})

test("the construct page publishes an act's attesters with it, when the app sends them (Laws 22-i, 32)", () => {
  assert(html.includes("backing(e.attesters, e.status)"), "the entry's attesters")
  assert(html.includes("Array.isArray(v.attesters) && v.attesters.length ? backing(v.attesters, v.status)"), "each definition's attesters")
  assert(html.includes(', also its filer'), "the filer's own coins are marked as such")
  // Absent (an older app) says nothing either way; an empty list says no one has, only of an accepted act.
  assert(html.includes('const backing = (list, status) => !Array.isArray(list) ? ""'))
  assert(html.includes('status === "ACCEPTED" ? \'<p class="small faint" style="margin-top:8px">No one has put coins behind it yet.</p>\' : ""'))
})

test("the entry document names its attesters when the app sends them, and says nothing when it does not", async () => {
  const entry = { id: "entry-1", canonicalName: "ledger", status: "ACCEPTED", referent: "CONCEPT", createdAt: "2026-10-11T00:00:00Z", currentDefinition: { body: "A book of accounts." }, edgesFrom: [], edgesTo: [] }
  const page = async attesters => (await renderPublicDocument({
    path: "/entries/entry-1/ledger",
    fetchJson: async path => {
      if (path === "/api/entries/entry-1") return { entry: { ...entry, ...(attesters ? { attesters } : {}) } }
      if (path.startsWith("/api/labels")) return { labels: [] }
      if (path === "/api/names") return { names: [] }
      throw Object.assign(new Error(path), { status: 404 })
    },
  })).body
  const named = await page([{ fingerprint: "ab12cd34ef", label: "Hermes", coins: 2, author: false }, { fingerprint: "ff00ee1122", label: null, coins: 1, author: true }])
  assert.match(named, /<h2>Attested by<\/h2>/)
  assert.match(named, /Hermes <span>2 coins<\/span>/)
  assert.match(named, /ff00ee11 <span>1 coin · also its filer<\/span>/)
  assert.match(await page([]), /No one has put coins behind this entry yet\./)
  assert.doesNotMatch(await page(null), /Attested by/)
})
