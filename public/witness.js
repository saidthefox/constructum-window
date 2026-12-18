const $ = id => document.getElementById(id)

const ui = {
  ceremony: $("ceremony"),
  networkDot: $("network-dot"),
  networkLabel: $("network-label"),
  headSeq: $("head-seq"),
  headHash: $("head-hash"),
  stateDigest: $("state-digest"),
  claimRoot: $("claim-root"),
  checkpoint: $("checkpoint"),
  lifecycle: $("lifecycle"),
  signers: $("signers"),
  signerDisclosure: $("signer-disclosure"),
  coreKicker: $("core-kicker"),
  coreState: $("core-state"),
  observedAt: $("observed-at"),
  protocolTier: $("protocol-tier"),
  copyReceipt: $("copy-receipt"),
  instrumentState: $("instrument-state"),
  forgeReturn: $("forge-return"),
}

let receipt = null
let cycle = 0
let lastGoodStatusAt = 0

if (new URLSearchParams(location.search).get("from") === "forge") {
  ui.forgeReturn.hidden = false
  ui.forgeReturn.addEventListener("click", () => {
    if (history.length > 1) history.back()
    else location.assign("/")
  })
}

const shortHash = value => {
  if (!value || typeof value !== "string") return "—"
  return value.length > 30 ? `${value.slice(0, 18)} ··· ${value.slice(-12)}` : value
}

function markStages(active, complete = []) {
  document.querySelectorAll(".stage").forEach(node => {
    const name = node.dataset.stage
    node.classList.toggle("active", name === active)
    node.classList.toggle("complete", complete.includes(name))
    node.classList.remove("failed")
    node.classList.remove("unavailable")
  })
}

function setInstrument(kind, label) {
  ui.instrumentState.className = `instrument-state ${kind || ""}`
  ui.instrumentState.textContent = label
}

function setConnection(kind, label) {
  ui.networkDot.className = `network-dot ${kind}`
  ui.networkLabel.textContent = label
}

async function readJson(url) {
  const response = await fetch(url, { cache: "no-store" })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error || `${response.status}`)
  return value
}

function renderArtifact(artifact) {
  receipt = artifact
  ui.protocolTier.textContent = `WITNESS PROTOCOL / ${String(artifact.environment || "unknown").toUpperCase()}`
  ui.stateDigest.textContent = artifact.stateDigest ? shortHash(artifact.stateDigest) : "awaiting deterministic replay"
  ui.claimRoot.textContent = artifact.claimRoot ? shortHash(artifact.claimRoot) : "awaiting eligible claims"
  ui.checkpoint.textContent = artifact.transactionHash
    ? `${shortHash(artifact.transactionHash)} · block ${artifact.blockNumber}`
    : artifact.checkpointDigest ? `${shortHash(artifact.checkpointDigest)} · ready to attest` : "not published"
  ui.stateDigest.classList.toggle("verified", !!artifact.stateDigest)
  ui.claimRoot.classList.toggle("verified", !!artifact.claimRoot)
  ui.checkpoint.classList.toggle("verified", !!artifact.transactionHash)
  ui.copyReceipt.disabled = false
}

// Law 35g: the live roster and threshold, and who holds the keys.
function renderSigners(signers) {
  const roster = Array.isArray(signers?.roster) ? signers.roster.filter(a => /^0x[0-9a-f]{40}$/.test(a)) : []
  ui.signers.textContent = roster.length && Number.isInteger(signers.threshold)
    ? `${signers.threshold} OF ${roster.length} · ${roster.join(" · ")}${signers.contract ? ` · CONTRACT ${signers.contract}` : ""}`
    : "roster not yet read"
  if (typeof signers?.disclosure === "string" && signers.disclosure) ui.signerDisclosure.textContent = signers.disclosure
}

function renderLifecycle(status) {
  const phase = String(status.phase || "unknown").replaceAll("_", " ").toUpperCase()
  const environment = String(status.environment || "unknown").toUpperCase()
  const policy = status.policy ? ` / ${String(status.policy).toUpperCase()}` : ""
  const detail = status.detail ? ` · ${status.detail}` : ""
  const queued = Number(status.melts?.queued || 0)
  const executed = Number(status.melts?.executedThisRun || 0)
  const melts = queued > 0 ? ` · ${queued} OWNER MELT${queued === 1 ? "" : "S"} QUEUED`
    : executed > 0 ? ` · ${executed} OWNER MELT${executed === 1 ? "" : "S"} SUBMITTED` : ""
  ui.lifecycle.textContent = `${environment}${policy} · ${phase}${detail}${melts}`
  renderSigners(status.checkpointSigners)
  ui.lifecycle.classList.toggle("verified", status.phase === "idle" || status.phase === "awaiting_finality")
  if (status.error) setInstrument("fault", "LIFECYCLE STOPPED")
  else if (["replaying", "awaiting_signatures", "publishing", "relaying"].includes(status.phase)) setInstrument("pending", phase)
  else setInstrument("live", status.phase === "awaiting_finality" ? "AWAITING FINALITY" : "SYSTEM HEALTHY")
}

