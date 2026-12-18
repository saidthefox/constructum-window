import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = new URL("../", import.meta.url)
const output = new URL("public/minikit.js", root)
const expectedSha256 = "38f43c07fdc2d0fee7809f6ed5c5849978a005283a24e70665db969f66d17274"

const result = await build({
  stdin: {
    contents: 'export { MiniKit } from "@worldcoin/minikit-js"\n',
    resolveDir: fileURLToPath(root),
    sourcefile: "minikit-entry.js",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  metafile: true,
  write: false,
  outfile: fileURLToPath(output),
})

assert.equal(result.outputFiles.length, 1, "MiniKit build emitted an unexpected file graph")
const bytes = result.outputFiles[0].contents
const sha256 = createHash("sha256").update(bytes).digest("hex")
assert.equal(
  sha256,
  expectedSha256,
  "MiniKit bundle bytes changed; inspect upstream/build changes and deliberately review the new digest",
)

const emittedInputs = Object.values(result.metafile.outputs).flatMap(file =>
  Object.entries(file.inputs).filter(([, input]) => input.bytesInOutput > 0),
)
assert(
  emittedInputs.every(([path]) => path.includes("node_modules/@worldcoin/minikit-js/")),
  `MiniKit bundle unexpectedly embeds another package: ${emittedInputs.map(([path]) => path).join(", ")}`,
)

await writeFile(output, bytes, { mode: 0o644 })
console.log(`wrote public/minikit.js (${bytes.length} bytes, sha256 ${sha256})`)
