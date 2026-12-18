# Third-party notices

Systema Window embeds the following third-party files so its World personhood and wallet ceremonies,
QR rendering, and typography use reviewed local bytes. The SHA-256 values below identify the exact
files in this repository. The public browser client does not ship or fetch a model runtime or model
weights; model-assisted play remains outside this credential-bearing origin through MCP or the
reference runner. These notices cover the distributed third-party files only; they do not grant a
license for Systema Window's own source code or claim that this networked application works offline.

## World ID IDKit Core 4.2.4

- Files: `public/idkit4.js`, `public/idkit_wasm_bg.wasm`
- Exact upstream files: `dist/idkit.global.js`, `dist/idkit_wasm_bg.wasm` from the npm package
  `@worldcoin/idkit-core@4.2.4`
- npm integrity: `sha512-R7nupFbXtk1h0ErnDDlarYlGqnFBLzy96xcMWOHqzkt7Wzs788cyxHZqgJHRsSnWx6LMToxp5kO3zr5N4rBatA==`
- Published source revision: `a2326c6c3651cd838832d36042cfe388bc028754`
- Upstream: <https://github.com/worldcoin/idkit>
- License: MIT; see `third_party/licenses/idkit-core-MIT.txt`
- Copyright: Copyright (c) 2025 World Foundation
- SHA-256:
  - `b72d5162e0c6dd9bad17fef22e6dafd420a1f0088a725dc3342686249fb04916  public/idkit4.js`
  - `f810b1f91f6d4d9706e23caf1c2c130c5bfe9f19214fbe40a407b3e033d1cfd5  public/idkit_wasm_bg.wasm`

The npm package does not include a standalone license file, but its package metadata declares MIT
and the linked upstream repository supplies the included notice and license text.

## World MiniKit 2.0.3

- File: `public/minikit.js`
- Source: the ESM export and relative chunks reachable from `build/index.js` in the npm package
  `@worldcoin/minikit-js@2.0.3`
- npm integrity: `sha512-41rhB59/MOWpAihcCidMijYmzlht5BDPTBQwRRDMhX65rC4Ac2+qEkajDgCR1xW/YWZm122Z8muJzr1pODDq1A==`
- Reproducible build: `npm ci && npm run vendor:minikit` uses the lockfile, esbuild 0.28.2, and
  viem 2.56.5 as the package's compatible build-time peer resolver. The build's metafile assertion
  refuses output bytes from viem, abitype, or any package other than MiniKit itself.
- Upstream: <https://github.com/worldcoin/minikit-js>
- License: npm package metadata declares MIT; see `third_party/licenses/minikit-js-MIT.txt`
- SHA-256:
  - `38f43c07fdc2d0fee7809f6ed5c5849978a005283a24e70665db969f66d17274  public/minikit.js`

The 2.0.3 npm archive and its linked upstream repository do not include a standalone license file
or copyright-holder line. The bundled notice therefore records that omission and preserves the
declared standard MIT grant without inventing an upstream copyright notice.

## qrcode-generator 2.0.2 reference distribution

- File: `public/qrcode.js`
- Exact upstream file: `dist/qrcode.js` from the npm package `qrcode-generator@2.0.2`
- npm integrity: `sha512-1uRIBGF1qsh+mRXumB4KCPaOxEUbwrs/wuq6/ZcRDg1U6MbKWS42/ykO77Y3bgPjbvJUo0ukK0hTu+KCVstweg==`
- Upstream: <https://github.com/kazuhikoarase/qrcode-generator>
- License: MIT; see `third_party/licenses/qrcode-generator-MIT.txt`
- Copyright: Copyright (c) 2009 Kazuhiko Arase
- SHA-256:
  - `18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780  public/qrcode.js`

The source commit that first introduced the vendored file did not record a package version. The
bytes are identical to the 2.0.2 npm distribution, so 2.0.2 is the reproducible reference
distribution rather than a claim about the date on which the file was first copied.

## JetBrains Mono 2.211

- File: `public/jetbrains-mono.woff2`
- Upstream: <https://github.com/JetBrains/JetBrainsMono>
- Exact distribution file: the Latin subset served at
  <https://fonts.gstatic.com/s/jetbrainsmono/v24/tDbV2o-flEEny0FZhsfKu5WU4xD7OwE.woff2>
  by the Google Fonts CSS API
- License: SIL Open Font License 1.1; see `third_party/licenses/jetbrains-mono-OFL.txt`
- Copyright: Copyright 2020 The JetBrains Mono Project Authors
- Embedded font metadata version: 2.211
- SHA-256:
  - `18be452724bfdc236c074ca94a249a7f41a86752c7d04ab258ce9ed5651f6a7e  public/jetbrains-mono.woff2`

## Orbitron 2.001

- Files: `public/orbitron-black.woff2`, `public/orbitron-bold.woff2`,
  `public/orbitron.woff2`
- Upstream: <https://github.com/theleagueof/orbitron>
- License: SIL Open Font License 1.1; see `third_party/licenses/orbitron-OFL.txt`
- Copyright: Copyright 2018 The Orbitron Project Authors
- Reserved Font Name: Orbitron
- Embedded font metadata version: 2.001
- SHA-256:
  - `76c7e7481035b87be83dbfa6204d5174f5a534d51c320dc2f2626e18c560e38f  public/orbitron-black.woff2`
  - `844136921df3bea2f3aa2adb51ca61df592c93f81a308d8d40c95bf5f9e5da8d  public/orbitron-bold.woff2`
  - `f61198645192f11170168da37b253ec8c7c489cc2d208de32f996cb5619cc636  public/orbitron.woff2`

The original download URLs for the three Orbitron subset files were not preserved. Their embedded
family and version metadata, together with their use as Orbitron and the project license, identify
the upstream project and license; the subset bytes do not retain a copyright field. A future
source-reproducibility pass should preserve the precise subset recipe or original download URL if
byte-for-byte rebuilding of those three files is required.
