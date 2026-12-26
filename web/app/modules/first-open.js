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

// 25 Dec 2026, 30 reviews: a first open by a link that names a page (the public pages link straight to
// them) opens that page, with something in it, for a job that uses it, and asks nothing first. Per page:
// which example, the department and the role. The person changes both at any time (the department chip,
// Me). An example setting, plain data; the plain first open above still asks where the person works.
export const LINK_OPEN = {
  process: { example: 'polyclinic', department: 'outpatients', role: 'outpatient-manager' },
  clinics: { example: 'polyclinic', department: 'outpatients', role: 'clinic-receptionist' },
  feedback: { example: 'polyclinic', department: 'outpatients', role: 'patient-liaison' },
  'month-report': { example: 'polyclinic', department: 'outpatients', role: 'outpatient-manager' },
  beds: { example: 'hospital', department: 'wards', role: 'bed-manager' },
  ae: { example: 'hospital', department: 'emergency', role: 'ae-nic' },
  maternity: { example: 'hospital', department: 'wards', role: 'midwife-in-charge' },
  pharmacy: { example: 'hospital', department: 'pharmacy', role: 'pharmacist' },
  diagnostics: { example: 'hospital', department: 'laboratory', role: 'diagnostics-manager' },
  support: { example: 'hospital', department: 'whole-hospital', role: 'support-supervisor' },
  engineering: { example: 'hospital', department: 'whole-hospital', role: 'estates-tech' },
  facilities: { example: 'hospital', department: 'whole-hospital', role: 'facilities-manager' },
  stores: { example: 'hospital', department: 'whole-hospital', role: 'supply-manager' },
  transfers: { example: 'hospital', department: 'whole-hospital', role: 'transport-coordinator' },
  'critical-care': { example: 'hospital', department: 'whole-hospital', role: 'cc-nic' },
  community: { example: 'hospital', department: 'whole-hospital', role: 'community-nurse' },
  'public-health': { example: 'hospital', department: 'whole-hospital', role: 'immunisation-manager' },
  reporting: { example: 'hospital', department: 'whole-hospital', role: 'ops-manager' },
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
export const FIRST_WALKS = { polyclinic: { ref: '2026-11-02T04:00:00.000Z', from: [[156, '10-10'], [108, '11-10'], [106, '11-11'], [79, '12-11'], [35, '13-11'], [0, '14-11']] } };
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
  const page = pageOf(win?.location?.hash);
  if (notUsed && Object.hasOwn(LINK_OPEN, page)) return LINK_OPEN[page].example;
  return page && notUsed?.[FIRST_EXAMPLE]?.[page] ? 'hospital' : FIRST_EXAMPLE;
}
const pageOf = (hash) => /^#\/([^/?#]+)/.exec(hash || '')?.[1] || '';

// The department and role a first open by a link starts with, or null: a plain open, the Welcome page
// (it asks the same thing itself), or an example chosen by an end-to-end test's flag, which keeps the
// department sheet those tests were written with. A page not in LINK_OPEN gets the example's own.
export function linkOpen(win, example) {
  const hash = win?.location?.hash; const page = pageOf(hash);
  if (plainOpen(hash) || page === 'welcome') return null;
  if (win?.__OSPELI_FIRST_EXAMPLE__ && LOCAL.includes(win.location?.hostname)) return null;
  const x = Object.hasOwn(LINK_OPEN, page) ? LINK_OPEN[page] : null;
  if (x && x.example === example) return { department: x.department, role: x.role };
  const any = FIRST_OPEN[example] || LINK_OPEN.reporting; // a page not listed: the clinic's front desk, or the hospital's operations manager
  return { department: any.department, role: any.role };
}
// A fresh arrival, not a reload, by a link on a page of this site outside the app that names an app page.
export function fromPublicPage(win) {
  if (win?.performance?.getEntriesByType?.('navigation')?.[0]?.type !== 'navigate') return false;
  let from;
  try { from = new URL(win.document.referrer); } catch { return false; }
  return from.origin === win.location.origin && !/\/app(\/|$)/.test(from.pathname) && Object.hasOwn(LINK_OPEN, pageOf(win.location.hash));
}
// Nobody has done anything on this phone but open the example by a link: the only rows a person's role
// wrote in the trail are those opens. A picked job or department, a setting (the AI helpers' off switch,
// a guide switched off), an entry, an import or an export are all something a person did, and are kept.
export const onlyLooked = (trail) => (trail || []).every((a) => a.actorType !== 'human' || (a.action === 'department.changed' && a.detail?.why === 'first-open'));

// A visitor going from one public page to another opens the app again on the example the first link
// loaded, so a hospital page would say "does not use this page". The example this link needs, or null:
// only on a fresh arrival (not a reload) from a page of this site outside the app. The app loads it
// only where the phone holds an example and nobody has done anything on it (onlyLooked).
export function linkWants(win, have) {
  if (!fromPublicPage(win)) return null;
  const page = pageOf(win.location.hash);
  const want = Object.hasOwn(LINK_OPEN, page) ? LINK_OPEN[page].example : null;
  return want && have && want !== have ? want : null;
}

// 26 Dec 2026: the public pages promise a finished example ("See an example", "Opens with made-up data"),
// and a phone already in use may hold another site, or its own. Then the example opens from a store of its
// own, LOOK_STORE, beside what the phone holds, which is neither read nor changed; a line on every page says
// so, with the way back. True when this link's page cannot be shown from what the phone holds: shape is the
// kind of site it holds (example-site.js siteShape), maps the ids of the example's own maps it holds.
export const LOOK_STORE = 'ospeli-look';
export function needsLook(win, { shape, maps = [], notUsed, empty = false }) {
  if (!fromPublicPage(win)) return false;
  const page = pageOf(win.location.hash);
  const map = /^#\/process\/(map-[^/?#]+)/.exec(win.location.hash)?.[1];
  if (map) return shape !== LINK_OPEN.process.example || !maps.includes(map);
  if (/^#\/process\/walk/.test(win.location.hash)) return false;
  return empty || !!(shape && notUsed?.[shape]?.[page]); // empty: its data was deleted, so there is nothing to show
}

// A plain first open: no page asked for in the address.
export const plainOpen = (hash) => !hash || hash === '#' || hash === '#/' || hash === '#/home';
