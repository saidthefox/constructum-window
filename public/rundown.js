// The law popovers of /rundown: built from the analysis page by tools/make_window_page.py.
(function () {
  var LAWS = {};
  try { LAWS = JSON.parse(document.getElementById('laws').textContent); } catch (e) { return; }
  var SVGNS = 'http://www.w3.org/2000/svg';
  var LAW_TOKEN = /^(A19|[0-9]+[a-z]?(?:-[a-z]+)*)$/;
  function resolve(t) {
    if (t === 'A19') return { key: '24', note: 'Amendment 19 revised this law (2026-12-14).' };
    var k = t;
    while (k) {
      if (LAWS[k]) return { key: k, note: k === t ? '' : t + ' is a clause of this law.' };
      var m = k.match(/^(.*)-[a-z]+$/); if (!m) return null; k = m[1];
    }
    return null;
  }
  // Split "12, 12-ii" into [token, sep, token]; null unless every token is a law the page carries.
  function lawRefs(inner) {
    var parts = inner.split(/(\s*[,;–]\s*)/), any = false;
    for (var i = 0; i < parts.length; i += 2) {
      if (!parts[i]) continue;
      if (!LAW_TOKEN.test(parts[i]) || !resolve(parts[i])) return null;
      any = true;
    }
    return any ? parts : null;
  }
  function pieces(text, bare) {
    var out = [], last = 0, re = /\(([^()]*)\)/g, m, found = false;
    if (bare) { var p = lawRefs(text.trim()); return p ? [{ refs: p }] : null; }
    while ((m = re.exec(text))) {
      var p2 = lawRefs(m[1]); if (!p2) continue;
      found = true;
      out.push(text.slice(last, m.index + 1)); out.push({ refs: p2 }); last = m.index + m[0].length - 1;
    }
    if (!found) return null;
    out.push(text.slice(last)); return out;
  }
  function build(parts, svg) {
    var frag = document.createDocumentFragment();
    parts.forEach(function (p) {
      if (typeof p === 'string') { if (p) frag.appendChild(document.createTextNode(p)); return; }
      p.refs.forEach(function (tok, i) {
        if (i % 2 || !tok) { if (tok) frag.appendChild(document.createTextNode(tok)); return; }
        var el;
        if (svg) { el = document.createElementNS(SVGNS, 'a'); el.setAttribute('href', '#law-' + tok); el.setAttribute('tabindex', '0'); }
        else { el = document.createElement('button'); el.type = 'button'; }
        el.setAttribute('class', 'ref'); el.setAttribute('data-law', tok);
        el.setAttribute('aria-label', 'Law ' + tok + ': show text');
        el.appendChild(document.createTextNode(tok)); frag.appendChild(el);
      });
    });
    return frag;
  }
  document.querySelectorAll('svg.d text').forEach(function (t) {
    if (t.children.length) return;
    var parts = pieces(t.textContent, false); if (!parts) return;
    t.textContent = ''; t.appendChild(build(parts, true));
  });
  document.querySelectorAll('td.lawcell').forEach(function (td) {
    var parts = pieces(td.textContent, true); if (!parts) return;
    td.textContent = ''; td.appendChild(build(parts, false));
  });
  document.querySelectorAll('figcaption, .aside, td, .lede, footer').forEach(function (root) {
    if (root.classList.contains('lawcell')) return;
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), nodes = [], n;
    while ((n = w.nextNode())) if (!n.parentNode.closest('code, button')) nodes.push(n);
    nodes.forEach(function (node) {
      var parts = pieces(node.nodeValue, false); if (!parts) return;
      node.parentNode.replaceChild(build(parts, false), node);
    });
  });

  var pop = document.getElementById('lawpop'), T = document.getElementById('lawpop-t'), M = document.getElementById('lawpop-m'),
      N = document.getElementById('lawpop-n'), B = document.getElementById('lawpop-b'), X = document.getElementById('lawpop-x');
  var current = null, pinned = false, hideTimer = null, quiet = false;
  var hoverable = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  function place(el) {
    if (window.innerWidth <= 600) return;
    // Open on the side with more room and shrink to fit it, so the popover never covers its own link.
    pop.style.maxHeight = '';
    var r = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight, m = 12, gap = 8;
    var below = window.innerHeight - r.bottom - gap - m, above = r.top - gap - m;
    var left = Math.min(Math.max(m, r.left), window.innerWidth - pw - m), top;
    if (ph <= below || below >= above) { if (ph > below) { pop.style.maxHeight = below + 'px'; } top = r.bottom + gap; }
    else { if (ph > above) { pop.style.maxHeight = above + 'px'; ph = above; } top = r.top - gap - ph; }
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function show(el, pin) {
    clearTimeout(hideTimer);
    var tok = el.getAttribute('data-law'), r = resolve(tok); if (!r) return;
    var law = LAWS[r.key];
    if (current && current !== el) current.classList.remove('on');
    current = el; el.classList.add('on'); pinned = pinned || !!pin;
    T.textContent = law.title; M.textContent = law.meta; N.textContent = r.note; N.hidden = !r.note;
    B.innerHTML = law.html; B.scrollTop = 0;
    pop.hidden = false; place(el);
  }
  function hide(returnFocus) {
    clearTimeout(hideTimer); pop.hidden = true; pinned = false;
    // Focus goes back to the link without reopening it (a focus normally opens its popover).
    if (current) { current.classList.remove('on'); if (returnFocus) { quiet = true; current.focus(); quiet = false; } }
    current = null;
  }
  function softHide() { if (pinned) return; hideTimer = setTimeout(function () { hide(false); }, 220); }
  // A tap focuses the link (which opens the sheet) before its click arrives, and the phone may then aim
  // that click at the page behind; remember where the press began so the tap still counts as on its link.
  var pressed = null;
  document.addEventListener('pointerdown', function (e) { pressed = e.target.closest && e.target.closest('.ref'); }, true);
  document.addEventListener('click', function (e) {
    var el = (e.target.closest && e.target.closest('.ref')) || (e.detail ? pressed : null); pressed = null;
    if (el) { e.preventDefault(); if (current === el && pinned) hide(false); else { pinned = false; show(el, true); } return; }
    if (!pop.hidden && !pop.contains(e.target)) hide(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !pop.hidden) { hide(true); return; }
    var el = e.target.closest && e.target.closest('a.ref');
    if (el && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); pinned = false; show(el, true); }
  });
  if (hoverable) {
    document.addEventListener('mouseover', function (e) {
      var el = e.target.closest && e.target.closest('.ref');
      if (el && !pinned) show(el, false);
    });
    document.addEventListener('mouseout', function (e) {
      var el = e.target.closest && e.target.closest('.ref');
      if (el && !pop.contains(e.relatedTarget)) softHide();
    });
    pop.addEventListener('mouseenter', function () { clearTimeout(hideTimer); });
    pop.addEventListener('mouseleave', softHide);
  }
  document.addEventListener('focusin', function (e) {
    var el = e.target.closest && e.target.closest('.ref');
    if (el && !pinned && !quiet) show(el, false);
  });
  X.addEventListener('click', function (e) { e.stopPropagation(); hide(true); });
  window.addEventListener('resize', function () { if (current && !pop.hidden) place(current); });
  window.addEventListener('scroll', function () { if (current && !pop.hidden && window.innerWidth > 600) place(current); }, { passive: true });
})();
