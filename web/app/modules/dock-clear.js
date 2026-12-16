// Keep the first screen's buttons clear of the phone dock (ospeli/ospeli#165).
// The dock floats over the foot of a phone screen. A page drawn with a button whose centre sits
// under the dock sends a tap there to the dock (often Walk) and records nothing. While the page is
// still at its top, this scrolls it just enough that such a button ends above the dock. A button
// that shows less than SHOWING px above the dock can't be seen as a button, so it is left under it.
// It moves the page only; it never presses, hides or reorders anything, and once the person has
// scrolled it leaves the page alone.
const BUTTONS = 'button:not([disabled]), a.btn, [role="button"]';
export const SHOWING = 12;

export function underDock(root, doc = document) {
  const dock = doc.getElementById('dock');
  if (!dock || getComputedStyle(dock).display === 'none' || getComputedStyle(dock).visibility === 'hidden') return null;
  const view = doc.defaultView;
  const dockTop = dock.getBoundingClientRect().top;
  for (const el of root.querySelectorAll(BUTTONS)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.top > dockTop - SHOWING || r.bottom <= 0) continue;
    const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    if (y >= view.innerHeight) return el;
    const hit = doc.elementFromPoint(x, y);
    if (hit && dock.contains(hit)) return el;
  }
  return null;
}

export function keepClearOfDock(root, doc = document) {
  const view = doc.defaultView;
  let queued = false;
  const check = () => {
    queued = false;
    if (view.scrollY > 4) return;
    // A row moved clear can bring the next row up half under the dock, so look again, a few times.
    for (let i = 0; i < 4; i += 1) {
      const el = underDock(root, doc);
      if (!el) return;
      const dock = doc.getElementById('dock');
      const top = Math.min(...[dock, ...dock.querySelectorAll('a')].map((d) => d.getBoundingClientRect().top));
      const gap = el.getBoundingClientRect().bottom - top + 8;
      const before = view.scrollY;
      if (gap > 0) view.scrollBy({ top: gap, left: 0, behavior: 'instant' });
      if (view.scrollY === before) return;
    }
  };
  const ask = () => { if (!queued) { queued = true; view.requestAnimationFrame(check); } };
  new MutationObserver(ask).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  view.addEventListener('resize', ask);
  ask();
}
