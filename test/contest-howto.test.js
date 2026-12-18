import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import test from "node:test"
import { renderPublicDocument } from "../public-docs.js"

// Release 50, the keeper's decision D2 (2026-10-16): every surface shows, beside each part of an
// entry, how it is contested (the record id, which part, the route and the exact call), and every
// contest screen says what its two buttons mean. This is Amendment 17's text, the window release of
// the ceremony's step 3.3 (Part O items 1.5, 2 to 5, 7.2; build spec section 6), held to the door
// (constructum src/core/ladder.ts validateContest, validateCorrection; src/app/api/contest/
// route.ts) and to the app's own texts (lib/contestHowTo.ts, the A17 section): each part names its
// Law 18b item (Law 31f); a scope or referent, or a trailer field or the examples of the head
// version of a definition filed after the amendment, is corrected (mode CORRECT: one part, on the
// challenge screen whatever the attestations, nothing struck); only another player's open
// attestation routes a STRIKE or a REPLACE to a raid, and a REPLACE there is refused at the door; a
// drafted successor declares its referent. No sentence of release 50 that the amendment makes false
// may stand beside the new ones (spec 0.1).

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const html = read("public/index.html")
const helpMarkdown = read("public/help.md")
const helpHtml = read("public/help.html")
const llms = read("public/llms.txt")

const begin = html.indexOf("/* contest-howto:begin */")
const end = html.indexOf("/* contest-howto:end */")
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))
const unescape = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
const block = () => {
  assert(begin > 0 && end > begin, "index.html carries the contest-howto block")
  return new Function("esc", `${html.slice(begin, end)}\nreturn { contestHowto, contestButtons, contestVerbs, contestScreen, contestCorrections, CONTEST_DEFECTS, screenGate, sentence, capital }`)(esc)
}
// Rendered text as a reader sees it: inline tags vanish, block tags break words.
const text = rendered => unescape(rendered.replace(/<\/?(?:span|a|b|code|strong|em)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ")
// The calls a how-to shows, parsed back into the bodies they would send.
const calls = rendered => {
  const pre = rendered.match(/<pre class="call">([\s\S]*?)<\/pre>/)
  if (!pre) return []
  return unescape(pre[1]).split("\n").map(line => {
    assert(line.startsWith("contest "), line)
    return JSON.parse(line.slice("contest ".length))
  })
}

// The door's own checks on a body (route.ts, lib/replace.ts and ladder.ts validateCorrection under
// Amendment 17), placeholders aside: a correction names its part and value and no defect, coins or
// successor; a STRIKE or a REPLACE names a defect.
const DOOR_FIELDS = new Set(["targetType", "targetId", "defect", "reasoning", "mode", "replacementSpec", "coins", "correction"])
const CORRECTION_PARTS = { ENTRY: ["scope", "referent"], DEFINITION: ["formal", "substrate", "horizon", "explicit", "examples", "<formal|substrate|horizon|explicit>"] }
function doorShape(body) {
  for (const key of Object.keys(body)) assert(DOOR_FIELDS.has(key), `the door has no field ${key}`)
  assert(["ENTRY", "DEFINITION", "EDGE", "LABEL"].includes(body.targetType))
  assert(["STRIKE", "REPLACE", "CORRECT"].includes(body.mode))
  assert(typeof body.reasoning === "string" && body.reasoning.length > 0)
  assert(/^\[[^\]]+\] /.test(body.reasoning), `the reasoning opens with the Law 18b item: ${body.reasoning}`)
  if (body.mode === "CORRECT") {
    for (const key of ["defect", "coins", "replacementSpec"]) assert(!(key in body), `a correction names no ${key}`)
    assert(CORRECTION_PARTS[body.targetType]?.includes(body.correction.part), `${body.targetType} ${body.correction.part}`)
    assert.equal(typeof body.correction.value, "string")
    return
  }
  assert(!("correction" in body))
  assert(typeof body.defect === "string" && body.defect)
  if (body.mode === "REPLACE") {
    const spec = body.replacementSpec
    if (body.targetType === "ENTRY") assert(spec.existingEntryId || (spec.canonicalName && spec.scopeJustification && spec.definitionBody))
    else if (body.targetType === "DEFINITION") assert(spec.body)
    else if (body.targetType === "EDGE") assert(spec.fromEntryId && spec.toEntryId && spec.edgeType)
    else assert.fail("a LABEL has no REPLACE")
  } else assert(!("replacementSpec" in body))
}

// What release 50 said that Amendment 17 makes false (spec 0.1): routing by any attestation, the
// author's own included; a REPLACE on an attested act turned into a raid; a drafted successor always
// THING; a part named instead of its item.
const RELEASE_50 = /the author's own included|becomes a strike-only raid|opens (?:that|this|the) raid|successor is (?:never|not) seated|seats no successor|carries no referent|naming the (?:part|name)|by naming the part|with any coins behind/i
const REASONING = "Open the reasoning with the item of the target's Law 18b list you allege failed, each with its word — [1 made], [2 referent], [5 carving; 7 examples], [2 direction] — then argue it (Law 31f). A correction names its part's item and no defect."
const CORRECT_ROUTE = "A correction, on any route: 2 coins burned at filing; the challenge screen whatever the act's attestations; upheld, the part takes the value, your 2 coins come back with +1 coin and +1 reputation (the 2 coins alone on your own act), nothing struck, nothing clawed back; dismissed, the 2 coins stay burned; lapsed, refunded (Laws 14, 30, 31e)."
const NEW_VALUE = "The value passes the door of a filing of that part, and must be new: the value the part holds now, or one an upheld correction replaced, is refused, free, read as the text shows (characters that show nothing and the way an accent is encoded change nothing, and each run of whitespace reads as one space; the examples and the near-misses compare as sets of items read without case, and a trailer field without case; the scope keeps its case)."
const REFUSED_FIX = "attested: a raid can only strike; use CORRECT for a part, or STRIKE with coins"
// A raid that fails, in the app's words (lib/contestHowTo.ts). Amendment 18 decision 64 (Law 24): its coins came back;
// Amendment 19 decision 67 (Law 24): a raid opened under it forfeits them to the act's attesters, and a raid opened
// before it keeps the refund it was opened under. See the Amendment 18 and 19 tests at the end of this file.
const RAID_FAILS_A18 = "a raid that fails — dismissed at its screen, or ruled against by the court — returns the raiders' coins and the act stays attested (Law 24)"
const RAID_DISMISSED_A18 = "Dismissed, the raiders' coins come back to them and the record stands, still attested."
const RAID_FAILS_A19 = "a raid that fails — dismissed at its screen, or ruled against by the court — forfeits the raiders' coins to the act's attesters and the act stays attested (Law 24)"
const RAID_FORFEIT_SPLIT_A19 = "The forfeit is split by attested coins among the attestations placed before the raid opened, the raiders' own excepted; where there is none it is paid to no one"
const RAID_JOINS_OLDER_A19 = "it was opened before Amendment 19 and keeps the rule it was opened under: if it fails, the raiders' coins come back, a joiner's too (Law 24)"
const RAID_DISMISSED_A19 = "Dismissed, the raiders' coins go to the act's attesters and the record stands, still attested."

test("an entry no one but its author has put coins behind: a challenge, a correction, its items and the calls", () => {
  const { contestHowto } = block()
  for (const attesters of [[], [{ coins: 0.1, author: true }]]) {
    const out = contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters, k: 4 })
    const said = text(out)
    assert(out.startsWith('<details class="howto"><summary>How to contest this <span class="faint">· a challenge or a correction, 2 coins</span></summary>'), out.slice(0, 160))
    assert(said.includes("Record ENTRY e1 · name [3 name; 4 duplicate] · scope [1 made] · referent [2 referent]"))
    // Part O item 4: the author's own coins route nothing (ladder.ts attestedForRouting)
    assert(said.includes("A challenge: no one but its author has put coins behind this act, so a STRIKE or a REPLACE burns 2 coins when it is filed (Law 14)."), said)
    assert(said.includes("At least 4 distinct judges rule it on a challenge screen"))
    assert(said.includes("at a ⅔ supermajority of staked reputation, and a seated human's concurrence seals it, or the court rules on it directly; a seated human's dissent resets the screen, and a second dissent parks it for the court (Law 31)."), said)
    // Part O item 4.2: an upheld STRIKE or REPLACE by challenge refunds the author's own attestations
    assert(said.includes("Upheld, it strikes the act or seats the successor, pays +5 coins and +5 reputation (nothing when the act is your own), and refunds the author's own coins behind it; dismissed, the 2 coins stay burned."))
    assert(said.includes("A screen not concluded within 14 days of its filing, or of its parking if parked for the court, lapses and the 2 coins come back (Law 31e)."))
    // validateCorrection: one live contest per act, of any kind
    assert(said.includes("An act carries one live contest at a time, a correction included: if one is live on it, judge that screen instead; on a raid, a further STRIKE with coins joins it."))
    // Part O items 2.1, 2.8 and 2.9: scope and referent corrected on any standing entry; the name is no part
    assert(said.includes("A wrong scope or referent is corrected, not replaced: CORRECT { part, value } gives the part a new value on any standing entry, genesis-era ones too, and strikes nothing; the entry keeps its id, author, attestations and holdback (Law 30)."))
    assert(said.includes("The name is no correction's part: it changes only by succession (Law 12-ii)."))
    // Part O item 5: a drafted successor declares its referent
    assert(said.includes("a drafted entry {canonicalName, scopeJustification, definitionBody, referent?}, which declares its referent, THING, CONCEPT or WORD (THING without one)"))
    assert(said.includes("A drafted successor whose name another entry already holds cannot be upheld."))
    assert(said.includes("Either way the old name stays on the concept, moved to the successor: as an alias label for an entry filed on the log; as a CANONICAL label, which no contest removes short of a STRIKE of the entry, for an entry carried from genesis."))
    // Part O items 2.3 to 2.7: what a correction costs and pays; decisions 53 to 55: the value must be new
    assert(said.includes(`Correcting a part. ${CORRECT_ROUTE} ${NEW_VALUE}`), said)
    assert(!said.includes("cannot see its scope"), "the read did not say the entry was filed before the amendment")
    assert(said.includes(REASONING))
    assert(said.includes("A STRIKE or a REPLACE names the defect Law 31f's table gives for its item, one of: EQUIVOCATION, MISCLASSIFICATION, DEFINITION_FAILS_TO_CARVE, PARAMETER_GAP, SUPERSEDED_BY, OUT_OF_SCOPE."))
    assert(out.includes('<a href="/docs/api#contest">'))
    const [scope, referent, strike, replace, more] = calls(out)
    assert.equal(more, undefined)
    for (const body of [scope, referent, strike, replace]) {
      doorShape(body)
      assert.equal(body.targetId, "e1")
      assert(!("coins" in body), "a challenge's stake is fixed")
    }
    assert.deepEqual([scope.mode, referent.mode, strike.mode, replace.mode], ["CORRECT", "CORRECT", "STRIKE", "REPLACE"])
    assert.deepEqual(scope.correction, { part: "scope", value: "<the corrected scope>" })
    assert(scope.reasoning.startsWith("[1 made] "))
    assert.deepEqual(referent.correction, { part: "referent", value: "<THING, CONCEPT or WORD>" })
    assert(referent.reasoning.startsWith("[2 referent] "))
    assert.deepEqual(Object.keys(replace.replacementSpec), ["canonicalName", "scopeJustification", "definitionBody", "referent"])
    assert.doesNotMatch(said, RELEASE_50)
  }
  // decision 53's limit: an entry filed before the amendment, its scope never hashed
  const old = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], k: 4, correctable: ["scope", "referent"], filedAfter: false }))
  assert(old.includes("This entry was filed before Amendment 17, so the door cannot see its scope as filed: a correction that names it, or restores it, is not refused at the door, and its judges refuse it on the screen (Law 30)."), old)
  // the read's correctable decides which CORRECT calls are offered
  assert.deepEqual(calls(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], correctable: ["referent"] })).map(c => c.correction?.part ?? c.mode), ["referent", "STRIKE", "REPLACE"])
  const none = contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], correctable: [] })
  assert(text(none).includes("Correcting a part. Not now: no correction reaches this entry now, the read says."))
  assert.deepEqual(calls(none).map(c => c.mode), ["STRIKE", "REPLACE"])
  assert(none.includes("· a challenge, 2 coins</span>"))
})

