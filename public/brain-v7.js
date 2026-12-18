/* Systema v7 cards: the protocol of the phone ladder, in one plain script.
 *
 * The ladder is three models (Qwen3 0.6B, 1.7B and 4B) trained through the phone's own 4-bit
 * rounding. These are the training set's words (/srv/data/finetune/v7, proto.py) and the scorer's
 * reading of a reply (score_v7.py, route_b.py, selfcheck.py). A model fine-tuned on that set was
 * shown exactly these cards, so nothing is added to them here: no security paragraph, no law text,
 * no style. test/brain-v7.test.js rebuilds every card of test/fixtures/v7-cards.json from its
 * inputs and compares each byte, and reads every reply to the same values.
 *
 * The split of work the cards assume:
 *   judge  The model votes on a pending LINK. The code reads how sure the vote is off the vote's
 *          own token, sets the stake, and shows the vote only above the model's cut-off. A pending
 *          ENTRY has no card here at all: a person judges it.
 *   link   The model names kinds to look for. The code looks each name up, as a search box does.
 *          The model reads each pair found and draws a typed link or passes. It then reads its own
 *          link as a judge would, and the code keeps a link only above the model's bar.
 *   entry  The name and the examples are the player's. The model writes the rest from notes,
 *          which the code cuts from what the player pastes. The code assembles the body and
 *          checks it.
 * The code never picks which entries go together: it looks up what the model asked for.
 *
 * Pure functions only: no page, no network, no storage, no clock, no chance. Plain browser
 * script, no modules, no dependencies. Exposes window.SystemaV7.
 */
