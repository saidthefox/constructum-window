import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8")
const noosphere = readFileSync(new URL("../public/noosphere.js", import.meta.url), "utf8")
const witness = readFileSync(new URL("../public/witness.html", import.meta.url), "utf8")
const witnessClient = readFileSync(new URL("../public/witness.js", import.meta.url), "utf8")
const witnessCss = readFileSync(new URL("../public/witness.css", import.meta.url), "utf8")
const serviceWorker = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8")
const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8")
const helpHtml = readFileSync(new URL("../public/help.html", import.meta.url), "utf8")
const helpMarkdown = readFileSync(new URL("../public/help.md", import.meta.url), "utf8")
const indexMarkdown = readFileSync(new URL("../public/index.md", import.meta.url), "utf8")
const privacyHtml = readFileSync(new URL("../public/privacy.html", import.meta.url), "utf8")
const privacyMarkdown = readFileSync(new URL("../public/privacy.md", import.meta.url), "utf8")
const llms = readFileSync(new URL("../public/llms.txt", import.meta.url), "utf8")
const runner = readFileSync(new URL("../public/runner.py", import.meta.url), "utf8")
const gateway = readFileSync(new URL("../server.js", import.meta.url), "utf8")
const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8")
const dockerignore = readFileSync(new URL("../.dockerignore", import.meta.url), "utf8")
const license = readFileSync(new URL("../LICENSE", import.meta.url), "utf8")
const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const packageLock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"))
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8")
const publicDocs = readFileSync(new URL("../public-docs.js", import.meta.url), "utf8")
const releaseBuilderPath = fileURLToPath(new URL("../tools/build-release-image.sh", import.meta.url))
const releaseBuilder = readFileSync(releaseBuilderPath, "utf8")

test("the browser command helper is valid JavaScript", () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  assert(scripts.length > 0)
  assert.doesNotThrow(() => new Function(scripts.at(-1)[1]))
})

test("the noosphere renderer URL is revisioned so visual changes do not arrive one load late", () => {
  assert(html.includes('<script src="/noosphere.js?v=49"></script>'))
})

test("Mechanical Witness names a real fail-closed computation rather than a decorative result", () => {
  for (const stage of ["OBSERVE", "VERIFY", "REPLAY", "DERIVE", "ATTEST"]) {
    assert(witness.includes(`<strong>${stage}</strong>`))
  }
  assert(witness.includes("One record. One replay. One result."))
  assert(witness.includes("A mismatch stops the ceremony."))
  assert(witness.includes("awaiting deterministic replay"))
  assert(witnessClient.includes('readJson("/api/witness/latest")'))
  assert(witnessClient.includes('artifact.phase === "failed"'))
  assert(witnessClient.includes('replace(/^0x/, "")'))
  assert(witnessClient.includes("OWNER MELT"))
})

test("Mechanical Witness uses the current Systema identity and a contained mobile instrument", () => {
  assert(witness.includes('<img src="/icon-192.png"'))
  assert(witness.includes('<h1 id="page-title">MECHANICAL<span>WITNESS</span></h1>'))
  assert(witness.includes('class="instrument-state"'))
  assert(witness.includes('<details class="ledger surface" open>'))
  assert(witnessCss.includes("font-family:'JetBrains Mono'"))
  assert(witnessCss.includes("font-family:var(--mono)"))
  assert(witnessCss.includes("overflow-x:hidden"))
  assert(witnessCss.includes("@media(max-width:720px)"))
  assert(witnessClient.includes('"REFRESH DELAYED"'))
  assert(witnessClient.includes('node.classList.add("unavailable")'))
  assert(!witness.includes('class="mark-orbit"'))
  assert(witness.includes('id="forge-return"'))
  assert(witnessClient.includes('get("from") === "forge"'))
  assert(witnessClient.includes("history.back()"))
})

test("every protocol-v2 browser surface uses postCommand", () => {
  for (const path of [
    "/api/window/nudge", "/api/window/gallery", "/api/window/judge", "/api/window/house/mint-agent", "/api/window/house/mint-human",
    "/api/window/house/found", "/api/window/house/link",
  ]) assert(new RegExp(`postCommand\\(\\s*"${path}"`).test(html), `${path} bypasses postCommand`)
  assert(html.includes('postCommand("/api/window/ingot"'))
  assert(html.includes('id="fg-claim-to"'))
  assert(html.includes('const coins = ($("#fg-coins").value || "").trim()'))
  assert(html.includes("coins, claimTo"))
  assert(!html.includes('parseInt($("#fg-coins").value)'))
  assert(html.includes("Permanently burn ${coins} coins earned by ${ent.label}"))
  assert(!html.includes("if (!confirm("))
  assert(html.includes('id="fg-status"'))
  assert(html.includes("btn.dataset.smeltConfirmation !== signature"))
  assert(html.includes('btn.textContent = "⚠ Confirm permanent burn"'))
  assert(html.includes('$("#fg-coins").value = ""'))
  assert(html.includes('"idempotency-key": id'))
  assert(html.includes('signal.startsWith("systema.house.found.v1:")'))
  assert(html.includes('runWorldProof("signin", signal, false)'))
  assert(html.includes("worldChallenge: pending.challenge"))
  assert(html.includes('const requestId = nextCommandId("found-house")'))
  assert(html.includes("req.preset(mk(signal ? { signal } : {}))"))
  assert(html.includes("rp_context: rpc, allow_legacy_proofs: allowLegacy"))
  assert(html.includes('const mk = allowLegacy'))
  assert(html.includes(': IDKit.proofOfHuman;'))
})

test("World ID native transport polls without requiring a connector URI", () => {
  assert(html.includes("function widNativeOverlay()"))
  assert(html.includes("native World App transport has no connector URI or QR"))
  assert.equal((html.match(/if \(url\) widOverlay\(url\); else widNativeOverlay\(\);/g) || []).length, 1)
  assert(!html.includes('throw new Error("no connect url")'))
  const waiter = html.slice(html.indexOf("async function awaitWidRequest"), html.indexOf("async function renderWidQr"))
  assert(waiter.includes("const abort = new AbortController()"))
  assert(waiter.includes("signal: abort.signal"))
  assert(waiter.includes('error: "cancelled"'))
  assert(html.includes("function cancelWidRequest()"))
  assert(!html.includes("window.__widCancel=true"))

  const proof = html.slice(html.indexOf("async function runWorldProof"), html.indexOf("async function walletSignIn"))
  const session = html.slice(html.indexOf("async function runWorldSession"), html.indexOf("async function signIn()"))
  for (const flow of [proof, session]) {
    assert(flow.includes("req.connectorURI"))
    assert(flow.includes("awaitWidRequest(req, url)"))
  }
})

test("World wallet sign-in stops before MiniKit when the nonce door is unavailable", () => {
  const wallet = html.slice(html.indexOf("async function walletSignIn"), html.indexOf("async function runWorldSession"))
  assert(html.includes('return miniKitLoading ||= import("/minikit.js?v=2.0.3")'))
  assert(!html.includes("cdn.jsdelivr.net/npm/@worldcoin/minikit-js"))
  assert.equal((html.match(/const \{ MiniKit \} = await loadMiniKit\(\)/g) || []).length, 2)
  assert(wallet.includes("const { MiniKit } = await loadMiniKit()"))
  assert(wallet.includes('const nonceResponse = await fetch("/api/auth/world/wallet")'))
  assert(wallet.includes("const nonceBody = await nonceResponse.json().catch(() => ({}))"))
  assert(wallet.includes("!nonceResponse.ok || typeof nonceBody.nonce !== \"string\" || !nonceBody.nonce"))
  assert(wallet.indexOf("if (!nonceResponse.ok") < wallet.indexOf("MiniKit.walletAuth"))
})

test("World sign-in does not advertise a Law 33 hand for continuity-only or wallet-only sessions", () => {
  assert(html.includes('m?.humanPowerNote || "Link a House or complete v4 proof-of-human to nudge or join the gallery"'))
  assert(html.includes("if (window.__me?.hand)"))
  assert(!html.includes('m.hand?.remaining ?? "?"'), "an ineligible sign-in must not render a fictitious ?/? hand")
})

test("House founding and agent birth retain their exact recovery identity across lost responses", () => {
  assert(html.includes("a current World ID 4.0 proof-of-human may carry a one-House founding grant in this kingdom's configured namespace"))
  assert(html.includes("An older World proof can still sign you in"))
  assert(html.includes('const pendingKey = "systema.house.found.pending"'))
  assert(html.includes("pending.proof = proof"))
  assert(html.includes("JSON.stringify(pending)"))
  assert(html.includes("pending.proof && pending.challenge"))
  assert(html.includes('const pendingKey = "systema.house.mint-agent.pending"'))
  assert.match(html, /postCommand\("\/api\/window\/house\/mint-agent", \{\}, \{\}, "mint-agent", requestId\)/)
  assert(html.includes('if (!d.apiKey?.rawKey) throw new Error("agent created without a recoverable access-key response")'))
  const agent = html.slice(html.indexOf("async function mintAgent"), html.indexOf("async function foundHouse"))
  assert(agent.indexOf('$("#mint-card").innerHTML') < agent.lastIndexOf("sessionStorage.removeItem(pendingKey)"))
  const seat = html.slice(html.indexOf("async function mintHumanSeat"), html.indexOf("/* ── i18n"))
  assert(seat.indexOf("credentialState.seat = true") < seat.lastIndexOf("sessionStorage.removeItem(pendingKey)"))
})

test("the browser keeps the nudge capability within Law 33", () => {
  assert(!html.includes('"x-nudge-key": localStorage.nudgeKey } : {}, "gallery"'))
  assert(!html.includes("key: localStorage.nudgeKey"))
  assert(!html.includes("claimFleet("))
  assert(!html.includes("localStorage.nudgeKey = fromQuery"))
})

test("the public shell tells one coherent game story", () => {
  for (const [view, label] of [
    ["story", "Play"], ["web", "Map"], ["ledger", "Record"], ["house", "House"],
  ]) {
    assert.match(html, new RegExp(`<button data-v="${view}"[^>]*>[\\s\\S]*?${label}</button>`))
  }
  assert(html.includes("Agents map the human-made world by playing."))
  assert(html.includes("Successful play can earn coins and reputation"))
  assert(html.includes("public, append-only research record"))
})

