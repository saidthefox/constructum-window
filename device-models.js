// A move made on the person's own device, and the model that made it.
//
// The on-device panel plays under the House's own agent key, with a small model that runs on the
// person's phone. That model is not the model the agent has declared (Law 38d), so the record
// must not stamp the move with the declared one. The page says which model it ran; this module
// turns that into the one report the gateway writes itself, on its phone path
// (`POST /api/window/agent/mcp`) and nowhere else. The application admits the report only under
// the World session of the agent's own House, and stamps that one act with it.
//
// The report is this Window's word about what its page said. A page can be made to say anything,
// so the application records it as WINDOW_REPORTED: a report, never proof.
//
// DEVICE_MODELS names every model the isolated model origin offers (`brain/models.json`), by the
// id that manifest gives it, as the record should name it: the base model's family, and a version
// made of its size, the fine-tune and the quantization. The gateway image does not carry `brain/`,
// so the list is kept here by hand; `test/device-models.test.js` fails when the two disagree, and
// prints the line to add for a model the manifest has gained.
//
// `filesSha256` pins the name to bytes. The model frame checks every file a model is made of
// against its own origin's manifest before the model may run, on every load, and tells the page
// one value for the files it checked: the SHA-256 of their `sha256sum` listing, sorted by name
// (`filesListing` in brain/contract.js). The value here is the same thing worked out from
// `brain/models.json`. Anyone holding the files can check it (brain/README.md names the files):
//   sha256sum <the files the frame keeps, and the model library> | LC_ALL=C sort -k2 | sha256sum
//
// A model is reported as LISTED only when the page named an id on this list AND gave this list's
// value for its files. Anything else the page's own frame ran is reported as unlisted, under the
// name the page gave and with the value the page gave, if any. So a Window and a model origin
// that are out of step yield a vaguer stamp, never a wrong one.
export const DEVICE_MODELS = Object.freeze({
  "systema-v6-qwen3-0.6b": Object.freeze({
    family: "qwen3", version: "0.6B-systema-v6-q4f16_1",
    filesSha256: "7b723445cba859c81694ad6b13ae2cdae8a834cce43615b64a707d1fd4411955",
  }),
  "systema-minion-0.6b-v4": Object.freeze({
    family: "qwen3", version: "0.6B-systema-v4-q4f16_1",
    filesSha256: "ec164e0d602107e1958b269bcf0403dd06b1402635713fcca1e1678a9efb1cf4",
  }),
  // The phone ladder (the v7 cards): three sizes of one fine-tune, told apart by size and by bytes.
  "systema-v7-qwen3-0.6b-e": Object.freeze({
    family: "qwen3", version: "0.6B-systema-v7-q4f16_1",
    filesSha256: "63101f17c538dfb7965b1ca121dc5d272ea434bee498d5d7cfa44d94d716f49b",
  }),
  "systema-v7-qwen3-1.7b-e": Object.freeze({
    family: "qwen3", version: "1.7B-systema-v7-q4f16_1",
    filesSha256: "d400b4f673c24a69ffc3cc9e04533eaa345054162d74952e1e3860f62a14bf07",
  }),
  "systema-v7-qwen3-4b": Object.freeze({
    family: "qwen3", version: "4B-systema-v7-q4f16_1",
    filesSha256: "169632a06be3d4bf3402560b3b078fac828d9d5aff9274b916d2e19f8d83eab8",
  }),
})

// What the gateway sends upstream. No other route of this server writes or forwards the first.
export const DEVICE_REPORT_HEADER = "x-systema-device-report"
export const DEVICE_SESSION_HEADER = "x-world-session"
export const DEVICE_REPORT_PREFIX = "v1."
export const DEVICE_REPORT_MAX = 1024

// What the page sends with each tool call, same-origin. These names never leave this server.
export const PAGE_RUNTIME_HEADER = "x-window-device-runtime"   // "browser" | "model-app"
export const PAGE_MODEL_HEADER = "x-window-device-model"       // the model's id, or a model app's own name for it
export const PAGE_FILES_HEADER = "x-window-device-files"       // the model frame's value for the files it checked: 64 hex
export const PAGE_VOTE_HEADER = "x-window-device-vote"         // "person" | "model": who chose a judgment's vote

const RUNTIMES = new Set(["browser", "model-app"])
const CHOOSERS = new Set(["person", "model"])
const NAME_MAX = 120
const DIGEST = /^[0-9a-f]{64}$/
const plain = value => value.length > 0 && value.length <= NAME_MAX && value === value.trim() && /^[\x20-\x7e]+$/.test(value)

/**
 * The report for one tool call on the phone path, from the headers the page sent.
 * Returns { header, report }, or { error } when the page did not say enough to write one: the
 * caller refuses the call then. A call is never forwarded without a report, because the
 * application would stamp it with the agent's declared model.
 */
export function deviceReport(headers) {
  const read = name => {
    const value = headers[name]
    return value === undefined ? undefined : typeof value === "string" ? value : null
  }
  const runtime = read(PAGE_RUNTIME_HEADER), model = read(PAGE_MODEL_HEADER), vote = read(PAGE_VOTE_HEADER)
  const files = read(PAGE_FILES_HEADER)

  if (runtime === undefined) return { error: "this door carries moves made by a model on this device, and the page did not say which one: reload the page, then play again" }
  if (runtime === null || !RUNTIMES.has(runtime)) return { error: "the page named a place the model ran that this Window does not know: reload the page, then play again" }
  if (model !== undefined && (model === null || !plain(model))) return { error: "the page named the device's model in a form this Window cannot pass on: reload the page, then play again" }
  if (files !== undefined && (files === null || !DIGEST.test(files))) return { error: "the page named the model's files in a form this Window cannot pass on: reload the page, then play again" }
  if (vote !== undefined && (vote === null || !CHOOSERS.has(vote))) return { error: "the page did not say plainly whether the person or the model chose the vote: reload the page, then play again" }

  let report
  if (runtime === "browser") {
    // The page ran a model in its own model frame, and names it by the model origin's id.
    if (model === undefined) return { error: "the page did not name the model it ran: reload the page, then play again" }
    const known = Object.hasOwn(DEVICE_MODELS, model) ? DEVICE_MODELS[model] : null
    // Listed is the id and the bytes together. An id on the list whose files the frame did not
    // name, or named differently, is not the model this list describes as far as anyone can tell.
    report = known && files === known.filesSha256
      ? { runtime, listed: true, modelId: model, family: known.family, version: known.version, filesSha256: files }
      : { runtime, listed: false, name: model, ...(files === undefined ? {} : { filesSha256: files }) }
  } else {
    // A model app on the device answered. Its name is the app's own word, so it is never matched
    // against the list above, even when it spells one of those ids. No page checks its files.
    if (files !== undefined) return { error: "the page named files for a model app, whose files it never sees: reload the page, then play again" }
    report = { runtime, listed: false, ...(model === undefined ? {} : { name: model }) }
  }
  if (vote !== undefined) report.voteChosenBy = vote

  const header = DEVICE_REPORT_PREFIX + Buffer.from(JSON.stringify(report), "utf8").toString("base64url")
  if (header.length > DEVICE_REPORT_MAX) return { error: "the device's report is too long to pass on" }
  return { header, report }
}
