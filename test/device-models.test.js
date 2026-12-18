import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import test from "node:test"
import { filesSha256 } from "../brain/contract.js"
import {
  DEVICE_MODELS, DEVICE_REPORT_HEADER, DEVICE_REPORT_MAX, DEVICE_SESSION_HEADER,
  PAGE_FILES_HEADER, PAGE_MODEL_HEADER, PAGE_RUNTIME_HEADER, PAGE_VOTE_HEADER, deviceReport,
} from "../device-models.js"

const root = new URL("../", import.meta.url)
const manifest = JSON.parse(readFileSync(new URL("brain/models.json", root), "utf8"))
const gateway = readFileSync(new URL("server.js", root), "utf8")
const page = readFileSync(new URL("public/brain-host.js", root), "utf8")
const decode = header => JSON.parse(Buffer.from(header.slice(3), "base64url").toString("utf8"))
const V6_FILES = "7b723445cba859c81694ad6b13ae2cdae8a834cce43615b64a707d1fd4411955"
const V4_FILES = "ec164e0d602107e1958b269bcf0403dd06b1402635713fcca1e1678a9efb1cf4"
// The report as it travels, for a listed model with a vote and for a listed id whose files are
// another model's. The application's suite pins the same two strings.
const LISTED_WIRE = "v1.eyJydW50aW1lIjoiYnJvd3NlciIsImxpc3RlZCI6dHJ1ZSwibW9kZWxJZCI6InN5c3RlbWEtdjYtcXdlbjMtMC42YiIsImZhbWlseSI6InF3ZW4zIiwidmVyc2lvbiI6IjAuNkItc3lzdGVtYS12Ni1xNGYxNl8xIiwiZmlsZXNTaGEyNTYiOiI3YjcyMzQ0NWNiYTg1OWM4MTY5NGFkNmIxM2FlMmNkYWU4YTgzNGNjZTQzNjE1YjY0YTcwN2QxZmQ0NDExOTU1Iiwidm90ZUNob3NlbkJ5IjoibW9kZWwifQ"
const UNLISTED_FILES_WIRE = "v1.eyJydW50aW1lIjoiYnJvd3NlciIsImxpc3RlZCI6ZmFsc2UsIm5hbWUiOiJzeXN0ZW1hLXY2LXF3ZW4zLTAuNmIiLCJmaWxlc1NoYTI1NiI6ImVjMTY0ZTBkNjAyMTA3ZTE5NThiMjY5YmNmMDQwM2RkMDZiMTQwMjYzNTcxM2ZjY2ExZTE2NzhhOWVmYjFjZjQifQ"

// The files of a manifest entry that the model frame checks before the model may run
// (brain/engine-webllm.js): every weight file it keeps, and the model library, each by the last
// segment of its address. Written out here a second time, on purpose: test/brain-frame.test.js
// shows the engine checks exactly this set, and this test shows the list names it.
const checkedFiles = model => [
  ...model.weights.files.filter(file => file.cache).map(file => ({ name: file.name, sha256: file.sha256 })),
  { name: model.model_lib.path.split("/").pop(), sha256: model.model_lib.sha256 },
]
// `sha256sum <files> | LC_ALL=C sort -k2 | sha256sum`, with node:crypto and none of the code under test
const shellValue = files => createHash("sha256").update(
  files.map(file => `${file.sha256}  ${file.name}\n`).sort((a, b) => Buffer.compare(Buffer.from(a.slice(66)), Buffer.from(b.slice(66)))).join(""),
).digest("hex")

// The application's own bounds on a report (constructum src/lib/deviceStamp.ts): a listed model
// has a family of this shape and a short printable version.
const FAMILY = /^[a-z0-9][a-z0-9._-]{0,63}$/
const plain = value => typeof value === "string" && value.length > 0 && value.length <= 120 && value === value.trim() && /^[\x20-\x7e]+$/.test(value)

