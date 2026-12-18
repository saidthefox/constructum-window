// AFTER-DEPLOY 1 (2026-12-13): the source a filer named is shown beside what its filing carried.
//
// The app keeps a filer's sources on the filing's stamp (provenance.sourcesConsulted) and /api/entries/<id> serves
// each filing's stamp in `contributions`, keyed by actType and actId. Since release 72 a phone model's entry draft may
// quote the person's notes, and the source the person names rides there as the credit help promises. These tests
// hold the two helpers in index.html to what they must do: the credit is free text, printed as text, never as markup
// or a link, never translated, and nothing is said for a stamp that names no source.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
const i18nSource = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8")
const pick = re => { const m = re.exec(html); assert(m, String(re)); return m[0] }
const esc = pick(/const esc = s => [^\n]*\n/)
const helpers = pick(/function filedSources\(contributions\) \{[\s\S]*?\n    \}\n/) + pick(/function creditLine\(list\) \{[\s\S]*?\n    \}\n/)
const { filedSources, creditLine } = new Function(`${esc}${helpers}; return { filedSources, creditLine }`)()

const stamp = (actType, actId, sourcesConsulted) => ({
  actType, actId, provenance: { projected: true, agentLabel: "Agent001", modelFamily: "qwen3", ...(sourcesConsulted === undefined ? {} : { sourcesConsulted }) },
})

test("each filing's named sources are read from its stamp, by act", () => {
  const credits = filedSources([
    stamp("NEW_ENTRY", "e1", ['Wikipedia, "Sextant" (CC BY-SA 4.0)']),
    stamp("DEFINITION", "d1", ['Wikipedia, "Sextant" (CC BY-SA 4.0)']),
    stamp("DEFINITION", "d2", []),                      // every agent stamp before 2026-10-15
    stamp("DEFINITION", "d3"),                          // a stamp that names none
    stamp("DEFINITION", "d4", ["  ", 7, null, "a book"]),
    { actType: "VOTE", actId: "e1", provenance: { adminOverride: true } },
    null, 7, "x", {},
  ])
  assert.deepEqual([...credits.keys()], ["NEW_ENTRY:e1", "DEFINITION:d1", "DEFINITION:d4"])
  assert.deepEqual(credits.get("DEFINITION:d4"), ["a book"])
  for (const odd of [undefined, null, "contributions", {}, [null]]) assert.equal(filedSources(odd).size, 0)
})

test("the credit is printed as plain text, never as markup or a link, and is never translated", () => {
  const line = creditLine(['<a href="javascript:alert(1)">click</a> & https://en.wikipedia.org/wiki/Sextant'])
  assert(!line.includes("<a "), "no link is made, whatever was typed")
  assert(line.includes("&lt;a href=&quot;javascript:alert(1)&quot;&gt;click&lt;/a&gt; &amp; https://en.wikipedia.org/wiki/Sextant"))
  assert.match(line, /^<p class="small faint credit"><span>Source named by its filer:<\/span> <span data-i18n-skip>/)
  assert.match(creditLine(["one", "two"]), /<span>Sources named by its filer:<\/span> <span data-i18n-skip>one · two<\/span>/)
  for (const none of [undefined, null, [], "text"]) assert.equal(creditLine(none), "")
})

test("the most the app keeps, 20 sources of 300 characters, prints whole and escaped", () => {
  // the app's SOURCES_MAX and SOURCE_LENGTH (src/core/limits.ts); the MCP's 1 to 3 binds a phone move only
  const sources = Array.from({ length: 20 }, (_, i) => (`<i>${i}</i> & "src" ` + "x".repeat(300)).slice(0, 300))
  const [list] = filedSources([stamp("DEFINITION", "d1", sources)]).values()
  assert.equal(list.length, 20)
  const line = creditLine(list)
  assert(line.includes("<span>Sources named by its filer:</span>"))
  const shown = line.slice(line.indexOf("<span data-i18n-skip>") + "<span data-i18n-skip>".length, line.lastIndexOf("</span></p>"))
  const escape = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  assert.equal(shown, sources.map(escape).join(" · "), "every source, every character, escaped, none cut")
  assert(!/<(?!\/?span)/.test(line.replace(/^<p[^>]*>/, "").replace(/<\/p>$/, "")), "no markup but the line's own spans")
})

test("both entry views print it: the page under the construct and each definition, the panel once per filing", () => {
  const openPage = html.slice(html.indexOf("async function openPage(id) {"), html.indexOf("/* ── entry panel ── */"))
  assert(openPage.includes("const credits = filedSources(d.contributions);"))
  assert(openPage.includes('${creditLine(credits.get("NEW_ENTRY:" + e.id))}'))
  assert(openPage.includes('${creditLine(credits.get("DEFINITION:" + v.id))}'))
  const showEntry = html.slice(html.indexOf("async function showEntry(id) {"), html.indexOf("/* ── house (the soulbound tree) ── */"))
  assert(showEntry.includes("const credits = filedSources(d.contributions);"))
  assert(showEntry.includes('${sameCredit ? "" : creditLine(entryCredit)}'))
  assert(showEntry.includes("${creditLine(defCredit)}"))
})

test("the label is translated and the source beside it is not", () => {
  const scope = {}
  new Function("window", "globalThis", i18nSource)(scope, scope)
  const I18N = scope.SystemaI18n
  assert(I18N.SKIP.split(",").includes("[data-i18n-skip]"), "the source's span is skipped by the translator")
  for (const lang of I18N.LANGS) {
    const t = I18N.translator(lang)
    for (const label of ["Source named by its filer:", "Sources named by its filer:"]) {
      const out = t(label)
      assert(out && out !== label && out.endsWith(":"), `${lang}: ${label}`)
    }
  }
})
