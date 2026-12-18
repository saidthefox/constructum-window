// Adds a Hugging Face source to a model of brain/models.json, pinned to one commit, after checking that commit.
//
//   node tools/hf-source.mjs <model-id> <owner/repo> <40-hex commit>            check only; writes nothing
//   node tools/hf-source.mjs <model-id> <owner/repo> <40-hex commit> --write    check, then add the source
//
// Run it after the model's files are uploaded. It reads the repository's file tree at that commit from
// Hugging Face's public API (no token) and requires every file the manifest lists to be there with the listed
// byte length and SHA-256: an LFS object's id is its SHA-256; a file stored in git itself is downloaded and
// hashed. Only when all of them match does --write add `weights.sources.huggingface` to that one model. Its
// `revision`, its local source, its files and its default source stay as they are: the brain keeps serving the
// model from its own origin until the brain is started with BRAIN_WEIGHTS_SOURCE=huggingface.
//
// The frame checks every file against the same digests on the device whatever the source, so a mismatch would
// be refused there in any case. This check is so that a wrong upload is never listed.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const HF = "https://huggingface.co"
// The hosts a browser reaches when it fetches from Hugging Face: the site, which redirects an LFS file to its
// CDN or to the Xet bridge. The same list the v6 and July models carry.
export const HF_HOSTS = Object.freeze(["https://huggingface.co", "https://*.cdn.hf.co", "https://cas-bridge.xethub.hf.co"])
const COMMIT = /^[0-9a-f]{40}$/
const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/

export function sourceFor(repo, commit) {
  if (!REPO.test(repo) || repo.includes("..")) throw new Error(`"${repo}" is not an owner/repository name`)
  if (!COMMIT.test(commit)) throw new Error(`"${commit}" is not a full 40-hex commit: a branch or tag name can move, and the source must not`)
  return { base: `${HF}/${repo}/resolve/${commit}/`, hosts: [...HF_HOSTS] }
}

async function treeAt(repo, commit, fetchImpl) {
  const files = new Map()
  let url = `${HF}/api/models/${repo}/tree/${commit}?recursive=true`
  for (let pages = 0; url; pages++) {
    if (pages > 100) throw new Error("the file tree has more than 100 pages")
    const response = await fetchImpl(url)
    if (!response.ok) throw new Error(`${url} answered ${response.status}: no such repository or commit, or it is private`)
    for (const entry of await response.json()) if (entry && entry.type === "file") files.set(entry.path, entry)
    const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") || "")
    url = next ? new URL(next[1], HF).href : null
    if (url && !url.startsWith(HF + "/api/")) throw new Error(`refusing to follow a next page outside ${HF}/api/`)
  }
  return files
}

// Resolves with { source, checked, extra } or rejects naming every file that does not match.
export async function checkHfSource(model, repo, commit, fetchImpl = fetch) {
  const source = sourceFor(repo, commit)
  const listed = model?.weights?.files
  if (!Array.isArray(listed) || !listed.length) throw new Error(`${model?.id}: the manifest lists no files`)
  const tree = await treeAt(repo, commit, fetchImpl)
  const problems = []
  let downloaded = 0
  for (const file of listed) {
    const entry = tree.get(file.name)
    if (!entry) { problems.push(`${file.name}: not in the repository at ${commit}`); continue }
    const size = entry.lfs ? entry.lfs.size : entry.size
    if (size !== file.bytes) { problems.push(`${file.name}: ${size} bytes, the manifest says ${file.bytes}`); continue }
    if (entry.lfs) {
      if (entry.lfs.oid !== file.sha256) problems.push(`${file.name}: SHA-256 ${entry.lfs.oid}, the manifest says ${file.sha256}`)
      continue
    }
    const response = await fetchImpl(source.base + encodeURIComponent(file.name))
    if (!response.ok) { problems.push(`${file.name}: download answered ${response.status}`); continue }
    const bytes = Buffer.from(await response.arrayBuffer())
    downloaded += bytes.length
    const sha = createHash("sha256").update(bytes).digest("hex")
    if (bytes.length !== file.bytes || sha !== file.sha256) problems.push(`${file.name}: downloaded ${bytes.length} bytes with SHA-256 ${sha}, the manifest says ${file.bytes} and ${file.sha256}`)
  }
  if (problems.length) throw new Error(`${model.id} does not match ${repo} at ${commit}:\n  ${problems.join("\n  ")}`)
  const names = new Set(listed.map(file => file.name))
  return { source, checked: listed.length, downloaded, extra: [...tree.keys()].filter(name => !names.has(name)).sort() }
}

// The manifest text with that one model's huggingface source set, in the file's own layout.
export function withSource(text, id, source) {
  const doc = JSON.parse(text)
  const model = doc.models.find(m => m.id === id)
  if (!model) throw new Error(`${id} is not in the manifest`)
  model.weights.sources = { ...model.weights.sources, huggingface: source }
  return JSON.stringify(doc, null, 2) + "\n"
}

async function main(argv) {
  const write = argv.includes("--write")
  const [id, repo, commit, ...rest] = argv.filter(arg => arg !== "--write")
  if (!id || !repo || !commit || rest.length) {
    console.error("usage: node tools/hf-source.mjs <model-id> <owner/repo> <40-hex commit> [--write]")
    return 2
  }
  const path = fileURLToPath(new URL("../brain/models.json", import.meta.url))
  const text = readFileSync(path, "utf8")
  const model = JSON.parse(text).models.find(m => m.id === id)
  if (!model) { console.error(`${id} is not in brain/models.json`); return 2 }
  const { source, checked, downloaded, extra } = await checkHfSource(model, repo, commit)
  console.log(`${id}: all ${checked} listed files match ${repo} at ${commit}` + (downloaded ? ` (${downloaded} bytes downloaded to hash the files kept in git)` : ""))
  if (extra.length) console.log(`  also in the repository, never fetched by the frame: ${extra.join(", ")}`)
  if (!write) { console.log("  checked only; add --write to list the source"); return 0 }
  writeFileSync(path, withSource(text, id, source))
  console.log(`  brain/models.json: ${id} now lists huggingface at ${source.base}`)
  return 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, error => { console.error(error.message); process.exitCode = 1 })
}
