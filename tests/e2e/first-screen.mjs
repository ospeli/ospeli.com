// "Fits on the first screen" and its two named neighbours (ospeli/ospeli#231): the pure parts, with no
// browser, so the unit check in tests/unit/first-screen-spare-231.test.mjs can load them where Playwright
// is not installed. helpers.mjs passes them on; tests import them from there. Synthetic data only.
import assert from 'node:assert/strict';

// "Fits on the first screen" (ospeli/ospeli#231, item 4 of #155). Fonts and line breaks differ a
// little from machine to machine: run 111 put the nurse's first "Call in" 8 px below the first
// screen on the pipeline's fonts though it had 16 px to spare locally. So a first-screen check
// keeps at least 30 px to spare, through this one helper (tests/unit/first-screen-spare-231.test.mjs
// fails on a check made by hand).
// bottom: a number, a Playwright box ({ y, height }) or a rectangle ({ bottom }); null does not fit.
// screen: where the free screen ends: the viewport's height, or the top of the dock.
// A test may ask for more to spare, never less.
export const FIRST_SCREEN_SPARE = 30;
const bottomOf = (bottom) => (bottom == null ? null : typeof bottom === 'number' ? bottom : 'bottom' in bottom ? bottom.bottom : bottom.y + bottom.height);
const enough = (spare) => { if (!(spare >= FIRST_SCREEN_SPARE)) throw new Error(`first-screen check: keep at least ${FIRST_SCREEN_SPARE} px to spare (asked for ${spare})`); };
// How far the element's bottom ends above the screen's end (negative: below it); null when not found.
export function firstScreenRoom(bottom, screen) {
  const end = bottomOf(bottom);
  return end == null ? null : screen - end;
}
// true or false, for a check that is part of a larger one; prefer assertFitsFirstScreen, which says by how much.
export function fitsFirstScreen(bottom, screen, { spare = FIRST_SCREEN_SPARE } = {}) {
  enough(spare);
  const room = firstScreenRoom(bottom, screen);
  return room != null && room >= spare;
}
// The assertion: fails unless the bottom ends at least `spare` px (30 by default, never less) above the
// screen's end, and says by how much it missed. edge names that end in the message: 'the fold' by
// default, 'the dock' where the dock's top is the end.
export function assertFitsFirstScreen(bottom, screen, label = 'the element', { spare = FIRST_SCREEN_SPARE, edge = 'the fold' } = {}) {
  enough(spare);
  const room = firstScreenRoom(bottom, screen);
  if (room != null && room >= spare) return room;
  const r = (n) => Math.round(n * 10) / 10;
  const said = room == null ? 'not found'
    : `its bottom is at ${r(screen - room)} px, ${room >= 0 ? `${r(room)} px above` : `${r(-room)} px below`} ${edge} at ${r(screen)} px: ${r(spare - room)} px short of the ${spare} px to spare a first-screen check keeps (ospeli/ospeli#231)`;
  throw new assert.AssertionError({ message: `${label}: ${said}`, actual: room, expected: `at least ${spare} px to spare`, operator: 'assertFitsFirstScreen' });
}

// Where an element is, measured in the page: its rectangle, the screen, and whether it (or a box it
// sits in) is pinned with position fixed or sticky.
export const where = (e) => {
  let pin = '';
  for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
    const p = getComputedStyle(n).position;
    if (p === 'fixed' || p === 'sticky') { pin = p; break; }
  }
  const r = e.getBoundingClientRect();
  return { pin, top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
};
const span = (l) => `${Math.round(l.top)} to ${Math.round(l.bottom)} of ${l.vh}, ${Math.round(l.left)} to ${Math.round(l.right)} of ${l.vw}`;
// Half a pixel is allowed for sub-pixel layout; end is where the free screen stops (the viewport's foot, or the dock's top).
const wholly = (l, end = l.vh) => l.width > 0 && l.height > 0 && l.top >= -0.5 && l.left >= -0.5 && l.bottom <= end + 0.5 && l.right <= l.vw + 0.5;

// A control pinned to the screen (the walk's main button and bar, the dock, the walk ribbon) is not a
// "fits on the first screen" case: its place does not move with the fonts, so it needs no 30 px to
// spare (lead's decision on #231, 3 Dec). It must be pinned, though: '' when the element, or a box
// it sits in, has position fixed or sticky and the element lies wholly inside the screen; otherwise
// why not. There is no general way out of the 30 px rule: an element that is not pinned fails here.
export function pinnedWhy(l) {
  if (!l) return 'not found';
  if (!l.pin) return 'not pinned: neither it nor a box it sits in has position fixed or sticky, so it must fit the first screen with 30 px to spare (fitsFirstScreen)';
  if (!wholly(l)) return `pinned (${l.pin}) but not wholly on the screen (${span(l)})`;
  return '';
}
// pinnedOnScreen gives the reason ('' when pinned and wholly on the screen); assertPinnedOnScreen fails with it.

// Something the app shows where the person is after a tap (an error under a field, a heading a link
// jumped to), wherever the page is scrolled. Not a first-screen case either: it must lie wholly in
// the screen as it is now. Use fitsFirstScreen for anything that must be there on opening the page.
export function inViewWhy(l, { end } = {}) {
  if (!l) return 'not found';
  if (!wholly(l, end ?? l.vh)) return `not wholly in view (${span(l)}${end != null ? `; the free screen ends at ${Math.round(end)}` : ''})`;
  return '';
}
