import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { relative, resolve, sep } from "node:path"
import test from "node:test"
import { isPublicAssetPath, PUBLIC_ASSET_PATHS } from "../public-assets.js"

const root = resolve(new URL("../public/", import.meta.url).pathname)

function filesBelow(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) return filesBelow(path)
    assert(entry.isFile(), `public tree contains a non-regular entry: ${path}`)
    return ["/" + relative(root, path).split(sep).join("/")]
  })
}

test("the closed static roster admits every and only current public asset", () => {
  const actual = filesBelow(root).sort()
  assert.deepEqual(PUBLIC_ASSET_PATHS, actual)
  for (const path of actual) assert.equal(isPublicAssetPath(path), true, path)
})

test("secret, backup, database, archive, source-map, and unknown static material fails closed", () => {
  for (const path of [
    "/.env",
    "/.env.production",
    "/._index.html",
    "/__pycache__/runner.cpython-310.pyc",
    "/backups/index.html",
    "/keys/public.json",
    "/secrets/config.json",
    "/database.db",
    "/database.db-wal",
    "/database.sqlite",
    "/index.html.bak",
    "/index.js.map",
    "/release.tar",
    "/release.tgz",
    "/release.zip",
    "/styles/unreviewed.json",
    "/unreviewed.html",
    "/unknown.exe",
  ]) assert.equal(isPublicAssetPath(path), false, path)
})
