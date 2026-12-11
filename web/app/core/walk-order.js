// One order for a map's walks (ospeli/ospeli#444). A map's walks are read in the order they started,
// on every screen and in every file: the Result, the chart, the monthly report, the map CSV, the
// owner CSV and the clinic-wait split. A combining phone stores each file's walks after the ones
// already there, so the stored order can differ from the date order; nothing here changes what is
// stored, it only reads it.
//
// The change mark (ospeli_maps_change_set) is stored as one walk number N, counted in the stored
// order, and read as a moment: the start of the latest of stored walks 1 to N. Walks that started at
// or before it are before the change, later ones after. Walks added to a map are only ever added at
// the end of the stored list, so the moment never moves: a walk dated before it that arrives later
// counts as before. Where the stored list is in date order (every single-phone map, and every map
// since a mark was saved, which saves its walks in date order), the moment is the start of walk N and
// the mark reads "after walk N" exactly as before.
// No imports: core and modules both read it.

const startOf = (r) => { const t = Date.parse(r?.startedAt); return Number.isFinite(t) ? t : -Infinity; };
const validMark = (n) => Number.isInteger(n) && n > 0;

// The walks in the order they started; walks that started at the same moment keep their stored order.
export function inStartOrder(walks) {
  const list = Array.isArray(walks) ? walks : [];
  return list.map((r, i) => [startOf(r), i, r]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])).map((x) => x[2]);
}
const inOrder = (walks) => walks.every((r, i) => i === 0 || startOf(walks[i - 1]) <= startOf(r));

// The mark's moment (ms): the start of the latest of stored walks 1 to n. null when there is no mark.
export function markMoment(walks, n) {
  const list = Array.isArray(walks) ? walks : [];
  if (!validMark(n) || !list.length) return null;
  return Math.max(...list.slice(0, Math.min(n, list.length)).map(startOf));
}
// The mark as the person reads it, "after walk M" with the walks in date order: the number of walks
// that started at or before the moment. 0 when there is no mark.
export function markInStartOrder(walks, n) {
  const at = markMoment(walks, n);
  return at == null ? 0 : walks.filter((r) => startOf(r) <= at).length;
}
// How many of `added` (walks just stored after the others) started at or before the moment of the
// mark n on the walks as they were before they were added.
export function addedBeforeMark(walks, n, added) {
  const at = markMoment(walks, n);
  return at == null ? 0 : (added || []).filter((r) => startOf(r) <= at).length;
}

// A map as every reader sees it: its walks in date order and its mark counted in that order.
// The same object when nothing differs (every single-phone map); never changes the stored map.
export function inDateOrder(map) {
  if (!map || !Array.isArray(map.walks) || map.walks.length < 2) return map;
  const mark = validMark(map.changeAfterWalk) ? markInStartOrder(map.walks, map.changeAfterWalk) : null;
  if (inOrder(map.walks) && (mark == null || mark === Math.min(map.changeAfterWalk, map.walks.length))) return map;
  return { ...map, walks: inStartOrder(map.walks), ...(mark == null ? {} : { changeAfterWalk: mark }) };
}

// One number per list step (ospeli/ospeli#293, design audit 10 Dec 2026): a step's number is its place
// on the walked map's saved list, from 1, on every screen and file (the walk's rows and its "saved as"
// line, the Result's bars, table and Copy as text, the CSV "step order"). A list step that did not
// happen keeps its number, so the steps after it are never renumbered; a step not on the list has no
// number (null, said "+"). step: a repeat walk's step as the walk shows it ({ listStep }, from 1) or a
// walk record's step ({ stepId }); ids: the saved list's step ids in list order (for a record).
export function listNumber(step, ids = null) {
  if (Number.isInteger(step?.listStep) && step.listStep > 0) return step.listStep;
  const i = ids && step?.stepId != null ? ids.indexOf(step.stepId) : -1;
  return i >= 0 ? i + 1 : null;
}
// The number as it is written: "5", or "+" for a step not on the list.
export const listNumberWord = (n) => (n == null ? '+' : String(n));