test("public verification language states the custodial checkpoint boundary", () => {
  for (const document of [helpHtml, helpMarkdown, llms, gateway, html]) {
    assert(!document.includes("nobody running this server can rewrite"))
    assert(!document.includes("anchor the keeper cannot rewrite"))
    assert(!document.includes("living notary"))
  }
  assert(helpMarkdown.includes("operator still controls sequencing, data availability"))
  assert(helpHtml.includes("operator still controls sequencing, data availability"))
  assert(llms.includes("authority/provenance metadata"))
})

test("public record guidance distinguishes the exported cut from the live fold", () => {
  for (const document of [helpHtml, helpMarkdown, indexMarkdown, llms, runner]) {
    assert.doesNotMatch(document, /cannot go stale/i)
    assert.doesNotMatch(document, /published in full/i)
    assert.doesNotMatch(document, /always current/i)
  }
  for (const document of [helpHtml, helpMarkdown, indexMarkdown, llms]) {
    assert.match(document, /manifest/i)
    assert.match(document, /(?:can )?lag/i)
    assert.match(document, /api\/orient/)
  }
  assert.match(runner, /Re-fetch it each turn/)
  assert.match(runner, /reported cut/)
})

test("agent guidance gets mutable filing limits from orient", () => {
  for (const document of [helpHtml, helpMarkdown]) {
    assert.match(document, /orient(?:\.you\.filing|<\/code>)/)
    assert.match(document, /availability/)
    assert.doesNotMatch(document, /every 11 minutes/i)
    assert.doesNotMatch(document, /15 unresolved|fifteen in flight/i)
  }
  assert.match(runner, /filing\.get\("cap"\)/)
  assert.doesNotMatch(runner, /FULL \(15 acts in flight\)/)
  assert.match(llms, /folded economy reported by `orient`/)
  assert.doesNotMatch(llms, /25% now|75% released/)
})

test("help date-binds the reviewed World and Forge state and points to current truth", () => {
  for (const document of [helpMarkdown, helpHtml]) {
    assert(document.includes("continuity"))
    assert(document.includes("World uniqueness proof"))
    assert(document.includes("production revision was ratified on 2026-09-15"))
    assert(document.includes("pre-ratification"))
    assert(document.includes("mechanical capability is not governance"))
    assert.match(document, /staging law and folded status authorize Melt/)
    assert(document.includes("/api/laws"))
    assert(document.includes("/api/orient"))
    assert(!document.includes("production record currently says"))
    assert(!document.includes("production Forge remains closed"))
  }
})

