# The brain origin

A person's own device can run a small model that plays their agent. This directory is the page
that model runs in. It is served from its own origin and embedded by the Window in an iframe.

## Why it is separate

The Window holds a World session, a human seat key and an agent key (all in `HttpOnly` cookies).
A model runtime is megabytes of third-party code. It runs here, on an origin that is sent none of
those: no cookie, no key, no storage from the Window. The only thing that crosses is a prompt made
from public game data, and the only thing that comes back is text.

The Window chooses the move, builds the prompt, checks the reply, shows it to the person and
submits it through `/api/window/agent/mcp`, where the gateway adds the agent key. See
`public/brain-host.js`.

## What is pinned

- `vendor/web-llm-0.2.89` and `vendor/model-libs`: exact files, with source URL and SHA-256 in
  `VENDOR.json`. The server refuses to start if a vendored file differs.
- `models.json`: every weight file with its length and SHA-256. The frame fetches each file
  itself and refuses one whose bytes differ, on every load, before the runtime sees it.
- One value for a loaded model's files. When a model is ready the frame tells the page
  `filesSha256`: the SHA-256 of the list of files the engine checked on that load, written as
  `sha256sum` writes it and sorted by name (`filesListing` in `contract.js`). Those are the files
  the frame keeps for the runtime (every weight file `models.json` gives a `cache`, which today is
  all of them but `tokenizer_config.json`) and the model library. The Window compares the value
  with its own list (`device-models.js`) and puts it in the record's stamp of a move that model
  writes. Anyone holding the files can work it out, naming each file from inside its own folder:

  ```
  { (cd <the model's folder> && sha256sum mlc-chat-config.json params_shard_*.bin tensor-cache.json tokenizer.json)
    (cd vendor/model-libs && sha256sum Qwen3-0.6B-q4f16_1_cs1k-webgpu.wasm); } | LC_ALL=C sort -k2 | sha256sum
  ```

  A model of another size names its own library in the second line (`models.json`, `model_lib`):
  the 1.7B and the 4B of the phone ladder each run on the stock library of their base model.

## Run it

```bash
PORT=3012 BRAIN_PARENT_ORIGINS=https://systema.quartermachines.website \
BRAIN_WEIGHTS_DIR=/path/to/weights node brain/server.js
```

`BRAIN_WEIGHTS_DIR` holds one directory per model id, laid out as `models.json` names it. With
`BRAIN_WEIGHTS_SOURCE=huggingface` the frame fetches the same pinned revision from Hugging Face
and no local weights are needed for a model that lists that source. A model that does not list
the configured source is served from its own default one (`local` for all five), so a model
without a `huggingface` source needs its folder in `BRAIN_WEIGHTS_DIR` whatever the setting says,
or its download fails with a 404.

All five models list a `huggingface` source. The phone ladder's three were published on
2026-12-13 and added by `node tools/hf-source.mjs <model-id> <owner/repo> <commit>`, which reads
that repository's file tree at that commit (Hugging Face's public API, no token) and checks every
file the model lists, by length and SHA-256; with `--write` it then adds the `huggingface` source,
pinned to that commit, and changes nothing else. Keep the hub's folders as they are: setting the
source back to `local` is the way back. The frame caches each file under the address it came
from, so a device that downloaded a model from this origin downloads it again after the switch.

The Window turns the feature on with `BRAIN_ORIGIN=<this origin>`. Unset, the Window shows the
"browser brain disabled" card as before.

Use a hostname on the same site as the Window (for example a sibling subdomain). Browsers
partition or block storage for cross-site iframes, and the model cache is about 330 MB for the
default model. The phone ladder's three sizes take 0.35 GB, 0.98 GB and 2.27 GB.

## Seen on a device

What has run on a real phone, as of 2026-12-14. One phone, one person: the keeper's iPhone, in
World App's webview.

- The 0.6B of the phone ladder loaded in the frame, judged two pending links and sent both votes
  on approval, on 2026-12-13 (record seq 65,586 and 65,587: `VOTE_COMMIT`, `modelVersion`
  `0.6B-systema-v7-q4f16_1`, `onDevice.assurance` `WINDOW_REPORTED`, `runtime` `browser`). Those
  are the only two phone-stamped acts on the record. That run read the weights from the brain
  origin; since the weights moved to Hugging Face the keeper has loaded the 0.6B there again
  (2026-12-14), and that session found no move to make.
