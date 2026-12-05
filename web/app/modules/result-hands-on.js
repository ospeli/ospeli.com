// The hands-on split on the Result (ospeli/ospeli#331, pilot pack P8): per walk, the hands-on time
// that helped the patient (or the item followed) on, and other work such as forms and searching, from
// the marks the person walking gave each step (core/walk-hands-on.js). A walk with no step marked (one
// made before the split, or one where nobody tapped) reads "not recorded" for both, never zero; a
// step left unmarked on a walk that has marks is said apart and is in neither total. Times in the
// Result's own words (result-data.js secWords).
import { h } from './ui.js';
import { secWords } from './result-data.js';
import { walkVocab } from '../core/walk.js';

// What the walk follows, in the words of the two marks: "helps the patient", or for an item walk
// (a prescription, a sample) "moves the prescription on". The same words as on the walk screen.
export const helpsWord = (thing = 'patient') => (!thing || thing === 'patient' ? 'helps the patient' : `moves the ${thing} on`);
export const OTHER_WORD = 'other work (forms, searching)';
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// items: one walk's steps as the Result has them (result-data.js walkItems; each keeps its record as rec).
export function handsOnSplit(items) {
  const timed = items.filter((x) => (x.workSec || 0) > 0);
  const kind = (x) => x.rec?.handsOn;
  const sum = (f) => timed.filter(f).reduce((n, x) => n + x.workSec, 0);
  return { recorded: items.some((x) => kind(x) === 'helps' || kind(x) === 'other'),
    helpsSec: sum((x) => kind(x) === 'helps'), otherSec: sum((x) => kind(x) === 'other'), notMarkedSec: sum((x) => kind(x) !== 'helps' && kind(x) !== 'other') };
}

// The line under a walk's bar. Recorded: "Hands-on: helps the patient 4 min · other work (forms,
// searching) 2 min", and "· not marked 1 min" when a step with hands-on time was left unmarked.
// Not recorded: both named, both "not recorded", in one short line.
export function handsOnWords(split, thing = 'patient') {
  if (!split.recorded) return `${cap(helpsWord(thing))} · other work: not recorded`;
  return `Hands-on: ${helpsWord(thing)} ${secWords(split.helpsSec)} · ${OTHER_WORD} ${secWords(split.otherSec)}${split.notMarkedSec ? ` · not marked ${secWords(split.notMarkedSec)}` : ''}`;
}
// One line under a walk's bar (result-view.js barsCard). w: one walk of resultModel; model: the whole
// result (its walks and department). A walk with marks gets its own line. When no walk on the map has
// any mark (walks made before the split), the "not recorded" line is said once, under the last bar,
// so a map of old walks grows by one line only (the Result's 2.5-screen rule on a phone).
export function handsOnLine(w, model) {
  const split = handsOnSplit(w.items);
  const any = model.walks.some((x) => handsOnSplit(x.items).recorded);
  if (!split.recorded && !any && w.n !== model.walks.length) return null;
  const several = !any && model.walks.length > 1;
  const words = handsOnWords(split, walkVocab(model.deptId)?.thing || 'patient');
  return h('p', { class: 'bar-hands-on', style: 'margin:2px 0 0;font-size:.9375rem;color:var(--ink);overflow-wrap:anywhere', 'data-test': 'bar-hands-on', 'data-recorded': String(split.recorded), ...(several ? { 'data-walks': 'all', 'aria-label': `On every walk on this map: ${words}.` } : {}),
    ...(split.recorded ? { 'data-sec': `${split.helpsSec},${split.otherSec},${split.notMarkedSec}` } : {}) }, words);
}