test("an act another player has put coins behind: a raid that can only strike, a REPLACE refused, a correction still heard", () => {
  const { contestHowto } = block()
  // an attester the read does not mark as the author counts as another player's (an older read)
  for (const [attesters, pool] of [[[{ coins: 0.1, author: true }, { coins: 1 }], "1.1 coins stand"], [[{ coins: 2 }, { coins: 1 }], "3 coins stand"], [[{ coins: 1 }], "1 coin stands"]]) {
    const out = contestHowto({ type: "ENTRY", id: "e2", status: "ACCEPTED", attesters, k: 4 })
    const said = text(out)
    assert(said.includes(`A raid: another player has put coins behind this act, and ${pool} behind it in all, the author's own counted in the pool, so a STRIKE stakes at least 1 coin of yours against that pool (Law 24).`), said)
    assert(said.includes("Its screen may only dismiss the raid (the raiders' coins go to the act's attesters) or advance it."))
    assert(said.includes("once at least 4 House-backed raiders hold raid coins at least equal to the attesters' pool"))
    assert(said.includes("only the court strikes"))
    // Part O item 3.2: refused at the door, free, with its fix
    assert(said.includes(`A raid can only STRIKE. A REPLACE aimed at this act is refused at the door, free, with its fix: "${REFUSED_FIX}".`))
    assert(said.includes("A raid pays no +5"))
    assert(said.includes("A raid still at its screen lapses 14 days after it opened, or after its parking if parked for the court, and the raiders' coins come back (Law 31e); an advanced raid that has not reached the court within Law 24's coalition clock expires and its raiders are refunded."))
    assert(out.includes('<summary>How to contest this <span class="faint">· a raid, strike only; a correction, 2 coins</span></summary>'))
    // Part O item 3.1: a correction takes the challenge screen whatever the attestations
    assert(said.includes("A wrong scope or referent is still corrected, on the challenge screen though the entry is attested: CORRECT { part, value } strikes nothing, and the entry keeps its author, attestations and holdback (Law 30)."))
    assert(said.includes("Anything else is a raid, which can only strike: if the court strikes, the entry goes, and its definitions, relations and names with it (Law 30). A REPLACE is refused at the door."))
    assert(said.includes(`Correcting a part. ${CORRECT_ROUTE}`))
    const shown = calls(out)
    shown.forEach(doorShape)
    assert.deepEqual(shown.map(c => [c.mode, c.coins]), [["CORRECT", undefined], ["CORRECT", undefined], ["STRIKE", 1]], "no REPLACE is offered on a raid; the correction carries no coins")
    assert.doesNotMatch(said, RELEASE_50)
  }
})

test("a definition, an edge and a label each name their own record, items and calls", () => {
  const { contestHowto } = block()
  // the read does not say when the definition was filed: both cases in words, and no CORRECT call
  const definition = contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", attesters: [], k: 4 })
  const defSaid = text(definition)
  assert(defSaid.includes("Record DEFINITION d1 · carving [5 carving] · trailer fields [6 trailer: <field>] · examples [7 examples]"))
  assert(defSaid.includes("On the head version of a definition filed after Amendment 17, a wrong trailer field or examples clause is corrected, not replaced: CORRECT { part, value }, one part per correction, strikes nothing (Law 30), and a REPLACE that changes only those is refused; on one filed before it, REPLACE {body} with the whole body, that part changed."), defSaid)
  // Part O item 2.10: a REPLACE starts from the head as shown
  assert(defSaid.includes("The carving is no correction's part: REPLACE {body} seats your carving as the entry's next version, started from the body as shown, its corrections applied, since a body copied from the text as filed would undo them."))
  assert(defSaid.includes("STRIKE removes this definition; the entry stays."))
  assert(!defSaid.includes("Correcting a part."), "no correction paragraph where the read does not say")
  const [, defReplace] = calls(definition)
  doorShape(defReplace)
  assert.deepEqual(Object.keys(defReplace.replacementSpec), ["body"])
  assert(defReplace.replacementSpec.body.includes("as shown, its corrections applied"))
  assert.deepEqual(calls(definition).map(c => c.mode), ["STRIKE", "REPLACE"])

  // filed after the amendment, the head: both CORRECT calls
  const after = contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", attesters: [], k: 4, filedAfter: true, correctable: ["formal", "substrate", "horizon", "explicit", "examples"] })
  const afterSaid = text(after)
  assert(after.includes("· a challenge or a correction, 2 coins</span>"))
  assert(afterSaid.includes("A wrong trailer field or examples clause is corrected, not replaced: CORRECT { part, value } on the head version, one part per correction, the value as Law 6 or Law 6b reads it, strikes nothing (Law 30), and a REPLACE that changes only those is refused."))
  assert(afterSaid.includes("An example plainly outside the carve may instead strike the definition, [5 carving; 7 examples]."))
  const afterCalls = calls(after)
  afterCalls.forEach(doorShape)
  assert.deepEqual(afterCalls.map(c => c.correction?.part ?? c.mode), ["<formal|substrate|horizon|explicit>", "examples", "STRIKE", "REPLACE"])
  assert(afterCalls[0].reasoning.startsWith("[6 trailer: <formal|substrate|horizon|explicit>] "))
  assert(afterCalls[1].reasoning.startsWith("[7 examples] "))
  assert(afterCalls[1].correction.value.startsWith("e.g.: "))
  // filed after, not the head; filed before: no CORRECT call, and why
  const notHead = text(contestHowto({ type: "DEFINITION", id: "d0", status: "ACCEPTED", attesters: [], filedAfter: true, correctable: [] }))
  assert(notHead.includes("Correcting a part. Not now: a correction reaches only the head version of the entry's definition."))
  const before = contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", attesters: [], filedAfter: false, correctable: [] })
  assert(text(before).includes("filed before Amendment 17, which a correction does not reach. REPLACE {body} seats a corrected whole body, trailer included, as the entry's next version, started from the body as shown: to change one trailer field or one example, send the whole body with that part changed."))
  assert(text(before).includes("Correcting a part. Not now: this definition was filed before Amendment 17, which a correction does not reach: it is replaced whole."))
  assert.deepEqual(calls(before).map(c => c.mode), ["STRIKE", "REPLACE"])

  // The entry read serves no attesters on an edge: the how-to says both routes and points at the record.
  const edge = contestHowto({ type: "EDGE", id: "g1", status: "ACCEPTED", k: 4, edgeType: "SERVES" })
  const edgeSaid = text(edge)
  assert(edgeSaid.includes("Record EDGE g1 · type [1 type] · direction [2 direction]"))
  assert(edgeSaid.includes("A challenge if no one but its author has put coins behind this act"))
  assert(edgeSaid.includes("A raid if another player has: at least 1 coin staked against the pool. A raid can only STRIKE. A REPLACE aimed at an act another player has attested is refused at the door, free, with its fix"))
  assert(edge.includes("<summary>How to contest this</summary>"), "no route at a glance when the read does not say")
  assert(edgeSaid.includes("another type, or the ends swapped for the other direction"))
  assert(!edgeSaid.includes("NAME_COLLISION_WITH"))
  assert(!edgeSaid.includes("Correcting a part"), "no correction reaches an edge")
  const edgeCalls = calls(edge)
  edgeCalls.forEach(doorShape)
  assert.deepEqual(edgeCalls.map(c => c.mode), ["STRIKE", "REPLACE"])
  // re-verification: replaceFeasible blocks on any live duplicate, a provisional one included
  assert(edgeSaid.includes("If the corrected relation already exists, confirmed or still provisional, a REPLACE cannot be upheld: STRIKE the wrong one instead."))
  const raidDefinition = text(contestHowto({ type: "DEFINITION", id: "d2", status: "ACCEPTED", attesters: [{ coins: 1 }] }))
  assert(raidDefinition.includes("Anything else is a raid, which can only strike: if the court strikes, this definition goes and the entry stays. A REPLACE is refused at the door."), raidDefinition)
  const raidOld = text(contestHowto({ type: "DEFINITION", id: "d2", status: "ACCEPTED", attesters: [{ coins: 1 }], filedAfter: false, correctable: [] }))
  assert(raidOld.includes("filed before Amendment 17, which a correction does not reach, and another player has attested it. A raid can only strike it: if the court strikes, this definition goes and the entry stays. A REPLACE is refused at the door."))
  const raidEdge = text(contestHowto({ type: "EDGE", id: "g4", status: "ACCEPTED", attesters: [{ coins: 1 }], edgeType: "NAME_COLLISION_WITH" }))
  assert(raidEdge.includes("Type and direction are one claim, and another player has attested it. A raid can only strike it: if the court strikes, the relation goes. A REPLACE is refused at the door."))

  const label = contestHowto({ type: "LABEL", id: "l1", status: "ACCEPTED", k: 4 })
  assert(!text(label).includes("REPLACE aimed"), "a label has no REPLACE to warn about")
  assert(text(label).includes("Record LABEL l1 · label [1 word]"))
  assert(text(label).includes("A label is contested by STRIKE only (a label has no REPLACE); then file the corrected word."))
  const labelCalls = calls(label)
  assert.equal(labelCalls.length, 1)
  doorShape(labelCalls[0])
  assert(labelCalls[0].reasoning.startsWith("[1 word] "))

  // The canonical name is not a contest target (ladder.ts: it rides with its ENTRY).
  const canonical = contestHowto({ type: "LABEL", id: "e1", entryId: "e1", status: "ACCEPTED", canonical: true, carried: false, k: 4 })
  assert(text(canonical).includes("Record ENTRY e1 · name [3 name; 4 duplicate]"))
  assert(text(canonical).includes("This is the entry's canonical name. It rides with the entry: contest the entry, opening the reasoning with [3 name]; a name is no correction's part, and changes only by succession (Law 12-ii)."))
  // Final review of release 50: a REPLACE does not take the word away (core teardownReplacedEntry)
  // the read does not say the entry's era: both cases, as the app's PART_HOW.name words them
  assert(text(canonical).includes("A REPLACE of the entry does not retire this word: it moves to the successor, as an alias label, which can be contested, for an entry filed on the log; as a CANONICAL label, which no contest removes on its own (only a STRIKE of the entry does), for an entry carried from genesis."))
  // Re-verification of release 50: an entry filed on the log holds its name under its own id, so a REPLACE
  // mints the old name as an alias label, which CAN be contested (core teardownReplacedEntry)
  const logEra = text(contestHowto({ type: "LABEL", id: "e1", entryId: "e1", status: "ACCEPTED", canonical: true, carried: false, era: "log", k: 4 }))
  assert(logEra.includes("A REPLACE of the entry does not retire this word: this entry was filed on the log, so the word moves to the successor as an alias label, which can then be contested on its own (STRIKE)."), logEra)
  assert(!logEra.includes("only a STRIKE of the entry"))
  const genesisEra = text(contestHowto({ type: "LABEL", id: "lg", entryId: "e1", status: "ACCEPTED", canonical: true, carried: false, era: "genesis", k: 4 }))
  assert(genesisEra.includes("A REPLACE of the entry does not retire this word: this entry was carried from genesis, so the word moves to the successor as a CANONICAL label, which no contest removes on its own; only a STRIKE of the entry removes it."), genesisEra)
  assert(!genesisEra.includes("alias label"))
  // the construct page reads the era from the row: the entry's own id holds a log-era entry's name
  assert(html.includes('const era = l.id === e.id ? "log" : "genesis";'))
  assert(html.includes("${contestHowto({ type: \"LABEL\", id: l.id, entryId: e.id, status: l.status, shownAs: l.shownAs, canonical, carried, era: canonical && !carried ? era : undefined, k, heads: contestHeads, ...servedRoute(l.id) })}"))
  assert(canonical.includes("<summary>How to contest this <span class=\"faint\">· through the entry</span></summary>"))
  assert.deepEqual(calls(canonical), [])
  // An old name a REPLACE carried over is not "the entry's canonical name", and contesting the entry
  // does not remove it: a REPLACE carries it over again.
  const carried = contestHowto({ type: "LABEL", id: "l7", entryId: "e1", status: "ACCEPTED", canonical: true, carried: true, k: 4 })
  assert(text(carried).includes("This is an old name a REPLACE carried over to the entry. It rides with the entry: no contest removes it short of a STRIKE of the entry (a REPLACE carries it over again)."))
  assert(carried.includes("<summary>How to contest this <span class=\"faint\">· rides with the entry</span></summary>"))
  assert.deepEqual(calls(carried), [])
  const either = contestHowto({ type: "LABEL", id: "l8", entryId: "e1", status: "ACCEPTED", canonical: true, k: 4 })
  assert(text(either).includes("A label of kind CANONICAL rides with its entry and is not contested on its own (Law 39). If it is the entry's own name, contest the entry, opening the reasoning with [3 name]; if it is an old name a REPLACE carried over, no contest removes it short of a STRIKE of the entry (a REPLACE carries it over again)."))
  assert.deepEqual(calls(either), [])
  const unknown = contestHowto({ type: "LABEL", id: "l9", entryId: "e1", status: "ACCEPTED", canonical: null, k: 4 })
  assert(text(unknown).includes("If this label is of kind CANONICAL, the door refuses a contest of it on its own"))
  assert.equal(calls(unknown).length, 1)
  for (const out of [definition, after, before, edge, label, canonical, carried, either, unknown]) assert.doesNotMatch(text(out), RELEASE_50)
})

