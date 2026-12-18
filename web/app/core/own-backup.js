// ospeli/ospeli#406: a site's own backup, taken back by the import gate (core.js validateImport).
// Founder decision, 7 Dec 2026 (ospeli/ospeli docs/decisions/2026-12-07-pilot-founder-decisions.md,
// item 2): "Backup restore: yes, with the name checks on. A phone with the site's own set-up may take
// back its own backup. The personal-detail checks still run on every import."
//
// An export from a phone set up with "Set up your own clinic" (P23, core/own-setup.js) is the site's
// own data, so it is never marked synthetic. It carries its own mark instead:
//   ownSetup: { key, setup }
// `key` is the site key: a SHA-256 digest of the file's places (sites, buildings and departments with
// their names, hours and clinics: clinic-pool.js placeSetup, the same comparison a clinic taps file
// uses), so two phones set up the same way have the same key. `setup` is the own set-up as kept on the
// phone (meta 'own-site'), so a restore brings the site's own clinics back.
//
// The gate takes such a file only when every other check passed (the personal-detail checks
// included, on the file and on the mark's own names), the mark is well formed and matches the file's
// places, and this phone is: set up the same way (the same key); or empty (reset, or a new phone
// being restored); or holding the example (synthetic) and the person chose to replace the example
// with this backup. Anything else is refused in plain words and nothing is changed.
// Loaded only when an export or an import has an own set-up in it (core.js imports it when needed).
import { canonical, sha256 } from './audit.js';
import { isIsoTime } from './schema.js';
import { placeSetup, andList } from './clinic-pool.js';
import { findIdentifierValues } from './core.js';
import { ownProblem, ownAnswers, ownName, OWN_SHAPE } from './own-setup.js';

export const OWN_MARK = 'ownSetup';
// Said when an own backup is opened on a phone holding the example. The Data page offers the choice
// beside it (data-test "import-replace-example").
export const OWN_ON_EXAMPLE = 'This is a backup of your site\'s own set-up. This phone holds the example (made-up data), so the backup was not put on it. Nothing was changed.';
export const OWN_REPLACE_WORDS = 'Replace the example with this backup';
const BAD_MARK = 'The own set-up mark in this file is not one Ospeli writes, so the file was not read.';
const MARK_PLACES = 'The own set-up mark in this file does not match its places, so the file was not read. It may have been edited.';
const KEY = /^[0-9a-f]{64}$/;
const MARK_KEYS = ['key', 'setup'];
// `pilot`: a set-up made by the pilot build (own-setup.js OWN_PILOT) is marked pilot: true; true is the
// only value it ever writes, so any other is refused (pilot-1 restore drill, 18 Dec 2026).
const SETUP_KEYS = new Set(['shape', 'name', 'sites', 'days', 'opens', 'closes', 'clinics', 'waitLimit', 'clinicTimes', 'places', 'at', 'pilot']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The site key of these places.
export async function siteKey(entities) { return sha256(canonical(placeSetup(entities))); }
const siteNames = (entities) => placeSetup(entities).filter((e) => e.type === 'site').map((e) => e.name);

// The mark an export from this phone carries, or null (an example, or nothing set up).
export async function ownMarkFor(core) {
  const setup = await core.getMeta('own-site', null);
  if (!isObj(setup) || (await core.getMeta('synthetic', false)) === true) return null;
  return { key: await siteKey(await core.listEntities()), setup };
}

// What is wrong with a file's own mark, in plain words; null when it is well formed and matches the
// file's places. The file has already passed the list and personal-detail checks on its own data.
export async function ownMarkProblem(data) {
  const m = data[OWN_MARK];
  if (data.synthetic !== false) return `${BAD_MARK} A file is the example's or the site's own, never both.`;
  if (!isObj(m) || Object.keys(m).length !== MARK_KEYS.length || !MARK_KEYS.every((k) => Object.hasOwn(m, k))) return BAD_MARK;
  if (typeof m.key !== 'string' || !KEY.test(m.key) || !isObj(m.setup)) return BAD_MARK;
  const s = m.setup;
  if (Object.keys(s).some((k) => !SETUP_KEYS.has(k))) return BAD_MARK;
  // The mark's names are text from the file like any other: the same personal-detail check first.
  const hits = findIdentifierValues({ entities: [], events: [{ data: s }] }, { places: s.places });
  if (hits.length) return 'This file\'s own set-up has text that looks like personal details (a name with a title, a phone, record or ID number, an email address or a date). This build accepts no personal details.';
  if (!Array.isArray(s.sites) || !Array.isArray(s.days) || !Array.isArray(s.clinics)) return BAD_MARK;
  const problem = ownProblem(s);
  if (problem) return `${BAD_MARK} ${problem}`;
  // Kept as the set-up keeps it: tidy names and lists, its shape and name, a time stamp.
  const kept = ownAnswers(s);
  const { shape, name, at, pilot, ...answers } = s;
  if (Object.hasOwn(s, 'pilot') && pilot !== true) return BAD_MARK;
  if (canonical(kept) !== canonical(answers) || shape !== OWN_SHAPE || name !== ownName(s.sites) || !(typeof at === 'string' && isIsoTime(at))) return BAD_MARK;
  // The mark belongs to this file: its key is the file's places, and its sites are the file's sites.
  if (m.key !== await siteKey(data.entities)) return MARK_PLACES;
  if (canonical(siteNames(data.entities)) !== canonical(s.sites)) return MARK_PLACES;
  return null;
}

// Whether this phone may take this own backup; null when it may. `replaceExample`: the person chose to
// replace the example on this phone with the backup.
export async function ownPhoneProblem(core, data, { replaceExample = false } = {}) {
  const here = await core.listEntities();
  const own = await core.getMeta('own-site', null);
  if (isObj(own) && (await siteKey(here)) === data[OWN_MARK].key) return null; // set up the same way
  if (!here.length && (await core.eventCount()) === 0) return null; // empty: reset, or a new phone being restored
  if ((await core.getMeta('synthetic', false)) === true) return replaceExample ? null : OWN_ON_EXAMPLE;
  const theirs = data[OWN_MARK].setup.sites; const mine = siteNames(here);
  const why = canonical(theirs) !== canonical(mine) ? `its sites are ${andList(theirs)}; this phone's are ${andList(mine) || 'none'}` : 'the same sites, but other opening hours or clinics';
  return `This backup is from a site set up differently: ${why}. Nothing was changed. To put this backup on this phone instead, export this phone's data first, then Reset this phone (below) and import the backup again.`;
}
