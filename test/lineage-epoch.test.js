import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { renderPublicDocument } from "../public-docs.js"

// The keeper's lineage-steps decision (2026-10-14): epoch is derived from the DERIVED_FROM lineage
// drawn, not authored. An entry on no lineage line has epoch null and is UNPLACED: the map draws it
// faint in the middle layer until a line reaches it, and its page says so.

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const html = read("public/index.html")
const noosphere = read("public/noosphere.js")

// The renderer's tables, its seat and alpha helpers and pack(), lifted out of the classic script.
const renderer = () => new Function(`${noosphere.slice(noosphere.indexOf("const W_HORIZONS"), noosphere.indexOf("// The quartermachines toys"))}
${noosphere.slice(noosphere.indexOf("function pack(g)"), noosphere.indexOf("function baseScreenScale"))}
return { pack, wEpochSeat, wOrbAlpha, wRestDepth, W_UNPLACED_ALPHA }`)()

const node = (name, epoch, extra = {}) => ({ id: name, name, status: "ACCEPTED", substrate: "mind", epoch, ...extra })
const seats = graph => {
  const { pack, wEpochSeat } = renderer()
  return Object.fromEntries(pack(graph).nodes.map(n => [n[0], wEpochSeat(n[6])]))
}

test("an unplaced entry sits in the middle layer; a placed one keeps its lineage position", () => {
  const lineage = { epochModel: { method: "lineage-steps-v1" }, edges: [],
    nodes: [node("wheel", 0), node("writing", 0.42), node("nation", 1), node("internet", null)] }
  const seat = seats(lineage), { wEpochSeat } = renderer()
  assert.deepEqual(seat.wheel, { seed: 0, unplaced: false })
  assert.deepEqual(seat.writing, { seed: 0.42, unplaced: false })
  assert.deepEqual(seat.nation, { seed: 1, unplaced: false })
  assert.deepEqual(seat.internet, { seed: 0.5, unplaced: true })

  // The seed drives the web's x-spread and the well's oldness; the middle seed gives no spread and
  // the middle oldness, and a placed entry keeps today's mapping (fewer layers beneath = deeper).
  assert(noosphere.includes("W / 2 + (n.seed - 0.5) * S * 0.55"))
  assert(noosphere.includes("(wFlatEpoch ? 0 : (a.n.seed - 0.5) * S * 0.5)"))
  assert(noosphere.includes("const oldness = 1 - (p.n.seed == null ? 0.5 : p.n.seed);"))
  assert.equal(seat.internet.seed - 0.5, 0)
  assert(1 - seat.wheel.seed > 1 - seat.writing.seed && 1 - seat.writing.seed > 1 - seat.nation.seed)
  assert(noosphere.includes("...wEpochSeat(n[6])"), "webInit seats every node from its packed epoch")

  // The model is named on the graph, as a string or an object, or on every node's basis.
  const basis = { epochBasis: { method: "lineage-steps-v1", steps: null, longest: 10, above: null, derivedFromEdges: 0, cycle: false } }
  assert.equal(seats({ edges: [], nodes: [node("internet", null, basis)] }).internet.unplaced, true)
  assert.equal(seats({ epochModel: "lineage-steps-v1", edges: [], nodes: [node("internet", null)] }).internet.unplaced, true)
  // An off-range or non-numeric epoch is not a lineage position.
  for (const odd of [-0.1, 1.5, "0.3", Number.NaN]) assert.equal(wEpochSeat(odd).unplaced, true, String(odd))
})

test("in the tilted well every unplaced orb rests on one flat middle layer; a placed one rests on the sheet", () => {
  const { wRestDepth } = renderer()
  // Half the deepest the sheet sinks beneath any orb, whatever the sheet does under it.
  for (const sheet of [0, 3, 40, 80]) assert.equal(wRestDepth(sheet, true, 80), 40)
  for (const sheet of [0, 3, 40, 80]) assert.equal(wRestDepth(sheet, false, 80), sheet)
  assert.equal(wRestDepth(7, undefined, 80), 7, "an older app's orb has no unplaced flag and rests on the sheet")
  // computeWell sets every orb's rest depth from it, after the normaliser is taken from the sheet.
  const well = noosphere.slice(noosphere.indexOf("function computeWell()"), noosphere.indexOf("function wellDepth(x, y)"))
  assert(well.includes("_wellMax = mx;\n            // 2026-10-14: an unplaced orb (no lineage drawn) rests in the middle layer, not on the sheet\n"
    + "            for (let i = 0; i < wP.length; i++) wP[i]._d = wRestDepth(wP[i]._d, wP[i].n.unplaced, mx);"))
  // and the draw projects every orb at that depth
  assert(noosphere.includes("computeWell();\n                wP.forEach(p => { const q = tiltProject(p.x, p.y, p._d);"))
})