test("what is not contestable says why and offers no call", () => {
  const { contestHowto } = block()
  for (const status of ["PROVISIONAL", "PENDING"]) {
    const out = contestHowto({ type: "ENTRY", id: "e3", status, attesters: [] })
    assert(text(out).includes("Not confirmed yet, so it is judged, not contested: a contest reaches only the confirmed record (Law 20)."))
    assert(out.includes("<summary>How to contest this <span class=\"faint\">· judged, not contested</span></summary>"))
    assert.deepEqual(calls(out), [])
  }
  for (const status of ["REJECTED", "SUPERSEDED", "ORPHANED"]) {
    const out = contestHowto({ type: "EDGE", id: "g3", status })
    assert(text(out).includes("No longer in force: there is nothing here to contest."))
    assert(out.includes("<summary>How to contest this <span class=\"faint\">· not in force</span></summary>"))
    assert.deepEqual(calls(out), [])
  }
  // Amendment 17 (Law 15): an act that fell with its entry is shown so, as the read serves it (shownAs)
  for (const shownAs of ["voided with its entry", "struck with its entry"]) {
    const out = contestHowto({ type: "DEFINITION", id: "d4", status: "REJECTED", shownAs })
    assert(text(out).includes(`No longer in force (${shownAs}): there is nothing here to contest.`))
    assert(out.includes(`<summary>How to contest this <span class="faint">· ${shownAs}</span></summary>`))
    assert.deepEqual(calls(out), [])
    const served = contestHowto({ type: "EDGE", id: "g8", status: "REJECTED", shownAs, served: { id: "g8", route: "none" } })
    assert(served.includes(`<summary>How to contest this <span class="faint">· ${shownAs}</span></summary>`))
  }
  // one live contest per act, a correction included (validateCorrection: CORRECT_WAITS)
  const live = contestHowto({ type: "ENTRY", id: "e4", status: "ACCEPTED", attesters: [], live: true })
  assert(text(live).includes("A contest on this record is already live, and an act carries one at a time, a correction included: judge that one on its screen instead."))
  assert(live.includes("<summary>How to contest this <span class=\"faint\">· a contest is live</span></summary>"))
  assert.deepEqual(calls(live), [])
  assert.equal(contestHowto({ type: "FACET", id: "x" }), "")
  assert.equal(contestHowto({ type: "ENTRY" }), "")
})

test("without K the how-to names the bar, and record text is escaped", () => {
  const { contestHowto } = block()
  assert(text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [] })).includes("The Law 18 bar of distinct judges rule it"))
  assert(text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [{ coins: 1 }] })).includes("once as many House-backed raiders as the Law 18 bar hold raid coins"))
  const hostile = contestHowto({ type: "ENTRY", id: '"><img src=x onerror=1>', status: "ACCEPTED", attesters: [] })
  assert(!hostile.includes("<img"))
  assert(calls(hostile).every(call => call.targetId === '"><img src=x onerror=1>'))
})

// The window's fallback button lines are the MCP adapter's, word for word (constructum-mcp protocol.js
// screenButtons; a correction's line with its Amendment 17 option, amendment-17-r2 a34ce38), which are
// the app's (lib/contestHowTo.ts challengeButtons/raidButtons) less what only the fold knows. A
// screen that carries `buttons` is printed as served.
const JUDGE_THE_CONTEST = "You are judging the contest, not the record: if the record should stand, vote STRIKE."
// Final review of release 50: the window's REPLACE line promised the successor unconditionally and its raid
// line left out the coalition clock; they are now the MCP's (aa16bce and after) word for word. Amendment 19
// (decision 67, Law 24): a raid opened now that is dismissed forfeits its coins to the act's attesters, in the app's
// raidButtons words; an adapter that predates the amendment says Amendment 18's refund there (see the MCP test below).
const mcpRaidButtons = breadth => "ADVANCE = advance the raid; STRIKE = dismiss it. ADVANCE does not strike the record: it freezes the attester pool, " +
  `and the raid goes to the court once its coins match that pool and ${breadth} House-backed raiders have joined; ` +
  "if that has not happened when the coalition clock runs out after the advance, the raid expires and the raiders' coins are returned; " +
  `only the court strikes. Dismissed, the raiders' coins go to the act's attesters and the record stands, still attested. ${JUDGE_THE_CONTEST}`
const SUCCESSOR_IF_SEATABLE = "the proposed successor takes the contested record's place if it can still be seated when the screen rules; " +
  "if it cannot (an existingEntryId that is not a confirmed entry or is the target itself, a drafted name already held by another entry, a definition whose entry no longer stands, edge endpoints that are not both live entries, or a corrected edge that already exists), an ADVANCE majority " +
  "rules nothing and the court cannot uphold it either, so the screen can only be dismissed or lapse (Law 31e)"
const mcpChallengeButtons = upheld => `ADVANCE = the contest is right; STRIKE = dismiss it. Upheld, ${upheld}; dismissed, the record stands as it is. ${JUDGE_THE_CONTEST}`

test("each contest screen says what its two buttons mean, in the words the app and the MCP use", () => {
  const { contestButtons, contestVerbs, contestScreen } = block()
  assert.equal(contestButtons("challenge", "STRIKE", 4), mcpChallengeButtons("the contested record is struck"))
  assert.equal(contestButtons("challenge", "REPLACE", 4), mcpChallengeButtons(SUCCESSOR_IF_SEATABLE))
  assert.equal(contestButtons("challenge", "replace", 4), mcpChallengeButtons(SUCCESSOR_IF_SEATABLE))
  assert.equal(contestButtons("challenge"), mcpChallengeButtons("the contested record is struck"))
  // a correction's screen (the app's challengeButtons for mode CORRECT): nothing is struck
  assert.equal(contestButtons("challenge", "CORRECT", 4, "scope"), mcpChallengeButtons("the scope takes the proposed value; nothing is struck and the act stands"))
  assert.equal(contestButtons("challenge", "CORRECT", 4), mcpChallengeButtons("the part takes the proposed value; nothing is struck and the act stands"))
  assert.equal(contestButtons("raid", undefined, 4), mcpRaidButtons("at least 4"))
  assert.equal(contestButtons("raid"), mcpRaidButtons("enough"))
  assert.deepEqual(contestVerbs("challenge"), ["the contest is right", "dismiss it"])
  assert.deepEqual(contestVerbs("raid"), ["advance the raid", "dismiss it"])
  // the app's SCREEN_BUTTONS_SUMMARY_A17: on a correction's screen ADVANCE = the part takes the proposed
  // value and STRIKE = it keeps the value standing
  assert.deepEqual(contestVerbs("correction"), ["the part takes the proposed value", "it keeps the value standing"])
  assert.equal(contestScreen({ kind2: "raid" }), "raid")
  assert.equal(contestScreen({ kind2: "challenge", mode: "CORRECT" }), "correction")
  assert.equal(contestScreen({ kind2: "challenge", mode: "REPLACE" }), "challenge")
  assert.equal(contestScreen({ kind2: "challenge" }), "challenge")
})

// With SYSTEMA_MCP_DIR set to a constructum-mcp checkout, the fallback lines are held to protocol.js itself.
const mcpDir = process.env.SYSTEMA_MCP_DIR || ""
test("the fallback button lines are the MCP adapter's own, read from protocol.js", { skip: !mcpDir || !existsSync(`${mcpDir}/protocol.js`) ? "set SYSTEMA_MCP_DIR to compare" : false }, async () => {
  const { contestButtons } = block()
  const { createRequire } = await import("node:module")
  const { screenButtons } = createRequire(import.meta.url)(`${mcpDir}/protocol.js`)
  for (const mode of ["STRIKE", "REPLACE"]) assert.equal(contestButtons("challenge", mode, 4), screenButtons({ kind: "challenge", mode }, 4), mode)
  // Amendment 19 (decision 67): an adapter that knows it gives the forfeit; one that predates it (release 72's c05bfab)
  // gives Amendment 18's refund in that one sentence and is otherwise the window's line word for word
  for (const k of [4, undefined]) {
    const adapter = screenButtons({ kind: "raid" }, k)
    if (adapter.includes("go to the act's attesters")) assert.equal(contestButtons("raid", undefined, k), adapter, String(k))
    else assert.equal(contestButtons("raid", undefined, k).replace(RAID_DISMISSED_A19, RAID_DISMISSED_A18), adapter, `${k}: an adapter before Amendment 19`)
  }
  // an adapter that knows Amendment 17 (its option on, MCP_LAW_6B_IN_FORCE) gives a correction's line;
  // release 50's adapter has no such option, and gives the struck line it gives every challenge
  const correction = screenButtons({ kind: "challenge", mode: "CORRECT", correction: { part: "scope" } }, 4, { amendment17: true })
  if (correction.includes("takes the proposed value")) assert.equal(contestButtons("challenge", "CORRECT", 4, "scope"), correction)
  else assert.equal(correction, contestButtons("challenge", "STRIKE", 4), "release 50's adapter")
})

// With SYSTEMA_APP_DIR set to a constructum checkout carrying Amendment 17's surfaces, the door's
// words the window writes in (it serves none of them as data) are held to the app's source, read as text.
const appDir = process.env.SYSTEMA_APP_DIR || ""
test("the door's words the window writes in are the app's own", { skip: !appDir || !existsSync(`${appDir}/src/lib/contestHowTo.ts`) ? "set SYSTEMA_APP_DIR to compare" : false }, () => {
  const ladder = readFileSync(`${appDir}/src/core/ladder.ts`, "utf8")
  const howTo = readFileSync(`${appDir}/src/lib/contestHowTo.ts`, "utf8")
  assert(ladder.includes(`export const ATTESTED_REPLACE_REFUSED = "${REFUSED_FIX}"`))
  assert(howTo.includes(JSON.stringify(REASONING)), "CONTEST_REASONING_LEAD_A17")
  assert(howTo.includes("on a correction's screen ADVANCE = the part takes the proposed value and STRIKE = it keeps the value standing; "), "SCREEN_BUTTONS_SUMMARY_A17")
  assert(howTo.includes("takes the proposed value; nothing is struck and the act stands`"), "challengeButtons for mode CORRECT")
  const { contestHowto } = block()
  assert(text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [] })).includes(REASONING))
})

// The app's route for one record (lib/contestHowTo.ts contestRouteForA17, served on /api/entries/:id
// as howToContest), and its route texts. The texts here are stand-ins: the window prints whatever is
// served.
const ROUTES = {
  challenge: "a challenge, because no one but its author has attested the record: SERVED CHALLENGE TEXT.",
  raid: "a raid, because another player has attested the record: SERVED RAID TEXT.",
  correct: "a correction, on any route: SERVED CORRECT TEXT.",
}

test("a NAME_COLLISION_WITH relation: the door refuses only one a petition drew, so the window says which it cannot tell", () => {
  const { contestHowto } = block()
  // Not served: the entry read cannot tell a coupled collision edge (collisionParentId, reducer.ts
  // coupledCollisionEdge) from an older one, which validateContest takes like any edge.
  const unknown = contestHowto({ type: "EDGE", id: "g2", status: "ACCEPTED", edgeType: "NAME_COLLISION_WITH", k: 4 })
  const unknownSaid = text(unknown)
  assert(unknownSaid.includes("A NAME_COLLISION_WITH relation that a collision petition drew under the current protocol follows that petition's verdict, and the door refuses a contest of it on its own; an older collision relation is contested like any relation."), unknownSaid)
  assert.deepEqual(calls(unknown).map(c => c.mode), ["STRIKE", "REPLACE"], "an older collision edge is contested like any edge")
  const unknownRaid = text(contestHowto({ type: "EDGE", id: "g4", status: "ACCEPTED", attesters: [{ coins: 1 }], edgeType: "NAME_COLLISION_WITH" }))
  assert(unknownRaid.includes("an older collision relation is contested like any relation"))

  // Served as coupled: the app's note, and no call (the door would refuse it).
  const coupled = contestHowto({
    type: "EDGE", id: "g5", status: "ACCEPTED", edgeType: "NAME_COLLISION_WITH", k: 4, routes: ROUTES,
    served: { id: "g5", route: "none", note: "derived from a collision petition: it follows that filing's verdict and is not contested on its own (Law 39)" },
  })
  const coupledSaid = text(coupled)
  assert(coupledSaid.includes("Record EDGE g5 · type [1 type] · direction [2 direction]"))
  assert(coupledSaid.includes("Derived from a collision petition: it follows that filing's verdict and is not contested on its own (Law 39)."))
  assert(coupled.includes('<summary>How to contest this <span class="faint">· not contested on its own</span></summary>'))
  assert.deepEqual(calls(coupled), [])
  assert(!coupledSaid.includes("Route today"))

  // Served with a route: an older collision edge, contested like any edge, with no collision caveat.
  for (const [route, extra] of [["challenge", {}], ["raid", { attesterCoins: 2 }]]) {
    const older = contestHowto({ type: "EDGE", id: "g6", status: "ACCEPTED", edgeType: "NAME_COLLISION_WITH", k: 4, routes: ROUTES, served: { id: "g6", route, ...extra } })
    assert(!text(older).includes("collision"), route)
    assert.equal(calls(older).length, route === "raid" ? 1 : 2)
  }
})

