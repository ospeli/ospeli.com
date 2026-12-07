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
export function firstExample(win = globalThis) {
  const asked = win?.__OSPELI_FIRST_EXAMPLE__;
  return typeof asked === 'string' && EXAMPLES[asked] && LOCAL.includes(win.location?.hostname) ? asked : FIRST_EXAMPLE;
}

// How many days of history the example site is made with on a new phone: the generator's own
// default (30 days), unless an end-to-end test asks for more (first open on a cheap phone, P22,
// ospeli/ospeli#359: a longer synthetic history, so the "last 7 days first" path is measured with
// a log bigger than the seed). Like the example above, read only on a local address.
export function seedDays(win = globalThis) {
  const asked = win?.__OSPELI_SEED_DAYS__;
  return Number.isInteger(asked) && asked >= 1 && asked <= 120 && LOCAL.includes(win.location?.hostname) ? asked : undefined;
}

// A plain first open: no page asked for in the address (a link to the walk or to Welcome keeps its
// own first open, with the department sheet).
export const plainOpen = (hash) => !hash || hash === '#' || hash === '#/' || hash === '#/home';