test("an older app's null epoch keeps the middle seed at full strength", () => {
  // Under derived-from-constrained-v1 a null meant only "no authored anchor" (mostly the bare,
  // glowing-brown orbs); the map draws that graph exactly as before.
  const old = { epochModel: { method: "derived-from-constrained-v1" }, edges: [],
    nodes: [node("ledger", 0.3), node("archive-era", null, { substrate: null })] }
  const seat = seats(old)
  assert.deepEqual(seat.ledger, { seed: 0.3, unplaced: false })
  assert.deepEqual(seat["archive-era"], { seed: 0.5, unplaced: false })
  assert.deepEqual(seats({ edges: [], nodes: [node("loose", null)] }).loose, { seed: 0.5, unplaced: false })
})

test("an unplaced orb is drawn faint, body and halo, unless it is the one pointed at or a hub", () => {
  const { pack, wEpochSeat, wOrbAlpha, W_UNPLACED_ALPHA } = renderer()
  assert(W_UNPLACED_ALPHA >= 0.35 && W_UNPLACED_ALPHA <= 0.65, `${W_UNPLACED_ALPHA} is not a subtle faintness`)
  // on, unlinked, unplaced, whole (pointed at, opened, or a chain + hub navigation hub)
  assert.equal(wOrbAlpha(true, false, false, false), 1)
  assert.equal(wOrbAlpha(true, true, false, false), 0.18)
  assert.equal(wOrbAlpha(false, false, false, false), 0.22)
  assert.equal(wOrbAlpha(true, false, true, false), W_UNPLACED_ALPHA)
  assert.equal(wOrbAlpha(true, false, true, true), 1, "a hovered, opened or hub unplaced orb is drawn whole")
  // A ceiling, not a factor: an orb already dimmed (the loose shelf, a search's non-match) is not
  // dimmed twice into nothing.
  assert.equal(wOrbAlpha(true, true, true, false), 0.18)
  assert.equal(wOrbAlpha(false, false, true, false), 0.22)
  // The draw takes its globalAlpha from it before the body is filled and its shadow (the halo) cast.
  const draw = noosphere.slice(noosphere.indexOf("const alpha = wOrbAlpha("), noosphere.indexOf("ctx.shadowBlur = 0;\n                if (p.n.explicit)"))
  assert(draw.startsWith("const alpha = wOrbAlpha(on, unlinked, p.n.unplaced, isFocus || p.n.id === wSelected || isHub);\n                ctx.globalAlpha = alpha;"))
  assert(noosphere.includes('const isHub = wMode === "chainHub" && p.n.isHub;\n                const alpha = wOrbAlpha('), "the hub flag is read before the alpha")
  assert(draw.includes("ctx.shadowColor = WGLOW[p.n.sub] || col;"))
  assert(!/ctx\.globalAlpha = 1;[\s\S]*ctx\.fill\(\)/.test(draw.slice(0, draw.indexOf("ctx.fillStyle = col; ctx.fill();"))),
    "nothing resets the alpha before the orb is filled")
  // A bare, unplaced entry is still bare: its colour and halo are untouched, only fainter.
  const [bare] = pack({ epochModel: { method: "lineage-steps-v1" }, edges: [], nodes: [node("archive-era", null, { substrate: null })] }).nodes
  assert.equal(bare[3], "bare")
  assert.equal(wEpochSeat(bare[6]).unplaced, true)
  // noo.unplaced() counts the faint orbs the same way: none for an older app's graph.
  assert(noosphere.includes("unplaced: () => WNODES.filter(n => wEpochSeat(n[6]).unplaced).length,"))
  const count = g => pack(g).nodes.filter(n => wEpochSeat(n[6]).unplaced).length
  const nodes = [node("wheel", 0), node("internet", null), node("ledger", null)]
  assert.equal(count({ epochModel: { method: "lineage-steps-v1" }, edges: [], nodes }), 2)
  assert.equal(count({ epochModel: { method: "derived-from-constrained-v1" }, edges: [], nodes }), 0)
})