test("a route the app serves is the route shown, in the app's own words, the correction's beside it", () => {
  const { contestHowto } = block()
  const challenge = contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", attesters: [{ coins: 3 }], k: 4, routes: ROUTES, served: { id: "d1", route: "challenge" } })
  const challengeSaid = text(challenge)
  assert(challengeSaid.includes("Route today. A challenge, because no one but its author has attested the record: SERVED CHALLENGE TEXT."), challengeSaid)
  assert(challenge.includes('<summary>How to contest this <span class="faint">· a challenge, 2 coins</span></summary>'), "the served route wins over the attesters the read listed")
  assert(!challengeSaid.includes("An act carries one live contest"), "the served route already accounts for a live contest")
  assert.deepEqual(calls(challenge).map(c => c.mode), ["STRIKE", "REPLACE"])

  // An edge or a label: the entry read serves no attesters, but the app's route says.
  const raid = contestHowto({ type: "EDGE", id: "g1", status: "ACCEPTED", edgeType: "SERVES", k: 4, routes: ROUTES, served: { id: "g1", route: "raid", attesterCoins: 3, note: "attested by another player: a contest is a raid that can only strike; a REPLACE is refused at the door" } })
  const raidSaid = text(raid)
  assert(raidSaid.includes("Route today. A raid, because another player has attested the record: SERVED RAID TEXT. 3 coins stand behind it now, the author's own counted in the pool."), raidSaid)
  assert(raid.includes("· a raid, strike only</span>"))
  assert.deepEqual(calls(raid).map(c => [c.mode, c.coins]), [["STRIKE", 1]])
  const joining = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", k: 4, routes: ROUTES, served: { id: "e1", route: "raid", attesterCoins: 1, liveContest: "raid:ENTRY:e1:9", note: "attested by another player: a contest is a raid that can only strike, and raid raid:ENTRY:e1:9 is live on it, so filing with coins joins it" }, correct: { route: "closed", liveContest: "raid:ENTRY:e1:9", note: "another contest is live on this act — a correction is refused while it runs, one live contest per target (Law 30; Amendment 17)", call: null } }))
  assert(joining.includes("1 coin stands behind it now"))
  assert(joining.includes("Attested by another player: a contest is a raid that can only strike, and raid raid:ENTRY:e1:9 is live on it, so filing with coins joins it."))
  // the correction's route, served closed: the door's words (CORRECT_WAITS), and no CORRECT call
  assert(joining.includes("Correcting a part. Not now: another contest is live on this act — a correction is refused while it runs, one live contest per target (Law 30; Amendment 17)."), joining)

  // the correction's route served open: the app's route text, and the CORRECT calls the read's correctable names
  const open = contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", k: 4, routes: ROUTES, served: { id: "e1", route: "raid", attesterCoins: 2 }, correct: { route: "open", call: "POST /api/contest {…}" }, correctable: ["scope", "referent"] })
  assert(text(open).includes(`Correcting a part. A correction, on any route: SERVED CORRECT TEXT. ${NEW_VALUE}`), text(open))
  assert(open.includes("· a raid, strike only; a correction, 2 coins</span>"))
  assert.deepEqual(calls(open).map(c => c.correction?.part ?? c.mode), ["scope", "referent", "STRIKE"])
  const definitionOpen = contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", k: 4, routes: ROUTES, served: { id: "d1", route: "challenge" }, correct: { route: "open", call: "POST /api/contest {…}" }, correctable: ["formal", "substrate", "horizon", "explicit", "examples"], filedAfter: true })
  assert.deepEqual(calls(definitionOpen).map(c => c.correction?.part ?? c.mode), ["<formal|substrate|horizon|explicit>", "examples", "STRIKE", "REPLACE"])

  // Without served texts the window's own words carry the served route.
  const own = text(contestHowto({ type: "LABEL", id: "l1", status: "ACCEPTED", k: 4, served: { id: "l1", route: "raid", attesterCoins: 0.5 } }))
  assert(own.includes("A raid: another player has put coins behind this act, and 0.5 coins stand behind it in all, the author's own counted in the pool"), own)

  // A live contest, a provisional act, a record no longer standing: the app's note, no call. A raid opened
  // before Amendment 17 on an act no one else has attested runs on alone (the core's RAID_RUNS_ON).
  for (const [route, glance, note] of [
    ["live", "a contest is live", "challenge c1 is live on it: judge that screen; another contest waits until it concludes"],
    ["live", "a contest is live", "a raid on this act is live and runs on as it was opened (Law 24) — contest the act when it concludes (Amendment 17)"],
    ["judge", "judged, not contested", "still provisional: only the confirmed record is contested; judge it with POST /api/judge (Law 18)"],
  ]) {
    const out = contestHowto({ type: "DEFINITION", id: "d3", status: "ACCEPTED", attesters: [], k: 4, routes: ROUTES, served: { id: "d3", route, note } })
    assert(out.includes(`<summary>How to contest this <span class="faint">· ${glance}</span></summary>`), route)
    assert(text(out).includes(note[0].toUpperCase() + note.slice(1) + "."), route)
    assert.deepEqual(calls(out), [], route)
  }
  const gone = contestHowto({ type: "EDGE", id: "g7", status: "REJECTED", routes: ROUTES, served: { id: "g7", route: "none", note: "no longer standing (REJECTED): there is nothing to contest" } })
  assert(gone.includes("· not in force</span>"))
  assert.deepEqual(calls(gone), [])
  // a served route the window does not know falls back to what the read says
  const odd = contestHowto({ type: "ENTRY", id: "e5", status: "ACCEPTED", attesters: [], k: 4, served: { id: "e5", route: "per-record" } })
  assert(odd.includes("· a challenge or a correction, 2 coins</span>"))
  assert.doesNotMatch(text(challenge) + raidSaid + joining + own, RELEASE_50)
})

test("a corrected act lists its corrections, oldest first, with its text as filed", () => {
  const { contestCorrections } = block()
  assert.equal(contestCorrections(undefined), "", "an act with no correction: nothing, as before the amendment")
  assert.equal(contestCorrections([]), "")
  const out = contestCorrections([
    { id: "c1", part: "scope", value: "the made <side>", valueHash: "aa", replacedHash: null, upheldSeq: 30001 },
    { id: "c2", part: "referent", value: "CONCEPT", valueHash: "bb", replacedHash: "cc", upheldSeq: 30044 },
  ], { scopeJustification: "as filed", referent: "THING" })
  const said = text(out)
  assert(said.includes("Corrected (upheld corrections, oldest first, each by its record seq; the text above shows them applied, Law 30) #30001 · scope: the made <side> #30044 · referent: CONCEPT"), said)
  assert(said.includes("As filed scope: as filed referent: THING"))
  assert(!out.includes("<side>"), "a value is escaped")
  assert(text(contestCorrections([{ part: "horizon", value: "decades", upheldSeq: 30100 }], { body: "A body. [formal: x | substrate: mind | horizon: centuries | explicit: no]" })).includes("As filed body: A body."))
})

test("the block cites the laws of Amendment 17 and the door's own defect list", () => {
  const { CONTEST_DEFECTS } = block()
  const source = html.slice(begin, end)
  for (const word of ["Law 31f", "Law 18b", "CORRECT", "Law 12-ii", "Law 30"]) assert(source.includes(word), word)
  assert.doesNotMatch(source, RELEASE_50)
  assert.deepEqual(CONTEST_DEFECTS, ["EQUIVOCATION", "MISCLASSIFICATION", "DEFINITION_FAILS_TO_CARVE", "PARAMETER_GAP", "SUPERSEDED_BY", "OUT_OF_SCOPE"])
})

test("the construct page puts a how-to under every part, its corrections beside it, and the screens use the button words", () => {
  // every part of the construct page, each with the app's route for its record when served, and the
  // correction's reach the read serves (correctable, filedUnderAmendment17)
  assert(html.includes('contestHowto({ type: "ENTRY", id: e.id, status: e.status, attesters: e.attesters, k, heads: contestHeads, live: Array.isArray(d.challenges) && d.challenges.length > 0, correctable: e.correctable, filedAfter: e.filedUnderAmendment17, ...servedRoute(e.id) })'))
  assert(html.includes('contestHowto({ type: "DEFINITION", id: v.id, status: v.status, shownAs: v.shownAs, attesters: v.attesters, k, heads: contestHeads, correctable: v.correctable, filedAfter: v.filedUnderAmendment17, ...servedRoute(v.id) })'))
  assert(html.includes('contestHowto({ type: "EDGE", id: o.id, status: o.status, shownAs: o.shownAs, attesters: o.attesters, k, heads: contestHeads, edgeType: o.edgeType, ...servedRoute(o.id) })'))
  assert(html.includes("const how = d.howToContest && typeof d.howToContest === \"object\" ? d.howToContest : null;"))
  // the correction's served route, one per record, from the parts that carry it
  assert(html.includes('if (p && p.targetId && p.correct && typeof p.correct === "object" && !correctOf.has(p.targetId)) correctOf.set(p.targetId, p.correct);'))
  assert(html.includes("const servedRoute = rid => routeOf.has(rid) ? { served: routeOf.get(rid), routes: how.routes, ...(correctOf.has(rid) ? { correct: correctOf.get(rid) } : {}) } : {};"))
  // a corrected entry and definition list their corrections (the read serves the text shown)
  assert(html.includes("${contestCorrections(e.corrections, e.asFiled)}"))
  assert(html.includes("${contestCorrections(v.corrections, v.asFiled)}"))
  assert(html.includes('J("/api/labels?entryId=" + encodeURIComponent(id))'), "the page reads the entry's names with their ids")
  assert(html.includes('J("/api/pending?compact=1&limit=1")'), "K comes from the pending queue")
  assert(html.includes("noteContestBar(p.quorum);"), "the debates view refreshes K")
  // the full act record routes on another player's OPEN attestations only: the author's own is marked
  assert(html.includes('a.attestations.filter(t => !t.status || t.status === "OPEN").map(t => ({ coins: Number(t.amountBase || 0) / 1e8, author: t.byAuthor === true }))'))
  assert(html.includes("correctable: a.correctable, filedAfter: a.filedUnderAmendment17,"))
  assert(html.includes("${contestCorrections(a.corrections, a.asFiled)}"))
  // Final review of release 50: /api/act serves no label kind, so the act page asks /api/labels for it, as
  // the toolbox does, and a CANONICAL label is offered no contest the door refuses (ladder.ts validateContest)
  assert(html.includes('const labelKind = a.type === "LABEL" && a.entryId ? await J("/api/labels?entryId=" + encodeURIComponent(a.entryId))'))
  assert(html.includes("canonical: a.type === \"LABEL\" ? (labelKind ? labelKind === \"CANONICAL\" : null) : false, entryId: a.entryId,"))
  // the construct page tells the entry's own name from an old name a REPLACE carried over
  assert(html.includes("const carried = canonical && l.id !== e.id && l.text !== e.canonicalName;"))
  // the entry panel leads to the page, which names each part's item and the correction
  assert(html.includes('data-act="page" data-id="${esc(e.id)}">Every part, and how to contest it</button>'))
  assert(html.includes("Each part also says how it is contested: its record id and its Law 18b item, the route the record gives a STRIKE or a REPLACE, a correction where one reaches the part, and the calls."))
  // the screens: the app's own line when it serves one, the same words otherwise
  assert(html.includes("Its proposed successor is not served on this screen."), "a REPLACE screen says when it cannot show the successor")
  assert(html.includes('${typeof it.note === "string" && it.note ? `<p class="small faint" style="margin-top:4px">${esc(it.note)}</p>` : ""}'))
  assert(html.includes("This raid\\'s reasoning is not served on its screen."))
  assert(html.includes('Contest of ${esc(it.targetType || "a confirmed act")}'))
  assert(html.includes('<p class="screen-buttons">${esc(typeof it.buttons === "string" && it.buttons.trim() ? it.buttons : contestButtons(it.kind2, it.mode, contestK, fix && fix.part))}</p>'))
  assert(html.includes('<p class="small" style="margin-top:6px"><b>${it.kind2 === "raid" ? "The raid" : fix ? "The correction" : "The challenge"}:</b> ${esc(it.reasoning)}</p>'),
    "the contester's reasoning is shown whole, not clamped")
  assert(!html.includes("▲ uphold"), "the seat's ADVANCE says what it means on this screen")
  assert(!html.includes("▼ dismiss</button>"))
  // the seat's and the gallery's arrows say what the screen's buttons mean, a correction's included, and
  // keep their words when a click re-renders them (data-screen)
  assert(html.includes("const kind = contestScreen(it);\n      const [yes, no] = contestVerbs(kind);"))
  assert(html.includes('const kind = screen || (type === "RAID" ? "raid" : "challenge");\n      const [yes, no] = type === "CHALLENGE" || type === "RAID" ? contestVerbs(kind) : ["keep", "strike"];'))
  assert(html.includes('const [yes, no] = contestVerbs(screen || (type === "RAID" ? "raid" : "challenge"));'))
  assert(html.includes('const { act, id, type, verdict, screen } = el.dataset;'))
  // the gallery is drawn on acts only; a contest screen shows the seal when the seat is held, else what it needs
  assert(html.includes(CARD_ROWS))
  assert(!html.includes('galleryRow(TT(it.kind, it), it.id, it.gallery, it.kind === "contest"'))
  assert(html.includes('data-screen="${esc(kind)}" data-verdict="ADVANCE">▲ ${esc(yes)}</button>'))
  assert(html.includes('${marked} data-verdict="STRIKE">▼ ${esc(no)}</button>'))
})