test("every model the model origin offers is named for the record, from its own manifest", () => {
  assert(manifest.models.length > 0)
  for (const model of manifest.models) {
    // "Qwen/Qwen3-0.6B", protocol "v6", quantization "q4f16_1" -> qwen3 / 0.6B-systema-v6-q4f16_1
    const base = /^[^/]+\/([A-Za-z]+[0-9]*)-([0-9.]+[A-Za-z])$/.exec(model.base_model)
    assert(base, `${model.id}: base_model ${model.base_model} is not Maker/FamilyN-size`)
    const expected = {
      family: base[1].toLowerCase(),
      version: `${base[2]}-systema-${model.protocol}-${model.quantization}`,
      filesSha256: shellValue(checkedFiles(model)),
    }
    // A model the manifest has gained: this is the entry to add to DEVICE_MODELS.
    const line = `"${model.id}": Object.freeze({ family: "${expected.family}", version: "${expected.version}", filesSha256: "${expected.filesSha256}" }),`
    assert(Object.hasOwn(DEVICE_MODELS, model.id), `device-models.js does not name ${model.id}: a move it makes would be recorded as unlisted. Add:\n  ${line}`)
    assert.deepEqual({ ...DEVICE_MODELS[model.id] }, expected, `${model.id} should read:\n  ${line}`)
  }
  // no two models share a name: the stamp tells them apart
  const names = Object.values(DEVICE_MODELS).map(model => `${model.family} ${model.version}`)
  assert.equal(new Set(names).size, names.length)
  // no two models share files either: the value tells them apart as surely as the name does
  const values = Object.values(DEVICE_MODELS).map(model => model.filesSha256)
  assert.equal(new Set(values).size, values.length)
  for (const [id, model] of Object.entries(DEVICE_MODELS)) {
    assert.match(id, FAMILY, "the application reads a listed model's id in this shape")
    assert.deepEqual(Object.keys(model), ["family", "version", "filesSha256"], id)
    assert.match(model.filesSha256, /^[0-9a-f]{64}$/, id)
    assert.match(model.family, FAMILY, id)
    assert.notEqual(model.family, "unlisted", id)
    assert(plain(model.version), id)
    assert(Object.isFrozen(model), id)
  }
  assert(Object.isFrozen(DEVICE_MODELS))
})

test("the value for a model's files is the one the model frame works out, and the one a shell works out", async () => {
  for (const model of manifest.models) {
    const files = checkedFiles(model)
    // the frame's own function (brain/contract.js) and the shell recipe agree, and the list holds that value
    assert.equal(await filesSha256(files), shellValue(files), model.id)
    assert.equal(DEVICE_MODELS[model.id].filesSha256, shellValue(files), model.id)
  }
  // pinned, so a change to how the value is worked out cannot pass as a change to the list
  assert.equal(DEVICE_MODELS["systema-v6-qwen3-0.6b"].filesSha256, V6_FILES)
  assert.equal(DEVICE_MODELS["systema-minion-0.6b-v4"].filesSha256, V4_FILES)
  // the model library counts: it is part of what runs
  const v6 = manifest.models.find(model => model.id === "systema-v6-qwen3-0.6b")
  assert.notEqual(shellValue(checkedFiles(v6).slice(0, -1)), V6_FILES)
  // a file the frame never fetches does not
  assert.equal(checkedFiles(v6).some(file => file.name === "tokenizer_config.json"), false)
})

