// Runs inside the page (Playwright passes it to page.evaluate, so it must not use anything outside itself).
// Finds text and controls a person would see as broken: cut off by a box that hides what does not fit,
// sticking out sideways of a box with a border or background, or making the whole page scroll sideways.
// Left alone, because they are usually on purpose: areas that scroll, text with an ellipsis, popovers and
// badges (absolute position, negative margins), and anything moved with a transform (carousels, drawers).
export function measure() {
  const SLACK = 4; // px
  const MAX = 20;
  const root = document.documentElement;
  const vw = root.clientWidth;
  const CONTROL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[contenteditable=true]';
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const words = (el) => clean(el.getAttribute('aria-label')) || clean(el.innerText) || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name')) || clean(el.getAttribute('title'));
  const what = (el) => `${el.tagName.toLowerCase()}${words(el) ? ` "${words(el)}"` : ''}`;
  const where = (el) => `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join('')}`;
  const alpha = (c) => c !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c);
  const background = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (alpha(c)) return c;
    }
    return 'rgb(255, 255, 255)';
  };
  const isBox = (el, cs) => {
    const side = (s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' && alpha(cs[`border${s}Color`]);
    if (side('Left') || side('Right') || cs.boxShadow !== 'none') return true;
    return alpha(cs.backgroundColor) && cs.backgroundColor !== background(el.parentElement);
  };
  const hides = (v) => v === 'hidden' || v === 'clip';
  const textRect = (el) => {
    let r = null;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const b = range.getBoundingClientRect();
      if (b.width) r = r ? { left: Math.min(r.left, b.left), right: Math.max(r.right, b.right) } : { left: b.left, right: b.right };
    }
    return r;
  };

  /** What is wrong with `rect` (a control, or the text in `el`), looking outwards from `start`; null when nothing is. */
  function problem(el, rect, start, control) {
    let loose = false; // out of the normal flow, so sticking out is on purpose
    let moved = false;
    let absolute = false; // only a positioned ancestor can clip it
    const note = (cs) => {
      if (cs.transform !== 'none' || (cs.translate && cs.translate !== 'none')) loose = moved = true;
      if (cs.position === 'absolute' || cs.position === 'fixed') loose = absolute = true;
      if (parseFloat(cs.marginLeft) < 0 || parseFloat(cs.marginRight) < 0) loose = true;
      return cs.position === 'fixed';
    };
    if (start !== el && note(getComputedStyle(el))) return edge(rect, moved);
    for (let n = start; n && n !== document.body && n !== root; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const flat = cs.display === 'inline' || cs.display === 'contents';
      const skip = absolute && cs.position === 'static' && cs.transform === 'none';
      if (!flat && !skip) {
        const r = n.getBoundingClientRect();
        const over = Math.round(Math.max(rect.right - r.right, r.left - rect.left));
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return null;
        if (hides(cs.overflowX)) {
          if (over > SLACK) {
            if (moved || r.width < 3 || r.height < 3 || cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none')) return null;
            if (rect.left >= r.right || rect.right <= r.left) {
              // Wholly hidden is often on purpose; a control whose neighbours still show is not.
              const p = el.parentElement.getBoundingClientRect();
              if (!control || el.parentElement === n || p.left >= r.right || p.right <= r.left) return null;
            }
            return { kind: 'cut-off', box: where(n), over };
          }
        } else if (over > SLACK && !loose && isBox(n, cs)) return { kind: 'sticks-out', box: where(n), over };
        if (absolute && cs.position !== 'static') absolute = false;
      }
      if (note(cs)) return edge(rect, moved);
    }
    return edge(rect, moved);
  }

  const hidesPage = hides(getComputedStyle(root).overflowX) || hides(getComputedStyle(document.body).overflowX);
  /** Past the edge of the window, where the page cannot scroll to it. */
  function edge(rect, moved) {
    const over = Math.round(Math.max(rect.right - vw, -rect.left));
    if (!hidesPage || moved || over <= SLACK || rect.left >= vw || rect.right <= 0) return null;
    return { kind: 'cut-off', box: 'the window', over };
  }

  const found = new Map();
  let widest = null;
  for (const el of document.body.querySelectorAll('*')) {
    if (el.ownerSVGElement || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION'].includes(el.tagName)) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 3 || box.height < 3) continue;
    const control = el.matches(CONTROL);
    const text = textRect(el);
    const checks = [...(control ? [[{ left: box.left, right: box.right }, el.parentElement]] : []), ...(text ? [[text, el]] : [])];
    for (const [rect, start] of checks) {
      if (!widest || rect.right > widest.right) widest = { right: rect.right, el };
      const p = problem(el, rect, start, control);
      if (!p) continue;
      // Digits change between two runs of an app (amounts, dates), so they do not tell problems apart.
      const key = `${p.kind}|${(words(el) || el.tagName).replace(/\d/g, '#')}`;
      if (!found.has(key) && found.size < MAX) found.set(key, { key, what: what(el), ...p });
    }
  }
  const sideways = root.scrollWidth - vw;
  if (!hidesPage && sideways > SLACK) {
    found.set('page', { key: 'page', kind: 'page-scrolls', what: widest && widest.right > vw ? what(widest.el) : 'the page', box: 'the window', over: sideways });
  }
  return [...found.values()];
}
