// Keep the first screen's buttons clear of the phone dock (ospeli/ospeli#165).
// The dock floats over the foot of a phone screen. A page drawn with a button whose centre sits
// under the dock sends a tap there to the dock (often Walk) and records nothing. While the page is
// still at its top, this scrolls it by the smallest amount that leaves no such button. A button
// that shows less than SHOWING px above the dock can't be seen as a button, so it is left under it.
// It never moves a page more than MOST px: on a long list (the bed board) some row is always at the
// dock's edge, and chasing it took the page 440 px down, past its own heading (batch 29, 16 Dec).
// Such a page stays at its top, and a row at the dock's edge is one short scroll away, as before.
// It moves the page only; it never presses, hides or reorders anything, and once the person has
// scrolled it leaves the page alone.
const BUTTONS = 'button:not([disabled]), a.btn, [role="button"]';
export const SHOWING = 12;
export const MOST = 160;

// The smallest scroll, in whole px, that leaves no button's centre under the dock. First choice:
// every button that shows is wholly above the dock; second: at least its centre is. 0 when nothing
// needs to move, or when no move up to `most` would do it.
// boxes: the buttons' boxes; dock: the dock bar's box; parts: the boxes a tap on the dock lands in
// (the bar and its links, the raised Walk button too); view: the window's height.
export function clearBy(boxes, dock, parts, view, most = MOST) {
  const inside = (x, y) => parts.some((p) => x >= p.left && x <= p.right && y >= p.top && y <= p.bottom);
  const showing = (b, s) => b.top - s <= dock.top - SHOWING && b.bottom - s > 0;
  const taken = (b, s) => {
    const y = (b.top + b.bottom) / 2 - s;
    return showing(b, s) && (y >= view || inside((b.left + b.right) / 2, y));
  };
  const touching = (b, s) => showing(b, s) && parts.some((p) => b.left < p.right && b.right > p.left && b.bottom - s > p.top);
  if (!boxes.some((b) => taken(b, 0))) return 0;
  for (const bad of [touching, taken]) {
    for (let s = 1; s <= most; s += 1) if (!boxes.some((b) => bad(b, s) || taken(b, s))) return s;
  }
  return 0;
}

export function keepClearOfDock(root, doc = document) {
  const view = doc.defaultView;
  let queued = false;
  const check = () => {
    queued = false;
    if (view.scrollY > 4) return;
    const dock = doc.getElementById('dock');
    if (!dock) return;
    const style = view.getComputedStyle(dock);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const box = (el) => el.getBoundingClientRect();
    const drawn = (b) => b.width > 0 && b.height > 0;
    const parts = [dock, ...dock.querySelectorAll('a, button')].map(box).filter(drawn);
    const by = clearBy([...root.querySelectorAll(BUTTONS)].map(box).filter(drawn), box(dock), parts, view.innerHeight);
    if (by) view.scrollBy({ top: by, left: 0, behavior: 'instant' });
  };
  const ask = () => { if (!queued) { queued = true; view.requestAnimationFrame(check); } };
  new MutationObserver(ask).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  view.addEventListener('resize', ask);
  ask();
}