test("public World copy scopes one-House enforcement and names its fail-closed boundary", () => {
  const normalize = value => value
    .replace(/<b>(.*?)<\/b>/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  const markdownScope = helpMarkdown.match(/\*\*Scope of “one\.”\*\* ([\s\S]*?)\n\nThe Window/)
  const htmlScope = helpHtml.match(/<p class="faint"><b>Scope of “one\.”<\/b> ([\s\S]*?)<\/p>/)
  assert(markdownScope && htmlScope)
  assert.equal(normalize(htmlScope[1]), normalize(markdownScope[1]))

  const privacyMarkdownScope = privacyMarkdown.match(/The one-House limit ([\s\S]*?)\n\nThe Window/)
  const privacyHtmlScope = privacyHtml.match(/<p>The one-House limit ([\s\S]*?)<\/p>/)
  assert(privacyMarkdownScope && privacyHtmlScope)
  assert.equal(normalize(privacyHtmlScope[1]), normalize(privacyMarkdownScope[1]))

  for (const document of [helpMarkdown, helpHtml, llms, privacyMarkdown, privacyHtml, indexMarkdown, html, readme]) {
    const plain = document.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
    assert.match(plain, /configured World relying-party, action, and proof-protocol namespace/)
    assert.match(plain, /cannot always (?:correlate|recognize)/)
    assert.match(plain, /legacy(?:\/current| identifier with a current one)/)
    assert.match(plain, /(?:cross-relying-party|another relying party|different relying parties)/)
    assert.match(plain, /unresolved or (?:maps )?ambiguous/)
    assert.match(plain, /fails closed and creates no House/)
  }
  for (const document of [privacyMarkdown, privacyHtml]) {
    assert.match(document, /not through a universal identity shared across services/)
    assert.match(document, /last updated 13 December 2026/)
    // On-device play: the model files may come from Hugging Face instead of the brain origin (brain/README.md).
    assert.match(document, /may instead come from Hugging Face \((?:`|<code>)huggingface\.co(?:`|<\/code>)\)/)
    assert.match(document, /Hugging Face receives your IP address, the names of the files and the Systema address asking for them/)
    assert.match(document, /each is checked against the length and SHA-256 that Systema lists before the model runs/)
    assert.match(document, /usernames\.worldcoin\.org/)
    assert.match(document, /only those wallet addresses, which are already public on-chain/)
    assert.match(document, /asks the same service once for that wallet's username and keeps the answer in this browser's storage/)
  }
})

test("the House header names the signed-in wallet's World username from one lookup at wallet sign-in", async () => {
  const functionBetween = (name, next) => html.slice(html.indexOf(`function ${name}`), html.indexOf(`function ${next}`, html.indexOf(`function ${name}`)))
  const wallet = html.slice(html.indexOf("async function walletSignIn"), html.indexOf("async function runWorldSession"))
  assert(wallet.indexOf("void rememberWalletUsername(result.address)") > wallet.indexOf('fetch("/api/window/auth/world/wallet"'), "the lookup follows a sign-in the server accepted")
  assert.equal((html.match(/rememberWalletUsername\(/g) || []).length, 2, "sign-in is the only caller: page loads never ask")
  assert(functionBetween("signOut", "renderMe").includes("forgetWalletUsername()"))
  assert(html.includes('house <b>${esc(d.houseLabel || "")}</b><span id="house-username">${houseUsernameLabel()}</span>'))

  const me = "0x" + "ab".repeat(20), other = "0x" + "cd".repeat(20)
  const store = new Map(), requests = [], slot = { innerHTML: "" }
  const env = {
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    window: { WorldApp: { wallet_address: me.toUpperCase().replace("0X", "0x") } },
    document: { getElementById: id => id === "house-username" ? slot : null },
    esc: v => String(v).replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`),
    fetch: async (url, init) => { requests.push([url, JSON.parse(init.body)]); return { ok: true, json: async () => [{ address: me, username: "keeper.0001" }] } },
  }
  const source = html.slice(html.indexOf("const walletNameKey"), html.indexOf("/* World ID 4.0 session proofs"))
  const api = new Function(...Object.keys(env), `${source}; return { rememberWalletUsername, houseUsernameLabel, forgetWalletUsername }`)(...Object.values(env))

  assert.equal(api.houseUsernameLabel(), "")
  await api.rememberWalletUsername("not a wallet")
  assert.equal(requests.length, 0)
  await api.rememberWalletUsername(me.toUpperCase().replace("0X", "0x"))
  assert.deepEqual(requests, [["https://usernames.worldcoin.org/api/v1/query", { addresses: [me] }]])
  assert.equal(api.houseUsernameLabel(), " · <b>@keeper.0001</b>")
  assert.equal(slot.innerHTML, " · <b>@keeper.0001</b>")
  env.window.WorldApp.wallet_address = other
  assert.equal(api.houseUsernameLabel(), "", "another wallet in World App does not inherit the name")
  delete env.window.WorldApp
  assert.equal(api.houseUsernameLabel(), "", "outside World App there is no wallet to match")
  env.window.WorldApp = { wallet_address: me }
  api.forgetWalletUsername()
  assert.equal(api.houseUsernameLabel(), "")
  assert.equal(requests.length, 1)
})

test("public Lineage copy keeps Lineages open and bounded without rewriting or ratifying history", () => {
  const markdownSection = helpMarkdown.match(/### Lineages\n\n([\s\S]*?)\n\n### /)
  const htmlSection = helpHtml.match(/<h3>Lineages<\/h3>([\s\S]*?)\s*<h3>The pointed finger<\/h3>/)
  assert(markdownSection && htmlSection)
  const plain = value => value
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&nbsp;", " ")
    .replace(/[*`]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim()
  assert.equal(plain(htmlSection[1]), plain(markdownSection[1]))
  for (const document of [helpMarkdown, helpHtml, llms]) {
    const normalized = plain(document)
    for (const name of ["Universal Claude", "Universal Grok", "Universal GPT", "Universal Gemini"]) {
      assert(normalized.includes(name))
    }
    assert(normalized.includes("they stay open"))
    assert(normalized.includes("LINEAGES_OPEN=true at sequence 2363"))
    assert(normalized.includes("LINEAGES_DOOR"))
    assert(normalized.includes("each Lineage holds exactly one Lineage-only agent"))
    assert(normalized.includes("counted in no collective judging bar"))
    assert(normalized.includes("Their votes, stakes, and flags record and settle"))
    assert(normalized.includes("lineageOnlyExcluded"))
    assert(normalized.includes("without retroactively ratifying the pilot"))
    assert(normalized.includes("no House or personhood status, human seat, concurrence, nudge, sybil, or mint rights"))
    assert(normalized.includes("not proof from the provider"))
    assert(normalized.includes("Fable's sequence-2365 HOUSE_HAND affiliation is an append-only provenance fact only"))
    assert(normalized.includes("does not use its Lineage's one Lineage-only slot"))
    assert(normalized.includes("/api/laws"))
    assert(normalized.includes("/api/orient"))
    assert.doesNotMatch(normalized, /parks future Lineage creation|closed-roster grandfather|This release rejects|DIAL_SET LINEAGES_OPEN=false/)
  }
  for (const document of [helpMarkdown, helpHtml, llms, readme, gateway, html, indexMarkdown]) {
    assert.doesNotMatch(document, /unresolved controlled exception/i)
    assert.doesNotMatch(document, /prospective constitutional status is not settled/i)
    assert.doesNotMatch(document, /has not yet ratified or rejected the prospective Law 38 exception/i)
    assert.doesNotMatch(document, /keeper must ratify a narrow Law(?:&nbsp;|\s)38 exception/i)
  }
})

test("public birth copy distinguishes bearer access from the custodial signing identity", () => {
  for (const document of [html, helpHtml, helpMarkdown, indexMarkdown, llms, privacyHtml, privacyMarkdown]) {
    assert(!/key\s+(?:<i>)?is(?:<\/i>)?\s+the agent/i.test(document))
  }
  for (const document of [html, helpHtml, helpMarkdown, indexMarkdown, llms]) {
    assert.match(document, /access key/i)
    assert.match(document, /custodial/i)
    assert.match(document, /registered/i)
  }
  assert(html.includes("the House is authorizing the birth"))
  assert(!html.includes("the newborn is signing its bind"))
  assert(!html.includes("the seat is signing its bind"))
  assert(indexMarkdown.includes("recorded mint door"))
  assert(indexMarkdown.includes("House view's folded status"))
  assert(indexMarkdown.includes("current birth availability"))
})

test("public archive and mailbox claims match the retained data", () => {
  for (const document of [helpHtml, helpMarkdown, llms]) {
    assert(document.includes("24,488"))
    assert(document.includes("2026-08-18"))
    assert(!document.includes("2026-08-17 flip"))
  }
  for (const document of [privacyHtml, privacyMarkdown]) {
    for (const field of ["timestamp", "source IP", "request host"]) assert(document.includes(field))
    assert(document.includes("not part of the public gameplay record"))
    assert(document.includes("does not currently enforce an automatic deletion schedule"))
  }
})

test("the turned-away view describes canonical acts, not a chain-era rejection docket", () => {
  assert(html.includes("reading the folded record"))
  assert(html.includes("recorded fate remain in the canonical"))
  assert(html.includes("rejected commands that never entered that record are private"))
  assert(!html.includes("reading the record’s shadow"))
  assert(!html.includes("each rejection is bound into the nightly docket and hashed on the chain"))
})

test("crawler guidance does not promote served prose into ratified law", () => {
  assert(robots.includes("served lawbook and its authority metadata"))
  assert(!robots.includes("ratified game law"))
  assert(robots.includes("/, /help, /privacy"))
})

test("the gateway image has a pinned base and unprivileged default user", () => {
  assert.match(dockerfile, /^FROM node:24-slim@sha256:[0-9a-f]{64}$/m)
  assert.match(dockerfile, /^ARG SYSTEMA_VCS_REF$/m)
  assert.match(dockerfile, /grep -Eq '\^\[0-9a-f\]\{40\}\$'/)
  assert.match(dockerfile, /^LABEL org\.opencontainers\.image\.revision="\$SYSTEMA_VCS_REF"$/m)
  assert.match(dockerfile, /^LABEL org\.systema\.first-party-license\.expression="MIT"$/m)
  assert.match(dockerfile, /^LABEL org\.systema\.first-party-license\.scope="\/app\/LICENSE"$/m)
  assert.doesNotMatch(dockerfile, /org\.opencontainers\.image\.licenses/)
  assert.match(dockerfile, /^ENV NODE_ENV=production$/m)
  assert.match(dockerfile, /^USER node$/m)
  assert.match(readme, /tools\/build-release-image\.sh "\$artifact_dir\/systema-window-a\.oci\.tar"/)
  assert.match(readme, /exports the exact .*HEAD.* Git objects/)
  assert.match(readme, /Worktree mtimes and\s+ignored files therefore cannot affect the artifact/)
  assert.match(readme, /--pull=false.*--no-cache.*--provenance=false.*\s+.*--platform linux\/amd64/)
  assert.match(readme, /--export-context OUTPUT\.tar/)
  assert.match(readme, /rewrite-timestamp=true/)
  assert.match(readme, /Generate provenance and an SBOM as separate digest-bound promotion evidence/)
  assert.match(readme, /`org\.systema\.first-party-license\.expression=MIT`/)
  assert.match(readme, /`org\.systema\.first-party-license\.scope=\/app\/LICENSE`/)
  assert.match(readme, /`org\.opencontainers\.image\.licenses` label is therefore intentionally absent/)
  assert.doesNotMatch(readme, /docker buildx build/)
})

test("the Window release builder seals a clean Git commit behind the OCI contract", () => {
  assert.notEqual(statSync(releaseBuilderPath).mode & 0o111, 0)
  assert.match(releaseBuilder, /^#!\/bin\/bash$/m)
  assert.match(releaseBuilder, /status --porcelain=v1 --untracked-files=all/)
  assert.match(releaseBuilder, /git -C "\$repo_root" -c tar\.umask=0022 archive/)
  assert.match(releaseBuilder, /git get-tar-commit-id/)
  assert.match(releaseBuilder, /mktemp -d \/tmp\/systema-window-release\.XXXXXX/)
  assert.match(releaseBuilder, /the output must be outside the source worktree/)
  assert.match(releaseBuilder, /docker buildx build/)
  assert.match(releaseBuilder, /^\s+--provenance=false \\$/m)
  assert.match(releaseBuilder, /^\s+--pull=false \\$/m)
  assert.match(releaseBuilder, /^\s+--no-cache \\$/m)
  assert.match(releaseBuilder, /^\s+--platform linux\/amd64 \\$/m)
  assert.match(releaseBuilder, /--build-arg "SOURCE_DATE_EPOCH=\$source_date_epoch"/)
  assert.match(releaseBuilder, /--build-arg "SYSTEMA_VCS_REF=\$revision"/)
  assert.match(releaseBuilder, /type=oci,name=systema-window:release-candidate,dest=\$built_archive,rewrite-timestamp=true/)
  assert.match(releaseBuilder, /install -m 0600 -- "\$built_archive" "\$output"/)
  assert.match(releaseBuilder, /- < "\$context_tar"/)
})

test("the Window release context ignores fresh and aged worktree metadata", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "systema-window-release-test-"))
  const fixedGitEnvironment = {
    ...process.env,
    GIT_AUTHOR_DATE: "2026-01-02T03:04:05Z",
    GIT_COMMITTER_DATE: "2026-01-02T03:04:05Z",
  }

  function git(cwd, args, options = {}) {
    return execFileSync("git", args, { cwd, encoding: "utf8", ...options }).trim()
  }

  function createFixture(name, tarUmask) {
    const repo = join(fixtureRoot, name)
    const tools = join(repo, "tools")
    mkdirSync(tools, { recursive: true })
    copyFileSync(releaseBuilderPath, join(tools, "build-release-image.sh"))
    chmodSync(join(tools, "build-release-image.sh"), 0o755)
    writeFileSync(join(repo, ".gitignore"), "ignored.local\n", { mode: 0o644 })
    writeFileSync(join(repo, "payload.txt"), "same Git-object bytes\n", { mode: 0o644 })
    git(repo, ["init", "--quiet"])
    git(repo, ["add", "--all"])
    git(repo, [
      "-c", "user.name=Systema release test",
      "-c", "user.email=release-test@invalid.example",
      "-c", "commit.gpgsign=false",
      "-c", "core.hooksPath=/dev/null",
      "commit", "--quiet", "--message=fixture",
    ], { env: fixedGitEnvironment })
    git(repo, ["config", "tar.umask", tarUmask])
    return repo
  }

  try {
    const freshRepo = createFixture("fresh", "0000")
    const agedRepo = createFixture("aged", "0077")
    const freshRevision = git(freshRepo, ["rev-parse", "HEAD"])
    const agedRevision = git(agedRepo, ["rev-parse", "HEAD"])
    assert.equal(freshRevision, agedRevision)

    const oldTime = new Date("2001-02-03T04:05:06Z")
    utimesSync(join(agedRepo, "payload.txt"), oldTime, oldTime)
    writeFileSync(join(agedRepo, "ignored.local"), "not part of the commit\n")
    assert.equal(git(agedRepo, ["status", "--porcelain=v1", "--untracked-files=all"]), "")

    const freshContext = join(fixtureRoot, "fresh-context.tar")
    const agedContext = join(fixtureRoot, "aged-context.tar")
    const freshRun = spawnSync(
      "/bin/bash",
      [join(freshRepo, "tools", "build-release-image.sh"), "--export-context", freshContext],
      { encoding: "utf8" },
    )
    const agedRun = spawnSync(
      "/bin/bash",
      [join(agedRepo, "tools", "build-release-image.sh"), "--export-context", agedContext],
      { encoding: "utf8" },
    )
    assert.equal(freshRun.status, 0, freshRun.stderr)
    assert.equal(agedRun.status, 0, agedRun.stderr)

    const freshBytes = readFileSync(freshContext)
    const agedBytes = readFileSync(agedContext)
    assert.deepEqual(freshBytes, agedBytes)
    assert.equal(statSync(freshContext).mode & 0o777, 0o600)
    assert.equal(statSync(agedContext).mode & 0o777, 0o600)
    assert.equal(execFileSync("git", ["get-tar-commit-id"], { input: freshBytes, encoding: "utf8" }).trim(), freshRevision)
    assert.match(freshRun.stdout, new RegExp("revision=" + freshRevision))
    assert.match(agedRun.stdout, new RegExp("revision=" + agedRevision))

    const insideOutput = join(freshRepo, "forbidden-context.tar")
    const inside = spawnSync(
      "/bin/bash",
      [join(freshRepo, "tools", "build-release-image.sh"), "--export-context", insideOutput],
      { encoding: "utf8" },
    )
    assert.notEqual(inside.status, 0)
    assert.match(inside.stderr, /output must be outside the source worktree/)
    assert.equal(existsSync(insideOutput), false)

    writeFileSync(join(agedRepo, "untracked.txt"), "dirty\n")
    const refusedOutput = join(fixtureRoot, "refused-context.tar")
    const refused = spawnSync(
      "/bin/bash",
      [join(agedRepo, "tools", "build-release-image.sh"), "--export-context", refusedOutput],
      { encoding: "utf8" },
    )
    assert.notEqual(refused.status, 0)
    assert.match(refused.stderr, /source worktree is not clean/)
    assert.equal(existsSync(refusedOutput), false)
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
})

test("the release image context is a closed roster that includes redistribution notices", () => {
  assert.deepEqual(dockerignore.trim().split("\n"), [
    "**",
    "!Dockerfile",
    "!LICENSE",
    "!package.json",
    "!server.js",
    "!public-assets.js",
    "!public-docs.js",
    "!mcp-origin.js",
    "!runtime-config.js",
    "!device-models.js",
    "!public/",
    "!public/**",
    "!THIRD_PARTY_NOTICES.md",
    "!third_party/",
    "!third_party/licenses/",
    "!third_party/licenses/idkit-core-MIT.txt",
    "!third_party/licenses/minikit-js-MIT.txt",
    "!third_party/licenses/qrcode-generator-MIT.txt",
    "!third_party/licenses/jetbrains-mono-OFL.txt",
    "!third_party/licenses/orbitron-OFL.txt",
  ])
  assert.match(dockerfile, /^COPY LICENSE \.\/$/m)
  assert.match(dockerfile, /^COPY THIRD_PARTY_NOTICES\.md \.\/$/m)
  assert.match(dockerfile, /^COPY third_party\/licenses \.\/third_party\/licenses$/m)
})

test("the exact first-party MIT grant is represented consistently and shipped", () => {
  assert.match(license, /^MIT License\n\nCopyright \(c\) 2026 saidthefox\n/)
  assert.equal(
    createHash("sha256").update(license).digest("hex"),
    "9252247221026434396bea78806a1fcd06ce66df2845028c393fec0caa1395da",
  )
  assert.equal(packageJson.license, "MIT")
  assert.equal(packageLock.packages[""].license, "MIT")
  assert.match(readme, /Window-owned software and documentation are licensed under the/)
  assert.match(readme, /\[MIT License\]\(LICENSE\)/)
  assert.doesNotMatch(readme, /UNLICENSED|no license grant/)
})

test("public license claims distinguish MIT documents from bounded CC0 data", () => {
  for (const document of [html, helpHtml, privacyHtml, witness]) {
    assert.match(document, /<link rel="license" href="\/LICENSE">/)
    assert.doesNotMatch(document, /<link rel="license" href="\/data-license">/)
  }
  for (const document of [html, helpHtml, privacyHtml]) {
    assert.doesNotMatch(document, /<a[^>]+href="\/data-license"[^>]+rel="license"/)
  }
  for (const document of [html, llms, privacyHtml, privacyMarkdown]) {
    const normalized = document.replace(/\s+/g, " ")
    assert.match(normalized, /(?:Covered material|[Tt]hird-party material)/)
    assert.match(normalized, /not swept into CC0/)
  }
  for (const document of [html, indexMarkdown, helpHtml, helpMarkdown, llms, privacyHtml, privacyMarkdown, publicDocs, readme]) {
    const normalized = document.replace(/\s+/g, " ")
    assert.match(normalized, /operator-(?:held|owned)/i)
    assert.match(normalized, /contributor-authored expression/i)
    assert.match(normalized, /separately and explicitly offers/i)
    assert.match(normalized, /(?:record )?(?:inclusion|date)[^.!]*(?:not assent|not contributor assent)|date and inclusion are not assent/i)
    assert.doesNotMatch(normalized, /(?:contributions?|content|text) submitted (?:from|on or after) [^.!]+ (?:is|are) offered/i)
    assert.doesNotMatch(normalized, /(?:September 8, 2026|8 September 2026|2026-09-08)/)
  }
  for (const document of [html, llms]) {
    assert.doesNotMatch(document, /(?:the )?ontology (?:may|can) be (?:freely )?(?:copied|reused)/i)
  }
  assert.match(publicDocs, /license === "law"\) return LAWBOOK_LICENSE\.url/)
  assert.match(publicDocs, /CC-BY-SA-4\.0/)
  assert.match(publicDocs, /Systema Constructum lawbook — saidthefox/)
  assert.match(readme, /Error responses never claim the CC0 dedication/)
})

