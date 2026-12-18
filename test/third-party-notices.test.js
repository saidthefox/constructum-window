import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"

const root = new URL("../", import.meta.url)

const embedded = new Map([
  ["public/idkit4.js", "b72d5162e0c6dd9bad17fef22e6dafd420a1f0088a725dc3342686249fb04916"],
  ["public/idkit_wasm_bg.wasm", "f810b1f91f6d4d9706e23caf1c2c130c5bfe9f19214fbe40a407b3e033d1cfd5"],
  ["public/minikit.js", "38f43c07fdc2d0fee7809f6ed5c5849978a005283a24e70665db969f66d17274"],
  ["public/qrcode.js", "18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780"],
  ["public/jetbrains-mono.woff2", "18be452724bfdc236c074ca94a249a7f41a86752c7d04ab258ce9ed5651f6a7e"],
  ["public/orbitron-black.woff2", "76c7e7481035b87be83dbfa6204d5174f5a534d51c320dc2f2626e18c560e38f"],
  ["public/orbitron-bold.woff2", "844136921df3bea2f3aa2adb51ca61df592c93f81a308d8d40c95bf5f9e5da8d"],
  ["public/orbitron.woff2", "f61198645192f11170168da37b253ec8c7c489cc2d208de32f996cb5619cc636"],
])

test("every embedded third-party asset is fixed to its reviewed digest", () => {
  for (const [path, expected] of embedded) {
    const actual = createHash("sha256").update(readFileSync(new URL(path, root))).digest("hex")
    assert.equal(actual, expected, `${path} changed without a provenance review`)
  }
})

test("the notice inventory covers every embedded asset and its digest", () => {
  const notices = readFileSync(new URL("THIRD_PARTY_NOTICES.md", root), "utf8")
  for (const [path, digest] of embedded) {
    assert(notices.includes(path), `${path} is missing from THIRD_PARTY_NOTICES.md`)
    assert(notices.includes(digest), `${path} digest is missing from THIRD_PARTY_NOTICES.md`)
  }
  for (const upstream of [
    "@worldcoin/idkit-core@4.2.4",
    "sha512-R7nupFbXtk1h0ErnDDlarYlGqnFBLzy96xcMWOHqzkt7Wzs788cyxHZqgJHRsSnWx6LMToxp5kO3zr5N4rBatA==",
    "@worldcoin/minikit-js@2.0.3",
    "qrcode-generator@2.0.2",
    "sha512-1uRIBGF1qsh+mRXumB4KCPaOxEUbwrs/wuq6/ZcRDg1U6MbKWS42/ykO77Y3bgPjbvJUo0ukK0hTu+KCVstweg==",
    "JetBrains Mono 2.211",
    "https://fonts.gstatic.com/s/jetbrainsmono/v24/tDbV2o-flEEny0FZhsfKu5WU4xD7OwE.woff2",
    "Orbitron 2.001",
  ]) assert(notices.includes(upstream), `${upstream} provenance is missing`)
})

test("the vendored IDKit release exposes the v4-only House credential constructor", () => {
  const source = readFileSync(new URL("public/idkit4.js", root), "utf8")
  const prior = globalThis.IDKit
  try {
    // The global distribution initializes lazily: evaluating it does not fetch or instantiate
    // WASM, but does prove that the exact reviewed bundle still publishes the API the House
    // founding flow calls after upgrades.
    Function(source)()
    assert.equal(globalThis.IDKit?.version, undefined)
    assert.equal(typeof globalThis.IDKit?.proofOfHuman, "function")
    assert.deepEqual(globalThis.IDKit.proofOfHuman({ signal: "house-founding" }), {
      type: "ProofOfHuman",
      signal: "house-founding",
    })
  } finally {
    if (prior === undefined) delete globalThis.IDKit
    else globalThis.IDKit = prior
  }
})

test("the locally bundled MiniKit exposes the exact wallet commands used by Window", async () => {
  const source = readFileSync(new URL("public/minikit.js", root), "utf8")
  assert(!source.includes("cdn.jsdelivr.net"))
  assert(!/^\s*import\s/m.test(source), "reviewed MiniKit artifact unexpectedly retained a runtime import")
  const { MiniKit } = await import(new URL("public/minikit.js", root))
  assert.equal(typeof MiniKit.walletAuth, "function")
  assert.equal(typeof MiniKit.sendTransaction, "function")
})

test("the MiniKit build recipe is locked and fails on unreviewed output bytes", () => {
  const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"))
  const build = readFileSync(new URL("tools/build-minikit.mjs", root), "utf8")
  assert.equal(pkg.devDependencies["@worldcoin/minikit-js"], "2.0.3")
  assert.equal(pkg.devDependencies.esbuild, "0.28.2")
  assert.equal(pkg.devDependencies.viem, "2.56.5")
  assert.equal(pkg.scripts["vendor:minikit"], "node tools/build-minikit.mjs")
  assert(build.includes("38f43c07fdc2d0fee7809f6ed5c5849978a005283a24e70665db969f66d17274"))
  assert(build.includes('path.includes("node_modules/@worldcoin/minikit-js/")'))
})

test("redistribution license texts preserve the required notices and grants", () => {
  const licenses = [
    ["third_party/licenses/idkit-core-MIT.txt", "Copyright (c) 2025 World Foundation", "Permission is hereby granted"],
    ["third_party/licenses/minikit-js-MIT.txt", "do not provide a copyright-holder line", "Permission is hereby granted"],
    ["third_party/licenses/qrcode-generator-MIT.txt", "Copyright (c) 2009 Kazuhiko Arase", "Permission is hereby granted"],
    ["third_party/licenses/jetbrains-mono-OFL.txt", "Copyright 2020 The JetBrains Mono Project Authors", "SIL OPEN FONT LICENSE Version 1.1"],
    ["third_party/licenses/orbitron-OFL.txt", "Copyright 2018 The Orbitron Project Authors", "Reserved Font Name: \"Orbitron\""],
  ]
  for (const [path, notice, grant] of licenses) {
    const text = readFileSync(new URL(path, root), "utf8")
    assert(text.includes(notice), `${path} lost its copyright notice`)
    assert(text.includes(grant), `${path} lost its license grant`)
    assert(text.includes("THE SOFTWARE IS PROVIDED \"AS IS\"") || text.includes("THE FONT SOFTWARE IS PROVIDED \"AS IS\""))
  }
})

test("the distribution guide points at the completed notice bundle without overstating provenance", () => {
  const readme = readFileSync(new URL("README.md", root), "utf8")
  assert(readme.includes("[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)"))
  assert.match(readme, /original Orbitron\s+subset URLs or recipe were not preserved/)
  assert(readme.includes("browser-resident brain is deliberately disabled"))
  assert(readme.includes("does not contain or fetch a model runtime, model weights"))
  assert(readme.includes("separate origin that receives no World session"))
  assert(!readme.includes("does not yet carry a complete upstream-source manifest"))
})

test("the notice scope distinguishes embedded assets from external model-assisted play", () => {
  const notices = readFileSync(new URL("THIRD_PARTY_NOTICES.md", root), "utf8")
  assert.match(notices, /does not ship or fetch a model runtime or model\s+weights/)
  assert.match(notices, /model-assisted play remains outside this credential-bearing origin/)
  assert.match(notices, /do not grant a\s+license for Systema Window's own source code/)
  assert(notices.includes("three Orbitron subset files"))
  assert(notices.includes("subset bytes do not retain a copyright field"))
  assert(!notices.includes("public shell and World ID ceremony do not depend on a runtime content-delivery network"))
  assert(!notices.includes("family, version, and copyright metadata identify"))
})
