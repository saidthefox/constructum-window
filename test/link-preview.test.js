import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { OG_CARD, renderPublicDocument } from "../public-docs.js"

const publicFile = name => new URL(`../public/${name}`, import.meta.url)

test("the link-preview card is a wide PNG of the size every page declares", () => {
  const png = readFileSync(publicFile("og-card.png"))
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(png.toString("latin1", 12, 16), "IHDR")
  assert.equal(png.readUInt32BE(16), OG_CARD.width)
  assert.equal(png.readUInt32BE(20), OG_CARD.height)
  assert.deepEqual([OG_CARD.width, OG_CARD.height], [1200, 630])
  // X, Facebook and Discord refuse or skip preview images above about 5 MB.
  assert(png.length < 1_000_000, `og-card.png is ${png.length} bytes`)
})

test("the hand-written pages and the rendered documents preview with the card, not the square icon", async () => {
  const card = "https://systema.quartermachines.website/og-card.png"
  for (const name of ["index.html", "help.html", "privacy.html"]) {
    const html = readFileSync(publicFile(name), "utf8")
    assert(html.includes(`<meta property="og:image" content="${card}">`), name)
    assert(html.includes(`<meta name="twitter:image" content="${card}">`), name)
    assert(html.includes('<meta name="twitter:card" content="summary_large_image">'), name)
    assert(html.includes('<meta property="og:image:width" content="1200">'), name)
    assert(html.includes(`<meta property="og:image:alt" content="${OG_CARD.alt}">`), name)
    assert(!/og:image" content="[^"]*icon-512/.test(html), name)
  }
  const page = await renderPublicDocument({ path: "/about", origin: "https://systema.example", indexable: true, scriptNonce: "n0nce", fetchJson: async () => ({}) })
  assert.match(page.body, /<meta property="og:image" content="https:\/\/systema\.example\/og-card\.png">/)
  assert.match(page.body, /<meta name="twitter:image" content="https:\/\/systema\.example\/og-card\.png">/)
  assert.match(page.body, /<meta property="og:image:height" content="630">/)
  assert.doesNotMatch(page.body, /icon-512\.png/)
})
