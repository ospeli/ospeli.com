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
