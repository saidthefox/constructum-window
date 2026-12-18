import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"
import { checkHfSource, HF_HOSTS, sourceFor, withSource } from "../tools/hf-source.mjs"

const manifestText = readFileSync(new URL("../brain/models.json", import.meta.url), "utf8")
const manifest = JSON.parse(manifestText)
const ladder = manifest.models.filter(m => m.id.startsWith("systema-v7-"))
const COMMIT = "0123456789abcdef0123456789abcdef01234567"
const REPO = "saidthefox/example-q4f16_1-MLC"
const sha = bytes => createHash("sha256").update(bytes).digest("hex")

// A small model whose files exist as bytes here: two "LFS" shards and one config kept in git.
const body = { "mlc-chat-config.json": Buffer.from('{"model_type":"qwen3"}'), "params_shard_0.bin": Buffer.alloc(300, 7), "params_shard_1.bin": Buffer.alloc(200, 9) }
const small = {
  id: "example",
  weights: {
    revision: "f".repeat(40), default_source: "local",
    sources: { local: { base: "/weights/example/resolve/" + "f".repeat(40) + "/", hosts: [] } },
    files: Object.entries(body).map(([name, bytes]) => ({ name, bytes: bytes.length, sha256: sha(bytes) })),
  },
}

// Hugging Face as the tool sees it: the tree API, optionally in pages, and resolve for files kept in git.
function fakeHub({ tree, pageSize = 1000, blobs = body, seen = [] }) {
  return async url => {
    seen.push(url)
    const u = new URL(url)
    const treePath = `/api/models/${REPO}/tree/${COMMIT}`
    if (u.pathname === treePath) {
      const start = Number(u.searchParams.get("cursor") || 0)
      const page = tree.slice(start, start + pageSize)
      const more = start + pageSize < tree.length
      const headers = new Headers(more ? { link: `<https://huggingface.co${treePath}?recursive=true&cursor=${start + pageSize}>; rel="next"` } : {})
      return new Response(JSON.stringify(page), { status: 200, headers })
    }
    const prefix = `/${REPO}/resolve/${COMMIT}/`
    if (u.pathname.startsWith(prefix)) {
      const name = decodeURIComponent(u.pathname.slice(prefix.length))
      return blobs[name] ? new Response(blobs[name]) : new Response("no", { status: 404 })
    }
    return new Response("no", { status: 404 })
  }
}
const lfsEntry = (name, bytes, oid = sha(bytes)) => ({ type: "file", path: name, size: bytes.length, oid: "a".repeat(40), lfs: { oid, size: bytes.length, pointerSize: 134 } })
const gitEntry = (name, bytes) => ({ type: "file", path: name, size: bytes.length, oid: "b".repeat(40) })
const goodTree = () => [
  gitEntry("mlc-chat-config.json", body["mlc-chat-config.json"]),
  lfsEntry("params_shard_0.bin", body["params_shard_0.bin"]),
  lfsEntry("params_shard_1.bin", body["params_shard_1.bin"]),
  gitEntry(".gitattributes", Buffer.from("*.bin filter=lfs")),
  gitEntry("README.md", Buffer.from("# card")),
  { type: "directory", path: "docs", oid: "c".repeat(40), size: 0 },
]

test("a source is pinned to a full commit of one repository, with the hosts the earlier models carry", () => {
  assert.deepEqual(sourceFor(REPO, COMMIT), { base: `https://huggingface.co/${REPO}/resolve/${COMMIT}/`, hosts: HF_HOSTS })
  for (const m of manifest.models.filter(m => m.weights.sources.huggingface)) assert.deepEqual(m.weights.sources.huggingface.hosts, HF_HOSTS, m.id)
  for (const moving of ["main", "v7", COMMIT.slice(0, 12), COMMIT.toUpperCase()]) assert.throws(() => sourceFor(REPO, moving), /not a full 40-hex commit/)
  for (const repo of ["example", "a/b/c", "../x/y", "https://huggingface.co/a/b", "a/.."]) assert.throws(() => sourceFor(repo, COMMIT), /not an owner\/repository/)
})