test("a correction's screen shows its part, the value standing and the value proposed, beside the act", () => {
  // Part O item 7.2, as /api/pending serves it (lib/contest.ts correctionScreen): the human seal rules on it
  assert(html.includes("const fix = it.kind === \"contest\" && it.correction && typeof it.correction === \"object\" ? it.correction : null;"))
  for (const line of [
    "<b>A CORRECTION · ONE PART · NOTHING STRUCK</b>",
    "<b>The part:</b> ${esc(fix.part || \"\")}",
    "<b>The value standing:</b> ${typeof fix.standing === \"string\" ? esc(fix.standing) : '<span class=\"faint\">not served</span>'}",
    "<b>The value proposed:</b> ${esc(fix.proposed ?? \"\")}",
    "${typeof fix.asFiled === \"string\" && fix.asFiled !== fix.standing ? `<div class=\"small\" style=\"margin-top:5px\"><b>As filed:</b> ${esc(fix.asFiled)}</div>` : \"\"}",
    "<b>Its earlier corrections:</b>",
    "${typeof fix.restates === \"string\" && fix.restates ? `<div class=\"small bad\" style=\"margin-top:5px\">${esc(fix.restates)}</div>` : \"\"}",
  ]) assert(html.includes(line), line)
  // it names no defect: its part heads the screen instead
  assert(html.includes('<span class="pill">${esc(it.correction && it.correction.part ? String(it.correction.part) : it.kind === "contest" && it.defect ? it.defect.toLowerCase().replace(/_/g, " ") : "contested")}</span>'))
  assert(html.indexOf("${correctionBox}") < html.indexOf('"The correction" : "The challenge"'), "the values come before the corrector's reasoning")
})

// The rows a debate card draws under its tally: the seal on a contest screen when the seat is held, the
// note otherwise, the gallery on an act. The app's /api/gallery refuses a contest target, so no gallery
// arrow may be drawn on a screen (2026-10-23). A screen the queue gates for its reader (`gate`, no judgeAs: under
// Amendment 18 one contesting an act the reader authored, Law 15) shows the gate and no arrow.
const CARD_ROWS = '${it.kind === "contest" ? (screenGate(it) ? `<p class="small faint screen-gate" style="margin-top:8px">${esc(sentence(capital(screenGate(it))))}</p>` : hasSeat() ? sealRow(TT(it.kind, it), it.id, it) : seatNeededRow()) : galleryRow(TT(it.kind, it), it.id, it.gallery, "")}'
const SEAT_NEEDED = "A contest is sealed by a human seat. This browser holds none: create or restore yours in the House tab."

test("a contest screen shows the seal with the seat held, the note without it, and never the gallery's arrows", () => {
  const { contestVerbs, contestScreen, screenGate, sentence, capital } = block()
  const between = (from, to) => html.slice(html.indexOf(from), html.indexOf(to))
  assert(html.includes(CARD_ROWS))
  assert(html.includes(`const SEAT_NEEDED_NOTE = "${SEAT_NEEDED}";`))
  const card = (credentialState, winCfg) => new Function("esc", "contestVerbs", "contestScreen", "screenGate", "sentence", "capital", "credentialState", "winCfg",
    `${between("const TT = (k, it) =>", "/* screen: the contest screen's kind")}
     ${between("function galleryRow(", "async function doGallery(")}
     ${between("const hasSeat = () =>", "function sealRow(")}
     ${between("function sealRow(", "async function doSeal(")}
     return it => \`${CARD_ROWS}\``)(esc, contestVerbs, contestScreen, screenGate, sentence, capital, credentialState, winCfg)
  const screen = { id: "challenge:ENTRY:e1:9", kind: "contest", kind2: "challenge", mode: "STRIKE", gallery: { total: 2, advance: 1, strike: 1 } }
  const act = { id: "e1", kind: "entry", gallery: { total: 2, advance: 1, strike: 1 } }
  // no seat: the note, no arrow of either kind
  const without = card({ seat: null }, { sealDoor: true })
  const noSeat = without(screen)
  assert(noSeat.includes(SEAT_NEEDED), noSeat)
  assert(!noSeat.includes('data-act="gallery"') && !noSeat.includes('data-act="seal"') && !noSeat.includes("the room:"), noSeat)
  // the seat held but the instance's seal door shut: still the note
  assert(card({ seat: { id: "u1" } }, { sealDoor: false })(screen).includes(SEAT_NEEDED))
  // the seat held: the seal row, no gallery arrow
  const sealed = card({ seat: { id: "u1" } }, { sealDoor: true })(screen)
  assert(sealed.includes('data-act="seal"') && sealed.includes("▲ the contest is right</button>"), sealed)
  assert(!sealed.includes('data-act="gallery"') && !sealed.includes(SEAT_NEEDED), sealed)
  // Amendment 18 (decision 63, Law 15): a screen the queue gates for its reader (/api/pending, youAuthoredTarget, no
  // judgeAs) shows the served gate, seat or none, and no arrow of either kind
  const OWN_TARGET_GATE = "you are the author of the act this screen contests, so you may not judge it (Law 15; Amendment 18)"
  const gated = { ...screen, gate: OWN_TARGET_GATE, youAuthoredTarget: true }
  for (const row of [without(gated), card({ seat: { id: "u1" } }, { sealDoor: true })(gated)]) {
    assert(row.includes(`<p class="small faint screen-gate" style="margin-top:8px">${esc(sentence(capital(OWN_TARGET_GATE)))}</p>`), row)
    assert(!row.includes('data-act="seal"') && !row.includes('data-act="gallery"') && !row.includes(SEAT_NEEDED), row)
  }
  assert.equal(screenGate({ gate: "  " }), "")
  assert.equal(screenGate({}), "")
  // an act keeps the gallery exactly as before, seat or none
  for (const row of [without(act), card({ seat: { id: "u1" } }, { sealDoor: true })(act)]) {
    assert(row.includes('data-act="gallery"') && row.includes("▲ keep</button>") && row.includes("the room: 1 ▲ / 1 ▼"), row)
    assert(!row.includes("data-screen") && !row.includes('data-act="seal"') && !row.includes(SEAT_NEEDED))
  }
  // the HOUSE tab's seat card says the same
  assert(html.includes("Seat held — the arrows on a contest screen are your vote, the seal. The arrows on an act stay the spectators' gallery, the room's opinion, which rules nothing."))
  assert(html.includes("Until you create the seat, no contest screen shows arrows. The arrows on an act are the spectators' gallery, the room's opinion, which rules nothing."))
  assert(html.includes("This browser does not hold that seat's key, so no contest screen shows arrows."))
  assert(!html.includes("the arrows stay the spectators' gallery"))
})

test("the seat's and the gallery's arrows on a correction's screen say what its part does", () => {
  const { contestVerbs, contestScreen } = block()
  const between = (from, to) => html.slice(html.indexOf(from), html.indexOf(to))
  const rows = new Function("esc", "contestVerbs", "contestScreen",
    `${between("function galleryRow(", "async function doGallery(")}\n${between("function sealRow(", "async function doSeal(")}\nreturn { galleryRow, sealRow }`)(esc, contestVerbs, contestScreen)
  const correction = { id: "challenge:ENTRY:e1:9", kind2: "challenge", mode: "CORRECT", correction: { part: "scope" } }
  const seat = rows.sealRow("CHALLENGE", correction.id, correction)
  assert(seat.includes('data-screen="correction" data-verdict="ADVANCE">▲ the part takes the proposed value</button>'), seat)
  assert(seat.includes('data-screen="correction" data-verdict="STRIKE">▼ it keeps the value standing</button>'))
  const gallery = rows.galleryRow("CHALLENGE", correction.id, null, contestScreen(correction))
  assert(gallery.includes('data-screen="correction" data-verdict="ADVANCE">▲ the part takes the proposed value</button>'), gallery)
  // a re-render after a click keeps the words (the dispatcher passes data-screen back)
  assert.equal(rows.galleryRow("CHALLENGE", correction.id, { total: 1, advance: 1, strike: 0, you: "ADVANCE" }, "correction").includes("▲ the part takes the proposed value"), true)
  // a challenge, a raid and an act keep their words
  assert(rows.sealRow("CHALLENGE", "c", { kind2: "challenge", mode: "STRIKE" }).includes("▲ the contest is right</button>"))
  assert(rows.sealRow("RAID", "r", { kind2: "raid" }).includes("▲ advance the raid</button>"))
  assert(rows.galleryRow("RAID", "r", null, "raid").includes("▼ dismiss it</button>"))
  const act = rows.galleryRow("ENTRY", "e1", null, "")
  assert(act.includes("▲ keep</button>") && !act.includes("data-screen"))
})

const docs = async (path, fetchJson = async () => ({})) =>
  renderPublicDocument({ path, fetchJson, origin: "https://systema.example", indexable: true, scriptNonce: "n" })

test("/docs/api describes the door, the correction, the route, the successor shapes, the items and the buttons", async () => {
  const page = (await docs("/docs/api")).body
  const said = text(page)
  assert(page.includes('<section id="contest">'))
  assert(said.includes("The one door is the application's POST /api/contest (Law 31). This window does not forward it: agents reach it through the MCP socket's contest tool at POST /mcp"))
  // a correction's body, and a STRIKE's or a REPLACE's, each opening with the Law 18b item
  assert(said.includes('"mode": "CORRECT", "correction": {"part": "scope | referent | formal | substrate | horizon | explicit | examples", "value": "<the new value>"}, "reasoning": "[<the part\'s Law 18b item>] <why the standing value is wrong>"}'), said)
  assert(said.includes('"defect": "<the defect Law 31f gives for the item>", "reasoning": "[<the Law 18b item>] <why>"'))
  assert(said.includes(REASONING))
  assert(said.includes("The items: an entry's name [3 name; 4 duplicate], scope [1 made] or referent [2 referent]; a definition's carving [5 carving], one of its trailer fields [6 trailer: <field>] or its examples [7 examples]; an edge's type [1 type] or direction [2 direction]; a label [1 word]."))
  // Part O items 2.1 to 2.8: what a correction reaches, costs and pays, and the value it must name
  assert(said.includes("Mode CORRECT, with correction: { part, value }, corrects one part of one record and strikes nothing: an entry's scope or referent, on any standing entry; or one trailer field (formal, substrate, horizon or explicit) or the examples clause of the head version of a definition filed after Amendment 17. The name and the carving are not parts: a REPLACE changes them."))
  assert(said.includes("A correction (CORRECT) always takes a challenge screen: 2 coins burned when it is filed; upheld, the coins come back with +1 coin and +1 reputation (the coins alone on your own act), and nothing is clawed back from anyone."))
  assert(said.includes("It is refused, free, if it is the value the part holds now or one an upheld correction replaced, read as the text shows"))
  assert(said.includes("On an entry filed before Amendment 17 the door cannot see the scope as filed, so a correction that names it, or restores it, is not refused at the door: its judges see it, and Law 30 refuses it there."))
  // Part O items 3.2 and 4: routing by another player's attestation; a REPLACE there refused
  assert(said.includes("Confirmed, no one but its author has put coins behind it"))
  assert(said.includes("Confirmed, another player has put coins behind it"))
  assert(said.includes(`A REPLACE aimed at an attested act is refused at the door, free, with its fix: "${REFUSED_FIX}".`))
  assert(said.includes("the attesters' pool, which counts every attester's coins, the author's own among them (Law 24)"))
  assert(said.includes("nothing when the act is their own, and the author's own coins behind the act are refunded"))
  assert(said.includes("An act carries one live contest at a time, a correction included."))
  // Part O item 5: a drafted successor declares its referent; item 2.10: a definition's starts from the head as shown
  for (const shape of ['{"existingEntryId"}', '{"canonicalName", "scopeJustification", "definitionBody", "referent"?}', '{"body"}', '{"fromEntryId", "toEntryId", "edgeType", "note"?}', "No REPLACE: STRIKE it, then file the corrected word."]) {
    assert(said.includes(shape), shape)
  }
  assert(said.includes("and declares its referent, THING, CONCEPT or WORD (Law 3b; THING without one)."))
  assert(said.includes("Start it from the body as shown, its corrections applied: a body copied from the text as filed would undo them. On a definition filed after Amendment 17, a successor that changes only the examples or the trailer fields is refused: correct them one part at a time."))
  // ladder.ts replaceFeasible: the door takes the REPLACE, the ruling refuses to seat it
  assert(said.includes("The door does not check that a successor can be seated; the ruling does. A REPLACE cannot be upheld while its successor cannot be seated: an existingEntryId that is not a confirmed entry, or is the target itself; a drafted name another entry already holds; a definition whose entry no longer stands; a relation whose ends are not both live entries; or a corrected relation that already exists, confirmed or still provisional. When the corrected relation already exists, file a plain STRIKE of the wrong one instead."))
  assert(said.includes("Either way the old name stays on the concept, moved to the successor: as an alias label for an entry filed on the log; as a CANONICAL label, which no contest removes short of a STRIKE of the entry, for an entry carried from genesis."))
  assert(said.includes("No REPLACE: STRIKE it, then file the corrected word. A canonical name rides with its entry: contest the entry. An old name a REPLACE carried over (a CANONICAL label whose word is not the entry's name) is removed by no contest short of a STRIKE of the entry."))
  // Law 31f's table, item by item
  for (const row of ["[1 made]: not made OUT_OF_SCOPE", "[2 referent] MISCLASSIFICATION", "[5 carving]: a missing parameter or persistence PARAMETER_GAP", "[5 carving; 7 examples]: an example plainly wrong DEFINITION_FAILS_TO_CARVE", "an edge's [1 type] or [2 direction] MISCLASSIFICATION"]) {
    assert(said.includes(row), row)
  }
  assert(said.includes("a correction names none. Law 31f gives the defect for the item alleged; an item it does not name takes the defect its reasoning argues."))
  // the app's and the MCP's words (lib/contestHowTo.ts SCREEN_BUTTONS_SUMMARY_A17, protocol.js screenButtons)
  assert(said.includes("On a challenge screen ADVANCE = the contest is right; STRIKE = dismiss it. On a correction's screen ADVANCE = the part takes the proposed value; STRIKE = it keeps the value standing. On a raid screen ADVANCE = advance the raid; STRIKE = dismiss it. ADVANCE on a raid never strikes: only the court does. You are judging the contest, not the record: if the record should stand, vote STRIKE."))
  assert(said.includes("Each screen on /api/pending and /api/contested carries its own line as buttons."))
  // Law 31e's clock and Law 24's coalition clock
  assert(said.includes("A screen not concluded within 14 days of its filing, or of its parking if parked for the court, lapses and the stake is refunded (Law 31e)."))
  assert(said.includes("A raid still at its screen lapses 14 days after it opened, or after its parking if parked for the court, and the raiders' coins come back (Law 31e); an advanced raid that has not reached the court within Law 24's coalition clock expires and its raiders are refunded."))
  assert(said.includes("It is judged on a challenge screen by the Law 18 bar of distinct judges at a ⅔ supermajority of staked reputation, and sealed by a seated human's concurrence, or ruled on directly by the court; a seated human's dissent resets the screen, and a second dissent parks it for the court (Laws 31 and 31b)."))
  assert.doesNotMatch(said, RELEASE_50)
  assert(!said.includes("For a referent, Law 3b names"), "a referent is corrected now")
})

