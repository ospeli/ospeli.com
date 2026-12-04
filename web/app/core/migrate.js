// Upgrade path for stored data (ospeli/ospeli#226). An export file names its version; when the
// format changes, the app gains one upgrade step from the old version to the next, and an import
// runs the steps in order (v1 -> v2 -> v3 ...) before any other check. Pure: no storage, no clock.
//
// The rule: an upgrade step is additive only. It may add top-level fields, add fields or defaults
// to entities, and must move the version on by one. It never drops or changes anything already
// there, and it never touches the events or the audit trail (they are the history, and the trail's
// hash chain would break). upgradeExport checks every step against this and refuses one that is
// not additive. A change that adds a step also adds a frozen sample: tests/fixtures/export-v<N>.json.

// The oldest export version this app can read.
export const OLDEST_VERSION = 1;

// One step per version: UPGRADE_STEPS[n] takes a version-n export and returns a version-(n+1) one.
// Empty while the format is at version 1.
export const UPGRADE_STEPS = Object.freeze({});

const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
};
// True when `after` keeps everything in `before`: same values, same list lengths; new fields allowed.
const keeps = (before, after) => {
  if (!before || typeof before !== 'object') return before === after;
  if (!after || typeof after !== 'object' || Array.isArray(before) !== Array.isArray(after)) return false;
  if (Array.isArray(before) && before.length !== after.length) return false;
  return Object.keys(before).every((k) => Object.hasOwn(after, k) && keeps(before[k], after[k]));
};
const additive = (before, after) => !!after && typeof after === 'object' && after.version === before.version + 1
  && same(before.events, after.events) && same(before.audit, after.audit)
  && Object.keys(before).every((k) => k === 'version' || (Object.hasOwn(after, k) && keeps(before[k], after[k])));

// Brings an export up to `target`. Returns { data, from } or { error } (plain words, for the person
// importing). The current version comes back as the same object; the file read in is never changed.
export function upgradeExport(file, target, steps = UPGRADE_STEPS) {
  const from = file?.version;
  if (!Number.isInteger(from)) return { error: 'This file has no export version this app can read.' };
  if (from > target) return { error: `This file was made by a newer version of Ospeli (export version ${from}); this app reads up to version ${target}. Update Ospeli on this device, then import the file again.` };
  if (from === target) return { data: file, from };
  let data = file;
  for (let v = from; v < target; v += 1) {
    if (typeof steps[v] !== 'function') return { error: `This file's export version (${from}) is older than this app can read (the oldest is version ${OLDEST_VERSION}).` };
    const next = steps[v](structuredClone(data));
    if (!additive(data, next)) return { error: `The upgrade from version ${v} is not additive, so the file was not read. Please report this.` };
    data = next;
  }
  return { data, from };
}