(function () {
  "use strict";

  // ----------------------------- the training set's words -----------------------------

  var SYSTEM = "You are an agent in Systema Constructum - a taxonomy of everything HUMANS HAVE MADE (never natural kinds; entries over natural referents denote the made concept, Law 2a). Reply with EXACTLY ONE JSON object on ONE line.";
  var EDGE_TYPES = ["DERIVED_FROM", "DEPENDS_ON", "SERVES", "INSTANCE_OF", "CONTAINS"];
  var TESTS = {
    DERIVED_FROM: "to existed first and fed into from",
    DEPENDS_ON: "remove to and from stops OPERATING",
    SERVES: "from is built for the sake of to",
    INSTANCE_OF: "from is a specific kind of to",
    CONTAINS: "to is a part inside from"
  };
  var TYPES_LINE = "Types: " + EDGE_TYPES.map(function (t) { return t + " = " + TESTS[t]; }).join("; ") + ".";
  var REFERENTS = ["THING", "CONCEPT", "WORD"];
  var SUBSTRATES = ["mind", "behavior", "matter"];
  var HORIZONS = ["a moment", "hours", "a life", "generations", "centuries", "as-long-as-us"];
  var LOOK_MAX = 6;
  var LOOK_DEF_CHARS = 500;
  var JUDGE_TAIL = " ADVANCE says all hold. A STRIKE's reasoning opens with each failed item in brackets, [<n> <word>].\n" +
    'Reply: {"move":"judge","vote":"ADVANCE|STRIKE","reasoning":"..."}';
  /* Each %s is one value, in order, as the training set's builder filled it. */
  var TEMPLATES = {
    JUDGE_EDGE: "Judge this pending EDGE.\n" +
      "%s -%s-> %s\nfrom: %s = %s\nto: %s = %s\n%s test: %s.\nfiler's note: %s\n" +
      "Check (Law 18b-ii): 1 type; 2 direction; 3 test; 4 object level; 5 sense." + JUDGE_TAIL,
    LINK: "Two entries on the map. Does one of the five relations hold between them, by its test? " +
      "If none clearly does, pass.\n" +
      "a: %s = %s\nb: %s = %s\n" + TYPES_LINE + "\n" +
      "The note states the test its type asks, and the result.\n" +
      'Reply: {"move":"edge","from":"<a or b>","to":"<the other>","edgeType":"...","note":"..."} ' +
      'or {"move":"pass","why":"..."}',
    PICK: "Which ONE entry in the list stands most clearly in one of the five relations to the anchor? If none does, say none.\n" +
      "anchor: %s = %s\nlist: %s\n" + TYPES_LINE + "\n" +
      'Reply: {"move":"pick","with":"<a name from the list, or none>"}',
    LOOK: "Name up to 6 other human-made kinds that this entry most likely stands in one of the five relations to: " +
      "kinds that would have an entry of their own. Their plain common names, the likeliest first. " +
      "The code only looks each name up on the map; nothing is drawn yet.\n" +
      "anchor: %s = %s\n" + TYPES_LINE + "\n" +
      'Reply: {"move":"look","names":["...","..."]}',
    ENTRY: "File one NEW entry for this name, from the notes: a human-made kind.\n" +
      "name: %s\nnotes: %s\nexamples: %s\n" +
      "The name and the examples are the player's, and the code files them as written. You write the rest. " +
      "referent: THING (a made thing), CONCEPT (the made map of something natural) or WORD (the word itself). " +
      "scope: why people made it. definition: what it is, its parameters and how it persists; no examples in it. " +
      "not: 1 or 2 near-misses, close to it but outside it. formal: a Latin name. " +
      "substrate: mind|behavior|matter. horizon: a moment|hours|a life|generations|centuries|as-long-as-us. explicit: yes|no.\n" +
      'Reply: {"move":"entry","referent":"...","scope":"...","definition":"...","not":["..."],"formal":"...",' +
      '"substrate":"...","horizon":"...","explicit":"yes"} ' +
      'or, when the notes are not about one human-made kind with this name, {"move":"pass","why":"..."}'
  };
  /* How the set's scores were taken: greedy, with these lengths. A draft the code refuses is asked
     for again, sampled (entry_retries.py): up to three more tries. */
  var DECODING = {
    judge: { temperature: 0, maxTokens: 200 },
    link: { temperature: 0, maxTokens: 240 },
    look: { temperature: 0, maxTokens: 80 },
    entry: { temperature: 0, maxTokens: 420 },
    entryAgain: { temperature: 0.7, maxTokens: 420, tries: 3 }
  };
  /* Law 18b's lists, by the word each item is named with (the canon's law18b.strike.words). */
  var CHECKS = {
    EDGE: ["type", "direction", "test", "object level", "sense"],
    ENTRY: ["made", "referent", "name", "duplicate", "carving", "trailer", "examples"]
  };
  var TRAILER_FIELDS = ["formal", "substrate", "horizon", "explicit"];

  // ----------------------------- one-line text -----------------------------

  /* Python's " ".join(str(s or "").split()). Python and JavaScript disagree on a few space
     characters (U+001C to U+001F and U+0085 are space to Python only, U+FEFF to JavaScript only),
     so this names Python's set instead of using \s. */
  var PY_SPACE = /[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;
  function clean(value) {
    if (value == null || value === false || value === 0 || value === "") return "";
    return String(value).split(PY_SPACE).filter(Boolean).join(" ");
  }
  /* Python counts and cuts a string by character; JavaScript by UTF-16 unit. */
  function chars(s) { return Array.from(String(s)); }
  function fill(template, values) {
    var parts = template.split("%s");
    if (parts.length !== values.length + 1) throw new Error("v7 card: " + values.length + " values for " + (parts.length - 1) + " places");
    var out = parts[0];
    for (var i = 0; i < values.length; i++) out += String(values[i]) + parts[i + 1];
    return out;
  }

  // ----------------------------- the cards -----------------------------

  /* The judge card for a pending link, or "" when there is no card for it: an end the map shows
     no definition for, or a type the five tests do not cover. `g` is { from, to, edgeType, note,
     fromDefinition, toDefinition }: the two names as the queue gives them and each end's
     definition as the public map shows it. */
  function judgeEdgeCard(g) {
    if (!g || EDGE_TYPES.indexOf(g.edgeType) < 0) return "";
    var pf = clean(g.fromDefinition), pt = clean(g.toDefinition);
    if (!pf || !pt) return "";
    var f = clean(g.from), t = clean(g.to);
    return fill(TEMPLATES.JUDGE_EDGE, [f, g.edgeType, t, f, pf, t, pt, g.edgeType, TESTS[g.edgeType], clean(g.note)]);
  }
  /* a, b: map entries ({ name, definition }), in the order they are to be shown. */
  function linkCard(a, b) { return fill(TEMPLATES.LINK, [a.name, clean(a.definition), b.name, clean(b.definition)]); }
  function lookCard(anchor) { return fill(TEMPLATES.LOOK, [anchor.name, chars(clean(anchor.definition)).slice(0, LOOK_DEF_CHARS).join("")]); }
  function pickCard(anchor, names) { return fill(TEMPLATES.PICK, [anchor.name, clean(anchor.definition), names.join("; ")]); }
  /* examples: the real instances the player names. The model never writes an example. */
  function entryCard(name, notes, examples) { return fill(TEMPLATES.ENTRY, [name, clean(notes), examples.map(clean).join("; ")]); }
  /* The model's own link, put to it as a pending link (selfcheck.py). `link` is a reply readLink
     took as drawn; `definitions` maps each of its two names to the map's definition. */
  function selfCheckCard(link, definitions) {
    return judgeEdgeCard({ from: link.from, to: link.to, edgeType: link.edgeType, note: link.note, fromDefinition: definitions[link.from], toDefinition: definitions[link.to] });
  }

  // ----------------------------- reading a reply -----------------------------

  function isObject(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  /* { vote, reasoning } or null. The vote is the game's word exactly, as the scorer reads it. */
  function readJudge(obj) {
    if (!isObject(obj) || obj.move !== "judge" || (obj.vote !== "ADVANCE" && obj.vote !== "STRIKE")) return null;
    return { vote: obj.vote, reasoning: clean(typeof obj.reasoning === "string" ? obj.reasoning : "") };
  }
  /* A link is drawn only when the reply says "edge", its two ends are exactly the two names shown
     (either way round), its type is one of the five and it carries a note. Anything else is a
     pass; `invalid` says the reply was neither a link nor a pass. */
  function readLink(obj, aName, bName) {
    if (isObject(obj) && obj.move === "edge" && aName !== bName &&
      ((obj.from === aName && obj.to === bName) || (obj.from === bName && obj.to === aName)) &&
      EDGE_TYPES.indexOf(obj.edgeType) >= 0 && clean(obj.note)) {
      return { kind: "edge", from: obj.from, to: obj.to, edgeType: obj.edgeType, note: clean(obj.note) };
    }
    var passed = isObject(obj) && obj.move === "pass";
    return { kind: "pass", why: passed ? clean(obj.why) : "", invalid: !passed };
  }
  /* The names a model asks to have looked up, at most six, or null for a reply that is not one. */
  function readLook(obj) {
    var names = isObject(obj) && obj.move === "look" ? obj.names : null;
    if (!Array.isArray(names) || !names.every(function (x) { return typeof x === "string"; })) return null;
    return names.map(clean).filter(Boolean).slice(0, LOOK_MAX);
  }
  /* { name } for a name that is in the list, { name: "" } for "none", null for anything else. */
  function readPick(obj, names) {
    var got = isObject(obj) && obj.move === "pick" ? obj["with"] : null;
    if (typeof got !== "string") return null;
    if (got === "none") return { name: "" };
    return names.indexOf(got) >= 0 ? { name: got } : null;
  }
  /* score_v7.as_list: "a; b" says the same as ["a", "b"]. */
  function asList(value) {
    if (typeof value === "string" && value.trim()) value = value.split(/\s*;\s*/);
    return Array.isArray(value) ? value.map(clean) : null;
  }
  /* The definition body as the code files it: the model's carving, the player's examples, the
     model's near-misses, and the Law 6 trailer from the model's four fields (proto.assemble_body). */
  function assembleBody(f) {
    var strip = function (x) { return clean(x).replace(/[;|\[\]]/g, " ").trim(); };
    var field = function (x) { return clean(x).replace(/[|\[\]]/g, " ").trim(); };
    var examples = (f.examples || []).map(strip).filter(Boolean);
    var misses = (f.not || []).map(strip).filter(Boolean);
    return clean(f.definition) + " e.g.: " + examples.join("; ") + (misses.length ? " | not: " + misses.join("; ") : "") +
      " [formal: " + field(f.formal) + " | substrate: " + field(f.substrate).toLowerCase() + " | horizon: " +
      field(f.horizon).toLowerCase() + " | explicit: " + field(f.explicit).toLowerCase() + "]";
  }
  /* An entry reply, read with the player's examples: { kind: "pass", why }, { kind: "invalid" },
     or { kind: "entry", referent, scope, definition, not, body }. Nothing is checked here; the
     door is entryDoorError. */
  function readEntry(obj, examples) {
    if (!isObject(obj)) return { kind: "invalid" };
    if (obj.move === "pass") return { kind: "pass", why: clean(obj.why) };
    if (obj.move !== "entry") return { kind: "invalid" };
    var str = function (x) { return typeof x === "string" ? x : ""; };
    var misses = asList(obj.not) || [];
    var definition = str(obj.definition);
    return {
      kind: "entry", referent: str(obj.referent).toUpperCase(), scope: str(obj.scope), definition: definition, not: misses,
      body: assembleBody({ definition: definition, examples: examples, not: misses, formal: str(obj.formal), substrate: str(obj.substrate), horizon: str(obj.horizon), explicit: str(obj.explicit) })
    };
  }

  // ----------------------------- the door -----------------------------

  var NAME_OK = /^[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*$/u;
  var PLACEHOLDER = /<[a-z][^>]{2,}>/;
  var TRAILER = /\[\s*formal\s*:([^|\]]*)\|\s*substrate\s*:([^|\]]*)\|\s*horizon\s*:([^|\]]*)\|\s*explicit\s*:([^|\]]*)\]\s*$/i;
  var DEFINITION_BODY_MAX = 8000;
  var TRAILER_FORMAL_MAX = 200;
  /* "e.g.:" where no letter or digit stands right before it. Written without a look-behind, which
     older phone browsers cannot parse: the mark is found, then the character before it is read. */
  var EXAMPLES_MARK = /e\.g\.\s*:/giu;
  var LETTER_BEFORE = /[\p{L}\p{N}]$/u;
  var NEAR_MISS = /^\s*not\s*:/i;
  var HAS_LETTER = /[\p{L}\p{N}]/u;

  /* What the name door says of a name: "" when it can be an entry's. */
  function nameError(name) {
    return typeof name === "string" && NAME_OK.test(name) && name.split("-").length <= 4 ? "" : "name";
  }
  /* The door's Law 6b check of a whole body, in the scorer's words ("" when it passes): a port of
     export_v6.examples_error, itself the game's core/definitions.ts examplesError line for line. */
  function examplesError(body) {
    var text = String(body == null ? "" : body).trim();
    var trailer = TRAILER.exec(text);
    if (!trailer) return "no Law 6 trailer";
    var head = text.slice(0, trailer.index), last = null, mark;
    EXAMPLES_MARK.lastIndex = 0;
    while ((mark = EXAMPLES_MARK.exec(head))) { if (!LETTER_BEFORE.test(head.slice(0, mark.index))) last = mark; }
    if (!last) return "no examples clause";
    var parts = head.slice(last.index + last[0].length).split("|");
    if (parts.length > 2) return 'more than one "|" in the clause';
    var trim = function (s) { return s.trim(); };
    var lists = [parts[0].split(";").map(trim)];
    if (parts.length === 2) {
      var opener = NEAR_MISS.exec(parts[1]);
      if (!opener) return 'a "|" that is not "| not:"';
      lists.push(parts[1].slice(opener[0].length).split(";").map(trim));
    }
    if (lists[0].some(function (item) { return NEAR_MISS.test(item); })) return "near-miss after ;";
    for (var a = 0; a < lists.length; a++) {
      if (lists[a].some(function (item) { return !HAS_LETTER.test(item); })) return "empty item";
    }
    if (lists[0].length < 2 || lists[0].length > 6) return lists[0].length + " examples (2 to 6)";
    if (lists.length === 2 && lists[1].length > 3) return lists[1].length + " near-misses (at most 3)";
    var seen = {};
    for (var b = 0; b < lists.length; b++) {
      for (var i = 0; i < lists[b].length; i++) {
        var item = lists[b][i];
        if (chars(item).length > 120) return "item over 120 characters";
        var key = "k" + clean(item).toLowerCase();
        if (Object.prototype.hasOwnProperty.call(seen, key)) return "item twice";
        seen[key] = true;
      }
    }
    return "";
  }
  /* The door's reading of a body's length and trailer ("" when it would take them). */
  function definitionDoorError(body) {
    if (typeof body !== "string" || !body.trim()) return "empty definition";
    if (body.length > DEFINITION_BODY_MAX) return "definition over " + DEFINITION_BODY_MAX + " characters";
    var m = TRAILER.exec(body.trim());
    if (!m) return "no Law 6 trailer";
    var formal = m[1].trim();
    if (!formal) return "empty formal name";
    if (SUBSTRATES.indexOf(m[2].trim().toLowerCase()) < 0) return "substrate";
    if (HORIZONS.indexOf(m[3].trim().toLowerCase()) < 0) return "horizon";
    if (!/^(?:yes|no)$/i.test(m[4].trim())) return "explicit";
    if (formal.length > TRAILER_FORMAL_MAX) return "formal name over " + TRAILER_FORMAL_MAX + " characters";
    return "";
  }
  /* The whole check on a draft before a person sees it (score_v7 with export_v6.entry_door_error),
     "" when the draft passes. `draft` is what readEntry returned. One thing is asked here that the
     scorer did not ask: a carving. A reply with an empty definition passes the scorer's door,
     because the clause and the trailer the code adds are in order; it is refused here. */
  function entryDoorError(name, draft) {
    if (nameError(name)) return "name";
    if (REFERENTS.indexOf(draft.referent) < 0) return "referent";
    if (!String(draft.scope || "").trim()) return "scope";
    if (PLACEHOLDER.test(name) || PLACEHOLDER.test(draft.scope) || PLACEHOLDER.test(draft.body)) return "placeholder";
    var why = definitionDoorError(draft.body) || examplesError(draft.body);
    if (why) return why;
    if (draft.definition.indexOf("e.g.:") >= 0 || draft.definition.indexOf("[formal") >= 0) return "clause inside the definition";
    if (!clean(draft.definition)) return "no definition";
    return "";
  }

  // ----------------------------- own words, and the right notes -----------------------------

  function wordsOf(s) { return String(s == null ? "" : s).toLowerCase().match(/[a-z0-9]+/g) || []; }
  /* The longest run of consecutive words a model-written text shares with the notes, word for
     word (score_v7.copied_run). The notes are someone else's writing: a definition restates. */
  function copiedRun(written, notes) {
    var index = {}, noteWords = wordsOf(notes), best = 0, prev = {};
    for (var j = 0; j < noteWords.length; j++) {
      var w = "w" + noteWords[j];
      if (!Object.prototype.hasOwnProperty.call(index, w)) index[w] = [];
      index[w].push(j);
    }
    wordsOf(written).forEach(function (word) {
      var at = index["w" + word] || [], cur = {};
      for (var i = 0; i < at.length; i++) {
        var run = (prev[at[i] - 1] || 0) + 1;
        cur[at[i]] = run;
        if (run > best) best = run;
      }
      prev = cur;
    });
    return best;
  }
  /* A name's words as the search box reads them (proto.Map._tokens): the parts of four letters or
     more when it has any, a plural's final s dropped. */
  function tokens(name) {
    var parts = String(name).toLowerCase().split("-").filter(Boolean);
    var long = parts.filter(function (t) { return chars(t).length >= 4; });
    if (!long.length) long = parts;
    var out = [];
    long.forEach(function (t) {
      var word = t.slice(-1) === "s" && chars(t).length > 4 ? t.slice(0, -1) : t;
      if (out.indexOf(word) < 0) out.push(word);
    });
    return out;
  }
  /* Are these notes about this name at all: does one of the name's words appear in them. The
     smallest model files a fluent entry about whatever the notes describe, under the name it was
     given, so the code asks this before it asks the model. On the set's entry cards it flags all
     53 whose notes are about something else and none of the 518 good ones. Whether the name is a
     kind at all stays with the player and the court. */
  function nameInNotes(name, notes) {
    var low = String(notes == null ? "" : notes).toLowerCase();
    return tokens(name).some(function (t) { return low.indexOf(t) >= 0; });
  }

  // ----------------------------- the notes an entry is written from -----------------------------

  var NOTES_INTRO = 800, NOTES_MORE = 650;
  var PY_STRIP = new RegExp("^" + PY_SPACE.source + "|" + PY_SPACE.source + "$", "g");
  function strip(s) { return s.replace(PY_STRIP, ""); }
  /* A sentence that names instances: one of these words, standing as a word of its own. Python's
     word boundary counts every letter and digit of any script, which JavaScript's does not, so the
     boundary is spelled out; "e.g." ends in a stop, and so is found only with a letter right after
     it, as in the set's own pattern. (Python's ignore-case also reads the Turkish dotted and
     dotless i as i; a keyword spelled with one is not found here.) */
  var NOTES_KEY = /(?:^|[^\p{L}\p{N}_])(?:(?:such as|for example|for instance|examples? (?:of|include|are)|includ(?:e|es|ed|ing)|notabl[ey]|known as|famous|well-known|invented|developed by|introduced|built|designed by|published)(?![\p{L}\p{N}_])|e\.g\.(?=[\p{L}\p{N}_]))/iu;
  /* The notes a card carries, cut from a longer text such as an encyclopedia article a player
     pastes (teach/notes.py, make_notes): the opening sentences up to 800 characters, then later
     sentences that name instances, up to 650 more. Lines that read as headings go. The set's notes
     were all made this way, so the model is shown the same cut of whatever it is given. */
  function makeNotes(text) {
    var lines = String(text == null ? "" : text).split("\n").map(strip).filter(function (line) {
      var c = chars(line);
      return c.length >= 60 || (c.length > 0 && ".!?:".indexOf(c[c.length - 1]) >= 0);
    });
    // a sentence ends at a stop that a space and then a capital, a digit, a quote or a bracket follow
    var flat = clean(lines.join(" ")), sents = [], from = 0;
    for (var i = 1; i + 1 < flat.length; i++) {
      if (flat[i] === " " && ".!?".indexOf(flat[i - 1]) >= 0 && /[A-Z0-9"'(]/.test(flat[i + 1])) { sents.push(flat.slice(from, i)); from = i + 1; }
    }
    sents.push(flat.slice(from));
    sents = sents.map(strip).filter(Boolean);
    var head = [], n = 0, at = 0;
    while (at < sents.length && (!head.length || n + chars(sents[at]).length <= NOTES_INTRO)) { head.push(sents[at]); n += chars(sents[at]).length + 1; at++; }
    var picks = [], m = 0;
    for (var j = at; j < sents.length; j++) {
      var length = chars(sents[j]).length;
      if (length >= 40 && length <= 320 && NOTES_KEY.test(sents[j]) && m + length <= NOTES_MORE) { picks.push(sents[j]); m += length + 1; }
    }
    return chars(head.join(" ")).slice(0, NOTES_INTRO + 200).join("") + (picks.length ? " ... " + picks.join(" ") : "");
  }

  // ----------------------------- the search box -----------------------------

  function keyOf(name) { return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
  /* The map a look-up searches (proto.Map). `entries` are { id, name, definition } in the map's own
     order. A look-up answers with the entry of that exact name (or its plain plural or singular),
     else with up to three names that share a word with it, the closest first. It answers the
     question asked and nothing more: it is a search box. */
  function makeMap(entries) {
    var byKey = new Map(), byName = new Map(), byToken = new Map();
    (entries || []).forEach(function (e) {
      if (!e || typeof e.name !== "string" || !e.name) return;
      byName.set(e.name, e);
      tokens(e.name).forEach(function (t) {
        if (!byToken.has(t)) byToken.set(t, new Set());
        byToken.get(t).add(e.name);
      });
      var key = keyOf(e.name);
      if (!byKey.has(key)) byKey.set(key, e.name);
    });
    function nearNames(name, k) {
      var score = new Map(), length = chars(name).length;
      tokens(name).forEach(function (t) {
        (byToken.get(t) || []).forEach(function (n) { if (n !== name) score.set(n, (score.get(n) || 0) + 1); });
      });
      return Array.from(score.keys()).sort(function (x, y) {
        return (score.get(y) - score.get(x)) || (Math.abs(chars(x).length - length) - Math.abs(chars(y).length - length)) || (x < y ? -1 : x > y ? 1 : 0);
      }).slice(0, k == null ? 5 : k);
    }
    function lookup(name, k) {
      var key = keyOf(name);
      // a name with no letter or digit of the kind a key keeps asks for nothing
      if (!key) return { found: [], exact: false };
      var tries = [key, key.slice(-1) === "s" ? key.slice(0, -1) : key + "s"];
      for (var i = 0; i < tries.length; i++) if (byKey.has(tries[i])) return { found: [byKey.get(tries[i])], exact: true };
      return { found: nearNames(key, k == null ? 3 : k), exact: false };
    }
    /* What a model asked to see, as the scorer lists it: every exact hit, then every shared-word
       hit, each once, never the anchor itself. */
    function asked(anchorName, names) {
      var exact = [], near = [];
      (names || []).forEach(function (asking) {
        var hit = lookup(asking);
        hit.found.forEach(function (n) {
          var into = hit.exact ? exact : near;
          if (n !== anchorName && into.indexOf(n) < 0) into.push(n);
        });
      });
      return { exact: exact, near: near.filter(function (n) { return exact.indexOf(n) < 0; }) };
    }
    return {
      size: byName.size,
      get: function (name) { return byName.get(name) || null; },
      lookup: lookup, nearNames: nearNames, asked: asked
    };
  }
  /* The entries the model reads next, as route B builds them: the exact hits, then the shared-word
     hits, six at most, each with a definition and none the anchor. */
  function candidates(map, anchorName, names, cap) {
    var listed = map.asked(anchorName, names);
    var all = listed.exact.map(function (n) { return { name: n, exact: true }; }).concat(listed.near.map(function (n) { return { name: n, exact: false }; }));
    return all.slice(0, cap == null ? LOOK_MAX : cap).filter(function (c) {
      var entry = map.get(c.name);
      return !!entry && !!entry.definition && entry.name !== anchorName;
    });
  }

  // ----------------------------- which of a pair is shown first -----------------------------

  function utf8(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.codePointAt(i);
      if (c > 0xffff) i++;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  function sha1Hex(text) {
    var msg = utf8(String(text)), bits = msg.length * 8;
    var h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], w = new Array(80);
    msg.push(0x80);
    while (msg.length % 64 !== 56) msg.push(0);
    var high = Math.floor(bits / 0x100000000), low = bits >>> 0;
    msg.push((high >>> 24) & 255, (high >>> 16) & 255, (high >>> 8) & 255, high & 255, (low >>> 24) & 255, (low >>> 16) & 255, (low >>> 8) & 255, low & 255);
    for (var at = 0; at < msg.length; at += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = (msg[at + 4 * i] << 24) | (msg[at + 4 * i + 1] << 16) | (msg[at + 4 * i + 2] << 8) | msg[at + 4 * i + 3];
      for (i = 16; i < 80; i++) { var x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
      for (i = 0; i < 80; i++) {
        var f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        var k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
        var t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) | 0;
        e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0;
    }
    return h.map(function (v) { return (v >>> 0).toString(16).padStart(8, "0"); }).join("");
  }
  /* Which of the anchor and an entry it found is "a" on the link card (route_b.py): decided by a
     hash of the two names, so that the order tells the model nothing. [first, second]. */
  function pairOrder(anchor, found) {
    var even = parseInt(sha1Hex(anchor.name + "|" + found.name).slice(0, 12), 16) % 2 === 0;
    return even ? [anchor, found] : [found, anchor];
  }

  // ----------------------------- how sure a vote is -----------------------------

  /* A judge reply opens with these characters, and the token after them is the vote. The scorer
     read the model's own probability of each vote at that place (gpu/gen_v7.py, fork()): the first
     token in which ADVANCE and STRIKE differ, which for this tokenizer is "ADV" against "ST". */
  var VOTE_PREFIX = '{"move":"judge","vote":"';
  var VOTE_TOKENS = { ADVANCE: "ADV", STRIKE: "ST" };
  var GREEDY_SLACK = 1e-4;
  /* `tokens` is what the model page reports for one reply: [{ token, logprob, top: [{ token,
     logprob }] }], one per token written, each with the most probable tokens at that place.
     Returns { vote, pAdvance, bound } or null when the reply gives no confidence to read.
       pAdvance  P(ADVANCE) / (P(ADVANCE) + P(STRIKE)) at the vote's token: the scorer's number.
       bound     true when the other vote was too improbable to be listed. Its probability is
                 then at most the smallest one listed, and that is used for it, so pAdvance is
                 no surer than the truth: lower for an ADVANCE, higher for a STRIKE.
     Nothing is read from a reply that was not written greedily, token by token: a sampled reply's
     vote is one draw and says little about how sure the model is. */
  function voteConfidence(tokens) {
    if (!Array.isArray(tokens) || !tokens.length) return null;
    var said = "", at = -1;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (!t || typeof t.token !== "string" || typeof t.logprob !== "number" || !Array.isArray(t.top) || !t.top.length) return null;
      for (var j = 0; j < t.top.length; j++) {
        if (!t.top[j] || typeof t.top[j].token !== "string" || typeof t.top[j].logprob !== "number") return null;
        if (t.top[j].logprob > t.logprob + GREEDY_SLACK) return null;
      }
      if (at < 0 && said.replace(/^\s+/, "") === VOTE_PREFIX) at = i;
      said += t.token;
    }
    if (at < 0) return null;
    var here = tokens[at], listed = [{ token: here.token, logprob: here.logprob }].concat(here.top);
    var find = function (word) {
      for (var n = 0; n < listed.length; n++) if (listed[n].token === word) return listed[n].logprob;
      return null;
    };
    var vote = here.token === VOTE_TOKENS.ADVANCE ? "ADVANCE" : here.token === VOTE_TOKENS.STRIKE ? "STRIKE" : "";
    if (!vote) return null;
    var floor = here.top.reduce(function (least, x) { return Math.min(least, x.logprob); }, here.logprob);
    var advance = find(VOTE_TOKENS.ADVANCE), strike = find(VOTE_TOKENS.STRIKE), bound = advance == null || strike == null;
    var a = Math.exp(advance == null ? floor : advance), b = Math.exp(strike == null ? floor : strike);
    if (!(a + b > 0)) return null;
    return { vote: vote, pAdvance: a / (a + b), bound: bound };
  }

  // ----------------------------- what a STRIKE names -----------------------------

  /* The canon's grammar for the items at the head of a STRIKE's reasoning (law18b.strike.pattern). */
  var STRIKE_HEAD = /^\[(?:\d+ [a-z]+(?: [a-z]+)*(?:: [a-z]+)?)(?:; \d+ [a-z]+(?: [a-z]+)*(?:: [a-z]+)?)*\]/;
  /* The failed items a STRIKE's reasoning opens with, as numbers, or null when it names none, or
     names one its act's list does not have, or names one by another word than the list's. */
  function strikeItems(kind, reasoning) {
    var words = CHECKS[kind], head = STRIKE_HEAD.exec(String(reasoning == null ? "" : reasoning));
    if (!words || !head) return null;
    var parts = head[0].slice(1, -1).split("; "), numbers = [];
    for (var i = 0; i < parts.length; i++) {
      var m = /^(\d+) ([a-z]+(?: [a-z]+)*)(?:: ([a-z]+))?$/.exec(parts[i]);
      if (!m) return null;
      var n = Number(m[1]);
      if (!(n >= 1 && n <= words.length) || words[n - 1] !== m[2]) return null;
      if (m[3] != null && (m[2] !== "trailer" || TRAILER_FIELDS.indexOf(m[3]) < 0)) return null;
      numbers.push(n);
    }
    return numbers.length ? numbers : null;
  }
  /* The same head, written by the code from item numbers: "[3 name; 5 carving]", ascending, each
     once. "" when a number is not on the list or none is given. */
  function strikeHead(kind, numbers) {
    var words = CHECKS[kind], seen = [];
    if (!words || !Array.isArray(numbers)) return "";
    for (var i = 0; i < numbers.length; i++) {
      var n = Number(numbers[i]);
      if (!Number.isInteger(n) || n < 1 || n > words.length) return "";
      if (seen.indexOf(n) < 0) seen.push(n);
    }
    if (!seen.length) return "";
    seen.sort(function (x, y) { return x - y; });
    return "[" + seen.map(function (n) { return n + " " + words[n - 1]; }).join("; ") + "]";
  }

  window.SystemaV7 = {
    SYSTEM: SYSTEM, EDGE_TYPES: EDGE_TYPES, TESTS: TESTS, TYPES_LINE: TYPES_LINE, REFERENTS: REFERENTS, SUBSTRATES: SUBSTRATES, HORIZONS: HORIZONS,
    LOOK_MAX: LOOK_MAX, LOOK_DEF_CHARS: LOOK_DEF_CHARS, TEMPLATES: TEMPLATES, DECODING: DECODING, CHECKS: CHECKS, TRAILER: TRAILER,
    VOTE_PREFIX: VOTE_PREFIX, VOTE_TOKENS: VOTE_TOKENS, STRIKE_HEAD: STRIKE_HEAD,
    clean: clean,
    judgeEdgeCard: judgeEdgeCard, linkCard: linkCard, lookCard: lookCard, pickCard: pickCard, entryCard: entryCard, selfCheckCard: selfCheckCard,
    readJudge: readJudge, readLink: readLink, readLook: readLook, readPick: readPick, readEntry: readEntry, assembleBody: assembleBody,
    nameError: nameError, examplesError: examplesError, definitionDoorError: definitionDoorError, entryDoorError: entryDoorError,
    copiedRun: copiedRun, tokens: tokens, nameInNotes: nameInNotes, makeNotes: makeNotes,
    makeMap: makeMap, candidates: candidates, sha1Hex: sha1Hex, pairOrder: pairOrder,
    voteConfidence: voteConfidence, strikeItems: strikeItems, strikeHead: strikeHead
  };
})();