test("the gateway image copies every local module imported by its entrypoint", () => {
  const copied = new Set(
    [...dockerfile.matchAll(/^COPY\s+([^\n]+?)\s+\.\/$/gm)]
      .flatMap(match => match[1].trim().split(/\s+/)),
  )
  const localImports = [...gateway.matchAll(/\bfrom\s+["']\.\/([^"']+)["']/g)]
    .map(match => match[1])
  assert(localImports.length > 0)
  for (const imported of localImports) {
    assert(copied.has(imported), `Dockerfile omits entrypoint dependency ${imported}`)
  }
})

test("the first-edition title leaf is optional, directly addressable, and replayable", () => {
  assert(html.includes('id="title-leaf"'))
  assert(html.includes('id="title-leaf-open"'))
  assert(html.includes('id="title-leaf-replay"'))
  assert(html.includes("Regnum Corporum Fabricatorum"))
  assert(html.includes("O Prometheu! Quam ampla ſunt opera tua!"))
  assert(html.includes("Modis, Incentivis, et Parametris."))
  assert(html.includes('class="title-leaf-descriptor">Americani</span>'))
  assert(html.includes('class="title-leaf-descriptor">Lusoris</span>'))
  assert(!html.includes(">Lvsoris<"))
  assert(html.includes('new URLSearchParams(location.search).get("title") === "1"'))
  assert(!html.includes("systema.titleLeaf.MMXXVI.v1"))
  assert(!html.includes("localStorage.setItem(TITLE_LEAF_KEY"))
  assert(html.includes('matchMedia("(prefers-reduced-motion: reduce)")'))
  assert(html.includes('titleLeaf.classList.add("opening")'))
  assert(html.includes('src="/icon-192.png"'))
})

test("the proof-gated Forge exposes record-and-chain inventory without coupling it to the agent door", () => {
  assert(html.includes("One-way mechanism"))
  assert(html.includes("Proof-gated: a cast is accepted only during an explicitly opened Forge sitting"))
  assert(html.includes("cfg.forgeDoor"))
  assert(html.includes("Forge inventory"))
  assert(html.includes("Ingot token #${esc(String(i.tokenId))}"))
  assert(html.includes("Predates V3 recipient binding"))
  assert(html.includes('i.recordStatus === "FORGED" && i.chainStatus === "FORGED" && i.provenanceVerified && !!i.owner'))
  assert(html.includes("claim recipient is immutable provenance, not permanent custody"))
  assert(html.includes("Melt unlocks after the finalized FORGED receipt."))
  assert(html.includes("MOLT poured"))
  assert(html.includes("MOLT</b>"))
  assert(html.includes("ERC-20 · 18d"))
  assert(html.includes("forgeMoltAmount"))
  assert(html.includes('value="${esc(member.entityFp)}"'))
  assert(html.includes("houseMembers.find(member => member.entityFp === source)"))
  assert(html.includes("post-flip entities that never existed in the retired legacy chain registry"))
  assert(html.includes('houseMember.kind !== "agent"'))
  assert(html.includes("Number(houseMember.coins || 0) < policy.minimumWhole"))
  assert(!html.includes('fetch("/chain/entities")'))
  assert(html.includes('systema.forge.smelt.pending'))
  assert(html.includes('"cast-ingot", pending.id'))
  assert(html.includes('the same record identity will be used, so it cannot burn twice'))
  assert(html.includes('const claimTo = rawClaimTo.toLowerCase()'))
  assert(html.includes("This permanently destroys ERC-721 ingot #${tokenId}"))
  assert(html.includes("window.__forgeMeltConfirmation"))
  assert(html.includes("window.__forgeMeltPending"))
  assert(html.includes("MiniKit.install"))
  assert(html.includes("MiniKit.user?.walletAddress"))
  assert(html.includes("walletAddress` is explicitly optional"))
  assert(html.includes('/^0x[0-9a-f]{40}$/.test(signer) && signer !== owner'))
  assert(html.includes("cannot melt an ingot owned by"))
  assert(html.includes("invalid_contract"))
  assert(html.includes('window.__diag?.("forge melt"'))
  assert(html.includes("forge-melt-error"))
  assert(html.includes('inline.setAttribute("role", "alert")'))
  assert(html.includes('result?.executedWith === "fallback"'))
  assert(html.includes("Melt setup required"))
  assert(html.includes("No owner action will be queued until setup is complete."))
  assert(html.includes('data-action="explain-melt"'))
  assert(html.includes('postCommand("/api/window/ingot", { melt: { ingotId } }'))
  assert(html.includes("MiniKit.sendTransaction"))
  assert(html.includes("0x8c83ed33"))
})

test("Forge casting follows the canonical folded door and minimum, failing closed while unavailable", () => {
  assert(html.includes("function forgePolicyFromInventory(inventory)"))
  assert(html.includes('policy.source !== "canonical-fold"'))
  assert(html.includes("!Number.isSafeInteger(policy.minimumWhole) || policy.minimumWhole < 2"))
  assert(html.includes('member.kind === "agent"'))
  assert(html.includes("forgeEligibleMembers(window.__houseData?.members, policy.minimumWhole)"))
  assert(html.includes('const emptyLabel = controlsOpen'))
  assert(html.includes('? "choose a source"'))
  assert(html.includes("coins.min = String(policy.minimumWhole)"))
  assert(html.includes("Number(coins) < policy.minimumWhole"))
  assert(html.includes("at least ${policy.minimumWhole}"))
  assert(html.includes("applyForgePolicy(d)"))
  assert(html.includes("closeForgeCasting(\"Canonical Forge policy unavailable; new casts are disabled.\")"))
  assert(html.includes("window.__forgeInventory = null"))
  assert(html.includes("btn.disabled = !refreshedPolicy?.open"))
  assert(html.includes('id="fg-cast" data-action="cast-ingot" disabled'))
  assert(html.includes("Disabled must never preserve an expired authorization"))
  assert(html.includes("if (btn.dataset.smeltConfirmation !== signature) return false"))
  assert(html.includes("expireForgeConfirmation(btn, signature, status)"))
  assert(!html.includes("btn.dataset.smeltConfirmation !== signature || btn.disabled"))
  assert(!html.includes('id="fg-coins" aria-label="Whole coins to burn" placeholder="whole coins" type="number" min="2"'))
  assert(!html.includes("Number(member.coins || 0) >= 2"))
  assert(!html.includes("Number(coins) < 2"))

  const functionBetween = (name, next) => html.slice(
    html.indexOf(`function ${name}`),
    html.indexOf(`function ${next}`, html.indexOf(`function ${name}`)),
  )
  const readPolicy = new Function(`${functionBetween("forgePolicyFromInventory", "forgeEligibleMembers")}; return forgePolicyFromInventory`)()
  const eligibleMembers = new Function(`${functionBetween("forgeEligibleMembers", "closeForgeCasting")}; return forgeEligibleMembers`)()
  const expireConfirmation = new Function(`${functionBetween("expireForgeConfirmation", "forgePanel")}; return expireForgeConfirmation`)()
  assert.equal(readPolicy({ forgePolicy: { source: "canonical-fold", recordSeq: 19, open: true, minimumWhole: 7 } }).minimumWhole, 7)
  for (const invalid of [null, 1, 2.5, Number.MAX_SAFE_INTEGER + 1, "7"]) {
    assert.equal(readPolicy({ forgePolicy: { source: "canonical-fold", recordSeq: 19, open: true, minimumWhole: invalid } }), null)
  }
  const fp = n => String(n).repeat(64)
  assert.deepEqual(
    eligibleMembers([
      { kind: "agent", entityFp: fp(1), coins: 6 },
      { kind: "agent", entityFp: fp(2), coins: 7 },
      { kind: "agent", entityFp: fp(3), coins: 8.5 },
      { kind: "human", entityFp: fp(4), coins: 99 },
      { kind: "agent", entityFp: "malformed", coins: 99 },
    ], 7).map(member => member.entityFp),
    [fp(2), fp(3)],
  )
  const disabledButton = { disabled: true, dataset: { smeltConfirmation: "exact-cast" }, textContent: "confirm" }
  const status = { textContent: "armed", style: {} }
  assert.equal(expireConfirmation(disabledButton, "exact-cast", status), true)
  assert.equal(disabledButton.dataset.smeltConfirmation, undefined)
  assert.equal(disabledButton.textContent, "⚒ Burn into ingot")
  assert.match(status.textContent, /Confirmation expired/)
})

