// The two visit times, named and defined once (swarm 4 Dec, pilot pack): the walk's Result
// (modules/process.js) and Outpatient clinics (modules/clinics/) both say them with these words. Plain data only,
// so the clinics pack can read it in the browser, in tests and on a site's own server.
export const WAIT_TO_BE_SEEN = 'Wait to be seen';
export const DOOR_TO_DOOR = 'Door to door';
export const VISIT_WORDS = [
  { id: 'wait-to-be-seen', label: WAIT_TO_BE_SEEN, means: 'From arriving to first being called in by the clinician.' },
  { id: 'door-to-door', label: DOOR_TO_DOOR, means: 'From arriving to leaving.' },
];
export const VISIT_WORDS_TITLE = 'Visit times, in the same words on every page';

// The block both pages show, built with the page's own h() (modules/ui.js), so this file stays plain data.
// On a walk's Result it sits inside "How to read this", with every other definition; on Clinics, under the measures.
export const visitWordsBlock = (h, { card = false } = {}) => h('div', { class: `visit-words${card ? ' card' : ''}`, 'data-test': 'visit-words' },
  h('p', {}, h('b', {}, VISIT_WORDS_TITLE)),
  h('dl', {}, VISIT_WORDS.flatMap((w) => [h('dt', { 'data-word': w.id }, w.label), h('dd', {}, w.means)])));

// The two visit times measured on one walk (Critic review of #271, problem 2), so the Result names
// them on figures. steps: one walk's steps in order, { name, waitSec, workSec, afterVisit }. Only a
// visit walked from "Arrived" to "Left", with a step where the clinician sees the patient between
// them, gives figures; any other walk gives null. The clock starts at the arrival tap, so the first
// step's own wait is not counted. Steps after the visit are left out, as they are in the walk's totals.
const ARRIVED = /^arriv/i;
const LEFT = /^(left|leaves?|leaving)\b/i;
const SEEN = /\b(seen|called in)\b|clinician|doctor/i;
export function visitTimes(steps) {
  const xs = (steps || []).filter((s) => !s.afterVisit);
  if (xs.length < 3 || !ARRIVED.test(xs[0].name || '') || !LEFT.test(xs[xs.length - 1].name || '')) return null;
  const seen = xs.findIndex((s, i) => i > 0 && i < xs.length - 1 && SEEN.test(s.name || ''));
  if (seen < 0) return null;
  // Time from the arrival tap to the start of step k: every step's hands-on before it, every wait up to it.
  const startOf = (k) => xs.slice(0, k).reduce((n, s) => n + (s.workSec || 0), 0) + xs.slice(1, k + 1).reduce((n, s) => n + (s.waitSec || 0), 0);
  const last = xs.length - 1;
  return { waitToBeSeenSec: startOf(seen), doorToDoorSec: startOf(last) + (xs[last].workSec || 0) };
}