- The 1.7B loaded there, made one suggestion, and World App closed. The keeper reports that the
  sizes above 0.6B time out in World App. The 4B has not been tried on a phone.
- The Hugging Face source was also read end to end by a desktop browser on the build machine
  (software WebGPU), 2026-12-13.

## Not yet verified

- Real inference on any device but that one. The contract, digest checks and the two-origin
  handshake are tested with a mock engine; the build machine's headless browser has no usable
  hardware WebGPU. Android, in World App or a browser, has not been tried.
- A model app on a phone holding the 1.7B or the 4B. Nobody has run one.
- A local model server on a real phone. Tested here only in desktop headless Chromium, with the
  Window, the frame and a fake server all on loopback. Not tested: an https page reaching
  `http://127.0.0.1` in Safari or World App's WKWebView (mixed-content rules differ by browser);
  Chrome's local-network permission prompt, and whether the `allow` names the Window's iframe
  carries are the ones Chrome wants; whether iOS keeps a server app answering while another app
  is in front.
- A failed fetch does not say why, so a closed port, a server without CORS and a browser that
  blocks local reach all produce one message listing those causes.
- The phone ladder (protocol `v7`) beyond the two votes above. Its cards are held to the Python
  that trained and scored the models, and its play is tested with a stand-in model. Not tested on
  a device: a link a ladder model drew, an entry it drafted, the 4B at all, and the memory the
  1.7B and the 4B need on a phone.
- A reply's log-probabilities from the real runtime, measured. What `engine-webllm.js` asks for
  was read off the vendored runtime's source (it reports the distribution its sampler drew from,
  so the request runs at temperature 1 and is made greedy by `top_p`); the tests use a stand-in.
  The two votes above were shown, so the numbers were there and cleared the 0.6B's bar on that
  phone. Nobody has compared them with the numbers the scoring run gave for the same card, so it
  is not shown that the reply is the greedy one or that the vote's first token reads `ADV` or
  `ST` as it does in the tokenizer the models were scored with. If any of those does not hold,
  the page shows nothing rather than a guess.
- A source reaching the record. The tests here hold what the page sends and that the phone's
  door passes the message on unchanged. That the adapter takes `sources` and the application
  stamps them is tested in their own repositories. No filing has carried a source from a page
  to the record.

## A model server on the same device

The second way to play: the person runs a model server app on the phone and types its address.
`engine-local.js` speaks the OpenAI chat-completions shape (`POST <base>/v1/chat/completions`,
`stream: false`); the model only writes text, so tool calling is irrelevant.

- The address is plain-http loopback and nothing else: `http://127.0.0.1[:port]` or
  `http://localhost[:port]`, any path (`contract.js` `parseLocalEndpoint`). The policy says the
  same: `connect-src 'self' http://127.0.0.1:* http://localhost:*`. The IPv6 loopback is refused:
  a CSP host-source cannot name `[::1]`.
- New message in: `connect { endpoint, model, apiKey }` (all strings; model and key may be
  empty). Out: `models { endpoint, models }` when the server lists several and none was named,
  `connected { endpoint, model, models, contextWindow }`, or `error { code, message, connect }`.
- On connect it reads `GET <base>/v1/models` (a server without it is fine), runs one 8-token
  generation, and reads the running context from llama.cpp's `GET /props` if there is one, else
  from the model list, else assumes 4,096.
- The optional key is the person's own local server's key. It stays in the engine's memory, goes
  only to that loopback address as a bearer header, and is never stored. The address and model
  name are remembered in THIS origin's localStorage (`systemaBrain.localServer`).
- The Window talks to such a model with its `general` protocol (`public/brain-host.js`): the
  system message explains the task and the one-JSON-object reply; the strict parsers are the
  same as for `v6`. Two exceptions, read off the server's reported model name (any case): a name
  containing `systema-v7-` is taken to be one of the phone ladder's builds and gets protocol
  `v7`. It gets a listed size's bars only when the name carries that size's id and `q4_0`, the
  build the bars were measured on; any other build of the size gets the cards and no bars, and
  shows no vote. Any other name containing
  `systema` is taken to be an older fine-tune of the game's and gets protocol `v6`. A model on
  the `general` protocol is the only kind the panel will play without asking each time (its Play
  button); `v4`, `v6` and `v7` show every move first.
