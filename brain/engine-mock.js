// Deterministic stand-in for a model, served only when the brain server runs with BRAIN_DEV=1.
// It answers each prompt kind with one fixed JSON object, so the message contract and the host's
// parsers can be exercised on a machine with no GPU. It reads nothing but the prompt it is given.

const reply = (protocol, prompt) => {
  if (/Judge this pending/.test(prompt)) {
    return '{"move":"judge","targetId":"mock-target","vote":"ADVANCE","stake":1,"reasoning":"Mock engine: the act reads as a made thing with a stated test."}'
  }
  if (/Draw one defensible relation/.test(prompt)) {
    const from = (prompt.match(/^from: (.+)$/m) || [])[1] || "a"
    const to = (prompt.match(/^to: (.+)$/m) || [])[1] || "b"
    return JSON.stringify({ move: "edge", from, to, edgeType: "DEPENDS_ON", note: "Mock engine: remove the target and the source stops operating." })
  }
  // v6: the training set's reply, whose `definition` is the whole body (carving, examples
  // clause, trailer). general: the structured reply its system message asks for.
  if (protocol === "v6") {
    return JSON.stringify({
      move: "entry", name: "mock-sextant", referent: "THING",
      scope: "People made it to fix a ship's latitude from the angle of a star above the horizon.",
      definition: "A hand-held instrument with a graduated sixty-degree arc, an index mirror and a horizon mirror, that measures the angle between two visible objects; it persists through instrument makers, navigation schools and printed almanacs. e.g.: Hadley's octant of 1731; the Plath Navistar Classic | not: a magnetic compass [formal: sextans nauticus | substrate: matter | horizon: centuries | explicit: yes]",
    })
  }
  if (protocol === "general") {
    return JSON.stringify({
      move: "entry", name: "mock-sextant", referent: "THING",
      scope: "People made it to fix a ship's latitude from the angle of a star above the horizon.",
      definition: "A hand-held instrument with a graduated sixty-degree arc, an index mirror and a horizon mirror, that measures the angle between two visible objects; it persists through instrument makers, navigation schools and printed almanacs.",
      examples: ["Hadley's octant of 1731", "the Plath Navistar Classic"],
      not: ["a magnetic compass"],
      formal: "sextans nauticus", substrate: "matter", horizon: "centuries", explicit: "yes",
    })
  }
  return '{"move":"entry","name":"mock-sextant","scope":"People made it to fix latitude at sea.","definition":"A hand-held instrument with a graduated arc and two mirrors that measures the angle between two visible objects."}'
}

export function createEngine(model) {
  let loaded = false
  let aborted = false
  return {
    name: "mock",
    async load(onProgress) {
      for (const [loaded_, text] of [[0, "mock: starting"], [50, "mock: half way"], [100, "mock: done"]]) {
        onProgress({ phase: "download", loaded: loaded_, total: 100, text })
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      loaded = true
    },
    async generate({ messages }) {
      if (!loaded) throw Object.assign(new Error("no model is loaded"), { code: "not-loaded" })
      aborted = false
      await new Promise(resolve => setTimeout(resolve, 20))
      if (aborted) throw Object.assign(new Error("generation was stopped"), { code: "aborted" })
      const user = [...messages].reverse().find(message => message.role === "user")
      return reply(model.protocol, user ? user.content : "")
    },
    abort() { aborted = true },
    async unload() { loaded = false },
  }
}