test("the report is one bounded header the application's parser reads, built from the page's headers", () => {
  const listed = deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b", [PAGE_FILES_HEADER]: V6_FILES, [PAGE_VOTE_HEADER]: "model" })
  assert.deepEqual(listed.report, { runtime: "browser", listed: true, modelId: "systema-v6-qwen3-0.6b", family: "qwen3", version: "0.6B-systema-v6-q4f16_1", filesSha256: V6_FILES, voteChosenBy: "model" })
  assert.deepEqual(decode(listed.header), listed.report)
  // The same string is pinned in the application's suite (src/lib/deviceStamp.test.ts): the two
  // repositories agree on the wire by reading one literal.
  assert.equal(listed.header, LISTED_WIRE)

  // LISTED is the id and the bytes together: without the frame's value, or with another, the
  // model is reported under its name alone
  const named = deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b" })
  assert.deepEqual(named.report, { runtime: "browser", listed: false, name: "systema-v6-qwen3-0.6b" })
  const other = deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b", [PAGE_FILES_HEADER]: V4_FILES })
  assert.deepEqual(other.report, { runtime: "browser", listed: false, name: "systema-v6-qwen3-0.6b", filesSha256: V4_FILES })
  assert.equal(other.header, UNLISTED_FILES_WIRE)
  const unknown = deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "systema-v9-next", [PAGE_FILES_HEADER]: V6_FILES })
  assert.deepEqual(unknown.report, { runtime: "browser", listed: false, name: "systema-v9-next", filesSha256: V6_FILES })

  const app = deviceReport({ [PAGE_RUNTIME_HEADER]: "model-app", [PAGE_MODEL_HEADER]: "Qwen3-4B-Instruct.Q4_K_M.gguf" })
  assert.deepEqual(app.report, { runtime: "model-app", listed: false, name: "Qwen3-4B-Instruct.Q4_K_M.gguf" })
  assert.equal(app.header, "v1.eyJydW50aW1lIjoibW9kZWwtYXBwIiwibGlzdGVkIjpmYWxzZSwibmFtZSI6IlF3ZW4zLTRCLUluc3RydWN0LlE0X0tfTS5nZ3VmIn0")

  // the longest thing the page may say still fits the header
  const longest = deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "x".repeat(120), [PAGE_FILES_HEADER]: V6_FILES, [PAGE_VOTE_HEADER]: "person" })
  assert.deepEqual(Object.keys(longest.report), ["runtime", "listed", "name", "filesSha256", "voteChosenBy"])
  assert(longest.header.length <= DEVICE_REPORT_MAX)
  assert.match(longest.header, /^v1\.[A-Za-z0-9_-]+$/)

  // every report carries only keys the application reads
  for (const result of [listed, named, other, unknown, app, longest, deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "unknown-id" }), deviceReport({ [PAGE_RUNTIME_HEADER]: "model-app" })]) {
    for (const key of Object.keys(result.report)) assert(["runtime", "listed", "modelId", "family", "version", "name", "filesSha256", "voteChosenBy"].includes(key), key)
    if (result.report.listed) {
      assert.equal(result.report.name, undefined)
      // a listed model always names its bytes, and only the model frame's runtime can be listed
      assert.match(result.report.filesSha256, /^[0-9a-f]{64}$/)
      assert.equal(result.report.runtime, "browser")
    } else for (const key of ["modelId", "family", "version"]) assert.equal(result.report[key], undefined)
    if (result.report.runtime === "model-app") assert.equal(result.report.filesSha256, undefined)
  }

  // the frame's value is 64 lower-case hex characters, and no page names files for a model app
  for (const bad of ["", V6_FILES.toUpperCase(), V6_FILES.slice(1), V6_FILES + "0", "sha256:" + V6_FILES, " " + V6_FILES, [V6_FILES, V6_FILES]]) {
    assert.match(deviceReport({ [PAGE_RUNTIME_HEADER]: "browser", [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b", [PAGE_FILES_HEADER]: bad }).error, /model's files in a form/, JSON.stringify(bad))
  }
  assert.match(deviceReport({ [PAGE_RUNTIME_HEADER]: "model-app", [PAGE_MODEL_HEADER]: "tiny-chat", [PAGE_FILES_HEADER]: V6_FILES }).error, /files for a model app/)

  // a header sent twice reaches Node joined or as a list: neither is a plain answer
  assert.match(deviceReport({ [PAGE_RUNTIME_HEADER]: ["browser", "browser"], [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b" }).error, /place the model ran/)
  assert.match(deviceReport({ [PAGE_RUNTIME_HEADER]: "browser, browser", [PAGE_MODEL_HEADER]: "systema-v6-qwen3-0.6b" }).error, /place the model ran/)
  for (const bad of ["", " padded", "padded ", "tab\there", "line\nbreak", "x".repeat(121)]) {
    assert.match(deviceReport({ [PAGE_RUNTIME_HEADER]: "model-app", [PAGE_MODEL_HEADER]: bad }).error, /cannot pass on/, JSON.stringify(bad))
  }
})

test("the report leaves this server by one door", () => {
  // server.js writes the upstream header in exactly one place, inside the phone path, and never
  // reads it from a request.
  assert.equal(DEVICE_REPORT_HEADER, "x-systema-device-report")
  assert.equal(DEVICE_SESSION_HEADER, "x-world-session")
  assert.doesNotMatch(gateway, /x-systema-device-report/, "server.js spells the header only through device-models.js")
  assert.equal(gateway.split("DEVICE_REPORT_HEADER").length - 1, 2, "one import, one use")
  const phonePath = gateway.slice(gateway.indexOf("async function browserAgentMcp("), gateway.indexOf("async function routeBrowserCredentials("))
  assert(phonePath.includes("headers[DEVICE_REPORT_HEADER] = device.header"))
  assert(phonePath.includes('if (body.method === "tools/call")'))
  assert.doesNotMatch(gateway, /req\.headers\[DEVICE_REPORT_HEADER\]/)
  // the public MCP door's forwarding list names neither header
  const list = /const MCP_REQUEST_HEADERS = \[([^\]]+)\]/.exec(gateway)[1]
  assert.doesNotMatch(list, /device|world-session/)
})

test("the page speaks the header names this server reads", () => {
  for (const name of [PAGE_RUNTIME_HEADER, PAGE_MODEL_HEADER, PAGE_FILES_HEADER, PAGE_VOTE_HEADER]) {
    assert(page.includes(`"${name}"`), `public/brain-host.js does not send ${name}`)
    assert.match(name, /^x-window-device-/)
  }
  assert.doesNotMatch(page, /x-systema-device-report|x-world-session/, "the page never writes the upstream headers")
})