- The server app must allow cross-origin requests (CORS), including the preflight for a JSON POST.

## Models

`systema-minion-0.6b-v4` (protocol `v4`) predates Amendments 16-18: it can judge and draw edges,
and the Window reports entry filing as unavailable with it. A model trained on
the `finetune/v6` training set should declare protocol `v6`.

Protocol `v6` sends exactly what that training set holds: its one system message and its compact
user cards for judging an entry, an edge or a label, drawing an edge and filing an entry
(`export_v6.py` is the authority; `test/brain-host.test.js` rebuilds twelve real rows in
`test/fixtures/sft-v6-rows.jsonl` byte for byte). Nothing is added to a trained prompt: no
security paragraph, no law text, no act id, no play style. Limits that follow from the set:

- No card exists for a definition filed on its own, an entry without its definition or referent,
  an entry that is a collision petition, or a derived collision edge. A `v6` model is not asked
  to judge those.
- The entry card's `Domain:` line was read off each filed entry by the builder. At play the
  Window picks one of the eleven values the training rows carry.
- The edge card has no "none holds" reply, and training pairs were all accepted edges. The Window
  still hands the model a random pair of accepted entries.
- The set has label-filing rows; the Window has no label move.

Protocol `v7` is the phone ladder: three sizes of one fine-tune (the `finetune/v7` training set and
its `REPORT.md`), listed after the default model and never chosen for a person. The cards are in
`public/brain-v7.js`, a script of its own that `index.html` loads before `public/brain-host.js`;
`test/brain-v7.test.js` rebuilds every card and reads every reply in
`test/fixtures/v7-cards.json` and `v7-port.json`, which the Python wrote. What differs from `v6`:

- The model is asked how sure it is. `generate` may carry `logprobs` (1 to 5 alternatives, and
  only at temperature 0); `result` then carries each token's log-probability and the most
  probable tokens at its place, or the request fails with `no-logprobs`. The page reads the
  probability of the vote token of a judge reply from them, and nothing else.
- Each model's bars are in its `play` block in `models.json` and reach the page through
  `summarizeModels` as numbers from 0 to 1: `judge_link_advance` and `judge_link_strike` (a vote
  on a pending link is shown only when the model's P(ADVANCE) is at or above the first, or at
  or below the second; a missing bar shows no vote of that kind), `self_check` (a link the model
  drew is shown only when the model, reading it as a judge, gives it at least this), `own_words`
  (a draft that repeats this many of the notes' words in a row is refused; 0 turns the check
  off) and `quoting` (`refuse`, or `credit`: such a draft is allowed when the person has named
  the notes' source). The bars come from the scored cards in `REPORT.md` sections 2 and 4.10.
- A vote on a pending entry is never the model's. The page shows the filing and Law 18b-i's
  seven items, the person chooses, and the record's stamp says `vote: person`.
- A link starts from one entry. The model names up to six things to look up; the page looks
  each up by exact name, then by shared word, and shows the model the pairs that search found.
  The page never puts two entries together itself.
- An entry's name and examples are the person's, and the model writes the rest from notes the
  person pastes. Where the notes are from is the person's to say, in one line of at most 300
  characters. When they say it, it is shown beside the draft and filed with the entry, whether
  the draft quotes the notes or not: as `sources: [line]` on the MCP `file_entry` call (the
  phone's door), and as `provenance.sourcesConsulted: [line]` on the direct body. The
  application writes a sent list onto the filing's stamp in the record. Its entry API does not
  return a stamp, so the credit is on the public record and not on the entry page. An empty
  field sends nothing.
- The three ladder models are listed at `quoting: "credit"` (the keeper, 2026-12-13: "they can
  quote"). A draft that quotes the notes is shown only when the person has named their source.
  With none named, nothing is shown and the person is asked for it.
- A release needs the MCP adapter that takes `file_entry`'s `sources` to be live before this
  Window is, or with it. An adapter that does not know the argument ignores it without a word:
  the entry would be filed, and the source the card said would be recorded would not be.
- A ladder model never plays unattended, and a play style only orders its kinds of move.