test("the map's intro names faint points only when the map draws some", () => {
  const start = html.indexOf("function syncWebIntro()")
  const fn = html.slice(start, html.indexOf("async function loadWeb()", start))
  const intro = (chainHub, unplaced) => {
    const el = { textContent: "" }
    new Function("noo", "$", `${fn}\nsyncWebIntro()`)({ chainHubActive: () => chainHub, unplaced: () => unplaced }, () => el)
    return el.textContent
  }
  assert(intro(false, 2175).endsWith("how two constructs relate. Faint points have no lineage drawn yet."))
  assert(intro(true, 2175).endsWith("tap it again to open. Faint points have no lineage drawn yet."))
  assert(!intro(false, 0).includes("Faint"), "an older app's graph draws nothing faint")
  assert(!intro(true, 0).includes("Faint"))
  // It is set when the hub toggles and whenever the map takes a graph (present or historical).
  assert.equal(html.match(/noo\.setData\((g|graph)\)\.setPresence\([^\n]*\n\s*syncWebIntro\(\);/g)?.length, 2)
  assert(html.includes("noo.chainHub(on);\n          syncWebIntro();"))
})

test("the construct page names a derived epoch, or says the entry is unplaced, only under lineage-steps-v1", () => {
  const start = html.indexOf("const lineageEpoch =")
  const body = html.slice(start, html.indexOf("const facts = [", start))
  const factOf = (meta, g = {}) => new Function("meta", "g", `${body}\nreturn lineageEpoch ? epochFact() : null`)(meta, g)
  const basis = (steps, extra = {}) => ({ method: "lineage-steps-v1", steps, longest: 10, above: 2, derivedFromEdges: 3, cycle: false, ...extra })
  const fact = (meta, g) => factOf({ id: "e1", status: "ACCEPTED", ...meta }, g)

  const writing = fact({ epoch: 0.3, epochBasis: basis(3) })
  assert.match(writing, /^0\.30 /)
  assert(writing.includes("3 layers of making beneath it, derived from the lineage drawn; the longest lineage has 10"))
  assert(writing.includes("Contest the lineage, not the number."))
  assert(fact({ epoch: 0, epochBasis: basis(0) }).includes("nothing on the map beneath it"))
  assert(fact({ epoch: 0.1, epochBasis: basis(1) }).includes("1 layer of making beneath it"))
  assert(fact({ epoch: 0, epochBasis: basis(0, { cycle: true }) }).includes("lineage cycle"))
  const unplaced = fact({ epoch: null, epochBasis: basis(null) })
  assert.match(unplaced, /^unplaced /)
  assert(unplaced.includes("no lineage drawn yet"))
  // Named on the graph alone, with no basis on the node, and tolerant of a basis without counts.
  assert.match(fact({ epoch: null }, { epochModel: { method: "lineage-steps-v1" } }), /^unplaced /)
  assert.match(fact({ epoch: null }, { epochModel: "lineage-steps-v1" }), /^unplaced /)
  assert.match(fact({ epoch: 0.5, epochBasis: { method: "lineage-steps-v1" } }), /^0\.50 .*derived from the lineage drawn/)
  // An older app's fitted, authored-anchored estimate is not described as lineage: no row at all.
  assert.equal(fact({ epoch: 0.3, epochBasis: { method: "derived-from-constrained-v1", authored: 0.3 } },
    { epochModel: { method: "derived-from-constrained-v1" } }), null)
  assert.equal(fact({ epoch: 0.3 }), null)
  // Only an accepted entry stands on a lineage line: a pending one is not told a line would place it.
  const pending = fact({ status: "PENDING", epoch: null, epochBasis: basis(null) })
  assert.match(pending, /^unplaced /)
  assert(pending.includes("only an accepted entry stands on a lineage line"))
  assert(!pending.includes("would place it"))
  // An entry the graph does not carry (meta {}) gets no row, even on a lineage graph.
  assert.equal(factOf({}, { epochModel: { method: "lineage-steps-v1" } }), null)
  assert(html.includes('lineageEpoch ? ["epoch", epochFact()] : null,'))
})

test("the public docs describe epoch as derived from lineage, not authored", async () => {
  const fetchJson = async () => ({})
  const openapi = JSON.parse((await renderPublicDocument({ path: "/openapi.json", fetchJson })).body)
  const description = openapi.paths["/api/graph"].get.description
  assert(description.includes("epoch, derived from the lineage drawn rather than authored"))
  assert(description.includes("accepted DERIVED_FROM claims"))
  assert(description.includes("unplaced"))
  // The app (42e5c33) keeps epochRange and epochConfidence, now read off the lineage alone.
  assert(description.includes("with its range (how far the lines let it drift), confidence and basis"))
  assert.doesNotMatch(description, /epoch with its range, confidence/)
  const api = (await renderPublicDocument({ path: "/docs/api", fetchJson })).body
  assert(api.includes("null while no lineage line reaches the entry, which is then unplaced"))
})
