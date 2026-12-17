// A new phone (pilot pack P1, ospeli/ospeli#324): which example site it loads, and where it opens.
// The first pilot is a small two-site polyclinic, so a new phone loads Example Polyclinic and opens
// on Outpatient clinics, at the front desk, with the day's queue. Example General Hospital stays one
// tap away on the Data and audit page. A person changes the department at the top and the role under Me.
import { EXAMPLES } from '../core/example-site.js';

export const FIRST_EXAMPLE = 'polyclinic';
// Where a plain first open of each example lands: the department, its usual role and the page.
// An example not listed here asks for the department, as before.
export const FIRST_OPEN = {
  polyclinic: { department: 'outpatients', role: 'clinic-receptionist', page: 'clinics' },
};

// What each example's first screen reads before "ready", beyond app.js's own files: the command layer's
// start (not the walk commands: the example's walks come pre-made), the pre-made example and the clinic queue (cold-start gate:
// asked for together once the storage says this is a new phone, not one import level at a time;
// tests/unit/cold-start-preload.test.mjs keeps the list whole).
export const FIRST_FILES = {
  polyclinic: [
    'data/example-polyclinic.json', // the pre-made example (core/example-premade.js PREMADE_URL), asked for first
    'core/example-premade.js', 'core/example-month.js', 'core/rng.js', 'core/budgets.js', // what storing it needs (FIRST_STORE)
    'core/command-registry.js', 'core/walk-order.js', 'core/module-loaders.js', 'core/command-index.js', 'core/beds.js',
    'modules/clinics/view.js', 'modules/clinics/commands.js', 'modules/clinics/screens.js', 'modules/clinics/logic.js', 'modules/clinics/still-open.js', 'modules/proposals.js',
    'core/visit-words.js', 'core/clinic-measures.js', 'core/slots.js', 'core/codes.js',
    'core/month-report-actions.js', 'core/clinic-pool.js', 'core/site.js', 'core/backup-age.js', 'core/backup-save.js',
    'modules/clinics/style.css', // the clinic queue's own style (modules/ui.js moduleStyle)
  ],
};

// How many of FIRST_FILES (from the first) storing the pre-made example needs. boot.js asks for these
// first and the rest once the example's file is in, so the file has the slow line to itself and the
// phone stores it while the rest arrive (cold-start gate).
export const FIRST_STORE = { polyclinic: 5 };

// Which of the pre-made walk files (core/example-premade.js walksUrl) a new phone reads, so it is asked
// for with the example's file and not after its own code arrives: by hours before the story's end
// (the reference hour plus whole weeks), from that many hours on. The unit test keeps it equal to
// walkCounts at every hour of the week.
export const FIRST_WALKS = { polyclinic: { ref: '2026-11-02T04:00:00.000Z', from: [[156, '10-6'], [132, '11-6'], [106, '11-7'], [79, '12-7'], [58, '13-7'], [35, '13-8'], [0, '14-8']] } };
export function firstWalksFile(example, end) {
  const w = FIRST_WALKS[example];
  if (!w) return null;
  const week = 7 * 24 * 3600e3; const ref = Date.parse(w.ref); const at = Date.parse(end);
  if (!(at >= ref)) return null;
  const storyEnd = ref + Math.ceil((at - ref) / week) * week;
  const hours = Math.round((storyEnd - at) / 3600e3);
  const hit = w.from.find(([h]) => hours >= h);
  return hit ? `data/example-walks-${hit[1]}.json` : null;
}

const LOCAL = ['127.0.0.1', 'localhost', '[::1]'];
// The example to load. End-to-end tests written for the hospital set a flag before the app loads to
// choose it (tests/e2e/helpers.mjs); it is read only on a local address, and only names an example.
// notUsed (registry.js NOT_AT_EXAMPLE): a first open by a link to a page the new phone's example does
// not use (the public pages link to app/#/beds, #/reporting and others) loads Example General
// Hospital instead, so the page opens on its own content, not on "No hospital is loaded" or a
// "does not use this page" card (ospeli/ospeli#480). Only on a device with nothing of its own: the
// app asks this only for an empty store.
export function firstExample(win = globalThis, notUsed = null) {
  const asked = win?.__OSPELI_FIRST_EXAMPLE__;
  if (typeof asked === 'string' && EXAMPLES[asked] && LOCAL.includes(win.location?.hostname)) return asked;
  const page = /^#\/([^/?#]+)/.exec(win?.location?.hash || '')?.[1];
  return page && notUsed?.[FIRST_EXAMPLE]?.[page] ? 'hospital' : FIRST_EXAMPLE;
}

// A plain first open: no page asked for in the address (a link to the walk or to Welcome keeps its
// own first open, with the department sheet).
export const plainOpen = (hash) => !hash || hash === '#' || hash === '#/' || hash === '#/home';
