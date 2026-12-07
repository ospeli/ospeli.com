// Clinic measures per site and for all sites together (pilot pack P18, ospeli/ospeli#355). One pure
// function, read by the Clinic day screen (modules/clinics/), the monthly report (P19) and the owner's
// export (P24), so all three say the same figures.
//
// The four measures, for clinic sessions whose planned start falls in [from, to) (local definitions,
// not standards):
//   waitToBeSeenMedianSec  median of each patient's wait from the Arrived tap to the first call by the
//                          clinician, in whole seconds. The same definition as the walk's "Wait to be
//                          seen" (core/visit-words.js visitTimes): from arriving, never from the booked
//                          time. Each wait is counted as a stopwatch would (whole seconds at each tap),
//                          as core/walk.js counts a walk. null when nobody was called: "not enough data yet".
//     seen                 how many waits are in that median.
//     noTimes              patients closed as "Seen, no times": seen, but no call time, so no wait is
//                          made up for them; the screen says how many were left out.
//   missed                 appointments marked missed (did not arrive).
//   leftUnseen             patients who arrived and left before being seen.
//   lateStarts             clinic sessions whose first patient was called more than the site's margin
//                          after the planned start (LATE_START_MARGIN_MINUTES unless the site sets
//                          lateStartMarginMinutes). A session is a service at a place: this counts
//                          sessions, never a person (#371). A session whose first recorded call may not
//                          have been its first (a patient seen with no times arrived before it) is not
//                          counted late; lateStartsMaybe says how many.
//
// Sites: a session's site is found from its place by walking up parentId through `entities`. A
// session at a place with no site is counted under NO_SITE. No clock: the caller passes the period.
import { deriveSlots, firstCalledVsStart } from './slots.js';
import { minWords } from './durations.js';

export const LATE_START_MARGIN_MINUTES = 10; // example setting, not a standard: a site sets its own
export const NOT_ENOUGH_DATA = 'not enough data yet';
export const NO_SITE = 'no-site';
const SESSION_TYPE = 'clinic';

const blank = () => ({ waitToBeSeenMedianSec: null, seen: 0, missed: 0, leftUnseen: 0, lateStarts: 0, noTimes: 0, lateStartsMaybe: 0, sessions: 0, waits: [] });
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
// Whole seconds between two taps, as a stopwatch shows them (core/walk.js counts a walk the same way).
const tapSec = (a, b) => Math.max(0, Math.floor(Date.parse(b) / 1000) - Math.floor(Date.parse(a) / 1000));

function siteFinder(entities) {
  const byId = new Map((entities || []).map((e) => [e.id, e]));
  return (id) => {
    let e = id ? byId.get(id) : null; let n = 0;
    while (e && e.type !== 'site' && n++ < 20) e = byId.get(e.parentId);
    return e?.type === 'site' ? e : null;
  };
}

// events: the event log (slot events are read; others are ignored). from, to: ISO times or ms.
// entities: places and sites. offsetMinutes: the site clock (default: the first site's). catalogue:
// the slot catalogue, so undo rules follow the module's own types (optional).
export function clinicMeasures(events, { from, to, entities = [], offsetMinutes = null, catalogue = null, lateMarginMinutes = LATE_START_MARGIN_MINUTES } = {}) {
  const lo = typeof from === 'number' ? from : from == null ? -Infinity : Date.parse(from);
  const hi = typeof to === 'number' ? to : to == null ? Infinity : Date.parse(to);
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const d = deriveSlots(events || [], { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
  const siteOf = siteFinder(entities);
  const bySite = {};
  const both = blank();
  for (const s of d.sessions.values()) {
    if (s.sessionType !== SESSION_TYPE || s.state === 'cancelled' || !(s.startMs >= lo && s.startMs < hi)) continue;
    const site = siteOf(s.placeId);
    const key = site?.id || NO_SITE;
    const m = (bySite[key] ||= blank());
    const add = (f, n = 1) => { m[f] += n; both[f] += n; };
    for (const id of s.appointments) {
      const a = d.appointments.get(id);
      if (!a) continue;
      if (a.arrivedAt && a.calledAt) { const w = tapSec(a.arrivedAt, a.calledAt); m.waits.push(w); both.waits.push(w); add('seen'); }
      else if (a.noTimes) add('noTimes');
      if (a.state === 'no-show') add('missed');
      if (a.state === 'cancelled' && a.arrivedAt) add('leftUnseen');
    }
    const first = firstCalledVsStart(d, { sessionId: s.id });
    if (first.minutes == null) continue;
    add('sessions');
    const margin = Number.isFinite(site?.lateStartMarginMinutes) ? site.lateStartMarginMinutes : lateMarginMinutes;
    if (first.minutes > margin) add(first.atMost ? 'lateStartsMaybe' : 'lateStarts');
  }
  const done = (m) => { const { waits, ...rest } = m; return { ...rest, waitToBeSeenMedianSec: median(waits) }; };
  return { bySite: Object.fromEntries(Object.entries(bySite).map(([k, m]) => [k, done(m)])), both: done(both) };
}

// The four figures in words, by the one rounding rule (core/durations.js: times across visits in whole minutes).
export function measureWords(m) {
  return {
    wait: m.waitToBeSeenMedianSec == null ? NOT_ENOUGH_DATA : minWords(m.waitToBeSeenMedianSec),
    missed: String(m.missed), leftUnseen: String(m.leftUnseen), lateStarts: String(m.lateStarts),
  };
}

// #411: the four measures week by week. `weeks` blocks of 7 days back from `end` (ISO or ms; the
// device clock for "the last 4 weeks"), oldest first: [{ n: 1..weeks, from, to (ms, to not included),
// bySite, both }], each one clinicMeasures for its week, so a week reads the same as a day or a month.
// maps (optional): the walk maps; each week then lists the changes marked on them in it (changeMarks).
export const WEEK_MS = 7 * 864e5;
export function clinicWeeks(events, { end, weeks = 4, maps = null, ...opts } = {}) {
  const hi = typeof end === 'number' ? end : Date.parse(end);
  const marks = changeMarks(maps);
  return Array.from({ length: weeks }, (_, i) => {
    const from = hi - (weeks - i) * WEEK_MS; const to = from + WEEK_MS;
    return { n: i + 1, from, to, ...clinicMeasures(events, { ...opts, from, to }), changes: marks.filter((x) => x.at >= from && x.at < to) };
  });
}

// The change a person marked on each walk map (ospeli_maps_change_set: walks 1 to N before it), dated
// as the dated walk chart marks it (modules/result-chart.js markAt): the start of the first walk after
// the mark, or just after the last walk when none is after it yet. [{ mapId, title, at (ms) }].
export function changeMarks(maps) {
  const out = [];
  for (const m of Array.isArray(maps) ? maps : []) {
    if (!(Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0)) continue;
    const recs = (Array.isArray(m.walks) ? m.walks : []).filter((r) => r?.startedAt);
    if (!recs.length) continue;
    const next = recs[Math.min(m.changeAfterWalk, recs.length)];
    const at = next ? Date.parse(next.startedAt) : Date.parse(recs[recs.length - 1].startedAt) + 1;
    if (Number.isFinite(at)) out.push({ mapId: m.id, title: m.title || '', at });
  }
  return out;
}