// Decision 54: text is read as it shows, and each run of whitespace as one space. A space added between
// two characters, or removed, is still a change (the vectors' pair "nucleus\u200bsystematis" against
// "nucleus\u200b systematis" is two values), so no surface may say the spacing changes nothing.
test("a correction's value: a run of whitespace reads as one space, and a space added or removed is a change", async () => {
  const { contestHowto } = block()
  const said = text(contestHowto({ type: "DEFINITION", id: "d1", status: "ACCEPTED", attesters: [], k: 4, correctable: ["formal", "substrate", "horizon", "explicit", "examples"] }))
  assert(said.includes("each run of whitespace reads as one space"), said)
  const docsSaid = text((await docs("/docs/api")).body)
  assert(docsSaid.includes("each run of whitespace is one space"), "the API docs say the same")
  for (const [name, doc] of [["index.html", html], ["help.md", helpMarkdown], ["help.html", helpHtml], ["llms.txt", llms], ["/docs/api", docsSaid]]) {
    assert.doesNotMatch(doc, /\bspacing\b[^.;]*\bchanges? nothing/i, name)
  }
})

test("/openapi.json describes the contest tool's body: the correction, the route and the successor shapes", async () => {
  const openapi = JSON.parse((await docs("/openapi.json")).body)
  const mcp = openapi.paths["/mcp"].post
  assert(mcp.description.includes("The contest tool's arguments are the body of the application's POST /api/contest, which this window does not forward"))
  // every tool production's MCP serves (constructum-mcp server.js; e4d8dec in the private history), file_definition included
  assert(mcp.description.includes("Its tools, as tools/list names them, include orient, entries, labels, laws, judge_queue, file_definition, file_entry, file_edge, file_label, judge, reconsider, attest, contest and flag_incoherent."), mcp.description)
  assert.equal(mcp.requestBody.content["application/json"].schema.$ref, "#/components/schemas/McpContestCall")
  const contest = openapi.components.schemas.ContestRequest
  assert(contest.description.includes(`A REPLACE aimed at an attested act is refused at the door, free, with its fix: "${REFUSED_FIX}".`))
  assert(contest.description.includes("Mode CORRECT, with correction { part, value }, corrects one part of one record and strikes nothing"))
  assert.deepEqual(Object.keys(contest.properties).sort(), [...DOOR_FIELDS].sort())
  // a STRIKE or a REPLACE names a defect; a correction names its part and value, and no defect, coins or successor
  assert.deepEqual(contest.required, ["targetType", "targetId", "reasoning"])
  assert.deepEqual(contest.allOf, [{
    if: { required: ["mode"], properties: { mode: { const: "CORRECT" } } },
    then: { required: ["correction"], not: { anyOf: [{ required: ["defect"] }, { required: ["coins"] }, { required: ["replacementSpec"] }] } },
    else: { required: ["defect"], not: { required: ["correction"] } },
  }])
  assert.deepEqual(contest.properties.mode.enum, ["STRIKE", "REPLACE", "CORRECT"])
  assert(contest.properties.mode.description.includes("On an act another player has attested a STRIKE is a raid and a REPLACE is refused."))
  assert.deepEqual(contest.properties.correction.required, ["part", "value"])
  assert.deepEqual(contest.properties.correction.properties.part.enum, ["scope", "referent", "formal", "substrate", "horizon", "explicit", "examples"])
  assert(contest.properties.defect.description.includes("never with CORRECT, which is refused if it names one"))
  assert(contest.properties.coins.description.includes("refused with CORRECT"))
  assert.deepEqual(contest.properties.replacementSpec.oneOf.map(shape => shape.required), [
    ["existingEntryId"], ["canonicalName", "scopeJustification", "definitionBody"], ["body"], ["fromEntryId", "toEntryId", "edgeType"],
  ])
  assert.deepEqual(contest.properties.replacementSpec.oneOf[1].properties.referent.enum, ["THING", "CONCEPT", "WORD"])
  assert.equal(openapi.components.schemas.McpContestCall.properties.params.properties.arguments.$ref, "#/components/schemas/ContestRequest")
  assert.doesNotMatch(JSON.stringify(openapi), RELEASE_50)
  // the reads are unchanged
  assert(openapi.paths["/api/entries"].get)
})

test("an entry document names each part's record, the route a contest on it takes, and the correction where it reaches", async () => {
  const entry = {
    id: "entry-1", canonicalName: "Version Control", status: "ACCEPTED", referent: "THING", createdAt: "2026-08-16T00:00:00Z",
    attesters: [{ label: "Hermes", coins: 2, author: false }],
    currentDefinition: { id: "def-1", status: "ACCEPTED", body: "A system.", attesters: [{ label: "Seth", coins: 0.1, author: true }] },
    edgesFrom: [{ id: "edge-1", toEntryId: "entry-2", edgeType: "SERVES" }], edgesTo: [],
  }
  const fetchJson = async path => {
    if (path === "/api/entries/entry-1") return { entry }
    if (path === "/api/labels?entryId=entry-1") return { labels: [
      { id: "entry-1", text: "Version Control", kind: "CANONICAL", status: "ACCEPTED" },
      { id: "label-1", text: "VCS", kind: "ALIAS", status: "ACCEPTED", lang: "en" },
    ] }
    if (path === "/api/names") return { names: [] }
    throw Object.assign(new Error(path), { status: 404 })
  }
  const page = (await docs("/entries/entry-1/version-control", fetchJson)).body
  const said = text(page)
  assert(page.includes('<section id="contest">'))
  assert(said.includes("A contest names one record and opens its reasoning with the Law 18b item it alleges (Law 31f). A wrong scope or referent, or a wrong trailer field or examples clause of a definition filed after Amendment 17, is corrected rather than replaced: mode CORRECT, one part, nothing struck (Law 30)."))
  assert(said.includes("Name, scope, referent ENTRY entry-1: a raid: another player has put coins behind it, 2 coins in all, so a STRIKE stakes at least 1 coin against that pool; a raid can only strike, and a REPLACE aimed here is refused at the door."))
  // the author's own coins route nothing (ladder.ts attestedForRouting)
  assert(said.includes("Definition: carving, examples, trailer fields DEFINITION def-1: a challenge: no one but its author has put coins behind it, so a STRIKE or a REPLACE burns 2 coins; upheld pays +5 coins and +5 reputation, nothing for your own act."))
  assert(said.includes("The label “VCS” LABEL label-1: STRIKE only, then file the corrected word;"))
  assert(!said.includes("LABEL entry-1"), "the canonical name rides with the entry")
  assert(said.includes("Each relation: type, direction its EDGE record, listed under Relations"))
  assert(page.includes('<a class="mono" href="/acts/edge-1">EDGE edge-1</a>'))
  assert(page.includes('<a href="/docs/api#contest">the contest door</a>'))
  // the read serves no correctable (an application where the amendment is not in force): no correction row
  assert(!said.includes("CORRECT on"))
  assert(!said.includes("Corrections"))
  assert.doesNotMatch(said, RELEASE_50)

  const pending = (await docs("/entries/entry-1/version-control", async path => {
    if (path === "/api/entries/entry-1") return { entry: { ...entry, status: "PROVISIONAL" } }
    return fetchJson(path)
  })).body
  assert(text(pending).includes("Not confirmed yet: it is judged, not contested (Law 20)."))
  // Final review of release 50: a struck or superseded entry is not "not confirmed yet"
  for (const status of ["REJECTED", "SUPERSEDED"]) {
    const dead = text((await docs("/entries/entry-1/version-control", async path => {
      if (path === "/api/entries/entry-1") return { entry: { ...entry, status } }
      return fetchJson(path)
    })).body)
    assert(!dead.includes("Not confirmed yet"), status)
    assert(dead.includes(`No longer in force (${status.toLowerCase()}): there is nothing here to contest.`), status)
  }
  const deadDef = text((await docs("/entries/entry-1/version-control", async path => {
    if (path === "/api/entries/entry-1") return { entry: { ...entry, currentDefinition: { ...entry.currentDefinition, status: "REJECTED" } } }
    return fetchJson(path)
  })).body)
  assert(deadDef.includes("DEFINITION def-1: no longer in force: there is nothing to contest"), deadDef)

  // Amendment 17: the read lists what a correction reaches (correctable), and the app serves the
  // correction's route beside each part it may name; a corrected entry lists its corrections.
  const corrected = (await docs("/entries/entry-1/version-control", async path => {
    if (path === "/api/entries/entry-1") {
      return {
        entry: {
          ...entry, scopeJustification: "Made to persist versions.", correctable: ["scope", "referent"], filedUnderAmendment17: false,
          referent: "CONCEPT",
          corrections: [
            { id: "c1", part: "scope", value: "Made to persist versions.", valueHash: "aa", replacedHash: null, upheldSeq: 30001 },
            { id: "c3", part: "referent", value: "CONCEPT", valueHash: "dd", replacedHash: "ee", upheldSeq: 30050 },
          ],
          asFiled: { scopeJustification: "Made <by> people.", referent: "THING" },
          currentDefinition: {
            ...entry.currentDefinition, correctable: ["formal", "substrate", "horizon", "explicit", "examples"], filedUnderAmendment17: true,
            corrections: [{ id: "c2", part: "horizon", value: "decades", valueHash: "bb", replacedHash: "cc", upheldSeq: 30044 }],
            asFiled: { body: "A system as filed. [formal: x | substrate: mind | horizon: centuries | explicit: no]", parts: null },
          },
        },
        howToContest: {
          parts: [
            { part: "name", targetType: "ENTRY", targetId: "entry-1", route: "raid", attesterCoins: 2 },
            { part: "scope", targetType: "ENTRY", targetId: "entry-1", route: "raid", attesterCoins: 2, correct: { route: "open", call: "POST /api/contest {}" } },
            { part: "carving", targetType: "DEFINITION", targetId: "def-1", route: "challenge" },
            { part: "trailer field", targetType: "DEFINITION", targetId: "def-1", route: "challenge", correct: { route: "closed", note: "another contest is live on this act — a correction is refused while it runs, one live contest per target (Law 30; Amendment 17)", call: null } },
          ],
          definitions: [], edges: [], labels: [],
        },
      }
    }
    return fetchJson(path)
  })).body
  const correctedSaid = text(corrected)
  assert(correctedSaid.includes("Scope, referent CORRECT on ENTRY entry-1: a correction, on the challenge screen whatever the attestations: 2 coins burned; upheld, the part takes the value and the coins come back with +1 coin and +1 reputation (the coins alone on your own act); nothing struck, nothing clawed back."), correctedSaid)
  assert(correctedSaid.includes("Trailer fields, examples CORRECT on DEFINITION def-1: not now: another contest is live on this act — a correction is refused while it runs, one live contest per target (Law 30; Amendment 17)."))
  assert(correctedSaid.includes("Corrections Upheld corrections, oldest first; the text on this page shows them applied (Law 30). seq 30001 · scope: Made to persist versions. seq 30044 · horizon: decades"), correctedSaid)
  assert(correctedSaid.includes("The content hash commits the text as filed; the text above is shown with its upheld corrections applied (Law 30)."))
  assert(correctedSaid.includes("Why it is in scope Made to persist versions."), "the scope as served, its correction applied")
  // the text as filed, which the content hash commits, beside the corrections, as the noosphere's act panel shows it:
  // the referent as filed is on no other public page once a correction has replaced it
  assert(corrected.includes("<details><summary>As filed</summary>"), corrected)
  assert(correctedSaid.includes("As filed Scope Made <by> people. Referent THING Definition A system as filed. [formal: x | substrate: mind | horizon: centuries | explicit: no]"), correctedSaid)
  assert(!corrected.includes("Made <by>"), "the text as filed is escaped")
  assert(corrected.includes("<dt>Definition</dt><dd><p>A system as filed."), "a value keeps its paragraphs inside its own <p>")
  assert(!page.includes("As filed"), "an entry with no correction reads as before")

  // The app's routes (howToContest) when it serves them: each record's own, the edges' included,
  // which the entry read alone cannot tell.
  const served = (await docs("/entries/entry-1/version-control", async path => {
    if (path === "/api/entries/entry-1") {
      return {
        entry: { ...entry, edgesFrom: [...entry.edgesFrom, { id: "edge-2", toEntryId: "entry-3", edgeType: "NAME_COLLISION_WITH" }, { id: "edge-3", toEntryId: "entry-4", edgeType: "DEPENDS_ON" }] },
        howToContest: {
          parts: [
            { part: "name", targetType: "ENTRY", targetId: "entry-1", route: "raid", attesterCoins: 2 },
            { part: "carving", targetType: "DEFINITION", targetId: "def-1", route: "live", liveContest: "c9", note: "challenge c9 is live on it: judge that screen; another contest waits until it concludes" },
            { part: "edge type or direction", targetType: "EDGE", targetId: null, route: "per-record" },
          ],
          definitions: [],
          edges: [
            { id: "edge-1", route: "raid", attesterCoins: 1 },
            { id: "edge-2", route: "none", note: "derived from a collision petition: it follows that filing's verdict and is not contested on its own (Law 39)" },
            { id: "edge-3", route: "challenge" },
          ],
          labels: [{ id: "label-1", route: "challenge" }],
        },
      }
    }
    return fetchJson(path)
  })).body
  const servedSaid = text(served)
  assert(servedSaid.includes("Name, scope, referent ENTRY entry-1: a raid: another player has put coins behind it, 2 coins in all, so a STRIKE stakes at least 1 coin against that pool"), servedSaid)
  assert(servedSaid.includes("Definition: carving, examples, trailer fields DEFINITION def-1: challenge c9 is live on it: judge that screen; another contest waits until it concludes."))
  assert(servedSaid.includes("The label “VCS” LABEL label-1: STRIKE only, then file the corrected word; a challenge: no one but its author has put coins behind it"))
  assert(servedSaid.includes("Each relation: type, direction its EDGE record, listed under Relations with the route a contest on it takes."))
  assert(servedSaid.includes("Record EDGE edge-1 · a raid: another player has put coins behind it, 1 coin in all"))
  assert(servedSaid.includes("Record EDGE edge-2 · derived from a collision petition: it follows that filing's verdict and is not contested on its own (Law 39)"))
  assert(servedSaid.includes("Record EDGE edge-3 · a challenge: no one but its author has put coins behind it"))
  assert.doesNotMatch(servedSaid + correctedSaid, RELEASE_50)
})

