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

// Taps added from another phone's file (core/clinic-pool.js, #398 #404) sit in this log after the
// taps already here, so a nurse phone's Call in can come before the desk phone's Arrived for the same
// visit. With any such tap, the measures read the log in the order things happened (stable: taps at the
// same moment keep the log's order). The clinics planned come first, as stored: a phone set up after
// another phone's taps still holds the clinics they were tapped in. A log with none is read exactly as stored.
const PLANNING = new Set(['slot.template-set', 'session.planned']);
function inTimeOrder(events) {
  if (!events.some((e) => typeof e?.data?.pool === 'string')) return events;
  const rest = events.filter((e) => !PLANNING.has(e.type)).map((e, i) => [Date.parse(e.at), i, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  return [...events.filter((e) => PLANNING.has(e.type)), ...rest];
}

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
  const d = deriveSlots(inTimeOrder(events || []), { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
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

// The name of the all-sites figure: "Both sites", "All sites", with what it is counted from on this
// device when it says (core/clinic-pool.js clinicScope, #398): "Both sites (this phone only)".
export const allSitesName = (count, scope) => `${count === 2 ? 'Both sites' : 'All sites'}${scope?.label ? ` (${scope.label})` : ''}`;

// The four figures in words, by the one rounding rule (core/durations.js: times across visits in whole minutes).
export function measureWords(m) {
  return {
    wait: m.waitToBeSeenMedianSec == null ? NOT_ENOUGH_DATA : minWords(m.waitToBeSeenMedianSec),
    missed: String(m.missed), leftUnseen: String(m.leftUnseen), lateStarts: String(m.lateStarts),
  };
}
