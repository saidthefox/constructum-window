/* noosphere.js — the Web of Corporata, ported from quartermachines /evolution.
 *
 * Same data, same physics, same skin: a gravity-bound disc of corporata inside the
 * noosphere, with the plugged-in agents docked to the INSIDE of its rim. The tree-of-life
 * intro, the big-bang and metric-expansion toys, the side panels and the play surface all
 * stayed behind on quartermachines — this is the window's view into the same room.
 *
 * Data comes straight from systema-app's /api/graph; the tuple packing below mirrors
 * quartermachines' /api/corporata byte for byte so the renderer needs no changes.
 *
 *   const noo = Noosphere.mount(canvas, { onPick })
 *   noo.setData(graph);  noo.setPresence(list);  noo.flatEpoch(bool);  noo.speed(n)
 */
const Noosphere = (() => {
  "use strict";

  // ── externals the ported block expects ───────────────────────────────────
  let canvas = null, ctx = null, W = 1200, H = 800;
  let nooScreen = null;
  let galDrift = 0, galDriftOn = true, galDriftSpeed = 0;
  let running = false, onPick = null, hit = null, crown = null;
  const W_HORIZONS = ["a moment", "hours", "a life", "generations", "centuries", "as-long-as-us"];
  const W_SUBSTRATE = { mind: "mind", behavior: "behav", matter: "matter" };
  // 2026-10-14: an entry with no door-valid substrate (archive-era carvings; /api/graph sends null
  // since release 47) is drawn as "bare", a glowing brown, not passed off as mind. Keeper: "older
  // entries without substrate can be a glowing brown".
  const W_BARE = "bare";
  // 2026-10-14: epoch is derived, not authored (keeper: "they should drift to where they should be as
  // things get filled in"). The app counts the layers of making beneath an entry along accepted
  // DERIVED_FROM lines, over the longest such chain on the map; the Law 6 trailer's "epoch: 0.NN" is
  // no longer read. An entry on no lineage line has epoch null: it is UNPLACED, and sits in a faint
  // middle layer (the middle seed, so no epoch spread; one flat layer at middle depth in the tilted
  // well, see wRestDepth) until a line reaches it. An older app's graph
  // (derived-from-constrained-v1) is drawn as before: its null meant only "no authored anchor", and
  // the bare orbs it mostly marks stay glowing brown at full strength (see pack).
  const W_LINEAGE_MODEL = "lineage-steps-v1";
  const W_MIDDLE = 0.5;
  const W_UNPLACED_ALPHA = 0.5;
  function wEpochSeat(epoch) {
    return typeof epoch === "number" && Number.isFinite(epoch) && epoch >= 0 && epoch <= 1
      ? { seed: epoch, unplaced: false }
      : { seed: W_MIDDLE, unplaced: true };
  }
  // An orb's strength. Search and hover light or dim as before; an unplaced orb is drawn no stronger
  // than W_UNPLACED_ALPHA, body and halo alike (the halo is its shadow, so globalAlpha carries both).
  // It is a ceiling, not a factor, so an orb already dimmed (the loose shelf, a search's non-match)
  // is not dimmed twice into nothing. Drawn whole when it is the one pointed at or opened, or a
  // chain + hub navigation hub: the gold rail's beads are entry points, not lineage claims.
  function wOrbAlpha(on, unlinked, unplaced, whole) {
    const alpha = on ? (unlinked ? 0.18 : 1) : 0.22;
    return unplaced && !whole ? Math.min(alpha, W_UNPLACED_ALPHA) : alpha;
  }
  // Where an orb rests in the tilted well. A placed orb rests on the sheet at its own spot; an
  // unplaced one leaves the sheet for one flat layer at half the deepest the sheet sinks beneath any
  // orb, the same depth for all of them: the middle layer, until a lineage line reaches it.
  function wRestDepth(sheetDepth, unplaced, wellMax) {
    return unplaced ? W_MIDDLE * wellMax : sheetDepth;
  }

  // The quartermachines toys (galaxy mode, the big bang, metric expansion, flat strata) stayed
  // behind. Chain + hub is the Window's own deterministic navigation layout for the accepted
  // INSTANCE_OF ladder: static positions, a long hub rail, and separated branch neighborhoods.
  let wSpin = true;     // the orbiting ring segments — activity made visible, and busy at density
  let wTilt = 0;        // 0 = face-on (looking straight down the well), 1 = edge-on (well in profile)
  let wUserSpeed = 1;   // orbit-speed knob: 0 = orbs frozen, 1 = full motion

        // ============================================================
        //  The Corporata web — the made-world as a WEB, not a tree.
        //  WNODES/WEDGES arrive ONLY via setData() (the SPA hands it
        //  /api/graph). The old hardcoded proof-of-concept board and its
        //  fetch of the retired /api/corporata (which only ever downloaded
        //  the SPA's own HTML) were removed 2026-08-02.
        // ============================================================
        let WNODES = [], WEDGES = [], WWEBEDGES = [], WHUBEDGES = [];
        const WSUB = { mind:"#00fff9", behav:"#b026ff", matter:"#ffaa00", maker:"#ff006e", bare:"#a0522d" };
        // 2026-10-14: sienna's own shadow is too dark to read as a glow on the sphere (a bare orb looked
        // matte), so its halo is a lighter warm brown and a little wider. The orb itself stays sienna.
        const WGLOW = { bare: "#e07b39" };

        let wById = {}, wP = [], wPby = {}, wInited = false, wLayoutBounds = null;
        let wMode = "chainHub";                // default = navigable INSTANCE_OF frontier; web remains one click away
        let wView = { x: 0, y: 0, k: 1 };     // zoom/pan WITHIN the sphere
        let wHover = null, wSelected = null, wDrag = null, wDown = null, wPan = false;
        let wOverviewHits = [];                  // screen-space labels used by the far chain overview
        let wDetailHits = [];                    // collision-placed reading-scale labels are doors too
        let wWeave = true;
        let wA = 1, wbx = 0, wby = 0;         // current world→screen transform (for picking)
        let wFlatEpoch = false;               // drop the epoch (age) x-spread so the web clusters purely by gravity + relations
        const wSLOW = 0.5;                    // speed FLOOR: eases from full speed down to 50% (never freezes)
        let wSpeed = 1.0;                     // current speed multiplier — starts full (fast chaotic orbit) and eases down to wSLOW
        const GRAV = 40, GSOFT = 600;         // pairwise gravity: strength + softening (keeps it finite at contact)
        const SWIRL = 0.15;                   // angular momentum: gentle tangential push around center → the disk rotates
        // ── the settle clock (restored 2026-08-02) ─────────────────────────────────
        // Full force physics runs only while the layout is HOT — after data arrives or the
        // view changes shape. The swirl keeps velocities forever above any energy floor (that
        // is why the old energy-based settle never fired on a dense graph), so the clock is
        // TIME: after HOT_FRAMES of simulation the layout is as good as it gets, and the sim
        // drops to a rigid slow rotation of the finished disc — same look, O(n) instead of
        // O(n²) per frame, no sqrt storms while the tab idles. At ~2,000 accepted entries the
        // hot phase is ~2M pair-gravity ops per frame; the cells below cut that too.
        let wHot = 0, wSettled = false, wOmega = 0;   // frames simulated since wake · asleep? · settled spin rate
        const HOT_FRAMES = 540;                        // ~9s at 60fps — matches the wSpeed ease-down
        const wWake = () => { wSettled = false; wHot = 0; };

        function layoutSpread() { return Math.min(W, H); }

        function stableUnit(s) {
            let h = 2166136261;
            for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
            return (h >>> 0) / 4294967295;
        }

        // A deterministic navigation layout, not a simulation and not a new ontological
        // claim. Major real hubs become beads on a long horizontal rail; the entries nearest
        // each hub branch above and below it. Cyan lines still mean accepted INSTANCE_OF.
        function buildChainLayout(nodes, S) {
            const ranked = nodes.filter(n => n.children.length)
                .sort((a, b) => b.reach - a.reach || b.children.length - a.children.length || a.id.localeCompare(b.id));
            const reachRank = new Map(ranked.map((n, i) => [n.id, i]));

            // A macro frontier should buy NEW territory, not spend adjacent rail positions on
            // the same family. Greedily discount each candidate by the share of its descendant
            // coverage already represented. Thus Plot and Chart remain inside Tool's branch
            // instead of appearing beside Tool as false peers, while unrelated large branches
            // rise into the freed positions. The frontier still emerges entirely from judged
            // INSTANCE_OF structure; there is no fixed facet list hiding in the renderer.
            const hubs = [], represented = new Set();
            while (hubs.length < 24) {
                let best = null;
                for (const n of ranked) {
                    if (hubs.includes(n)) continue;
                    const coverage = n.coverage || new Set([n.id]);
                    let fresh = 0;
                    coverage.forEach(id => { if (!represented.has(id)) fresh++ });
                    if (!fresh) continue;
                    const novelty = fresh / coverage.size, score = n.reach * novelty;
                    if (!best || score > best.score
                        || (score === best.score && reachRank.get(n.id) < reachRank.get(best.n.id))) {
                        best = { n, score, novelty };
                    }
                }
                if (!best) break;
                best.n.frontierScore = best.score; best.n.frontierNovelty = best.novelty;
                hubs.push(best.n);
                (best.n.coverage || new Set([best.n.id])).forEach(id => represented.add(id));
            }
            const hubSet = new Set(hubs.map(n => n.id));
            const frontierRank = new Map(hubs.map((n, i) => [n.id, i]));

            // Order the rail hierarchy-aware: a major hub follows its nearest major ancestor
            // where one exists, while independent hub families remain adjacent blocks.
            const hubParent = new Map();
            hubs.forEach(h => {
                let frontier = [...h.parents], seen = new Set([h.id]), found = [];
                while (frontier.length && !found.length) {
                    const next = [];
                    for (const id of frontier) {
                        if (seen.has(id)) continue; seen.add(id);
                        if (hubSet.has(id)) found.push(id);
                        else if (wById[id]) next.push(...wById[id].parents);
                    }
                    frontier = next;
                }
                if (found.length) hubParent.set(h.id, found.sort((a, b) => reachRank.get(a) - reachRank.get(b))[0]);
            });
            const hubKids = new Map(hubs.map(h => [h.id, []]));
            hubParent.forEach((parent, child) => hubKids.get(parent)?.push(child));
            hubKids.forEach(ids => ids.sort((a, b) => reachRank.get(a) - reachRank.get(b)));
            const order = [], ordered = new Set();
            const visit = id => {
                if (ordered.has(id)) return; ordered.add(id); order.push(id);
                (hubKids.get(id) || []).forEach(visit);
            };
            hubs.filter(h => !hubParent.has(h.id)).forEach(h => visit(h.id));
            hubs.forEach(h => visit(h.id));                 // cycle/malformed-graph fallback

            // Nearest-hub ownership over the undirected INSTANCE_OF neighborhood. Starting
            // every hub at distance zero lets a nested hub keep its own local branch.
            const owner = new Map(), distance = new Map(), branch = new Map(), queue = [];
            order.forEach(id => { owner.set(id, id); distance.set(id, 0); queue.push(id) });
            for (let qi = 0; qi < queue.length; qi++) {
                const id = queue[qi], n = wById[id]; if (!n) continue;
                for (const near of [...n.children, ...n.parents]) {
                    if (owner.has(near)) continue;
                    owner.set(near, owner.get(id)); distance.set(near, distance.get(id) + 1);
                    branch.set(near, id === owner.get(id) ? near : branch.get(id));
                    queue.push(near);
                }
            }

            const gap = Math.max(360, S * 0.62), nodeGap = 42;
            const railLeft = W / 2 - Math.max(0, order.length - 1) * gap / 2;
            const groups = new Map(order.map(id => [id, []]));
            nodes.forEach(n => { const h = owner.get(n.id); if (h && n.id !== h) groups.get(h)?.push(n); });

            order.forEach((id, i) => {
                const hub = wById[id]; if (!hub) return;
                hub.isHub = true; hub.hubRank = frontierRank.get(id); hub.chainOrder = i;
                hub.chainX = railLeft + i * gap; hub.chainY = H / 2;
                const members = groups.get(id) || [], byBranch = new Map();
                members.forEach(n => {
                    const key = branch.get(n.id) || n.id;
                    if (!byBranch.has(key)) byBranch.set(key, []);
                    byBranch.get(key).push(n);
                });
                const branches = [...byBranch.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
                const cols = Math.max(4, Math.floor(gap * 0.78 / nodeGap));
                const laneEnd = { "-1": Array(cols).fill(78), "1": Array(cols).fill(78) };
                branches.forEach(([, members], bi) => {
                    const side = bi % 2 ? 1 : -1, slot = Math.floor(bi / 2);
                    const col = slot % cols;
                    const bx = hub.chainX + (col - (cols - 1) / 2) * nodeGap;
                    members.sort((a, b) => (distance.get(a.id) || 0) - (distance.get(b.id) || 0)
                        || b.reach - a.reach || a.label.localeCompare(b.label));
                    const base = laneEnd[String(side)][col];
                    let branchEnd = base;
                    members.forEach((n, j) => {
                        const d = Math.max(1, distance.get(n.id) || 1), fork = (j % 3) - 1;
                        n.chainX = bx + fork * 11;
                        const offset = base + (d - 1) * 66 + Math.floor(j / 3) * 25;
                        n.chainY = hub.chainY + side * offset;
                        branchEnd = Math.max(branchEnd, offset);
                        n.loose = false;
                    });
                    // The next branch in this lane starts after this branch's actual extent,
                    // rather than on a fixed tier that can overlap a tall preceding branch.
                    laneEnd[String(side)][col] = branchEnd + 48;
                });
            });

            // Entries in small components with no major hub, plus isolates, remain available
            // on a quiet lower shelf. They are dim at overview scale and fully pickable.
            const loose = nodes.filter(n => !owner.has(n.id)).sort((a, b) => a.seed - b.seed || a.label.localeCompare(b.label));
            const looseRows = 10, looseCols = Math.max(1, Math.ceil(loose.length / looseRows));
            const looseWidth = Math.max(0, looseCols - 1) * 34;
            loose.forEach((n, i) => {
                const row = i % looseRows, col = Math.floor(i / looseRows);
                n.chainX = W / 2 - looseWidth / 2 + col * 34;
                n.chainY = H / 2 + S * 1.12 + row * 31;
                n.loose = true;
            });
            nodes.forEach(n => {
                if (n.chainX == null) { n.chainX = W / 2; n.chainY = H / 2; n.loose = true; }
            });
            return order;
        }

        function webInit(force) {
            if (wInited && !force) return; wInited = true;
            wById = {};
            // [7] activity (30-day contribution count → spin), [8] ageDays (new → glow);
            // absent in the hardcoded fallback web, so both default to quiet.
            // [9] entryId — the real taxonomy id pack() rides along, so a tapped orb can open
            // its entry page (webSelect gates onPick on it; absent in the hardcoded fallback).
            // [6] epoch → seed (0 = nothing beneath it on the map … 1 = the longest lineage's tip); an
            // unplaced entry (null) takes the middle seed, so it neither spreads nor sinks by age.
            WNODES.forEach(n => wById[n[0]] = { id:n[0], label:n[1], latin:n[2], sub:n[3], horizon:n[4], explicit:n[5], ...wEpochSeat(n[6]), activity:n[7]||0, age:(n[8]==null?999:n[8]), entryId:n[9]||null, parents:[], children:[] });
            WEDGES.forEach(([a, b]) => { if (wById[a] && wById[b]) { wById[a].children.push(b); wById[b].parents.push(a); } });
            const REACH_RET = 0.45;  // Maker mass: each further LEVEL of connectivity counts this much of the last
            function reachOf(id, ret) {   // BFS by level from the node: Σ children × ret^(levels away)
                const depth = new Map([[id, 0]]); const queue = [id]; let sum = 0;
                for (let qi = 0; qi < queue.length; qi++) {
                    const u = queue[qi], du = depth.get(u), kids = wById[u].children;
                    sum += kids.length * Math.pow(ret, du);
                    for (const v of kids) if (wById[v] && !depth.has(v)) { depth.set(v, du + 1); queue.push(v); }
                }
                // Retain descendant sets only for the frontier pass. The ordinary web can be
                // broadly connected through every relation type; keeping one large Set per
                // node there would turn a transient reach calculation into needless memory.
                return { score: sum, coverage: wMode === "chainHub" ? new Set(depth.keys()) : null };
            }
            Object.values(wById).forEach(n => {
                const measured = reachOf(n.id, REACH_RET);
                n.reach = measured.score; n.coverage = measured.coverage; // mass + marginal frontier coverage
            });
            // mass = how much rests on a node (its dependents dominate); the basis for size + gravity.
            // A near-universal node (tool, language, measurement) accrues mass and reads as a heavy orb
            // at the core rather than a hairball — universality shown as weight, not as N vacuous lines.
            Object.values(wById).forEach(n => {
                n.deg = n.parents.length + n.children.length;
                n.mass = n.children.length + 0.25 * n.parents.length
                    + (wMode === "chainHub" ? n.reach * 0.55 : 0);
                n.unlinked = n.deg === 0;
                n.isHub = false; n.loose = false;
            });
            const S = layoutSpread();
            if (wMode === "chainHub") buildChainLayout(Object.values(wById), S);
            wP = Object.values(wById).map(n => ({
                n,
                x: wMode === "chainHub"
                    ? n.chainX
                    : W / 2 + (n.seed - 0.5) * S * 0.55 + (Math.random() - .5) * 80,
                y: wMode === "chainHub"
                    ? n.chainY
                    : H / 2 + (Math.random() - .5) * S * 0.55,
                vx: 0, vy: 0, r: 4 + Math.sqrt(n.mass || 0) * 4
            }));
            wPby = {}; wP.forEach(p => wPby[p.n.id] = p);
            wLayoutBounds = wMode === "chainHub" && wP.length ? {
                minX: Math.min(...wP.map(p => p.x - p.r)), maxX: Math.max(...wP.map(p => p.x + p.r)),
                minY: Math.min(...wP.map(p => p.y - p.r)), maxY: Math.max(...wP.map(p => p.y + p.r)),
            } : null;
            // The Maker anchors at the trunk–rim intersection: the point where
            // the line of descent enters the noosphere. The web hangs from it.
            const mk = wPby['maker'];
            if (mk) { mk.x = W / 2; mk.y = H / 2 - layoutSpread() * 0.35052; }
            wWake();
        }

        function webStep() {
            const S = layoutSpread();

            // Chain + hub is a fixed navigation drawing. It has no gravity, swirl, springs,
            // drift, or settled-state handoff; stopping the animated web cannot alter it.
            if (wMode === "chainHub") {
                wP.forEach(p => {
                    if (p === wDrag) return;
                    const tx = p.n.chainX, ty = p.n.chainY;
                    p.x += (tx - p.x) * 0.12; p.y += (ty - p.y) * 0.12;
                    p.vx = 0; p.vy = 0;
                });
                return;
            }

            // SETTLED: the layout is finished — carry the disc in a rigid slow rotation at the
            // spin rate it actually reached, and spend nothing else. O(n), no forces, no sqrt.
            // The look is the same "never freezes" cruise; only the cost went away.
            if (wSettled) {
                const th = wOmega * wUserSpeed;
                if (th) {
                    const cs = Math.cos(th), sn = Math.sin(th), cx0 = W / 2, cy0 = H / 2;
                    for (const p of wP) {
                        const rx = p.x - cx0, ry = p.y - cy0;
                        p.x = cx0 + rx * cs - ry * sn; p.y = cy0 + rx * sn + ry * cs;
                    }
                    const mkS = wPby['maker'];
                    if (mkS) { mkS.x = cx0; mkS.y = cy0 - layoutSpread() * 0.35052; }
                }
                return;
            }

            // spatial grid: repulsion only checks the 3×3 neighborhood, so a
            // thousand-entry taxonomy is ~n·k pair checks per frame, not n².
            // Beyond ~1.5 cells the old all-pairs force was negligible anyway.
            const CELL = 120, grid = new Map();
            wP.forEach(p => {
                const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.y / CELL);
                let bucket = grid.get(key);
                if (!bucket) { bucket = []; grid.set(key, bucket); }
                bucket.push(p);
            });
            for (const a of wP) {
                // weak layout anchor (keeps the cluster on-screen + a faint seed spread). The
                // pull toward mass is real pairwise gravity, so this is no longer mass-scaled.
                a.vx += (W / 2 + (wFlatEpoch ? 0 : (a.n.seed - 0.5) * S * 0.5) - a.x) * 0.0015;
                a.vy += (H / 2 - a.y) * 0.0015;
                // angular momentum: tangential push around center (perpendicular to the radius) → steady rotation.
                { const rx = a.x - W / 2, ry = a.y - H / 2, rr = Math.sqrt(rx * rx + ry * ry) || 1;
                  a.vx += (-ry / rr) * SWIRL; a.vy += (rx / rr) * SWIRL; }
                const cx = Math.floor(a.x / CELL), cy = Math.floor(a.y / CELL);
                for (let gx = cx - 1; gx <= cx + 1; gx++) {
                    for (let gy = cy - 1; gy <= cy + 1; gy++) {
                        const bucket = grid.get(gx + ',' + gy);
                        if (!bucket) continue;
                        for (const b of bucket) {
                            if (b === a) continue;
                            let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy || 1;
                            if (d2 > CELL * CELL * 2.25) continue;
                            const d = Math.sqrt(d2), rep = 420 / d2;
                            a.vx += dx / d * rep; a.vy += dy / d * rep;
                        }
                    }
                }
            }
            // gravity, CELL-AGGREGATED (2026-08-02): every node still falls toward mass, but the
            // far field is a grid of mass centroids instead of every other node — n·cells work
            // per frame, not n²/2. At 2,000 entries that is ~2M pair-sqrt per frame replaced by
            // ~n·(a few dozen) with the same softened inverse-square shape; GSOFT smooths what
            // the lumping loses, and local structure was always repulsion + springs' job anyway.
            {
                const GC = 240, gm = new Map();
                for (const p of wP) {
                    const m = p.n.mass || 0; if (m < 0.01) continue;          // massless: attracts nothing
                    const key = ((p.x / GC) | 0) + ',' + ((p.y / GC) | 0);
                    let c = gm.get(key); if (!c) { c = { sx: 0, sy: 0, m: 0 }; gm.set(key, c); }
                    c.sx += p.x * m; c.sy += p.y * m; c.m += m;
                }
                const cells = [];
                for (const [key, c] of gm) cells.push({ key, x: c.sx / c.m, y: c.sy / c.m, sx: c.sx, sy: c.sy, m: c.m });
                for (const a of wP) {
                    const ma = a.n.mass || 0;
                    const akey = ((a.x / GC) | 0) + ',' + ((a.y / GC) | 0);
                    for (let k = 0; k < cells.length; k++) {
                        const c = cells[k];
                        // subtract self from the home cell so a node never falls toward itself
                        let m = c.m, cxx = c.x, cyy = c.y;
                        if (ma >= 0.01 && c.key === akey) {
                            m -= ma; if (m < 0.01) continue;
                            cxx = (c.sx - a.x * ma) / m; cyy = (c.sy - a.y * ma) / m;
                        }
                        const dx = cxx - a.x, dy = cyy - a.y, d2 = dx * dx + dy * dy + GSOFT, d = Math.sqrt(d2);
                        const inv = GRAV / (d2 * d);                 // unit-dir · GRAV/d²  = vec · GRAV/(d²·d)
                        a.vx += dx * inv * m; a.vy += dy * inv * m;
                    }
                }
            }
            WEDGES.forEach(([s, t]) => {
                const a = wPby[s], b = wPby[t]; if (!a || !b) return;
                let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
                const f = (d - 78) * 0.012, ux = dx / d, uy = dy / d;
                a.vx += ux * f; a.vy += uy * f; b.vx -= ux * f; b.vy -= uy * f;
            });
            wSpeed += (wSLOW - wSpeed) * 0.01;   // ease from the fast start down to the slow floor over ~6-8s
            wP.forEach(p => { if (p === wDrag) return; p.vx *= .86; p.vy *= .86; p.x += p.vx * wSpeed * wUserSpeed; p.y += p.vy * wSpeed * wUserSpeed; });
            // re-pin the maker to the rim intersection every frame
            const mk = wPby['maker'];
            if (mk && mk !== wDrag) { mk.x = W / 2; mk.y = H / 2 - layoutSpread() * 0.35052; mk.vx = 0; mk.vy = 0; }
            // the settle clock: after HOT_FRAMES the layout is done — measure the disc's actual
            // mean angular rate and hand the motion to the rigid rotation above. Same cruise,
            // none of the force work. wWake() (new data, a layout toggle, a resize) re-heats.
            if (++wHot >= HOT_FRAMES) {
                let wsum = 0, wn = 0;
                const cx0 = W / 2, cy0 = H / 2;
                for (const p of wP) {
                    const rx = p.x - cx0, ry = p.y - cy0, r2 = rx * rx + ry * ry;
                    if (r2 < 100) continue;                        // the core spins numerically wild — skip it
                    wsum += (rx * p.vy - ry * p.vx) / r2 * wSpeed; wn++;   // dial-neutral: wUserSpeed re-applies at spin time
                }
                wOmega = wn ? wsum / wn : 0.0012;
                // clamp to a sane cruise so one outlier can't spin the settled disc absurdly
                const MAXW = 0.004;
                if (!isFinite(wOmega)) wOmega = 0.0012;
                if (wOmega > MAXW) wOmega = MAXW; else if (wOmega < -MAXW) wOmega = -MAXW;
                wSettled = true;
            }
        }
        const GAL_DRIFT_MAX = 8, GAL_DRIFT_ACCEL = 0.01, GAL_DRIFT_DIR = { x: 0.93, y: 0.37 };  // steady ramp to a Milky-Way-ish cruise speed
        // --- the spacetime rubber-sheet ("pantyhose over the noosphere") ---
        // Every node dimples the sheet downward by its WEIGHT = foundational mass + epoch oldness
        // (older + heavier = deeper), so the taxonomy sags into a downward-pointing cone with the
        // ancient bedrock at its throat. `wellDepth` samples that potential anywhere on the sheet;
        // orbs rest at the local depth, grid vertices bend to it. Depth is invisible face-on (you
        // look straight down it) and unfurls into view as you tilt — the sheet swings into profile.
        const AGEK = 2.2;                  // how much epoch (oldness) counts vs raw mass in the dimple weight
        let _wellAttr = [], _wellMax = 1;  // per-frame attractor masses + depth normaliser
        function computeWell() {
            const arr = new Array(wP.length);
            for (let i = 0; i < wP.length; i++) {
                const p = wP[i];
                const oldness = 1 - (p.n.seed == null ? 0.5 : p.n.seed);   // low seed = few layers beneath = deeper; unplaced = middle
                const isMk = p.n.id === 'maker';                            // the black hole's throat depth = its REACH (all views), not its dynamical mass
                arr[i] = { x: p.x, y: p.y, w: isMk ? (p.n.reach || 0) : (p.n.mass || 0) + AGEK * oldness, mk: isMk };
            }
            arr.sort((a, b) => b.w - a.w);
            _wellAttr = arr.slice(0, 26);                                  // the heavy/old cores shape the sheet
            const mkA = arr.find(a => a.mk);                               // the black hole is ALWAYS an attractor (its throat)
            if (mkA && _wellAttr.indexOf(mkA) < 0) _wellAttr.push(mkA);
            let mx = 1;
            for (let i = 0; i < wP.length; i++) { const dd = wellDepth(wP[i].x, wP[i].y); wP[i]._d = dd; if (dd > mx) mx = dd; }
            _wellMax = mx;
            // 2026-10-14: an unplaced orb (no lineage drawn) rests in the middle layer, not on the sheet
            for (let i = 0; i < wP.length; i++) wP[i]._d = wRestDepth(wP[i]._d, wP[i].n.unplaced, mx);
        }
        function wellDepth(x, y) {
            const D2 = (layoutSpread() * 0.22) ** 2;                       // dimple influence radius²
            const BH2 = (layoutSpread() * 0.09) ** 2;                      // black-hole throat: narrow but wide enough to resolve on the mesh
            let phi = 0;
            for (let i = 0; i < _wellAttr.length; i++) {
                const a = _wellAttr[i], dx = x - a.x, dy = y - a.y, r2 = dx * dx + dy * dy;
                if (a.mk) phi += a.w / (1 + r2 / BH2);                    // reach carries the depth; NARROW = a Flamm throat, not a bowl
                else phi += a.w / (1 + r2 / D2);                          // smooth 1/(1+r²) dip
            }
            return phi;
        }
        // Orthographic tilt about the HORIZONTAL axis. `d` is well depth (≥0): deeper points sink
        // DOWN and the sheet funnels toward the throat as the tilt opens. No perspective divide →
        // no negative radius is possible, so the freeze is structurally impossible. Identity at 0.
        function tiltProject(x, y, d) {
            if (wTilt <= 0.001) return { x, y, s: 1, z: 0 };
            const cy = H / 2, wy = y - cy, A = wTilt * 1.36;               // up to ~78°
            const DS = (layoutSpread() * 0.5) / (_wellMax || 1);          // scale deepest node → ~½ span
            const dz = (d || 0) * DS;
            return { x, y: cy + wy * Math.cos(A) + dz * Math.sin(A), s: 1, z: dz * Math.cos(A) - wy * Math.sin(A) };
        }
        function wToWorld(px, py) { return { x: (px - wbx) / wA, y: (py - wby) / wA }; }
        function wPick(px, py) {
            // Detail labels are drawn last, in screen space, so test their visible rectangles
            // before the points beneath them. A displaced name remains a reliable door.
            for (let i = wDetailHits.length - 1; i >= 0; i--) {
                const h = wDetailHits[i];
                if (px >= h.x - h.w / 2 && px <= h.x + h.w / 2
                    && py >= h.y - h.h / 2 && py <= h.y + h.h / 2) return h.p;
            }
            // At far zoom the main hub names deliberately leave their tiny points and occupy
            // the quiet parts of the sphere. The words remain doors to those same entries.
            for (let i = wOverviewHits.length - 1; i >= 0; i--) {
                const h = wOverviewHits[i];
                if (px >= h.x - h.w / 2 && px <= h.x + h.w / 2
                    && py >= h.y - h.h / 2 && py <= h.y + h.h / 2) return h.p;
            }
            let best = null, bd = 1e9;
            wP.forEach(p => {
                const qx = p._px == null ? p.x : p._px, qy = p._py == null ? p.y : p._py;  // click what you SEE (tilted)
                const sx = wbx + qx * wA, sy = wby + qy * wA;
                const d = Math.hypot(sx - px, sy - py), rr = p.r * wA + 6;
                if (d < rr && d < bd) { bd = d; best = p; }
            });
            return best;
        }
        function wRelated(id) {
            const set = new Set([id]);
            // The navigation view needs a readable LOCAL neighborhood. Walking the full
            // transitive component from a broad hub can light nearly the entire ontology,
            // which recreates the hairball this layout exists to avoid.
            if (wMode === "chainHub") {
                (wById[id]?.children || []).forEach(n => set.add(n));
                (wById[id]?.parents || []).forEach(n => set.add(n));
                return set;
            }
            (function down(x) { wById[x].children.forEach(c => { if (!set.has(c)) { set.add(c); down(c); } }); })(id);
            (function up(x) { wById[x].parents.forEach(p => { if (!set.has(p)) { set.add(p); up(p); } }); })(id);
            return set;
        }

        // Chain + hub uses the first tap for navigation: identify and centre the point, then
        // a second tap opens it. This matters on touch screens, where there is no hover with
        // which to learn what a small point is before following it.
        function webSelect(id) {
            const n = wById[id];
            if (wMode === "chainHub" && n && wSelected !== id) {
                wSelected = id; focusChainNode(id, n.isHub ? 0.52 : 0.82); return;
            }
            wSelected = id;
            if (onPick && n && n.entryId) onPick(n.entryId);
        }
        function webDeselect() { wSelected = null; }   // the host owns its own panel

        // text that follows the circle's arc — top labels read normally,
        // bottom labels are flipped so they're upright on the underside
        function arcText(text, cx, cy, radius, bottom, font, fill, glow, hollow) {
            ctx.save();
            ctx.font = font; ctx.fillStyle = fill; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            if (hollow) { ctx.strokeStyle = fill; ctx.lineWidth = 1.5; }
            if (glow) { ctx.shadowBlur = 10; ctx.shadowColor = fill; }
            const chars = [...text];
            const widths = chars.map(ch => ctx.measureText(ch).width);
            const span = widths.reduce((a, b) => a + b, 0) / radius;
            const dir = bottom ? -1 : 1;
            let ang = (bottom ? Math.PI / 2 : -Math.PI / 2) - dir * span / 2;
            for (let i = 0; i < chars.length; i++) {
                ang += dir * (widths[i] / 2) / radius;
                ctx.save();
                ctx.translate(cx + radius * Math.cos(ang), cy + radius * Math.sin(ang));
                ctx.rotate(bottom ? ang - Math.PI / 2 : ang + Math.PI / 2);
                if (hollow) ctx.strokeText(chars[i], 0, 0); else ctx.fillText(chars[i], 0, 0);
                ctx.restore();
                ang += dir * (widths[i] / 2) / radius;
            }
            ctx.restore();
        }

        // Far out, the rail is necessarily thin and the sphere has broad quiet fields above
        // and below it. Let a handful of the strongest VISIBLE hubs use those fields as an
        // overview index. As zoom rises, labels shrink and glide back to their actual nodes;
        // at ordinary reading scale the normal node labels take over without a second system.
        function overviewLabelCrossesCyan(box, lineField) {
            if (!lineField) return false;
            const x0 = Math.floor((box.x - box.w / 2) / lineField.cell);
            const x1 = Math.floor((box.x + box.w / 2) / lineField.cell);
            const y0 = Math.floor((box.y - box.h / 2) / lineField.cell);
            const y1 = Math.floor((box.y + box.h / 2) / lineField.cell);
            let crossed = 0;
            for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
                if (!lineField.cells.has(gx + ',' + gy)) continue;
                // Two occupied cells means a visible length of cyan actually passes beneath
                // the word, rather than a single anti-aliased endpoint merely touching its box.
                if (++crossed >= 2) return true;
            }
            return false;
        }

        function drawChainOverviewLabels(c, lineField) {
            wOverviewHits = [];
            if (wMode !== "chainHub" || wView.k >= 0.30) return;
            const amount = Math.max(0, Math.min(1, (0.30 - wView.k) / 0.28));
            const screenPoint = p => ({ x: wbx + p._px * wA, y: wby + p._py * wA });
            const hubs = wP.filter(p => {
                if (!p.n.isHub) return false;
                const s = screenPoint(p);
                return Math.hypot(s.x - c.x, s.y - c.y) < c.r * 0.94;
            }).sort((a, b) => a.n.hubRank - b.n.hubRank);
            if (!hubs.length) return;

            // Generate label cells from the circle's actual chords. Small spheres generally
            // admit about twelve; broad desktop spheres admit more. We then keep adding hubs
            // until real text rectangles collide, rather than enforcing the former 6/8 cap.
            const slots = [], targetCell = Math.max(74, Math.min(105, c.r * 0.42));
            [-0.58, -0.27, 0.27, 0.58].forEach(yf => {
                const y = c.y + c.r * yf;
                const half = Math.sqrt(Math.max(0, c.r * c.r - (y - c.y) ** 2)) * 0.78;
                const cols = Math.max(2, Math.floor(half * 2 / targetCell));
                const cell = half * 2 / cols;
                for (let col = 0; col < cols; col++) slots.push({
                    x: c.x - half + cell * (col + 0.5), y,
                    side: Math.sign(yf), width: cell * 0.88,
                });
            });
            const occupied = [];
            const overlaps = box => occupied.some(other => !(
                box.x + box.w / 2 + 4 < other.x - other.w / 2
                || box.x - box.w / 2 - 4 > other.x + other.w / 2
                || box.y + box.h / 2 + 3 < other.y - other.h / 2
                || box.y - box.h / 2 - 3 > other.y + other.h / 2
            ));
            const labelFor = (p, slot) => {
                // The overview landmarks are deliberately 20% larger than the restrained
                // hollow-label pass; collision fitting below still protects narrow screens.
                let fontPx = (12.5 + amount * Math.max(1, 5.5 - p.n.hubRank * 0.30)) * 1.20;
                const words = String(p.n.label || p.n.id).split(/\s+/), candidates = [];
                if (words.length > 1) {
                    for (let cut = 1; cut < words.length; cut++) candidates.push([
                        words.slice(0, cut).join(" "), words.slice(cut).join(" ")
                    ]);
                }
                let lines = [words.join(" ")];
                if (candidates.length) {
                    ctx.font = `700 ${fontPx}px Orbitron, sans-serif`;
                    lines = candidates.sort((a, b) => Math.max(...a.map(s => ctx.measureText(s).width))
                        - Math.max(...b.map(s => ctx.measureText(s).width)))[0];
                }
                while (fontPx > 11.4) {
                    ctx.font = `700 ${fontPx}px Orbitron, sans-serif`;
                    if (Math.max(...lines.map(s => ctx.measureText(s).width)) <= slot.width) break;
                    fontPx -= 0.5;
                }
                ctx.font = `700 ${fontPx}px Orbitron, sans-serif`;
                const lineH = fontPx * 1.08, widest = Math.max(...lines.map(s => ctx.measureText(s).width));
                return { fontPx, lines, lineH, widest };
            };

            ctx.save();
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            hubs.forEach(p => {
                const node = screenPoint(p);
                const preferredSide = p.n.chainOrder % 2 ? 1 : -1;
                let placed = null;
                [...slots].sort((a, b) => {
                    const ac = Math.abs(a.x - node.x) + (a.side === preferredSide ? 0 : c.r * 0.12);
                    const bc = Math.abs(b.x - node.x) + (b.side === preferredSide ? 0 : c.r * 0.12);
                    return ac - bc || Math.abs(a.y - c.y) - Math.abs(b.y - c.y);
                }).some(slot => {
                    const label = labelFor(p, slot);
                    const x = node.x + (slot.x - node.x) * amount;
                    const y = node.y + (slot.y - node.y) * amount;
                    const box = { x, y, w: label.widest + 16, h: label.lines.length * label.lineH + 12 };
                    const corner = Math.hypot(box.w / 2, box.h / 2);
                    if (Math.hypot(x - c.x, y - c.y) + corner > c.r * 0.94 || overlaps(box)) return false;
                    placed = { slot, label, box }; return true;
                });
                if (!placed) return;
                const { slot, label, box } = placed;
                const { fontPx, lines, lineH, widest } = label;
                const { x, y } = box;
                slots.splice(slots.indexOf(slot), 1); occupied.push(box);

                if (amount > 0.06) {
                    ctx.save(); ctx.setLineDash([3, 4]);
                    ctx.strokeStyle = `rgba(255,209,102,${0.10 + amount * 0.22})`;
                    ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.moveTo(node.x, node.y);
                    ctx.lineTo(x, y - slot.side * (lines.length * lineH / 2 + 5)); ctx.stroke();
                    ctx.restore();
                }
                // Restyle THIS SAME overview word in place; selection and click-to-focus do not
                // participate. Quiet-space words stay hollow gold. A word whose screen-space
                // box is crossed by cyan gets the established off-white fill and dark outline.
                const overCyan = overviewLabelCrossesCyan(box, lineField);
                ctx.font = `700 ${fontPx}px Orbitron, sans-serif`;
                ctx.lineJoin = "round";
                ctx.lineWidth = overCyan ? 2.8 : 0.85;
                ctx.strokeStyle = overCyan ? 'rgba(5,8,22,.94)'
                    : `rgba(255,209,102,${0.58 + amount * 0.26})`;
                ctx.fillStyle = '#fff4cf';
                ctx.shadowBlur = 3.5 * amount;
                ctx.shadowColor = overCyan ? "rgba(5,8,22,.30)" : "rgba(255,209,102,.24)";
                lines.forEach((line, li) => {
                    const ly = y + (li - (lines.length - 1) / 2) * lineH;
                    ctx.strokeText(line, x, ly);
                    if (overCyan) ctx.fillText(line, x, ly);
                });
                ctx.shadowBlur = 0;
                wOverviewHits.push({ x, y, w: widest + 16, h: lines.length * lineH + 12, p });
            });
            ctx.restore();
        }

        // Orbs establish the map; names are a second, screen-space navigation layer. Keeping
        // this pass separate means a later orb can never paint over an earlier name, and real
        // text rectangles—not a fixed label count—decide how many names the viewport can hold.
        function drawChainDetailLabels(c, labelCandidates, orbObstacles) {
            wDetailHits = [];
            if (!labelCandidates.length) return;

            const CELL = 48, orbGrid = new Map();
            orbObstacles.forEach(orb => {
                if (orb.r < 3.5 || Math.hypot(orb.x - c.x, orb.y - c.y) > c.r + orb.r) return;
                const x0 = Math.floor((orb.x - orb.r - 4) / CELL), x1 = Math.floor((orb.x + orb.r + 4) / CELL);
                const y0 = Math.floor((orb.y - orb.r - 4) / CELL), y1 = Math.floor((orb.y + orb.r + 4) / CELL);
                for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
                    const key = gx + ',' + gy;
                    let bucket = orbGrid.get(key); if (!bucket) { bucket = []; orbGrid.set(key, bucket); }
                    bucket.push(orb);
                }
            });

            const occupied = wOverviewHits.map(h => ({ ...h, overview: true }));
            const boxesOverlap = (box, other, gap = 4) => !(
                box.x + box.w / 2 + gap < other.x - other.w / 2
                || box.x - box.w / 2 - gap > other.x + other.w / 2
                || box.y + box.h / 2 + gap < other.y - other.h / 2
                || box.y - box.h / 2 - gap > other.y + other.h / 2
            );
            const insideSphere = box => [-1, 1].every(sx => [-1, 1].every(sy =>
                Math.hypot(box.x + sx * box.w / 2 - c.x, box.y + sy * box.h / 2 - c.y) <= c.r * 0.955
            ));
            const overlapsOrb = (box, ownId) => {
                const x0 = Math.floor((box.x - box.w / 2 - 4) / CELL), x1 = Math.floor((box.x + box.w / 2 + 4) / CELL);
                const y0 = Math.floor((box.y - box.h / 2 - 4) / CELL), y1 = Math.floor((box.y + box.h / 2 + 4) / CELL);
                const seen = new Set();
                for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
                    const bucket = orbGrid.get(gx + ',' + gy); if (!bucket) continue;
                    for (const orb of bucket) {
                        if (orb.id === ownId || seen.has(orb.id)) continue; seen.add(orb.id);
                        const dx = Math.max(Math.abs(orb.x - box.x) - box.w / 2, 0);
                        const dy = Math.max(Math.abs(orb.y - box.y) - box.h / 2, 0);
                        if (dx * dx + dy * dy < (orb.r + 3) ** 2) return true;
                    }
                }
                return false;
            };
            const fitLabel = candidate => {
                const text = String(candidate.p.n.label || candidate.p.n.id);
                const maxWidth = Math.min(190, Math.max(96, c.r * 0.34));
                const weight = candidate.strong ? 700 : 400;
                let fontPx = candidate.fontPx, lines = [text], widest = Infinity;
                const wordCuts = [];
                const words = text.trim().split(/\s+/);
                if (words.length > 1) for (let cut = 1; cut < words.length; cut++) {
                    wordCuts.push([words.slice(0, cut).join(' '), words.slice(cut).join(' ')]);
                }
                if (words.length === 1 && text.length > 14) {
                    for (let cut = 4; cut <= text.length - 4; cut++) {
                        if ('-_/'.includes(text[cut - 1])) wordCuts.push([text.slice(0, cut), text.slice(cut)]);
                    }
                }
                const measure = () => {
                    ctx.font = `${weight} ${fontPx}px Orbitron, sans-serif`;
                    const choices = [[text], ...wordCuts];
                    lines = choices.sort((a, b) => Math.max(...a.map(s => ctx.measureText(s).width))
                        - Math.max(...b.map(s => ctx.measureText(s).width)))[0];
                    widest = Math.max(...lines.map(s => ctx.measureText(s).width));
                };
                measure();
                while (widest > maxWidth && fontPx > 9.5) { fontPx -= 0.5; measure(); }
                const lineH = fontPx * 1.12;
                return { fontPx, weight, lines, widest, lineH, w: widest + 10, h: lines.length * lineH + 8 };
            };
            const anchorsFor = (candidate, label, extra) => {
                const p = candidate.p, x = candidate.x, y = candidate.y, r = candidate.r;
                const vg = r + 6 + extra, hg = r + 7 + extra;
                const top = { x, y: y - vg - label.h / 2, kind: 'top', extra };
                const bottom = { x, y: y + vg + label.h / 2, kind: 'bottom', extra };
                const left = { x: x - hg - label.w / 2, y, kind: 'left', extra };
                const right = { x: x + hg + label.w / 2, y, kind: 'right', extra };
                const dx = (r + 7 + extra + label.w / 2) * 0.72;
                const dy = (r + 6 + extra + label.h / 2) * 0.72;
                const diagonals = [
                    { x: x + dx, y: y - dy, kind: 'top-right', extra },
                    { x: x - dx, y: y - dy, kind: 'top-left', extra },
                    { x: x + dx, y: y + dy, kind: 'bottom-right', extra },
                    { x: x - dx, y: y + dy, kind: 'bottom-left', extra },
                ];
                const bottomFirst = candidate.isHub ? p.n.chainOrder % 2 : stableUnit(p.n.id + ':label-side') > 0.5;
                const horizontal = stableUnit(p.n.id + ':label-horizontal') > 0.5 ? [right, left] : [left, right];
                return bottomFirst ? [bottom, top, ...horizontal, ...diagonals.reverse()]
                    : [top, bottom, ...horizontal, ...diagonals];
            };

            labelCandidates.sort((a, b) => b.priority - a.priority || b.r - a.r
                || String(a.p.n.label).localeCompare(String(b.p.n.label)));
            const placedLabels = [];
            labelCandidates.forEach(candidate => {
                const label = fitLabel(candidate);
                let placed = null;
                const rings = candidate.force ? [0, 11, 25, 42, 62] : [0, 10, 23];
                rings.some(extra => anchorsFor(candidate, label, extra).some(anchor => {
                    const box = { x: anchor.x, y: anchor.y, w: label.w, h: label.h };
                    if (!insideSphere(box) || occupied.some(other => boxesOverlap(box, other))
                        || overlapsOrb(box, candidate.p.n.id)) return false;
                    placed = { candidate, label, box, anchor }; return true;
                }));
                // Selected, hovered, and searched entries must remain nameable. If every clean
                // pocket is occupied by points, keep protecting other words but allow the name
                // to bridge small orbs; it will be painted after them and remain legible.
                if (!placed && candidate.force) rings.some(extra => anchorsFor(candidate, label, extra).some(anchor => {
                    const box = { x: anchor.x, y: anchor.y, w: label.w, h: label.h };
                    if (!insideSphere(box) || occupied.some(other => !other.overview && boxesOverlap(box, other))) return false;
                    placed = { candidate, label, box, anchor }; return true;
                }));
                if (!placed) return;
                occupied.push(placed.box); placedLabels.push(placed);
            });

            ctx.save();
            // Leaders appear only when collision avoidance moved a word away from its natural
            // top/bottom perch. Drawing all leaders before all words keeps the typography clean.
            placedLabels.forEach(({ candidate, label, box, anchor }) => {
                if ((anchor.kind === 'top' || anchor.kind === 'bottom') && anchor.extra < 11) return;
                const vx = box.x - candidate.x, vy = box.y - candidate.y, distance = Math.hypot(vx, vy) || 1;
                const sx = candidate.x + vx / distance * (candidate.r + 2);
                const sy = candidate.y + vy / distance * (candidate.r + 2);
                const edgeScale = Math.min(
                    Math.abs(vx) < 0.01 ? Infinity : (box.w / 2) / Math.abs(vx),
                    Math.abs(vy) < 0.01 ? Infinity : (box.h / 2) / Math.abs(vy)
                );
                ctx.beginPath(); ctx.moveTo(sx, sy);
                ctx.lineTo(box.x - vx * edgeScale, box.y - vy * edgeScale);
                ctx.lineWidth = 0.8; ctx.strokeStyle = candidate.leaderColor; ctx.stroke();
            });
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
            placedLabels.forEach(({ candidate, label, box }) => {
                ctx.font = `${label.weight} ${label.fontPx}px Orbitron, sans-serif`;
                ctx.lineWidth = candidate.strong ? 3.2 : 2.6;
                ctx.strokeStyle = 'rgba(5,8,22,.94)';
                ctx.fillStyle = candidate.color;
                label.lines.forEach((line, li) => {
                    const ly = box.y + (li - (label.lines.length - 1) / 2) * label.lineH;
                    ctx.strokeText(line, box.x, ly); ctx.fillText(line, box.x, ly);
                });
                wDetailHits.push({ x: box.x, y: box.y, w: box.w, h: box.h, p: candidate.p });
            });
            ctx.restore();
        }
        function webDraw() {
            const c = nooScreen || { x: W / 2, y: H / 2, r: Math.min(W, H) * 0.30 };
            // fit the compact blob into the circle, then apply the user's zoom/pan around the centre
            const layoutHalf = layoutSpread() * 0.34;
            const sc = (c.r * 0.97) / layoutHalf;
            const bcx = c.x - sc * (W / 2), bcy = c.y - sc * (H / 2);
            wA = sc * wView.k;
            wbx = c.x + wView.k * (bcx - c.x) + wView.x;
            wby = c.y + wView.k * (bcy - c.y) + wView.y;

            // The Maker is glued to the trunk–rim intersection in SCREEN space:
            // whatever the pan/zoom, he sits where the line of descent meets
            // the noosphere, half in, half out.
            const mkPin = wPby['maker'];
            if (mkPin && mkPin !== wDrag) {
                const wpt = wToWorld(c.x, c.y - c.r);
                mkPin.x = wpt.x; mkPin.y = wpt.y; mkPin.vx = 0; mkPin.vy = 0;
            }

            ctx.save();
            ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.clip();
            // noosphere interior — a dark bubble containing the web
            ctx.globalAlpha = 0.92; ctx.fillStyle = '#0a0a0f'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
            // faint inner tint
            const rg = ctx.createRadialGradient(c.x, c.y, c.r * 0.1, c.x, c.y, c.r);
            rg.addColorStop(0, 'rgba(0,255,249,0.05)'); rg.addColorStop(0.7, 'rgba(176,38,255,0.04)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.fill();

            // CORPORATA — hollow letters at half strength, drawn UNDER the web
            // so entries drifting across it stay legible over the ring name
            const cszIn = Math.max(12, Math.round(c.r * 0.15));
            arcText('CORPORATA', c.x, c.y, c.r - cszIn * 1.05, false,
                '700 ' + cszIn + 'px Orbitron, sans-serif', 'rgba(0,255,249,0.45)', true, true);

            ctx.save();
            ctx.translate(wbx, wby); ctx.scale(wA, wA);
            // spacetime well: recompute the sheet's dimples, then project every node to rest on it
            // Face-on, the well is invisible (you look straight down it) and tiltProject is the
            // identity — so the sort + per-node attractor sums only run when the tilt can show
            // them. At 2,000 nodes that is ~54k evaluations per frame that simply vanish.
            if (wTilt > 0.001) {
                computeWell();
                wP.forEach(p => { const q = tiltProject(p.x, p.y, p._d); p._px = q.x; p._py = q.y; p._ps = q.s; p._pz = q.z; });
            } else {
                wP.forEach(p => { p._px = p.x; p._py = p.y; p._ps = 1; p._pz = 0; });
            }
            // the bent sheet ("pantyhose") — a grid sagging into the wells; fades in as you tilt
            if (wTilt > 0.02) {
                const N = 48, cx0 = W / 2, cy0 = H / 2, ext = (c.r / wA) * 1.3, step = (ext * 2) / N, gp = [];
                const phx = (galDrift * GAL_DRIFT_DIR.x) % step, phy = (galDrift * GAL_DRIFT_DIR.y) % step;   // scroll the grid past the fixed black hole = the cruise (extends to fill the whole sphere)
                for (let ix = 0; ix <= N; ix++) { gp[ix] = []; for (let iy = 0; iy <= N; iy++) { const gx = cx0 - ext + ix * step - phx, gy = cy0 - ext + iy * step - phy; gp[ix][iy] = tiltProject(gx, gy, wellDepth(gx, gy)); } }
                ctx.globalAlpha = 0.6 * Math.min(1, (wTilt - 0.02) / 0.3); ctx.lineWidth = 0.7 / wA;
                for (let ix = 0; ix <= N; ix++) for (let iy = 0; iy <= N; iy++) {
                    const a = gp[ix][iy];
                    if (ix < N) { const b = gp[ix + 1][iy]; ctx.strokeStyle = 'rgba(0,255,249,0.30)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
                    if (iy < N) { const b = gp[ix][iy + 1]; ctx.strokeStyle = 'rgba(176,38,255,0.26)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
                }
                ctx.globalAlpha = 1;
            }
            const focusId = wHover ? wHover.n.id : wSelected;
            // A search query lights its matches and dims everything else — it rides the SAME
            // `lit` channel the weave/hover highlight uses, so matched orbs keep full alpha,
            // keep their labels at any zoom, and the rest of the disc recedes to context.
            const q = window.__nooQ || "";
            const lit = q
              ? new Set(wP.filter(p2 => (p2.n.label || "").toLowerCase().includes(q)
                                     || (p2.n.id || "").toLowerCase().includes(q)).map(p2 => p2.n.id))
              : (wWeave && focusId) ? wRelated(focusId) : null;
            const chainOverview = wMode === "chainHub" && wView.k < 0.30;
            // A coarse screen-space trace of the cyan weave. It is much cheaper and steadier
            // than reading pixels back from the canvas, and gives the overview typography an
            // honest answer to one question: is this label over graph, or over quiet space?
            const overviewLineField = chainOverview ? { cell: 10, cells: new Set() } : null;

            // The gold dashed rail is a navigation ordering only. It never enters WEDGES and
            // therefore cannot be mistaken by the renderer for a judged ontological claim.
            if (wMode === "chainHub") {
                const rail = wP.filter(p => p.n.isHub).sort((a, b) => a.n.chainOrder - b.n.chainOrder);
                if (rail.length > 1) {
                    ctx.save(); ctx.beginPath(); ctx.moveTo(rail[0]._px, rail[0]._py);
                    for (let i = 1; i < rail.length; i++) ctx.lineTo(rail[i]._px, rail[i]._py);
                    ctx.setLineDash([9 / wA, 8 / wA]); ctx.lineWidth = 1.2 / wA;
                    ctx.strokeStyle = 'rgba(255,209,102,.24)'; ctx.stroke(); ctx.restore();
                }
            }

            const HUB_K = wMode === "chainHub" ? Infinity : 5, _hubDrawn = {};
            // In the full web, a hub past K lines reads as mass instead of a hairball. Chain +
            // hub draws every kind-of rung because those chains are the subject of the view.
            WEDGES.forEach(([s, t]) => {
                const a = wPby[s], b = wPby[t]; if (!a || !b) return;
                const on = lit ? (lit.has(s) && lit.has(t)) : true;
                const litFocus = lit && (s === focusId || t === focusId);
                if (!litFocus) {
                    const sd = a.n.deg || 0, td = b.n.deg || 0;
                    if (Math.max(sd, td) > HUB_K) {
                        const hub = sd >= td ? s : t;               // cap the heavier endpoint's drawn lines
                        if ((_hubDrawn[hub] = (_hubDrawn[hub] || 0) + 1) > HUB_K) return;
                    }
                }
                const ax = a._px, ay = a._py, bx = b._px, by = b._py;   // tilt-projected endpoints
                const mx = (ax + bx) / 2, my = (ay + by) / 2 - 14;
                if (overviewLineField && on && !litFocus) {
                    const screenLength = Math.hypot(bx - ax, by - ay) * wA;
                    const steps = Math.max(3, Math.min(36, Math.ceil(screenLength / overviewLineField.cell)));
                    for (let step = 0; step <= steps; step++) {
                        const t = step / steps, u = 1 - t;
                        const qx = u * u * ax + 2 * u * t * mx + t * t * bx;
                        const qy = u * u * ay + 2 * u * t * my + t * t * by;
                        const sx = wbx + qx * wA, sy = wby + qy * wA;
                        overviewLineField.cells.add(Math.floor(sx / overviewLineField.cell) + ',' + Math.floor(sy / overviewLineField.cell));
                    }
                }
                ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by);
                ctx.lineWidth = (litFocus ? 1.6 : (on ? (wMode === "chainHub" ? 0.9 : 0.7) : 0.4)) / wA;
                ctx.strokeStyle = litFocus ? 'rgba(255,0,110,.9)'
                    : on ? (wMode === "chainHub" ? 'rgba(0,255,249,.28)' : 'rgba(0,255,249,.16)')
                    : 'rgba(0,255,249,.04)';
                ctx.stroke();
                if (litFocus) {
                    const ang = Math.atan2(by - my, bx - mx), hh = 7 / wA;
                    ctx.beginPath(); ctx.moveTo(bx, by);
                    ctx.lineTo(bx - Math.cos(ang - .4) * hh, by - Math.sin(ang - .4) * hh);
                    ctx.lineTo(bx - Math.cos(ang + .4) * hh, by - Math.sin(ang + .4) * hh);
                    ctx.closePath(); ctx.fillStyle = 'rgba(255,0,110,.9)'; ctx.fill();
                }
            });

            const tNow = performance.now();
            const wOrder = wTilt > 0.001 ? [...wP].sort((a, b) => b._pz - a._pz) : wP;  // far → near, so near draws on top
            const labelCandidates = [], orbObstacles = [];
            wOrder.forEach(p => {
                const X = p._px, Y = p._py, R = Math.max(0.4, p.r * p._ps);   // tilt-projected centre + foreshortened radius (floored: ctx.arc throws on <0)
                const screenX = wbx + X * wA, screenY = wby + Y * wA, screenR = R * wA;
                orbObstacles.push({ id: p.n.id, x: screenX, y: screenY, r: screenR });
                const on = lit ? lit.has(p.n.id) : true;
                const col = WSUB[p.n.sub];
                const isFocus = p.n.id === focusId;
                const unlinked = wMode === "chainHub" && (p.n.unlinked || p.n.loose);
                const isHub = wMode === "chainHub" && p.n.isHub;
                const alpha = wOrbAlpha(on, unlinked, p.n.unplaced, isFocus || p.n.id === wSelected || isHub);
                ctx.globalAlpha = alpha;
                if (isFocus || p.n.id === wSelected) { ctx.beginPath(); ctx.arc(X, Y, R + 7, 0, 7); ctx.fillStyle = col + '22'; ctx.fill(); }
                // Once a macro hub is focused, a strong direct child becomes the next local
                // hub. Tool therefore reveals Chart; focusing Chart reveals Plot. This is
                // semantic zoom over the same judged edges, not a second classification.
                const isLocalHub = wMode === "chainHub" && !isHub && !!focusId && on
                    && p.n.children.length > 0 && (p.n.reach >= 8 || p.n.children.length >= 6);
                if (isHub || isLocalHub) {
                    ctx.beginPath(); ctx.arc(X, Y, R + 4 / wA, 0, Math.PI * 2);
                    ctx.lineWidth = 1.1 / wA;
                    ctx.strokeStyle = isHub ? 'rgba(255,209,102,.72)' : 'rgba(0,255,249,.72)';
                    ctx.stroke();
                }
                // new entries (≤14 days) breathe: the web is visibly growing
                const newPulse = p.n.age <= 14 ? 8 + 8 * Math.sin(tNow * 0.004 + p.x * 0.1) : 0;
                ctx.shadowBlur = (isFocus ? 16 : 8) + newPulse + (WGLOW[p.n.sub] ? 6 : 0); ctx.shadowColor = WGLOW[p.n.sub] || col;
                ctx.beginPath(); ctx.arc(X, Y, R, 0, 7); ctx.fillStyle = col; ctx.fill();
                // 2026-10-15: the dark outline marks explicit: no. It marked yes, which nearly every
                // trailer says, so it told nothing; an unknown (no door-valid trailer) is not outlined.
                ctx.shadowBlur = 0;
                if (p.n.explicit === false) { ctx.lineWidth = 1.3 / wA; ctx.strokeStyle = 'rgba(5,8,22,.9)'; ctx.stroke(); }
                // current vibes: a ring segment orbits active entries — the
                // more contributions touched it this month, the faster it spins
                if (p.n.activity > 0 && on && wSpin) {
                    const spin = tNow * (0.0006 + Math.min(p.n.activity, 20) * 0.00035);
                    const rr = R + 5 / wA;
                    ctx.lineWidth = 1.5 / wA; ctx.strokeStyle = col; ctx.globalAlpha = alpha * 0.85;
                    ctx.beginPath(); ctx.arc(X, Y, rr, spin, spin + 1.2); ctx.stroke();
                    ctx.globalAlpha = alpha * 0.4;
                    ctx.beginPath(); ctx.arc(X, Y, rr, spin + Math.PI, spin + Math.PI + 1.2); ctx.stroke();
                    ctx.globalAlpha = alpha;
                }
                ctx.globalAlpha = 1;
                // Labels earn their place by zoom. Far out, the disc should read as SHAPE —
                // mass, colour, density — so names fall away entirely and only what you are
                // actively pointing at (search hit, selection, hover) keeps its name.
                const queryMatch = !!q && !!lit && lit.has(p.n.id);
                const named = isFocus || p.n.id === wSelected || queryMatch
                    || (lit && lit.has(p.n.id) && (wMode !== "chainHub" || (wView.k >= 0.72 && p.r > 7)));
                const hubNamed = isHub && !chainOverview
                    && (wView.k >= 0.12 || p.n.hubRank < 2 || p.n.chainOrder % 4 === 0);
                const detailNamed = wMode === "chainHub"
                    ? wView.k >= 0.32 && (lit ? on && (p.r > 7 || wView.k >= 0.90) : (p.r > 7 || wView.k >= 0.70))
                    : wView.k >= 0.75 && (p.r > 9 || wView.k > 1.4);
                const showLbl = named || hubNamed || isLocalHub || detailNamed;
                if (showLbl) {
                    const selected = p.n.id === wSelected;
                    const strong = isFocus || selected || queryMatch || isHub || isLocalHub;
                    const priority = selected ? 100000 : isFocus ? 90000 : queryMatch ? 80000
                        : isLocalHub ? 70000 : isHub ? 60000 - (p.n.hubRank || 0)
                        : named ? 50000 : 1000 + p.r;
                    labelCandidates.push({
                        p, x: screenX, y: screenY, r: screenR, isHub, strong, priority,
                        force: selected || isFocus || queryMatch,
                        fontPx: (isHub || isLocalHub) ? 14 : p.r > 9 ? 13 : 11.5,
                        color: on ? (isHub ? '#fff4cf' : isLocalHub ? '#bdfcfb' : '#e2e8f0') : 'rgba(226,232,240,.3)',
                        leaderColor: isHub ? 'rgba(255,209,102,.38)' : isLocalHub
                            ? 'rgba(0,255,249,.34)' : 'rgba(226,232,240,.25)',
                    });
                }
            });
            ctx.restore();
            drawChainOverviewLabels(c, overviewLineField);
            drawChainDetailLabels(c, labelCandidates, orbObstacles);
            ctx.restore();

            // the noosphere ring
            ctx.strokeStyle = 'rgba(0,255,249,0.5)'; ctx.lineWidth = 2;
            ctx.shadowBlur = 18; ctx.shadowColor = '#00fff9';
            ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0;

            // plugged-in agents: fingerprinted dots docked to the INSIDE of the rim (from /api/orient
            // presence). Each agent's angle is a deterministic hash of its chain fingerprint, so its dot
            // always returns to the same point. Unlike the Maker, an agent has no natural-side half — it
            // is fully corporata — so its dot is clipped to the noosphere interior: it sits inside with
            // its outer half tucked under the rim, a sidecar mounted on the made world's edge.
            window.__presDots = [];   // screen positions for click-to-inspect
            if (window.__presence && window.__presence.length) {
                const FAM = { qwen: '#00fff9', gemma: '#b026ff', llama: '#ffaa00', mistral: '#ff006e', claude: '#e2e8f0', nemotron: '#76b900' };
                const tN = performance.now();
                // the record-time readout sits at the foot of the rim; presence labels keep clear of it too
                const presLabelBoxes = [{ x0: c.x - 50, x1: c.x + 50, y0: c.y + c.r - 44, y1: c.y + c.r - 22 }];
                window.__presence.forEach((a, i) => {
                    let h = 2166136261; const s = a.fingerprint || a.label || ('a' + i);
                    for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = (h * 16777619) >>> 0; }
                    const ang = (h % 100000) / 100000 * Math.PI * 2;
                    const ca = Math.cos(ang), sa = Math.sin(ang);
                    const px = c.x + ca * c.r, py = c.y + sa * c.r;   // center ON the rim → clip cuts the outer half
                    window.__presDots.push({ x: px, y: py, r: 14, fp: a.fingerprint, label: a.label, family: a.family });
                    const col = FAM[a.family] || '#94a3b8';
                    const pulse = 1 + 0.6 * Math.sin(tN * 0.004 + i * 1.7);
                    // dot + halo, clipped to the noosphere so only the inner (made-side) half shows
                    ctx.save();
                    ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.clip();
                    ctx.shadowBlur = 12 + 6 * pulse; ctx.shadowColor = col; ctx.fillStyle = col;
                    ctx.beginPath(); ctx.arc(px, py, 4.5 + pulse, 0, Math.PI * 2); ctx.fill();
                    ctx.shadowBlur = 0; ctx.globalAlpha = 0.45; ctx.strokeStyle = col; ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.arc(px, py, 9 + pulse * 1.6, 0, Math.PI * 2); ctx.stroke();
                    ctx.restore();
                    // label sits INSIDE the rim, reading inward (unclipped). Angles are hashes, so two
                    // agents can dock side by side: a label that would cover an earlier one steps
                    // further inward along its own radius until its rectangle is clear.
                    const text = (a.label || '?') + (a.fingerprint ? ' ·' + a.fingerprint.slice(0, 4) : '');
                    ctx.font = '400 11px "JetBrains Mono", monospace'; ctx.fillStyle = col;
                    const tw = ctx.measureText(text).width, th = 13, left = ca < 0;
                    let lx = 0, ly = 0, box = null;
                    for (let step = 0; step < 14; step++) {
                        const rr = c.r - 15 - step * 15;
                        lx = c.x + ca * rr; ly = c.y + sa * rr;
                        box = { x0: left ? lx : lx - tw, x1: left ? lx + tw : lx, y0: ly - th / 2, y1: ly + th / 2 };
                        if (!presLabelBoxes.some(o => box.x0 < o.x1 + 4 && box.x1 > o.x0 - 4 && box.y0 < o.y1 + 2 && box.y1 > o.y0 - 2)) break;
                    }
                    presLabelBoxes.push(box);
                    ctx.textAlign = left ? 'left' : 'right'; ctx.textBaseline = 'middle';
                    ctx.fillText(text, lx, ly);
                    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
                });
            }

            // The Maker, straddling the threshold: the in-clip copy shows the
            // inner half; this unclipped twin at the same screen point paints
            // the outer half so it reads as one dot on the boundary.
            const mkOut = wPby['maker'];
            if (mkOut) {
                const mr = mkOut.r * wA;
                ctx.save();
                ctx.shadowBlur = 16; ctx.shadowColor = WSUB.maker;
                ctx.fillStyle = WSUB.maker;
                ctx.beginPath(); ctx.arc(c.x, c.y - c.r, mr, 0, Math.PI * 2); ctx.fill();
                ctx.restore();
                ctx.font = '400 11px Orbitron, sans-serif'; ctx.fillStyle = '#e2e8f0';
                ctx.textAlign = 'right';
                ctx.fillText('The Maker', c.x - mr - 8, c.y - c.r - 4);
                ctx.textAlign = 'start';
            }

            // The logged-in human, straddling the corporata line. Unlike an agent (fully inside,
            // clipped to the interior), a person sits ON the threshold — so this dot is drawn
            // UNCLIPPED, centered on the rim: half in the made world, half in the natural. The
            // angle is a stable hash of the fingerprint, biased to the upper arc so you stand on
            // the line beside the Maker. Gold — neither a substrate colour nor the Maker's pink.
            if (window.__me && window.__me.fingerprint) {
                const me = window.__me;
                let h = 2166136261; const s = me.fingerprint;
                for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = (h * 16777619) >>> 0; }
                const frac = (h % 100000) / 100000;
                const ang = -Math.PI / 2 + (frac - 0.5) * Math.PI * 0.7;   // upper arc, centered on the top
                const ca = Math.cos(ang), sa = Math.sin(ang);
                const hx = c.x + ca * c.r, hy = c.y + sa * c.r;            // centered ON the rim → straddles it
                const hr = 6.5 * wA, pulse = 1 + 0.5 * Math.sin(performance.now() * 0.0035), col = '#ffd166';
                ctx.save();
                ctx.shadowBlur = 16 + 6 * pulse; ctx.shadowColor = col; ctx.fillStyle = col;
                ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.fill();
                ctx.shadowBlur = 0; ctx.globalAlpha = 0.5; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
                ctx.beginPath(); ctx.arc(hx, hy, hr + 5 + pulse * 2, 0, Math.PI * 2); ctx.stroke();
                ctx.restore();
                const lx = hx + ca * 14, ly = hy + sa * 14;               // label reads outward from the rim
                ctx.font = '400 11px "JetBrains Mono", monospace'; ctx.fillStyle = col;
                ctx.textAlign = ca < 0 ? 'right' : 'left'; ctx.textBaseline = 'middle';
                ctx.fillText((me.name || 'you') + ' ·' + me.fingerprint.slice(0, 4), lx, ly);
                ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
            }

            // contoured label: noosphere outside the bottom (CORPORATA is drawn
            // inside the clip, beneath the web)
            const nsz = Math.max(10, Math.round(c.r * 0.078));
            arcText('noosphere', c.x, c.y, c.r + nsz * 1.15, true, nsz + 'px "JetBrains Mono", monospace', 'rgba(148,163,184,0.85)', false);

        }

  // ── the data adapter: /api/graph → the tuple shape the renderer was written for ──
  // Mirrors quartermachines' /api/corporata exactly, including the synthetic Maker root
  // (the animal is on the NATURAL side of the line, so it is no taxonomy entry — it
  // exists only here, as the root the made world hangs from).
  function pack(g) {
    const nameById = {};
    // [4] is the horizon's index, or null when the graph has none (2026-10-15: it was 4, "centuries";
    // the map does not draw horizon, but the tuple stays quartermachines' /api/corporata's).
    // [5] is the trailer's explicit as the door reads it: true, false, or null when absent (2026-10-15:
    // it was !!explicit, so an unknown read as no; only no is outlined now, and unknown is not no).
    // [6] carries a lineage graph's null epoch as null (unplaced); an older graph's null keeps the
    // middle seed it always had. The model is named once on the graph and on every node's basis.
    const model = typeof g.epochModel === "string" ? g.epochModel : g.epochModel?.method;
    const lineage = model === W_LINEAGE_MODEL || (g.nodes || []).some(n => n.epochBasis?.method === W_LINEAGE_MODEL);
    const nodes = (g.nodes || []).filter(n => n.status === "ACCEPTED" && n.name !== "Corporata").map(n => {
      nameById[n.id] = n.name;
      const label = n.name.split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      const h = W_HORIZONS.indexOf(n.horizon);
      return [n.name, label, n.formal || "", W_SUBSTRATE[n.substrate] || W_BARE,
              h >= 0 ? h : null, typeof n.explicit === "boolean" ? n.explicit : null, n.epoch ?? (lineage ? null : W_MIDDLE),
              n.activity || 0, n.ageDays ?? 999, n.id];
    });
    const names = new Set(nodes.map(n => n[0]));
    const edges = [], hubEdges = [], seen = new Set(), seenHub = new Set();
    (g.edges || []).forEach(e => {
      if (e.status && e.status !== "ACCEPTED") return;
      const from = nameById[e.from], to = nameById[e.to];
      if (!from || !to || !names.has(from) || !names.has(to)) return;
      const pair = e.type === "CONTAINS" ? [from, to] : [to, from];  // influence-forward
      const k = pair.join("→");
      if (pair[0] === pair[1]) return;
      if (!seen.has(k)) { seen.add(k); edges.push(pair); }
      // INSTANCE_OF is specific → general in the record. The renderer reverses it so a
      // broad kind becomes a hub whose children and descendant chains flow outward.
      if (e.type === "INSTANCE_OF" && !seenHub.has(k)) { seenHub.add(k); hubEdges.push(pair); }
    });
    // The Maker (the animal, on the natural side of the line) is left out for now — this is
    // the made world alone. Re-add here if the hinge is ever wanted back.
    return { nodes, edges, hubEdges };
  }

  function baseScreenScale() {
    const c = nooScreen || { r: Math.min(W, H) * 0.30 };
    return (c.r * 0.97) / (layoutSpread() * 0.34);
  }

  function centerChainOn(x, y, k) {
    const sc = baseScreenScale();
    wView = {
      x: -sc * k * (x - W / 2),
      y: -sc * k * (y - H / 2),
      k,
    };
  }

  function fitChainView() {
    if (!wLayoutBounds || !nooScreen) { wView = { x: 0, y: 0, k: 1 }; return; }
    const sc = baseScreenScale(), bw = Math.max(1, wLayoutBounds.maxX - wLayoutBounds.minX);
    const bh = Math.max(1, wLayoutBounds.maxY - wLayoutBounds.minY), room = nooScreen.r * 1.72;
    const k = Math.max(0.02, Math.min(1, room / (sc * bw), room / (sc * bh)));
    centerChainOn((wLayoutBounds.minX + wLayoutBounds.maxX) / 2,
      (wLayoutBounds.minY + wLayoutBounds.maxY) / 2, k);
  }

  function focusChainNode(id, minScale = 0.52) {
    const p = wPby[id]; if (!p) return;
    centerChainOn(p.n.chainX ?? p.x, p.n.chainY ?? p.y, Math.max(minScale, wView.k));
  }

  // Measure, never guess. #webcv is width:100% with NO css height — the page has always
  // sized it in script. Ask the layout where the canvas actually starts and give it
  // everything down to the tab bar, so a PWA's taller header doesn't leave dead space.
  function resize() {
    const dpr = devicePixelRatio || 1;
    const wrap = canvas.parentElement || canvas;
    const w = Math.max(1, wrap.clientWidth || canvas.clientWidth);
    // Sit the canvas on a whole pixel. The text above it ends on a fraction, and a canvas at a
    // fractional offset is re-snapped by the compositor whenever a neighbour repaints (the
    // heading's 3-second glow), which showed on phones as the whole sphere ticking by a pixel.
    wrap.style.marginTop = "";
    let top = wrap.getBoundingClientRect().top;
    const lift = Math.ceil(top - 0.01) - top;
    if (lift > 0.01) { wrap.style.marginTop = lift + "px"; top += lift; }
    // the tab bar, by name: a bare "nav" can match another element and undersize the gap
    const navH = (document.querySelector('nav[aria-label="Primary"]') || document.querySelector("nav") || {}).offsetHeight || 64;
    const h = Math.max(260, Math.floor(innerHeight - top - navH - 14));
    const dx = (w - W) / 2, dy = (h - H) / 2;
    canvas.style.height = h + "px";
    canvas.width = w * dpr; canvas.height = h * dpr;
    W = w; H = h;
    if (wMode === "chainHub" && wInited && (dx || dy)) {
      wP.forEach(p => { p.x += dx; p.y += dy; p.n.chainX += dx; p.n.chainY += dy; });
      if (wLayoutBounds) {
        wLayoutBounds.minX += dx; wLayoutBounds.maxX += dx;
        wLayoutBounds.minY += dy; wLayoutBounds.maxY += dy;
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the noosphere fills the frame, sitting a little low so its crown reads as a horizon
    nooScreen = { x: W / 2, y: H * 0.52, r: Math.min(W, H) * 0.46 };
    syncHit();
    syncCrown();
    wWake();       // a new frame shape moves the anchors — let the layout re-form, then settle again
  }

  // touch-action cannot be decided per-gesture, so the sphere gets a real element: a circle
  // laid exactly over it with touch-action:none. Inside it the web owns the gesture outright
  // (no mid-drag hand-off to page scroll); outside it the canvas never sees a touch at all,
  // so the page scrolls exactly as it would over any other content.
  // Lay the control buttons along the sphere's crown — an arc a little above the rim,
  // centred on top, so they read as belonging to the noosphere rather than floating in the
  // corner of a rectangle that no longer exists.
  function syncCrown() {
    if (!crown || !nooScreen) return;
    const btns = [...crown.querySelectorAll("button")];
    if (!btns.length) return;
    const { x, y, r } = nooScreen;
    const R = r + 26;                                  // ride just off the rim
    const step = Math.min(0.30, 2.2 / btns.length);    // tighter as the row grows
    const span = step * (btns.length - 1);
    btns.forEach((b, i) => {
      const a = -Math.PI / 2 + (i - (btns.length - 1) / 2) * step;   // fan out from top-centre
      const bx = x + Math.cos(a) * R, by = y + Math.sin(a) * R;
      const w = b.offsetWidth || 34, h = b.offsetHeight || 34;
      b.style.position = "absolute";
      b.style.left = (bx - w / 2) + "px";
      b.style.top = (by - h / 2) + "px";
      // tip each button to the tangent exactly — the row is part of the circle, not near it
      b.style.transform = `rotate(${a + Math.PI / 2}rad)`;
    });
    void span;
  }

  function syncHit() {
    if (!hit || !nooScreen) return;
    const { x, y, r } = nooScreen;
    Object.assign(hit.style, {
      left: (x - r) + "px", top: (y - r) + "px",
      width: (2 * r) + "px", height: (2 * r) + "px",
    });
  }

  // quartermachines' input block stayed behind with its side panel, so the gestures are
  // rebuilt here against the same wView transform: wheel/pinch zoom about the pointer, drag
  // to pan, and a tap that did not travel counts as a pick.
  function bindInput() {
    const el = hit || canvas;
    const at = e => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top } };
    // The canvas fills the tab, but the WEB is the sphere — a gesture that begins in the dead
    // space around it belongs to the page (scrolling), not to the web. So every gesture must
    // ORIGINATE inside the rim; once it has, it may travel anywhere.
    const inSphere = (px, py) => !!nooScreen && Math.hypot(px - nooScreen.x, py - nooScreen.y) <= nooScreen.r;
    const zoomAbout = (px, py, f) => {
      const k0 = wView.k, minK = wMode === "chainHub" ? 0.02 : 0.12;
      const k = Math.max(minK, Math.min(6, k0 * f));
      if (k === k0) return;
      // keep the point under the cursor fixed while the scale changes
      const cx = nooScreen?.x ?? W / 2, cy = nooScreen?.y ?? H / 2;
      const ox = px - cx, oy = py - cy, ratio = k / k0;
      wView.x = ox - (ox - wView.x) * ratio;
      wView.y = oy - (oy - wView.y) * ratio;
      wView.k = k;
    };
    el.addEventListener("wheel", e => {
      const p = at(e);
      if (!inSphere(p.x, p.y)) return;                 // let the page scroll past the sphere
      e.preventDefault();
      zoomAbout(p.x, p.y, e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });

    // One pointer state machine owns both pan and pinch. Keeping a PointerEvent set for pan
    // beside an unrelated TouchEvent map for pinch let an interrupted WebView gesture strand a
    // contact in only one set: zoom kept working while every later drag looked multi-touch.
    const PICK_GUARD_MS = 360;
    let down = null, moved = 0, pinch = null, suppressPickUntil = 0;
    const pointers = new Map();
    const touchPoints = () => [...pointers.values()].filter(p => p.pointerType === "touch");
    const guardPick = () => {
      suppressPickUntil = performance.now() + PICK_GUARD_MS;
      down = null; moved = Infinity;
    };
    const resetGesture = (guard = true) => {
      if (guard) guardPick();
      const captured = [...pointers.keys()];
      pointers.clear(); down = null; pinch = null; moved = Infinity;
      // Clear the browser-side half too. Deleting our bookkeeping alone can leave an
      // interrupted WKWebView capture aimed at the old surface until the host app closes.
      for (const id of captured) {
        try { if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id) } catch (_) { }
      }
    };
    const pinchFrame = points => {
      const [a, b] = points;
      return {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
      };
    };
    const beginPinch = points => {
      if (points.length < 2) { pinch = null; return }
      pinch = pinchFrame(points); guardPick();
    };

    el.addEventListener("pointerdown", e => {
      const p = at(e);
      if (!inSphere(p.x, p.y)) { down = null; return }
      // A new primary touch means the browser itself sees no older live touch. If we do, its
      // ending event was lost while World/Safari changed gesture or app state; discard it now.
      if (e.pointerType === "touch" && e.isPrimary && touchPoints().length) resetGesture();
      pointers.set(e.pointerId, { ...p, pointerId: e.pointerId, pointerType: e.pointerType });
      try { el.setPointerCapture?.(e.pointerId) } catch (_) { /* capture is opportunistic */ }
      if (e.pointerType === "touch" && touchPoints().length > 1) {
        beginPinch(touchPoints()); return;
      }
      down = { ...p, pointerId: e.pointerId, vx: wView.x, vy: wView.y }; moved = 0;
    });
    el.addEventListener("pointermove", e => {
      const p = at(e), tracked = pointers.get(e.pointerId);
      if (tracked) Object.assign(tracked, p);
      const touches = touchPoints();
      if (e.pointerType === "touch" && touches.length > 1) {
        e.preventDefault();
        if (!pinch) beginPinch(touches);
        else {
          const next = pinchFrame(touches);
          if (pinch.d > 0) zoomAbout(pinch.x, pinch.y, next.d / pinch.d);
          // A pinch may travel as well as spread. Carry the map with its moving midpoint.
          wView.x += next.x - pinch.x; wView.y += next.y - pinch.y;
          pinch = next; guardPick();
        }
        return;
      }
      if (!down || down.pointerId !== e.pointerId || pinch) {
        if (!pointers.size && !pinch) {
          wHover = inSphere(p.x, p.y) ? wPick(p.x, p.y) : null;
          el.style.cursor = wHover ? "pointer" : "grab";
        }
        return;
      }
      moved = Math.max(moved, Math.hypot(p.x - down.x, p.y - down.y));
      wView.x = down.vx + (p.x - down.x); wView.y = down.vy + (p.y - down.y);
    }, { passive: false });

    const up = e => {
      const wasPinch = !!pinch || touchPoints().length > 1;
      if (!wasPinch && down?.pointerId === e.pointerId && moved < 6
        && performance.now() >= suppressPickUntil) {
        const p = at(e), hit = wPick(p.x, p.y);
        if (hit) webSelect(hit.n ? hit.n.id : hit.id); else webDeselect();
      }
      pointers.delete(e.pointerId);
      if (wasPinch) guardPick(); else down = null;
      pinch = null;
      // When one finger remains after a pinch, it may immediately continue panning, but can
      // never become the accidental tap that opens the orb beneath it.
      const remaining = touchPoints();
      if (remaining.length === 1) {
        const p = remaining[0];
        down = { ...p, vx: wView.x, vy: wView.y };
        moved = Infinity;
      }
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", () => resetGesture());
    el.addEventListener("lostpointercapture", e => { if (pointers.has(e.pointerId)) resetGesture() });
    el.addEventListener("pointerleave", () => { if (!down && !pointers.size) wHover = null });

    // Embedded iOS browsers can suspend a document without completing the active pointer
    // sequence. These lifecycle exits make the input self-healing instead of requiring the
    // containing World app to be force-closed.
    addEventListener("blur", () => resetGesture());
    addEventListener("pagehide", () => resetGesture());
    document.addEventListener("visibilitychange", () => { if (document.hidden) resetGesture() });
  }

  function frame() {
    if (!running) return;
    ctx.setTransform(devicePixelRatio || 1, 0, 0, devicePixelRatio || 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    try {
      if (galDriftOn) galDriftSpeed = Math.min(GAL_DRIFT_MAX, galDriftSpeed + GAL_DRIFT_ACCEL);
      else galDriftSpeed = Math.max(0, galDriftSpeed - GAL_DRIFT_ACCEL * 2);
      galDrift += galDriftSpeed;
      webStep();
      webDraw();
    } catch (e) { console.error("noosphere frame", e); }   // one bad frame must never freeze the loop
    requestAnimationFrame(frame);
  }

  return {
    mount(cv, opts = {}) {
      canvas = cv; ctx = cv.getContext("2d"); onPick = opts.onPick || null;
      hit = opts.hit || null; crown = opts.crown || null;
      resize(); addEventListener("resize", resize);
      bindInput();
      return this;
    },
    setData(graph) {
      const p = pack(graph);
      WNODES = p.nodes; WWEBEDGES = p.edges; WHUBEDGES = p.hubEdges;
      WEDGES = wMode === "chainHub" ? WHUBEDGES : WWEBEDGES;
      webInit(true);
      if (wMode === "chainHub") fitChainView();
      if (!running) { running = true; requestAnimationFrame(frame); }
      return this;
    },
    chainHub(on) {
      const next = on ? "chainHub" : "web";
      if (next === wMode) return this;
      wMode = next; WEDGES = on ? WHUBEDGES : WWEBEDGES;
      if (on) wTilt = 0;
      wSelected = null;
      webInit(true);
      if (on) fitChainView();
      else wView = { x: 0, y: 0, k: 0.55 };
      return this;
    },
    chainHubActive: () => wMode === "chainHub",
    // how many entries the map draws faint for want of lineage (0 for an older app's graph)
    unplaced: () => WNODES.filter(n => wEpochSeat(n[6]).unplaced).length,
    // orbs drawn with the dark outline: trailers that say explicit: no
    explicitNo: () => WNODES.filter(n => n[5] === false).length,
    setPresence(list) { window.__presence = list || []; return this; },
    flatEpoch(on) { wFlatEpoch = !!on; wWake(); return this; },   // wake a settled sim so the change takes
    // wUserSpeed scales every integration step (0 = frozen); the drift is the disc's own
    // cruise. Both come off one dial, so "settled" is a single reliable state.
    speed(mult) { wUserSpeed = mult; galDriftOn = mult > 0; return this; },
    settled: () => wUserSpeed === 0,
    // the spin rings read as texture at low zoom and as noise at high density; this is the
    // same thing selecting an orb already does, made deliberate
    spin(on) { wSpin = !!on; return this },
    spinning: () => wSpin,
    deselect() { webDeselect(); return this },
    // 0 = face-on (straight down the well), 1 = edge-on (the well in profile). Eased, because
    // snapping between the two reads as a glitch rather than a camera move.
    tilt(v) {
      const to = Math.max(0, Math.min(1, v)), from = wTilt, t0 = Date.now();
      const step = () => {
        const u = Math.min(1, (Date.now() - t0) / 700);
        wTilt = from + (to - from) * (u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
        if (u < 1) requestAnimationFrame(step);
      };
      step(); return this;
    },
    tilted: () => wTilt > 0.5,
    // camera + search — the ported block keeps its own transform (wView) and has no query
    // notion of its own, so `find` is implemented here as a highlight the draw pass reads.
    zoom(f) {
      const minK = wMode === "chainHub" ? 0.02 : 0.12;
      const k0 = wView.k, k = Math.max(minK, Math.min(6, k0 * f));
      if (k !== k0) { const ratio = k / k0; wView.x *= ratio; wView.y *= ratio; wView.k = k; }
      return this;
    },
    fit() { if (wMode === "chainHub") fitChainView(); else wView = { x: 0, y: 0, k: 1 }; return this },
    find(q) {
      window.__nooQ = String(q || "").toLowerCase();
      const n = window.__nooQ
        ? wP.filter(p => (p.n.label || "").toLowerCase().includes(window.__nooQ)
                      || (p.n.id || "").toLowerCase().includes(window.__nooQ)).length
        : 0;
      return n;
    },
    resize() { resize(); return this },
    geometry: () => nooScreen,
    pick: (px, py) => (typeof wPick === "function" ? wPick(px, py) : null),
    stop() { running = false; },
  };
})();

// explicit global — the SPA loads this as a classic script
window.Noosphere = Noosphere;