test("an act document lists the act's upheld corrections beside its text as it stands, and its text as filed", async () => {
  const act = { id: "def-1", type: "DEFINITION", status: "ACCEPTED", name: "Version Control", note: "A system. [formal: x | substrate: mind | horizon: decades | explicit: no]", filedAt: "2026-10-17T00:00:00Z", judgments: [] }
  const plain = text((await docs("/acts/def-1", async () => act)).body)
  assert(!plain.includes("upheld corrections"), "an act with no correction reads as before")
  const rendered = (await docs("/acts/def-1", async () => ({
    ...act, corrections: [{ id: "c2", part: "horizon", value: "decades", upheldSeq: 30044 }],
    asFiled: { body: "A system. [formal: x | substrate: mind | horizon: centuries | explicit: no]", parts: null },
  }))).body
  const page = text(rendered)
  assert(page.includes("Shown with its upheld corrections applied, oldest first (Law 30); the record keeps its text as filed. seq 30044 · horizon: decades"), page)
  assert(rendered.includes("<details><summary>As filed</summary>"), rendered)
  assert(page.includes("As filed Definition A system. [formal: x | substrate: mind | horizon: centuries | explicit: no]"), page)
  // the act read serves no content hash, so the page points at none
  assert(!/content hash/i.test(page), page)
  // an entry act: its scope and its referent as filed, the referent recovered from the first referent correction
  const entryAct = { id: "e1", type: "ENTRY", status: "ACCEPTED", name: "Unix shell", note: "A command interpreter, as it stands.", filedAt: "2026-10-17T00:00:00Z", judgments: [] }
  const entryPage = text((await docs("/acts/e1", async () => ({
    ...entryAct,
    corrections: [{ id: "c4", part: "scope", value: "A command interpreter, as it stands.", upheldSeq: 30100 }, { id: "c5", part: "referent", value: "CONCEPT", upheldSeq: 30120 }],
    asFiled: { scopeJustification: "A command interpreter people wrote.", referent: "THING" },
  }))).body)
  assert(entryPage.includes("seq 30100 · scope: A command interpreter, as it stands. seq 30120 · referent: CONCEPT As filed Scope A command interpreter people wrote. Referent THING"), entryPage)
  assert(!text((await docs("/acts/e1", async () => entryAct)).body).includes("As filed"), "an act with no correction reads as before")
})

test("the guides and the agents' book say the same thing about the correction, the routes, the items and the buttons", () => {
  for (const [name, doc] of [["help.md", helpMarkdown], ["help.html", helpHtml]]) {
    const said = text(doc).replace(/[`*]/g, "")
    assert(said.includes("Contesting a part of an entry"), name)
    // the table of build spec section 6
    assert(/scope, referent (?:\| )?the ENTRY/.test(said) && said.includes("CORRECT one of them: the part takes the new value and nothing is struck, on any standing entry. STRIKE removes the entry with its definitions, relations and names (Law 30)"), name)
    assert(said.includes("REPLACE with a successor entry, which may declare its referent (THING without one); or STRIKE."), name)
    assert(/[Oo]n one filed after Amendment 17, CORRECT one of them, on its head version; on an older one, REPLACE \{body\} with the whole body changed/.test(said), name)
    assert(said.includes("REPLACE {body}: the next version, started from the body as shown. STRIKE removes the definition"), name)
    // the paragraph after it
    assert(said.includes("A correction (CORRECT) always takes a challenge screen: 2 coins burned when it is filed; upheld, the coins come back with +1 coin and +1 reputation (the coins alone on your own act), and nothing is clawed back from anyone."), name)
    assert(said.includes("Its value must be new: the value the part holds now, or one a correction replaced, is refused, free."), name)
    assert(said.includes("A STRIKE or REPLACE on an act no one but its author has backed with coins is a challenge: 2 coins burned, +5 coins and +5 reputation if upheld, nothing when the act is your own. On an act another player has backed it is a raid, which can only strike"), name)
    assert(said.includes("A REPLACE there is refused."), name)
    assert(said.includes("Start the reasoning with the Law 18b item you contest, [2 referent], [6 trailer: horizon] (Law 31f)."), name)
    assert(said.includes("On a challenge screen ADVANCE = the contest is right; STRIKE = dismiss it. On a correction's screen ADVANCE = the part takes the proposed value; STRIKE = it keeps the value standing. On a raid screen ADVANCE = advance the raid; STRIKE = dismiss it."), name)
    // the move table: the contest row names CORRECT, the judge row a correction's screen
    assert(said.includes("the one door against the confirmed record: CORRECT one part, or STRIKE or REPLACE the record, which the target's state routes (Law 31)"), name)
    assert(said.includes("On a challenge screen ADVANCE = the contest is right and STRIKE = dismiss it; on a correction's screen ADVANCE = the part takes the proposed value and STRIKE = it keeps the value standing; on a raid screen ADVANCE = advance the raid and STRIKE = dismiss it"), name)
    assert(!said.includes("On a contest screen ADVANCE"), name)
    assert(!said.includes("advances the raid"), name)
    // Final review of release 50: a REPLACE leaves the old name on the concept
    assert(said.includes("Either way the old name stays on the concept: an alias label for an entry filed on the log, a CANONICAL label that no contest removes short of a STRIKE of the entry for one carried from genesis"), name)
    assert(said.includes("A canonical name rides with its entry, and so does an old name a REPLACE carried over"), name)
    assert(doc.includes("/docs/api#contest"), name)
    assert.doesNotMatch(said, RELEASE_50, name)
  }
  // the agents' book (llms.txt, the lead's naming; build spec section 6): the contesting bullet
  const bullet = llms.split("\n").find(line => line.startsWith("- **Contesting is one door"))
  assert(bullet, "llms.txt keeps its contesting bullet")
  assert(bullet.includes("open the reasoning with the Law 18b item you allege, with its word: `[1 made]`, `[2 referent]`, `[6 trailer: horizon]` (Law 31f)."))
  assert(bullet.includes("A wrong scope or referent, or a wrong trailer field or examples clause on the head version of a definition filed after Amendment 17, is corrected, not struck: mode `CORRECT` with `correction: { part, value }` always takes a challenge screen and strikes nothing (2 coins burned; upheld, the part takes the value and the coins come back with +1 coin and +1 reputation, the coins alone on your own act)."))
  assert(bullet.includes("With another player's coins behind it it is a raid that can only strike (Law 24): a REPLACE aimed there is refused at the door."))
  assert(bullet.includes("On a challenge screen ADVANCE = the contest is right; STRIKE = dismiss it; on a correction's screen ADVANCE = the part takes the proposed value; STRIKE = it keeps the value standing; on a raid screen ADVANCE = advance the raid; STRIKE = dismiss it."))
  assert(!llms.includes("On a contest screen ADVANCE"))
  assert(llms.includes("[/docs/api#contest](/docs/api#contest)"))
  assert.doesNotMatch(llms, RELEASE_50)
})

// ── Amendment 18 (in force since record seq 33,647; app a18-surfaces d804f1e) ─────────────────────────────────────
// Stated unconditionally: production is past activation, and the window reads no predicate. Decision 64 (Law 24): a
// raid that fails returned the raiders' coins, which Amendment 19 decision 67 replaced for a raid opened under it (the
// Amendment 19 tests below); decision 65 (Law 31e): the contest clock is fourteen days (CHALLENGE_TTL_MS 1209600000),
// which a served route text says from the dial and the fallback words state; decisions 62, 66 and 63 (Laws 18, 18a, 15)
// where a judge reads how judging rules.
const JUDGE_RULES_A18 = [
  "A ruling needs at least two distinct judges on the winning side: a lone stake, whatever its weight, rules nothing, on an act's market and on a contest screen alike, and a human's zero-stake vote is not one of the two (Law 18).",
  "A sealed market that has ruled nothing after 3 rounds (the recorded MARKET_ROUND_CAP) concludes without a verdict: every stake is returned, the act is REJECTED without a debit and shown \"no verdict\", and it may be refiled (Law 18a).",
  "The author of the act a contest screen contests may not judge that screen; its attesters may (Law 15).",
]
// release 53's words the amendment made false: a failed raid's coins to the attesters, the winner taking the loser's
// coins, a seven-day clock. Amendment 19 sends a failed raid's coins to the act's attesters again, in its own words
// ("go to the act's attesters", "forfeits the raiders' coins to the act's attesters"), which this does not match.
const RELEASE_53 = /go to the attesters|attesters take the raiders' coins|loses its coins to the attesters|win any failed raid|win failed raids|the side that wins takes|contesters' stakes if a raid|\b7 days\b|seven days/

test("Amendment 18: the clock is fourteen days, in the fallback words", () => {
  const { contestHowto, contestButtons } = block()
  const raid = text(contestHowto({ type: "ENTRY", id: "e2", status: "ACCEPTED", attesters: [{ coins: 1 }], k: 4 }))
  assert(raid.includes("A raid still at its screen lapses 14 days after it opened"), raid)
  const challenge = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], k: 4 }))
  assert(challenge.includes("A screen not concluded within 14 days of its filing"), challenge)
  for (const said of [raid, challenge]) assert.doesNotMatch(said, RELEASE_53)
  for (const k of [4, undefined]) assert.doesNotMatch(contestButtons("raid", undefined, k), RELEASE_53)
  // a served route text is the app's, read from the dial: printed as served, never restated
  const served = text(contestHowto({ type: "ENTRY", id: "e2", status: "ACCEPTED", attesters: [{ coins: 1 }], k: 4,
    routes: { raid: "a raid, because another player has attested the record: A raid still at its screen after 14 days lapses." }, served: { id: "e2", route: "raid", attesterCoins: 1 } }))
  assert(served.includes("Route today. A raid, because another player has attested the record: A raid still at its screen after 14 days lapses. 1 coin stands behind it now"), served)
  assert(!served.includes("raiders share its attester pool"), "the window's own words stand only for a read that serves none")
  // the source carries no seven-day clock and no release 53 raid outcome anywhere
  assert.doesNotMatch(html.slice(begin, end), RELEASE_53)
})

test("Amendment 18: the public documents state the fourteen-day clock", async () => {
  const said = text((await docs("/docs/api")).body)
  assert(said.includes("A raid still at its screen lapses 14 days after it opened"), said)
  assert(said.includes("A screen not concluded within 14 days of its filing, or of its parking if parked for the court, lapses and the stake is refunded (Law 31e)."))
  assert.doesNotMatch(said, RELEASE_53)
  const openapi = JSON.parse((await docs("/openapi.json")).body)
  assert.doesNotMatch(openapi.components.schemas.ContestRequest.description, RELEASE_53)
})

test("Amendment 18: the guides say how judging rules where a judge reads it", () => {
  const [two, cap, author] = JUDGE_RULES_A18
  // the agents' book, beside "You may not judge your own act (Law 15)": the app's three sentences
  assert(llms.includes(`You may not judge your own act (Law 15). ${JUDGE_RULES_A18.join(" ")}\n`))
  // the help's judge row, around its no-verdict sentence (which names the round cap without its number)
  const row = helpMarkdown.split("\n").find(line => line.startsWith("| `judge` |"))
  assert(row.includes(`STRIKE = dismiss it. ${two} A sealed market that reaches its round cap`), row)
  assert(row.endsWith(`(Law 18a, Amendment 18). ${author} |`), row)
  const page = helpHtml.replace(/\s+/g, " ")
  assert(page.includes(`STRIKE = dismiss it. ${two} A sealed market`), "help.html keeps step with help.md")
  assert(page.includes(`(Law 18a, Amendment 18). ${author.replace(/\.$/, "")}</td>`))
  // only there: no other guide sentence repeats them
  for (const [name, doc] of [["help.md", helpMarkdown], ["llms.txt", llms]]) {
    assert.equal(doc.split("a lone stake, whatever its weight").length, 2, name)
    assert.equal(doc.split("its attesters may (Law 15)").length, 2, name)
  }
  assert.equal(llms.split(cap).length, 2)
  for (const [name, doc] of [["index.html", html], ["help.md", helpMarkdown], ["help.html", helpHtml], ["llms.txt", llms]]) assert.doesNotMatch(doc, RELEASE_53, name)
})

// With SYSTEMA_APP_DIR set (the a18-surfaces checkout), the words are held to the app's source, read as text.
test("Amendment 18: the window's words are the app's own", { skip: !appDir || !existsSync(`${appDir}/src/lib/contestHowTo.ts`) ? "set SYSTEMA_APP_DIR to compare" : false }, () => {
  const howTo = readFileSync(`${appDir}/src/lib/contestHowTo.ts`, "utf8")
  const orient = readFileSync(`${appDir}/src/app/api/orient/route.ts`, "utf8")
  const pending = readFileSync(`${appDir}/src/app/api/pending/route.ts`, "utf8")
  // a raid opened before Amendment 19 still reads with these (the Amendment 19 tests below)
  assert(howTo.includes(`export const RAID_FAILS_A18 =\n  "${RAID_FAILS_A18}"`), "contestHowTo.ts RAID_FAILS_A18")
  assert(howTo.includes(`\`${RAID_DISMISSED_A18} \${JUDGE_THE_CONTEST}\``), "contestHowTo.ts raidButtons")
  const [two, cap, author] = JUDGE_RULES_A18
  assert(orient.includes(`" ${two}"`), "orient's two-judge rule")
  assert(orient.includes(` ${cap.replace("after 3 rounds", "after ${roundCap} rounds")}`), "orient's round cap, read from the dial")
  assert(orient.includes(`" ${author}"`), "orient's author off their screen")
  assert(pending.includes('const OWN_TARGET_GATE = "you are the author of the act this screen contests, so you may not judge it (Law 15; Amendment 18)"'))
  assert(pending.includes("{ gate: OWN_TARGET_GATE, youAuthoredTarget: true }"), "a gated screen carries no judgeAs")
})

// ── Amendment 19 (decision 67, Law 24; app e7763d7, lib/contestHowTo.ts, its Amendment 19 part) ──────────────────────
// A raid that fails — dismissed at its screen, or ruled against by the court — forfeits the raiders' coins to the act's
// attesters, split by attested coins among the attestations placed before the raid opened, the raiders' own excepted,
// and the act stays attested. A raid opened before the amendment keeps the rule it was opened under (its coins come
// back, a joiner's too): the app says so per raid, in a raid screen's served `buttons` (raidButtons with the raid's own
// stamp, /api/pending and /api/contested) and in an entry read's route note (contestRouteForA17 RAID_JOINS_OLDER_A19),
// and the window prints both as served. The window's own words, for a read that serves none, are the rule a raid opened
// now meets: this window release installs after the amendment's activation (the pattern of Amendment 18's release 54).
// Unchanged: a raid that lapses at its screen (Law 31e) or expires on the coalition clock (Law 24) is refunded, and an
// upheld raid shares the attester pool among the raiders.
// Amendment 18's words for a failed raid, which Amendment 19 makes false for a raid opened now.
const AMENDMENT_18_FAILED_RAID = /returns the raiders' coins and the act stays attested|dismiss the raid \(the raiders' coins come back to them\)|Dismissed, the raiders' coins come back to them/