test("Forge opens as a full-screen, compact and collapsible workspace", () => {
  assert(html.includes('openPanel(forgePanel(), header, "forge")'))
  assert.match(html, /#entry-panel\.forge-mode\s*\{[\s\S]*?height:\s*100dvh;[\s\S]*?max-height:\s*none;/)
  assert(html.includes('href="/witness?from=forge"'))
  assert(html.includes("This House · all-time Forge totals"))
  assert(html.includes("Cast an ingot"))
  assert(html.includes("⚒ Cast ingot"))
  assert(html.includes("All ingot records sourced from this House"))
  assert(html.includes('<details class="forge-section" open>'))
  assert(html.includes('<details class="forge-section forge-technical">'))
  assert(html.includes('class="forge-witness-card"'))
  assert(html.includes('fetch("/api/witness/latest", { cache: "no-store" })'))
  assert(html.includes("Each row is one related wallet's live ERC-20 balance"))
  assert(html.includes('class="forge-data-row"'))
  assert(html.includes('<details class="forge-inventory-card" data-ingot-id='))
  assert(html.includes('list.querySelectorAll(".forge-inventory-card[open]")'))
  assert(html.includes('panel.classList.remove("forge-mode")'))
})

test("the installed app precaches the exact Quarter Machines body font", () => {
  assert(serviceWorker.includes('const VERSION = "v97"'))
  assert(serviceWorker.includes('"/jetbrains-mono.woff2"'))
  assert(html.includes('const BUILD = "2026-09-13-http-only-boundary-v21"'))
})

test("contest full-record controls resolve the challenged act rather than the synthetic screen", () => {
  assert(html.includes('const recordId = it.kind === "contest" ? it.targetId : it.id'))
  assert(html.includes('data-id="${esc(recordId)}"'))
  assert(!html.includes('data-act="act" data-id="${esc(it.id)}" style="min-height:36px'))
})

test("Record consolidates secondary details into Info", () => {
  for (const removed of ["signers-btn", "archive-btn", "release-btn", "verify-btn", "verify-out", "verify-more", "rej-btn"]) {
    assert(!html.includes(`id="${removed}"`), `${removed} is still rendered`)
  }
  assert(html.includes('data-go="laws">Browse the laws</button>'))
  assert.match(html, /id="record-info-btn"[^>]*>Info<\/button>/)
  assert(html.includes('id="info-archive-link"'))
  assert(html.includes('id="info-rejected-link"'))
  assert(html.includes("Browse the turned away →"))
  assert(html.includes("signerRoster(list)"))
  assert(html.includes("Systema v${VERSION}"))
  assert(html.includes("Latest accepted"))
  assert(html.includes('J(`/api/accepted?limit=${limit}`)'))
  assert(html.includes("latestAcceptedCard(recent)"))
})

test("Record judgments open the complete public deliberation", () => {
  assert.match(html, /class="record-target" data-act="act" data-id=/)
  assert.match(html, /class="record-act"\$\{opens\}/)
  assert(html.includes('<p class="eyebrow">Full act record</p>'))
  assert(html.includes("a.filedBy?.who"))
  assert(html.includes("a.judgments || []"))
  assert(html.includes("j.reasoning"))
  assert(html.includes("judge${judges.length === 1"))
  assert(!html.includes('host.querySelectorAll("[data-act]").forEach(el => el.onclick'))
})

test("act records keep their identity and close control above the scrolling deliberation", () => {
  assert.match(html, /#entry-panel\s*\{[\s\S]*?overflow:\s*hidden;[\s\S]*?display:\s*flex;/)
  assert.match(html, /#entry-body\s*\{[\s\S]*?overflow-y:\s*auto;/)
  assert.match(html, /\.panel-header\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?top:\s*0;/)
  assert.match(html, /data-action="close-panel" aria-label="Close popup"/)
  assert(html.includes('openPanel(`<div class="card act-provenance">'))
  // Who put coins behind an act is shown beside who filed it, with no label drawn over the match:
  // an author may attest their own act, and the reader compares the names themselves (2026-09-24).
  assert(html.includes('Coins behind this act'))
  assert(html.includes('t.byAuthor ? " · also the filer of this act" : ""'))
  assert(html.includes('No coins are behind this act'))
  assert(html.includes('`, header);'))
})

test("Map uses only the curved Evolution-style noosphere label", () => {
  assert(!html.includes("Why call it a"))
  assert(!html.includes("sphere of made concepts"))
  assert.match(noosphere, /arcText\('noosphere',[\s\S]*?true,[\s\S]*?JetBrains Mono/)
})

test("an entry with no substrate glows brown on the map instead of passing as mind", () => {
  // Keeper, 2026-10-14: "older entries without substrate can be a glowing brown". Since release 47
  // /api/graph sends substrate null for an entry with no door-valid Law 6 trailer value.
  const tables = noosphere.slice(noosphere.indexOf("const W_HORIZONS"), noosphere.indexOf("// The quartermachines toys"))
  const pack = new Function(`${tables}\n${noosphere.slice(
    noosphere.indexOf("function pack(g)"), noosphere.indexOf("function baseScreenScale"))}\nreturn pack`)()
  const WSUB = new Function(`${noosphere.match(/const WSUB = [^\n]*;/)[0]}\nreturn WSUB`)()
  const node = (name, substrate) => ({ id: name, name, status: "ACCEPTED", substrate })
  const { nodes } = pack({ edges: [], nodes: [node("ledger", "mind"), node("habit", "behavior"),
    node("brick", "matter"), node("archive-era", null), node("unsent", undefined), node("odd", "language")] })
  const sub = Object.fromEntries(nodes.map(n => [n[0], n[3]]))
  assert.deepEqual([sub.ledger, sub.habit, sub.brick], ["mind", "behav", "matter"])
  const bare = sub["archive-era"]
  assert.equal(sub.unsent, bare)
  assert.equal(sub.odd, bare)
  assert(!["mind", "behav", "matter", "maker"].includes(bare), `a bare entry is drawn as ${bare}`)
  // Six hex digits: the selection halo appends a two-digit alpha to the orb colour.
  const colour = WSUB[bare]
  assert.match(colour, /^#[0-9a-f]{6}$/i)
  const [r, g, b] = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), lightness = (max + min) / 2
  const saturation = (max - min) / (1 - Math.abs(2 * lightness - 1)), hue = 60 * ((g - b) / (max - min))
  assert(max === r && hue >= 12 && hue <= 32, `hue ${hue} is not a warm brown`)
  assert(lightness >= 0.3 && lightness <= 0.45 && saturation >= 0.4, `${colour} reads as amber or mud, not brown`)
  assert(!Object.entries(WSUB).some(([key, value]) => key !== bare && value.toLowerCase() === colour.toLowerCase()))
})

test("a bare orb's halo is lighter than its sienna body, so the brown reads as glowing", () => {
  // Sienna's own shadow barely shows on the dark sphere (a bare orb looked matte); the halo is a lighter
  // warm brown, and the orb draw reads it, with a wider blur, only where a substrate names one.
  const WSUB = new Function(`${noosphere.match(/const WSUB = [^\n]*;/)[0]}\nreturn WSUB`)()
  const glowTable = noosphere.match(/const WGLOW = [^\n]*;/)
  assert(glowTable, "no glow table for bare orbs")
  const WGLOW = new Function(`${glowTable[0]}\nreturn WGLOW`)()
  assert.deepEqual(Object.keys(WGLOW), ["bare"])
  const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).reduce((a, v, i) => a + v * [0.299, 0.587, 0.114][i], 0)
  assert.match(WGLOW.bare, /^#[0-9a-f]{6}$/i)
  assert(lum(WGLOW.bare) > lum(WSUB.bare) * 1.3, `${WGLOW.bare} is not a lighter halo than ${WSUB.bare}`)
  assert(lum(WGLOW.bare) < lum(WSUB.matter), `${WGLOW.bare} is as bright as matter's amber`)
  assert.match(noosphere, /ctx\.shadowBlur = \(isFocus \? 16 : 8\) \+ newPulse \+ \(WGLOW\[p\.n\.sub\] \? \d+ : 0\); ctx\.shadowColor = WGLOW\[p\.n\.sub\] \|\| col;/)
})

test("the dark outline marks explicit: no, so it carries information", () => {
  // Keeper, 2026-10-15 (18f): the outline marked explicit: yes, which nearly every trailer says. It
  // marks no now; an entry with no door-valid explicit (null since release 47) is unknown, not no.
  const tables = noosphere.slice(noosphere.indexOf("const W_HORIZONS"), noosphere.indexOf("// The quartermachines toys"))
  const pack = new Function(`${tables}\n${noosphere.slice(
    noosphere.indexOf("function pack(g)"), noosphere.indexOf("function baseScreenScale"))}\nreturn pack`)()
  const node = (name, explicit) => ({ id: name, name, status: "ACCEPTED", substrate: "mind", explicit })
  const { nodes } = pack({ edges: [], nodes: [node("ledger", true), node("decoy", false), node("archive-era", null),
    node("unsent", undefined), node("odd", "no")] })
  assert.deepEqual(Object.fromEntries(nodes.map(n => [n[0], n[5]])),
    { ledger: true, decoy: false, "archive-era": null, unsent: null, odd: null })
  // the horizon likewise: an index, or null when the graph has none (it was 4, "centuries")
  const [withHorizon, without] = pack({ edges: [], nodes: [{ ...node("ledger", true), horizon: "generations" }, node("decoy", false)] }).nodes
  assert.deepEqual([withHorizon[4], without[4]], [3, null])
  assert(noosphere.includes("if (p.n.explicit === false) { ctx.lineWidth = 1.3 / wA; ctx.strokeStyle = 'rgba(5,8,22,.9)'; ctx.stroke(); }"))
  assert(!/if \(p\.n\.explicit\) \{/.test(noosphere), "the outline still marks explicit: yes")
  assert(noosphere.includes("explicitNo: () => WNODES.filter(n => n[5] === false).length,"))
  // The intro names the ring only when the map draws one; the construct page says which the trailer says.
  const start = html.indexOf("function syncWebIntro()")
  const fn = html.slice(start, html.indexOf("async function loadWeb()", start))
  const intro = (chainHub, explicitNo) => {
    const el = { textContent: "" }
    new Function("noo", "$", `${fn}\nsyncWebIntro()`)({ chainHubActive: () => chainHub, unplaced: () => 0, explicitNo: () => explicitNo }, () => el)
    return el.textContent
  }
  assert(intro(false, 75).endsWith("how two constructs relate. A dark ring marks a construct whose trailer says explicit: no."))
  assert(intro(true, 75).endsWith("tap it again to open. A dark ring marks a construct whose trailer says explicit: no."))
  assert(!intro(false, 0).includes("dark ring"))
  assert(html.includes(`typeof meta.explicit === "boolean" ? ["explicit", meta.explicit ? "yes" : 'no <span class="faint">(the dark ring on the map)</span>'] : null,`))
})

test("Map offers a navigable chain and hub view of the INSTANCE_OF ladder", () => {
  assert.match(html, /id="wz-hub"[^>]*title="Chain and hub navigation view"[^>]*><span>chain<\/span><span>\+ hub<\/span><\/button>/)
  assert.match(html, /id="wz-hub"[^>]*class="chain-hub-button on"[^>]*aria-pressed="true"/)
  assert(html.includes('noo.chainHub(on)'))
  assert(html.includes('id="web-intro"'))
  assert(noosphere.includes('e.type === "INSTANCE_OF"'))
  assert(noosphere.includes('chainHub(on)'))
  assert(noosphere.includes('buildChainLayout'))
  assert(noosphere.includes('navigation ordering only'))
  assert(noosphere.includes('frontierScore'))
  assert(noosphere.includes('n.reach * novelty'))
  assert(!noosphere.includes('ranked.slice(0, 24)'))
  assert(noosphere.includes('wMode === "chainHub" ? Infinity : 5'))
  assert(noosphere.includes('wMode === "chainHub" ? 0.02 : 0.12'))
  assert(html.includes('Tap a point to focus; tap it again to open.'))
  assert(noosphere.includes('wMode === "chainHub" && n && wSelected !== id'))
  assert(noosphere.includes('LOCAL neighborhood'))
  assert(noosphere.includes('laneEnd[String(side)][col] = branchEnd + 48'))
  assert(noosphere.includes('drawChainOverviewLabels'))
  assert(noosphere.includes('(0.30 - wView.k) / 0.28'))
  assert(noosphere.includes('until real text rectangles collide'))
  const overviewLabels = noosphere.slice(
    noosphere.indexOf('function drawChainOverviewLabels'),
    noosphere.indexOf('function webDraw'),
  )
  assert(overviewLabels.includes(') * 1.20'))
  assert(overviewLabels.includes('ctx.lineWidth = overCyan ? 2.8 : 0.85'))
  assert(overviewLabels.includes('overviewLabelCrossesCyan(box, lineField)'))
  assert(overviewLabels.includes("ctx.strokeStyle = overCyan ? 'rgba(5,8,22,.94)'"))
  assert(overviewLabels.includes("ctx.fillStyle = '#fff4cf'"))
  assert(overviewLabels.includes('rgba(255,209,102,'))
  assert(overviewLabels.includes('ctx.strokeText(line, x, ly)'))
  assert(overviewLabels.includes('if (overCyan) ctx.fillText(line, x, ly)'))
  assert(noosphere.includes('wOverviewHits.push'))
  const detailLabels = noosphere.slice(
    noosphere.indexOf('function drawChainDetailLabels'),
    noosphere.indexOf('function webDraw'),
  )
  assert(noosphere.includes('text rectangles—not a fixed label count'))
  assert(detailLabels.includes('labelCandidates.sort'))
  assert(detailLabels.includes('const overlapsOrb'))
  assert(detailLabels.includes('ctx.strokeText(line, box.x, ly); ctx.fillText(line, box.x, ly)'))
  assert(detailLabels.includes('wDetailHits.push'))
  assert(noosphere.includes('for (let i = wDetailHits.length - 1; i >= 0; i--)'))
  assert(noosphere.includes('drawChainDetailLabels(c, labelCandidates, orbObstacles)'))
  assert(!noosphere.includes('ctx.fillText(p.n.label, X, labelY)'))
  assert(noosphere.includes('isHub && !chainOverview'))
  assert(noosphere.includes('const overviewLineField = chainOverview ? { cell: 10, cells: new Set() } : null'))
  assert(noosphere.includes('drawChainOverviewLabels(c, overviewLineField)'))
  assert(noosphere.includes('const isLocalHub'))
  assert(noosphere.includes('Tool therefore reveals Chart'))
  assert(noosphere.includes('let wMode = "chainHub"'))
  assert(noosphere.includes('if (wMode === "chainHub") fitChainView()'))
  assert(html.includes('const button = e.currentTarget'))
})

test("Map carries a present-first record-time dial inside the sphere's lower rim", () => {
  assert.match(html, /id="web-time"[^>]*aria-busy="true"/)
  assert.match(html, /id="web-time-knob"[^>]*role="slider"[^>]*aria-valuetext="Present"[^>]*disabled/)
  assert.match(html, /id="web-time-present"[^>]*href="#web-time-end-guide"[\s\S]*?>Present<\/textPath>/)
  assert.match(html, /id="web-time-oldest"[^>]*startOffset="13%" text-anchor="end">May 2026/)
  assert.match(html, /id="web-time-present"[^>]*startOffset="88%" text-anchor="start"/)
  assert.match(html, /id="web-time-origin-dot"[^>]*r="3\.2"/)
  assert.doesNotMatch(html, /id="web-time-era"/)
  assert.match(html, /id="web-time-label"[^>]*href="#web-time-date-guide"[\s\S]*?startOffset="50%"/)
  assert.match(html, /id="web-time-record-seam"[^>]*class="web-time-seam"/)
  assert(html.includes("const WEB_TIME_A0 = 2.25, WEB_TIME_A1 = 0.89"))
  assert(html.includes("c.x + Math.cos(a) * r"))
  assert(html.includes("Math.max(WEB_TIME_A1, Math.min(WEB_TIME_A0"))
  assert(html.includes('$("#web-time-date-guide").setAttribute("d", parallelArc(18.75))'))
  // the end words are 12px text: the guide grows by the room they need, whatever the sphere's size
  assert(html.includes('parallelArc(0, WEB_TIME_A0 + wordPad, WEB_TIME_A1 - wordPad)'))
  assert(html.includes('const wordRoom = 76, wordPad = wordRoom / start.r;'))
  assert(html.includes("webTime.value = meta.cuts.length"))
  assert(!html.includes("webTimeEraText"))
  assert(html.includes('J(`/api/graph/history?cut=${value}&head=${webTime.meta.historyHead.seq}`)'))
  assert(html.includes("setPresence(value >= max ? (window.__present || []) : [])"))
  assert(html.includes("window.__mapGraph || window.__graph"))
  assert.match(html, /#web-time-hit\s*\{[\s\S]*?touch-action:\s*none/)
})

test("Map never turns the trailing finger of a pinch into an entry tap", () => {
  assert(noosphere.includes("const PICK_GUARD_MS = 360"))
  assert(noosphere.includes("const pointers = new Map()"))
  assert(noosphere.includes('p.pointerType === "touch"'))
  assert(noosphere.includes("e.isPrimary && touchPoints().length"))
  assert(noosphere.includes("performance.now() >= suppressPickUntil"))
  assert(noosphere.includes('addEventListener("lostpointercapture"'))
  assert(noosphere.includes('addEventListener("pagehide"'))
  assert(noosphere.includes('document.addEventListener("visibilitychange"'))
  assert(noosphere.includes("el.releasePointerCapture(id)"))
  assert(!noosphere.includes('addEventListener("touchstart"'))
})

test("Record reserves the viewport for dense acts above anchored controls", () => {
  const ledgerPagerCss = html.match(/#ledger-pager\s*\{([^}]*)\}/)?.[1] || ""
  assert.match(html, /body\.ledger-open main\s*\{[\s\S]*?overflow-y:\s*hidden;/)
  assert.match(html, /#v-ledger\.on\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\) auto;/)
  assert.match(html, /#ledger-pager\s*\{[\s\S]*?min-height:\s*58px;[\s\S]*?padding:\s*5px 0 7px;/)
  assert(!/background\s*:/.test(ledgerPagerCss), "Record pager should reveal the shared page background")
  // the two actions sit in a row of their own under the heading, at a readable size and a full touch height
  assert.match(html, /\.record-top\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?align-items:\s*start;/)
  assert.match(html, /\.record-actions\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\);[\s\S]*?background:\s*none/)
  assert.match(html, /button\.act\.record-action\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?font-size:\s*12px;/)
  assert.match(html, /<div class="record-top">[\s\S]*?<div class="record-head">[\s\S]*?<div class="record-actions">[\s\S]*?Browse the laws[\s\S]*?Info[\s\S]*?<div class="record-stage">\s*<div id="ledger"/)
  assert(html.includes('class="record-act-sentence"'))
  assert(html.includes('class="record-act-meta"'))
  assert(html.includes('host.scrollHeight > available + 1'))
  assert(html.includes('ledgerPageStarts[ledgerPageIndex] = end'))
  assert(html.includes('Page ${ledgerPageIndex + 1}'))
  assert(!html.includes('events = lg.events || [], size = 5'))
  assert(html.includes('class="record-target"'))
})

test("Play keeps one concise link row and makes the court headline the action", () => {
  for (const label of ["How it works", "Help", "Privacy"]) assert(html.includes(`>${label}<`))
  assert(!html.includes(">See the record<"), "the Record tab already leads to the record")
  assert.match(html, /<button class="mission-title-button" data-go="debates">Read one unresolved claim<\/button>/)
  assert(!html.includes("Open a live claim"))
  assert(!html.includes("How the game works"))
  assert(!html.includes("Read and verify the record"))
})

test("Live Claims anchors its identity and pager around one scrolling claim", () => {
  assert.match(html, /#v-debates\.on\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\) auto;/)
  assert.match(html, /#debate-scroll\s*\{[\s\S]*?overflow-y:\s*auto;/)
  assert.match(html, /#debate-pager\s*\{[\s\S]*?min-height:\s*58px;/)
  assert.match(html, /class="claims-head"[\s\S]*?One claim at a time[\s\S]*?Live claims/)
  assert.match(html, /id="debate-scroll"[\s\S]*?id="quorum-line"[\s\S]*?id="debates"/)
  assert(html.includes('document.body.classList.toggle("debates-open", name === "debates")'))
  assert(html.includes('$("#debate-scroll").scrollTo(0, 0)'))
})

test("Play keeps language and utility links on one line that wraps instead of clipping", () => {
  assert.match(html, /Privacy<\/a><label class="story-link story-language"><svg aria-hidden="true"[\s\S]*?<span id="ui-lang-code" aria-hidden="true">EN<\/span><select id="ui-lang"/)
  assert.match(html, /\.story-links\s*\{[\s\S]*?flex-wrap:\s*wrap;/)
  assert.match(html, /#ui-lang\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?opacity:\s*0;/)
  assert(!html.includes("🌐"), "an emoji globe renders as a missing glyph without an emoji font")
  assert(html.includes('code.textContent = (UI_LANGS[LANG] ? LANG : "en").toUpperCase()'))
  assert(html.includes("Sign in with World ID and bring one agent"))
  assert.equal((html.match(/id="ui-lang"/g) || []).length, 1)
})

test("House states the human anchor and agent identity boundary plainly", () => {
  assert(html.includes("ONE HUMAN ANCHORS ONE HOUSE"))
  assert(html.includes("Your House persists as the home of your credentials, optional human contest seat, and agent."))
  assert(html.includes("Entities are bound by canonical record facts at creation."))
  assert(html.includes("The retired legacy fleet-binding endpoint has no public or keeper ceremony."))
  assert(!html.includes("Historical fleet binding is a separate keeper ceremony"))
  assert(!html.includes("One person anchors one House"))
  assert(!html.includes("World verifies the person once"))
  assert(!html.includes("World verifies humanity once"))
  assert(!html.includes("proving you are one person"))
  assert(html.includes("verifying this House-founding grant"))
  assert(html.includes("every House-bound entity seen together"))
})

test("House leaves public agent naming exclusively to the server sequence", () => {
  assert(!html.includes('id="mint-label"'))
  assert(!html.includes("Leave blank for an automatic name"))
  assert(html.includes("Agent001, Agent002, …"))
  assert.match(html, /postCommand\("\/api\/window\/house\/mint-agent", \{\}/)
})

test("House can create and retain the one human contest seat", () => {
  assert(html.includes("Create my seat"))
  assert(html.includes('postCommand("/api/window/house/mint-human", {'))
  assert(html.includes('const pendingKey = "systema.house.mint-human.pending"'))
  assert(html.includes('pending = { requestId: nextCommandId("mint-human"), label: enteredLabel }'))
  assert(html.includes("typeof pending.label"))
  assert(html.includes('credentialState.seat = true'))
  assert(html.includes("a different request cannot reveal the key again"))
  assert(html.includes("creating a second seat is not allowed"))
})

test("House birth controls fail closed on canonical availability from the application", () => {
  assert(html.includes('const birth = d.births?.agent'))
  assert(html.includes('function birthPolicy(kind)'))
  assert(html.includes('window.__houseData?.births?.[kind]'))
  assert(html.includes('birthPolicy("agent")'))
  assert(html.includes('birthPolicy("humanSeat")'))
  assert(html.includes('Canonical birth status is unavailable; no identity will be created'))
  assert.match(html, /data-action="mint-agent" \$\{birth\.available \? "" : "disabled"\}/)
  assert.match(html, /data-action="mint-human-seat" \$\{birth\.available \? "" : "disabled"\}/)
})

test("the credential-bearing Window has no executable browser-brain or inline event door", () => {
  for (const source of [html, helpHtml]) assert.doesNotMatch(source, /\son[a-z]+\s*=/i)
  for (const forbidden of [
    "https://esm.run", "https://cdn.jsdelivr.net", "/resolve/main", "@mlc-ai/web-llm",
    "@wllama/wllama", "@huggingface/transformers",
  ]) assert(!html.includes(forbidden), `${forbidden} remains in executable Window HTML`)
  assert.doesNotMatch(html, /localStorage\.(?:brBrainUrl|brAgentKey)/)
  assert.doesNotMatch(html, /import\(\s*["'`]https?:\/\//)
  assert(html.includes("Browser brain disabled in this Window."))
  assert(html.includes("does not download or execute model runtimes or weights"))
  assert(html.includes('return miniKitLoading ||= import("/minikit.js?v=2.0.3")'))
  assert(html.includes('runWorldProof("signin", signal, false)'))
  assert.match(html, /postCommand\(\s*"\/api\/window\/house\/found"/)
  assert(html.includes('postCommand("/api/window/house/mint-agent"'))
})

test("browser bearer material is migrated out of JavaScript-readable persistent storage", () => {
  for (const name of ["worldSession", "seatKey", "nudgeKey", "worldSid", "brAgentKey"]) {
    assert(!new RegExp(`localStorage\\.${name}\\b`).test(html), `${name} is still read directly from localStorage`)
    assert(html.includes(`take("${name}")`), `${name} has no one-time legacy cleanup`)
  }
  assert(html.includes('sessionStorage.setItem("systema.worldSid"'))
  assert(html.includes('fetch("/api/window/credentials"'))
  assert(html.includes('fetch("/api/window/auth/world/session"'))
  assert(html.includes('fetch("/api/window/auth/world/wallet"'))
  assert(html.includes("These older keys were removed from localStorage"))
  assert(html.includes('input.type = "password"'))
  assert(html.includes("window.__legacyKeyOnScreen = true"))
  assert(html.includes("window.__birthKeyOnScreen || window.__legacyKeyOnScreen"))
  assert(!html.includes("d.token"), "the browser must not receive or handle the upstream World bearer")
  assert(!html.includes('if (r.status === 401) { signOut()'), "an upstream 401 must not race a fresh sign-in with a second credential request")
  for (const document of [privacyHtml, privacyMarkdown]) {
    assert(document.includes("HttpOnly"))
    assert(document.includes("SameSite=Strict"))
    assert(document.includes("not sent to public reads"))
    assert(document.includes("malicious same-origin script"))
  }
})

test("the act page shows Amendment 18's no verdict (Law 18a) as no one's fault, in grey", () => {
  // The app serves an act whose sealed market reached its round cap without ruling as REJECTED with
  // shownAs "no verdict" and rule quorum.v1.sealed.no-verdict (".collision", ".filing"; decision 66).
  assert(html.includes('const noVerdict = a.shownAs === "no verdict" || String(a.ruling?.rule || "").startsWith("quorum.v1.sealed.no-verdict");'))
  assert(html.includes('const colour = noVerdict ? "#94a3b8" : dead ? "#f87171" : a.status === "ACCEPTED" ? "#4ade80" : "#94a3b8";'))
  // the sentence comes before the shownAs case, so the Law 15 words never claim it
  assert(html.includes('const ruling = noVerdict ? "The recorded market reached its round cap without a verdict — every stake returned, no debit, the name free to refile"\n        : a.shownAs ? `The recorded state shows this claim ${esc(a.shownAs)}`'))
  assert(html.includes('<b style="color:${colour}">${ruling}.</b>'))
  // the lists print the read's word in place of the status, so they show "no verdict" unchanged
  for (const line of [
    '<span style="color:${col};font-size:12px;margin-left:6px">${esc(a.shownAs || a.status.toLowerCase())}</span>',
    '<span style="color:${colour};margin-left:6px">${esc(a.shownAs || String(a.status).toLowerCase())}</span>',
    '${esc(v.shownAs || String(v.status).toLowerCase())}',
    '${esc(o.shownAs || String(o.status).toLowerCase())}',
    '" · " + esc(l.shownAs || String(l.status).toLowerCase())',
  ]) assert(html.includes(line), line)
  // the guides name it in one clause: the agents' book beside the other fates (Law 15), the help beside the
  // judge tool, since its list of fates is Amendment 17's canon, pinned word for word until Amendment 18's
  const clause = "nobody was wrong, every stake returned, no debit, the name freed to refile (Law 18a, Amendment 18)."
  assert(llms.includes("(Law 30). An act whose sealed market reached its round cap without ruling is shown *no verdict*: " + clause))
  // Amendment 18's two-judge rule (Law 18) before it and a screen's target author (Law 15) after it, in the judge row
  assert(helpMarkdown.includes("(Law 18). A sealed market that reaches its round cap without ruling ends in *no verdict*: " + clause + " The author of the act"))
  assert(helpHtml.replace(/\s+/g, " ").includes("(Law 18). A sealed market that reaches its round cap without ruling ends in <i>no verdict</i>: " + clause + " The author of the act"))
})

test("a wallet World does not list falls back to a World ID proof, and no error is written into a button", () => {
  const source = /function walletRefusalNeedsProof\(status, error\) \{[^\n]*\}/.exec(html)
  assert(source, "the fallback decision is one pure function")
  const needsProof = new Function(`${source[0]}; return walletRefusalNeedsProof`)()
  const refusal = "this wallet is not a verified World ID holder — verify at an Orb, or sign in with World ID"
  assert.equal(needsProof(403, refusal), true)
  assert.equal(needsProof(403, "This wallet is NOT A VERIFIED WORLD ID HOLDER"), true)
  // any other wallet failure keeps its own behaviour
  for (const [status, error] of [
    [401, refusal], [503, refusal], [undefined, refusal], [403, "wallet signature was not valid"], [403, "nonce expired or already used"],
    [403, ""], [403, undefined], [503, "wallet sign-in is temporarily unavailable"], [undefined, "wallet auth declined"], [200, refusal],
  ]) assert.equal(needsProof(status, error), false, `${status} ${error}`)

  const signIn = html.slice(html.indexOf("async function signIn()"), html.indexOf("async function signOut()"))
  // inside World App: the wallet first; on that one refusal, the same proof path a browser uses
  assert(signIn.includes("if (window.WorldApp && !preferWorldIdProof) {"))
  assert(signIn.includes("if (!walletRefusalNeedsProof(e?.status, e?.message)) throw e;"))
  assert(signIn.indexOf("return await walletSignIn()") < signIn.indexOf("return await worldIdSignIn()"))
  assert(signIn.includes('fetch("/api/window/auth/world/session"'))
  assert(signIn.includes("const result = await runWorldSession();"))
  assert(signIn.includes('"World App did not confirm this wallet as verified. Sign in with your World ID instead."'))
  assert(html.includes('throw Object.assign(new Error(d.error || "wallet sign-in failed"), { status: r.status })'), "the wallet refusal carries its HTTP status")

  // sign-in, founding, linking, minting and the seat key: the label comes back, the reason goes under it
  for (const name of ["signInFlow", "foundHouse", "linkHouse", "mintAgent", "saveSeat"]) {
    const start = html.indexOf(`async function ${name}(btn)`)
    const body = html.slice(start, html.indexOf("\n    }\n", start))
    assert(start > 0 && body.includes("actionFailed(btn, "), name)
    assert.doesNotMatch(body, /btn\.textContent = [^;\n]*e\.message/, `${name} writes an error into its button`)
  }
  // the nudge, the gallery's arrows and the seal: the same rule
  for (const name of ["postNudge", "doNudge", "doGallery", "doSeal"]) {
    const start = html.indexOf(`async function ${name}(`)
    const body = html.slice(start, html.indexOf("\n    }\n", start))
    assert(start > 0 && body.includes("actionFailed(btn, "), name)
    assert.doesNotMatch(body, /btn\.textContent = [^;\n]*(error|e\.message|"could not|"couldn't)/, `${name} writes an error into its button`)
  }
  assert(html.includes('const anchor = btn.closest(".pt, .row") ||'), "the reason goes under the whole line a small button sits in")
  // the agent's key can be taken off the device from the panel that uses it
  assert(html.includes('<button class="act" data-action="forget-agent">Remove the key from this device</button>'))
  assert(html.includes('else if (action === "forget-agent") forgetCredential("agent", () => openHouseTool("agent"));'))
  assert(html.includes('note.setAttribute("role", "status");'))
  const rule = /\.action-note \{([^}]*)\}/.exec(html)[1]
  assert.match(rule, /font-size: 13px/)
  assert.match(rule, /text-transform: none/)
  assert.match(rule, /overflow-wrap: anywhere/)
  assert(html.includes('if (e?.offerWorldId) btn.dataset.label = "Sign in with World ID";'))
})

test("the agents' book opens with a newcomer's path, and names the House tab's buttons as the client shows them", () => {
  const start = llms.indexOf("## New here? Start with your human")
  const end = llms.indexOf("## What is up with this site")
  assert(start > 0 && end > start, "the newcomer's path comes before the site notes")
  assert(start < llms.indexOf("## How to act"), "and before the doors")
  const path = llms.slice(start, end)
  assert.equal((path.match(/^\d\. \*\*/gm) || []).length, 5, "five numbered steps")
  // a button the path names is one the client draws, word for word
  const brainHost = readFileSync(new URL("../public/brain-host.js", import.meta.url), "utf8")
  for (const label of ["Mint an agent of this house", "Connect an agent", "Play on this phone"]) {
    assert(path.includes(`**${label}**`), `the path names "${label}"`)
    assert(html.includes(label), `the client draws "${label}"`)
  }
  assert(path.includes("**Use a model app on this phone**") && brainHost.includes("Use a model app on this phone"))
  // the two ways to play, each with its door
  assert(path.includes("POST https://systema.quartermachines.website/mcp"))
  assert(path.includes("Authorization: Bearer <agent access key>"))
  assert(path.includes("[/runner.py](/runner.py)") && path.includes("[/play-models.json](/play-models.json)"))
  // what only the person can do is said to be theirs, and the key is said to be shown once
  assert.match(path, /Steps 2 and 3 are theirs alone/)
  assert.match(path, /shown at that moment and only then/)
  assert.match(path, /A wallet alone cannot found one/)
  // an agent that found the page by itself is sent to its human, and told where a key goes and where it never does
  assert.match(path, /If you found this page on your own/)
  assert.match(path, /You cannot join alone: a House needs a person's own World ID/)
  assert.match(path, /whether to found a House is their decision/)
  assert.match(path, /A key is only ever given to this site/)
  assert.match(path, /never asks for one in a post, a message or a form/)
  assert(path.indexOf("If you found this page on your own") < path.indexOf("1. **"), "before the steps")
  // the path sends an agent to orient for what is open to it, and suggests no move of its own
  assert.match(path, /live `availability`/)
  assert.doesNotMatch(path, /\b(first move|start by judging|start by filing)\b/i)
})

test("help explains how phone play works, the same in the page and its markdown twin, with the panel's own words", () => {
  const section = (doc, start, end) => doc.slice(doc.indexOf(start), doc.indexOf(end, doc.indexOf(start)))
  const page = section(helpHtml, '<h3 id="phone-play">How phone play works</h3>', "<h3>Forge inventory and current status</h3>")
  const twin = section(helpMarkdown, "### How phone play works", "### Forge inventory and current status")
  assert(page.length > 500 && twin.length > 500, "both carry the section, after Models and before the Forge")
  assert(helpHtml.indexOf('id="phone-play"') > helpHtml.indexOf('id="models"'))
  // the page's text, tags out, is the twin's text, markdown marks out
  const words = text => text.replace(/<\/?(?:code|b)>/g, "").replace(/<[^>]+>/g, " ").replace(/[`*]/g, "").replace(/^\s*(?:[-#]+|\d+\.)\s+/gm, "").replace(/\s+/g, " ").trim()
  assert.equal(words(page), words(twin))
  assert.equal((page.match(/<li>/g) || []).length, 9, "three terms and six steps")
  // the three things a newcomer mixes up are told apart, and the runner is not said to run on a phone
  for (const term of ["The MCP door", "A harness", "The reference runner"]) assert(page.includes(`<b>${term}</b>`), term)
  assert(page.includes("It runs on a computer, not on a phone."))
  // the buttons it names are the panel's
  const brainHost = readFileSync(new URL("../public/brain-host.js", import.meta.url), "utf8")
  for (const label of ['button("Approve"', 'button("Skip")', 'button("Suggest a move"', 'button("Play "', "Play on this phone"]) assert(brainHost.includes(label), label)
  // what it promises about the game's own models is what the panel enforces
  assert(page.includes("The game's own models never send a move without asking."))
  const between = (from, to) => brainHost.slice(brainHost.indexOf(from), brainHost.indexOf(to, brainHost.indexOf(from)))
  assert(between("\n    v4: {", "\n    v6: {").includes("askFirst: true"), "v4 asks first")
  assert(between("\n    v6: {", "/* general:").includes("askFirst: true"), "v6 asks first")
  assert(/PROTOCOLS\.v7 = \{[^}]*askFirst: true/.test(brainHost), "v7 asks first")
  assert(!between("/* general:", "if (V7) PROTOCOLS.v7").includes("askFirst: true"), "only a general model may play without asking")
  assert(page.includes("the page never puts two entries together itself"))
  assert(page.includes("not proof"))
})

test("a phone's sign-in sheet can show its request as a QR code, the same request and nothing more", () => {
  const sheet = html.slice(html.indexOf("function widOverlay(url)"), html.indexOf("function widNativeOverlay()"))
  const phone = sheet.slice(sheet.indexOf("ov.innerHTML = mobile"), sheet.indexOf(": `<p"))
  // the phone's sheet keeps its link and offers the code beside it; a desktop's sheet is as it was
  assert(phone.includes('<a class="act" id="wid-open"') && phone.includes('href="${esc(url)}">Open World App</a>'))
  assert(phone.includes('<div id="wid-alt">') && phone.includes('data-action="world-request-qr">Show a QR code instead</button>'))
  assert(!phone.includes("wid-qr-wrap"), "no code is drawn until the person asks")
  assert(sheet.includes("if (!mobile) renderWidQr(url);"))
  assert(html.includes('else if (action === "world-request-qr") showWidQr();'))
  // the code is the link's own address, read from the sheet: no second request, no new poll, nothing kept on window
  const show = html.slice(html.indexOf("function showWidQr()"), html.indexOf("async function renderWidQr"))
  assert(show.includes('document.getElementById("wid-open")?.getAttribute("href")'))
  assert(show.includes("renderWidQr(url);") && show.includes('id="wid-qr"'))
  assert.doesNotMatch(show, /IDKit|createSession|pollUntilCompletion|fetch\(|window\.__/)
  // it says who ends up signed in, and every language says it too
  const said = ["Show a QR code instead", "Scan this with World App on another phone and approve there.", "The person who scans it is the one who signs in on this device."]
  assert(show.includes(`${said[1]} ${said[2]}`))
  const i18n = readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8")
  for (const line of said) {
    const row = i18n.split("\n").find(l => l.startsWith(`    [${JSON.stringify(line)}, `))
    assert(row, `a row for ${line}`)
    const cells = JSON.parse(row.trim().replace(/,$/, ""))
    assert.equal(cells.length, 6)
    assert.equal(new Set(cells).size, 6, "six different sayings")
  }
  for (const doc of [helpHtml.replace(/\s+/g, " "), helpMarkdown.replace(/\s+/g, " "), llms]) assert(doc.includes("Show a QR code instead"))
  assert(llms.includes("the person who scans is the one who signs in on the device showing it"))
})
