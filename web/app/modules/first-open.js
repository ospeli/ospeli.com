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