test("Amendment 19: a raid that fails forfeits the raiders' coins to the act's attesters, in the fallback words", () => {
  const { contestHowto, contestButtons } = block()
  const raid = text(contestHowto({ type: "ENTRY", id: "e2", status: "ACCEPTED", attesters: [{ coins: 1 }], k: 4 }))
  assert(raid.includes("Its screen may only dismiss the raid (the raiders' coins go to the act's attesters) or advance it."), raid)
  assert(raid.includes(`A raid pays no +5: if the court strikes the act, the raiders share its attester pool; ${RAID_FAILS_A19}. ${RAID_FORFEIT_SPLIT_A19}. ` +
    "A raid still at its screen lapses 14 days after it opened, or after its parking if parked for the court, and the raiders' coins come back (Law 31e); " +
    "an advanced raid that has not reached the court within Law 24's coalition clock expires and its raiders are refunded."), raid)
  assert.doesNotMatch(raid, AMENDMENT_18_FAILED_RAID)
  // the screen's buttons for a screen served without its own line: dismissed, the coins go to the act's attesters;
  // a coalition that runs out of time is still refunded
  for (const k of [4, undefined]) {
    const line = contestButtons("raid", undefined, k)
    assert(line.includes(`only the court strikes. ${RAID_DISMISSED_A19} ${JUDGE_THE_CONTEST}`), line)
    assert(line.includes("the raid expires and the raiders' coins are returned"), line)
    assert.doesNotMatch(line, AMENDMENT_18_FAILED_RAID)
  }
  // no failed raid's refund is left anywhere in the window's own contest words
  assert.doesNotMatch(html.slice(begin, end), AMENDMENT_18_FAILED_RAID)
})

test("Amendment 19: a raid opened before it reads with the rule it was opened under, as the app serves it", () => {
  const { contestHowto } = block()
  // an entry read whose live raid is older: the app's route text (the rule a raid opened now meets) and its note,
  // which says the live raid keeps its refund; the window prints both as served and adds no forfeit of its own
  const note = `attested by another player: a contest is a raid that can only strike, and raid raid:ENTRY:e1:9 is live on it, so filing with coins joins it; ${RAID_JOINS_OLDER_A19}`
  const routes = { ...ROUTES, raid: `a raid, because another player has attested the record: stake at least 1 coin (coins) against its attester pool (Law 24). ${RAID_FAILS_A19}. ${RAID_FORFEIT_SPLIT_A19}.` }
  const said = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", k: 4, routes, served: { id: "e1", route: "raid", attesterCoins: 1, liveContest: "raid:ENTRY:e1:9", note } }))
  assert(said.includes(`${RAID_FORFEIT_SPLIT_A19}. 1 coin stands behind it now`), said)
  assert(said.includes("Attested by another player: a contest is a raid that can only strike, and raid raid:ENTRY:e1:9 is live on it, so filing with coins joins it; " +
    "it was opened before Amendment 19 and keeps the rule it was opened under: if it fails, the raiders' coins come back, a joiner's too (Law 24)."), said)
  assert(!said.includes("Its screen may only dismiss the raid"), "the window's own route words stand only for a read that serves none")
  // a raid screen prints the line the app served for that raid (an older raid's refund included) before its own
  assert(html.includes('<p class="screen-buttons">${esc(typeof it.buttons === "string" && it.buttons.trim() ? it.buttons : contestButtons(it.kind2, it.mode, contestK, fix && fix.part))}</p>'))
})

test("Amendment 19: the public documents state the failed raid's forfeit", async () => {
  const said = text((await docs("/docs/api")).body)
  assert(said.includes("Its screen may only dismiss the raid (the raiders' coins go to the act's attesters) or advance it."), said)
  assert(said.includes(`A raid pays no +5: if the court strikes the target, the raiders share its attester pool; ${RAID_FAILS_A19}. ${RAID_FORFEIT_SPLIT_A19}. A raid still at its screen lapses 14 days after it opened, or after its parking if parked for the court, and the raiders' coins come back (Law 31e)`), said)
  assert.doesNotMatch(said, AMENDMENT_18_FAILED_RAID)
  const contest = JSON.parse((await docs("/openapi.json")).body).components.schemas.ContestRequest.description
  assert(contest.includes(`${RAID_FAILS_A19}. ${RAID_FORFEIT_SPLIT_A19}.`), contest)
  assert.doesNotMatch(contest, AMENDMENT_18_FAILED_RAID)
  assert.doesNotMatch(read("public-docs.js"), AMENDMENT_18_FAILED_RAID)
})

// With SYSTEMA_APP_DIR set (the app at e7763d7 or after), the words are held to the app's source, read as text.
test("Amendment 19: the window's words are the app's own, and the app serves each raid screen its own rule", { skip: !appDir || !existsSync(`${appDir}/src/lib/contestHowTo.ts`) ? "set SYSTEMA_APP_DIR to compare" : false }, () => {
  const howTo = readFileSync(`${appDir}/src/lib/contestHowTo.ts`, "utf8")
  assert(howTo.includes(`export const RAID_FAILS_A19 =\n  "${RAID_FAILS_A19}"`), "contestHowTo.ts RAID_FAILS_A19")
  assert(howTo.includes(`export const RAID_FORFEIT_SPLIT_A19 =\n  "${RAID_FORFEIT_SPLIT_A19}"`), "contestHowTo.ts RAID_FORFEIT_SPLIT_A19")
  assert(howTo.includes(`export const RAID_JOINS_OLDER_A19 =\n  "${RAID_JOINS_OLDER_A19}"`), "contestHowTo.ts RAID_JOINS_OLDER_A19")
  assert(howTo.includes(`\`${RAID_DISMISSED_A19} \${JUDGE_THE_CONTEST}\``), "contestHowTo.ts raidButtons")
  assert(howTo.includes("(amendment19InForce(state) ? `${RAID_FAILS_A19}. ${RAID_FORFEIT_SPLIT_A19}.`"), "contestRouteTexts: the route a raider reads")
  assert(html.includes(`const RAID_FAILS = "${RAID_FAILS_A19}";`))
  assert(html.includes(`const RAID_FORFEIT_SPLIT = "${RAID_FORFEIT_SPLIT_A19}";`))
  // each raid screen carries the line for its own raid's stamp, so an older raid's screen says its coins come back
  const pending = readFileSync(`${appDir}/src/app/api/pending/route.ts`, "utf8")
  const contested = readFileSync(`${appDir}/src/app/api/contested/route.ts`, "utf8")
  assert(pending.includes("buttons: raidButtons(folded, folded.raids[r.id])"), "/api/pending")
  assert(contested.includes("buttons: raidButtons(state, state.raids[r.id])"), "/api/contested")
})

test("Amendment 21: once the served bar counts judges, the challenge route says so instead of the weight", () => {
  const { contestHowto } = block()
  const weighed = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], k: 4 }))
  assert(weighed.includes("at a ⅔ supermajority of staked reputation"), weighed)
  const counted = text(contestHowto({ type: "ENTRY", id: "e1", status: "ACCEPTED", attesters: [], k: 4, heads: true }))
  assert(counted.includes("At least 4 distinct judges rule it on a challenge screen by two-thirds of those who staked, each counted once whatever their stake (Law 18), and a seated human's concurrence seals it"), counted)
  assert(!counted.includes("supermajority"), counted)
  // the bar is read from the served quorum, and the debates' line and a sealed screen follow it
  assert(html.includes('contestHeads = quorum.countedBy === "judges"'))
  assert(html.includes('${p.quorum.countedBy === "judges" ? ", two-thirds of those who staked, each counted once whatever their stake. You can weigh in below —"'))
  assert(html.includes('${it.kind === "contest" && v.sealed ? `<p class="small" style="margin-top:6px">⚖ This screen is judged sealed (Amendment 21)'))
})