test("every listed file is checked: LFS by its object id, a file kept in git by downloading it; nothing else is fetched", async () => {
  const seen = []
  const result = await checkHfSource(small, REPO, COMMIT, fakeHub({ tree: goodTree(), seen }))
  assert.deepEqual(result.source, sourceFor(REPO, COMMIT))
  assert.equal(result.checked, 3)
  assert.equal(result.downloaded, body["mlc-chat-config.json"].length)
  assert.deepEqual(result.extra, [".gitattributes", "README.md"])
  assert.deepEqual(seen, [
    `https://huggingface.co/api/models/${REPO}/tree/${COMMIT}?recursive=true`,
    `https://huggingface.co/${REPO}/resolve/${COMMIT}/mlc-chat-config.json`,
  ], "the shards are never downloaded")
})

test("the tree is read across pages, and only Hugging Face's own API is followed", async () => {
  const seen = []
  await checkHfSource(small, REPO, COMMIT, fakeHub({ tree: goodTree(), pageSize: 2, seen }))
  assert.equal(seen.filter(url => url.includes("/api/")).length, 3)
  const elsewhere = async () => new Response("[]", { headers: { link: '<https://evil.example/api/x>; rel="next"' } })
  await assert.rejects(checkHfSource(small, REPO, COMMIT, elsewhere), /outside https:\/\/huggingface\.co\/api\//)
})

test("any difference refuses the source and names every file that differs", async () => {
  const tree = goodTree()
  tree[1] = lfsEntry("params_shard_0.bin", body["params_shard_0.bin"], "e".repeat(64))     // wrong digest
  tree.splice(2, 1)                                                                          // shard 1 missing
  const blobs = { ...body, "mlc-chat-config.json": Buffer.from('{"model_type":"qwen2"}') }   // same length, other bytes
  await assert.rejects(checkHfSource(small, REPO, COMMIT, fakeHub({ tree, blobs })), error => {
    assert.match(error.message, /example does not match saidthefox\/example-q4f16_1-MLC at 0123456789abcdef/)
    assert.match(error.message, /params_shard_0\.bin: SHA-256 e{64}, the manifest says/)
    assert.match(error.message, /params_shard_1\.bin: not in the repository/)
    assert.match(error.message, /mlc-chat-config\.json: downloaded 22 bytes with SHA-256/)
    return true
  })
  const short = goodTree()
  short[2] = { ...short[2], size: 199, lfs: { ...short[2].lfs, size: 199 } }
  await assert.rejects(checkHfSource(small, REPO, COMMIT, fakeHub({ tree: short })), /params_shard_1\.bin: 199 bytes, the manifest says 200/)
  await assert.rejects(checkHfSource(small, REPO, COMMIT, async () => new Response("no", { status: 404 })), /answered 404: no such repository or commit/)
})

test("a ladder model's real manifest entry checks against a tree that holds its files", async () => {
  for (const model of ladder) {
    const tree = model.weights.files.map(f => ({ type: "file", path: f.name, size: f.bytes, oid: "a".repeat(40), lfs: { oid: f.sha256, size: f.bytes, pointerSize: 134 } }))
    const repo = `saidthefox/${model.weights.local_dir_name}`
    const fetchImpl = async url => (url === `https://huggingface.co/api/models/${repo}/tree/${COMMIT}?recursive=true` ? new Response(JSON.stringify(tree)) : new Response("no", { status: 404 }))
    const result = await checkHfSource(model, repo, COMMIT, fetchImpl)
    assert.equal(result.checked, model.weights.files.length, model.id)
    assert.equal(result.downloaded, 0)
  }
})

test("--write changes that one model's sources and nothing else in the file", () => {
  const target = ladder[2]
  const source = sourceFor(`saidthefox/${target.weights.local_dir_name}`, COMMIT)
  const after = withSource(manifestText, target.id, source)
  const doc = JSON.parse(after)
  const changed = doc.models.find(m => m.id === target.id)
  assert.deepEqual(changed.weights.sources, { local: target.weights.sources.local, huggingface: source })
  assert.equal(changed.weights.default_source, "local", "the brain keeps serving it from its own origin until it is switched")
  assert.equal(changed.weights.revision, target.weights.revision, "the local path, and so the hub's weight folder, is unchanged")
  changed.weights.sources = target.weights.sources
  assert.deepEqual(doc, manifest)
  assert.equal(withSource(manifestText, "systema-v6-qwen3-0.6b", manifest.models[0].weights.sources.huggingface), manifestText, "the file's own layout is kept")
  assert.throws(() => withSource(manifestText, "nope", source), /not in the manifest/)
})
