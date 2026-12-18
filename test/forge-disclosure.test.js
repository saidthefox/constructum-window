import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

// Law 35g: "public surfaces must disclose [the checkpoint contract's] signer roster, threshold, and
// common control." These run the page code that renders it, not only its text.
const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
const witnessHtml = readFileSync(new URL("../public/witness.html", import.meta.url), "utf8")
const witnessJs = readFileSync(new URL("../public/witness.js", import.meta.url), "utf8")
const i18n = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8")

const A = `0x${"a".repeat(40)}`, B = `0x${"b".repeat(40)}`, C = `0x${"c".repeat(40)}`
const SAID = "Every key on the Forge checkpoint's signer roster is held by one operator, the keeper who runs this kingdom. The threshold stops fewer keys than it names from publishing a checkpoint; it does not make the signers independent of each other (Law 35g)."

function extract(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert(start >= 0, `${name} is defined`)
  let depth = 0
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${name} is unterminated`)
}

test("the Forge panel names the checkpoint's live roster, threshold and common control", () => {
  const esc = value => String(value).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  const constant = index.slice(index.indexOf("const FORGE_SIGNER_CONTROL"), index.indexOf("\n", index.indexOf("const FORGE_SIGNER_CONTROL")))
  const forgeSignersHtml = new Function("esc", `${constant}\n${extract(index, "forgeShortAddress")}\n${extract(index, "forgeSignersHtml")}\nreturn forgeSignersHtml`)(esc)
  const html = forgeSignersHtml({ checkpoint: { contract: C, roster: [A, B], threshold: 2, control: "one-operator" }, signerDisclosure: SAID })
  assert.match(html, /Checkpoint signers/)
  assert.match(html, /2 \/ 2/)
  for (const address of [A, B, C]) assert(html.includes(`title="${address}"`), `names ${address}`)
  assert(html.includes(esc(SAID)))
  // The roster could not be read: still say who holds the keys.
  const blind = forgeSignersHtml({ checkpoint: null, signerDisclosure: SAID })
  assert(!blind.includes("Checkpoint signers"))
  assert(blind.includes("held by one operator"))
  // Nor can the app answer (an older app, or none): the page says it itself.
  assert(forgeSignersHtml(undefined).includes(esc(SAID)))
  assert(index.includes("+ forgeSignersHtml(d.chain);"), "the contracts block renders it")
})

test("the witness page shows the roster from the public lifecycle and states common control before it loads", () => {
  assert(witnessHtml.includes("<dt>CHECKPOINT SIGNERS</dt>"))
  assert(witnessHtml.includes(SAID), "the sentence is on the page without JavaScript or a lifecycle")
  const ui = { signers: { textContent: "" }, signerDisclosure: { textContent: SAID } }
  const renderSigners = new Function("ui", `${extract(witnessJs, "renderSigners")}\nreturn renderSigners`)(ui)
  renderSigners({ contract: C, roster: [A, B], threshold: 2, control: "one-operator", disclosure: "custody changed" })
  assert.equal(ui.signers.textContent, `2 OF 2 · ${A} · ${B} · CONTRACT ${C}`)
  assert.equal(ui.signerDisclosure.textContent, "custody changed")
  renderSigners({ contract: null, roster: null, threshold: null, disclosure: SAID })
  assert.equal(ui.signers.textContent, "roster not yet read")
  assert(witnessJs.includes("renderSigners(status.checkpointSigners)"))
})

test("the disclosure reads in every interface language", () => {
  for (const english of ["Checkpoint signers", SAID, "Checkpoints that make an ingot mintable are signed by a roster of verifier keys, all held by one operator; the panel names them."]) {
    const at = i18n.indexOf(`[${JSON.stringify(english)},`)
    assert(at >= 0, `a translation row for: ${english.slice(0, 40)}`)
    const row = JSON.parse(i18n.slice(at, i18n.indexOf("],", at) + 1))
    assert.equal(row.length, 6)
    assert(row.every(value => typeof value === "string" && value.length > 0))
  }
})