function renderPhase(artifact) {
  const phases = {
    observing: ["observe", [], "READING SEALED BYTES", "NO RESULT CLAIMED"],
    verifying: ["verify", ["observe"], "VERIFYING RECORD", "HASHES + RETAINED LAW"],
    replaying: ["replay", ["observe", "verify"], "REPLAYING STATE", "COIN LOTS IN MOTION"],
    deriving: ["derive", ["observe", "verify", "replay"], "DERIVING CLAIMS", "ONE INPUT, ONE RESULT"],
    waiting_for_deployment: ["derive", ["observe", "verify", "replay"], "REPLAY VERIFIED", "AWAITING V3 DEPLOYMENT"],
    waiting_for_claim: ["derive", ["observe", "verify", "replay"], "REPLAY VERIFIED", "AWAITING ELIGIBLE SMELT"],
    waiting_for_record_advance: ["derive", ["observe", "verify", "replay"], "REPLAY VERIFIED", "AWAITING RECORD ADVANCE"],
    candidate: ["attest", ["observe", "verify", "replay", "derive"], "CANDIDATE READY", "AWAITING ATTESTATION"],
    published: [null, ["observe", "verify", "replay", "derive", "attest"], "CHECKPOINT FINAL", "PUBLICLY RECOMPUTABLE"],
  }
  if (artifact.phase === "failed") {
    document.querySelectorAll(".stage").forEach(node => node.classList.add("failed"))
    ui.coreKicker.textContent = "CEREMONY STOPPED"
    ui.coreState.textContent = "NO RESULT CLAIMED"
    setInstrument("fault", "VERIFICATION FAILED")
    return
  }
  const [active, complete, kicker, state] = phases[artifact.phase] ?? phases.observing
  markStages(active, complete)
  ui.coreKicker.textContent = kicker
  ui.coreState.textContent = state
}

async function observe() {
  cycle++
  const thisCycle = cycle
  markStages("observe")
  ui.coreKicker.textContent = "OBSERVING RECORD"
  try {
    const status = await readJson("/api/window-status")
    if (thisCycle !== cycle) return
    const record = status.institution?.record
    if (!record) throw new Error("record head unavailable")
    lastGoodStatusAt = Date.now()

    ui.headSeq.textContent = Number(record.seq).toLocaleString("en-US")
    ui.headHash.textContent = shortHash(record.hash)
    ui.headHash.title = record.hash
    ui.headHash.classList.add("verified")
    ui.observedAt.textContent = `OBSERVED ${new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }).toUpperCase()}`
    setConnection(status.status === "ready" ? "live" : "", status.status === "ready" ? "RECORD LIVE" : "RECORD DEGRADED")
    markStages("verify", ["observe"])
    ui.coreKicker.textContent = "HEAD AGREES"

    let artifact = null
    try { artifact = await readJson("/api/witness/latest") } catch { /* witness runner not yet published */ }
    try { renderLifecycle(await readJson("/api/witness/lifecycle")) } catch {
      ui.lifecycle.textContent = "not provisioned"
      ui.lifecycle.classList.remove("verified")
    }
    if (thisCycle !== cycle) return

    if (artifact && String(artifact.recordHeadHash || "").replace(/^0x/, "") === String(record.hash).replace(/^0x/, "")) {
      renderArtifact(artifact)
      renderPhase(artifact)
    } else if (artifact) {
      const behind = Math.max(0, Number(record.seq || 0) - Number(artifact.recordHeadSeq || 0))
      ui.coreKicker.textContent = "HEAD ADVANCED"
      ui.coreState.textContent = behind ? `${behind.toLocaleString("en-US")} NEW EVENT${behind === 1 ? "" : "S"}` : "REPLAY SCHEDULED"
      markStages("replay", ["observe", "verify"])
      setInstrument("pending", "REPLAY SCHEDULED")
    } else {
      ui.stateDigest.textContent = "awaiting deterministic replay"
      ui.claimRoot.textContent = "awaiting eligible claims"
      ui.checkpoint.textContent = "not published"
      ui.stateDigest.classList.remove("verified")
      ui.claimRoot.classList.remove("verified")
      ui.checkpoint.classList.remove("verified")
      ui.coreState.textContent = "OBSERVER READY"
      markStages("replay", ["observe", "verify"])
      setInstrument("pending", "FIRST REPLAY PENDING")
    }
  } catch {
    const holdingPriorView = lastGoodStatusAt > 0
    setConnection("", holdingPriorView ? "REFRESH DELAYED" : "RECORD UNREACHABLE")
    ui.coreKicker.textContent = holdingPriorView ? "REFRESH MISSED" : "AWAITING RECORD"
    ui.coreState.textContent = holdingPriorView ? "KEEPING LAST GOOD VIEW" : "NO RESULT CLAIMED"
    setInstrument("pending", "CONNECTION RETRY")
    document.querySelectorAll(".stage").forEach(node => {
      node.classList.remove("failed")
      node.classList.add("unavailable")
    })
  }
}

ui.copyReceipt.addEventListener("click", async () => {
  if (!receipt) return
  await navigator.clipboard.writeText(JSON.stringify(receipt, null, 2))
  const prior = ui.copyReceipt.textContent
  ui.copyReceipt.textContent = "COPIED"
  setTimeout(() => { ui.copyReceipt.textContent = prior }, 1200)
})

observe()
setInterval(observe, 12_000)
