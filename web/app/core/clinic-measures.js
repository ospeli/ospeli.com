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
//   lateStartsNobodyHere   (#144 first arrival) of lateStarts, the sessions whose first patient had not arrived by
//                          the planned start (firstCalledVsStart's nobodyHereAtStart): shown beside lateStarts as
//                          "N with nobody waiting at the start", never taken out of it. Given only with lateStarts.
//   neverClosed            (#453, only when the caller passes `now`) patients who arrived at a clinic
//                          session that had ended by `now` and were never called in or closed: still
//                          "Arrived". "Left before being seen" counts only a tapped close, so a 0 there
//                          can mean nobody left or nobody closed the visits; this count says which.
//                          Ospeli never closes a visit for anyone: it only counts them.
//
// Sites: a session's site is found from its place by walking up parentId through `entities`. A
// session at a place with no site is counted under NO_SITE. No clock: the caller passes the period.
import { deriveSlots, firstCalledVsStart, waitOfflineMark } from './slots.js';
import { minWords } from './durations.js';
import { inDateOrder } from './walk-order.js';
import { crossesJump } from './clock-jump.js';
import { CHECKED_IN, CHECK_IN_UNDONE, WAIT_LIMIT_SET, WAIT_LIMIT_MINUTES, checkInPrompt } from '../modules/clinics/logic.js';

export const LATE_START_MARGIN_MINUTES = 10; // example setting, not a standard: a site sets its own
// #371 (RULES 3): at a small clinic one session or room is one doctor, so a late-start count can point
// to one person. The Outpatient manager switches it on or off for the site (clinics.late-starts-set,
// { on }); Off by default at Example Polyclinic and at a site set up as its own, on at the example
// hospital. Off: no late-start figure anywhere, only this one plain line.
export const LATE_STARTS_SET = 'clinics.late-starts-set';
export const LATE_STARTS_OFF = 'Late starts: off at this site';
export const lateStartsDefault = ({ generator = null, ownSite = null } = {}) => !(generator?.example === 'polyclinic' || generator?.example === 'own' || Boolean(ownSite));
export function lateStartsOf(events, start = true) {
  let on = start;
  for (const e of events || []) if (e?.type === LATE_STARTS_SET && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}
// The setting on this device: the log over the default from the phone's meta.
export async function lateStartsAt(core) {
  const meta = (k) => Promise.resolve(core.getMeta?.(k, null)).catch(() => null);
  const [events, generator, ownSite] = await Promise.all([core.events({ type: LATE_STARTS_SET }), meta('generator'), meta('own-site')]);
  return lateStartsOf(events, lateStartsDefault({ generator, ownSite }));
}
export const NOT_ENOUGH_DATA = 'not enough data yet';
export const NO_SITE = 'no-site';
// #490 (expert panel, 13 Dec): the wait is the Called in tap minus the Arrived tap, so an Arrived tap
// made late (a busy desk, or one made only at call-in) makes the wait look shorter. Said where the number
// is, with the count of waits under 1 minute (both taps within 60 seconds): a clinic count, never a person.
//   underMinute            of `seen`, the waits under 60 seconds.
//   arrivedEarlier         of `seen`, the arrivals a person at the desk said were earlier than the tap (#490).
//   clockCrossed           of `seen`, the waits on this phone whose Arrived tap came before the phone's clock
//                          went back and whose Call in came after (#501 item 4; `clockJumps`, event places).
//   offline                of `seen`, the waits whose Arrived or Call in was tapped on a linked phone with no
//                          connection and sent later (#349); offlineUnsure: of those, the ones whose phone time
//                          could not be trusted, so the time is when it reached the site.
export const LATE_TAP_WORDS = 'Counted from the Arrived tap. A late tap makes the wait look shorter.';
// The monthly report's one A4 page has room for the first sentence only (#490; batch 20's browser run).
export const LATE_TAP_SHORT = 'Counted from the Arrived tap.';
export const arrivedEarlierWords = (n, of) => `${n} of ${of} ${of === 1 ? 'arrival' : 'arrivals'} ${n === 1 ? 'was' : 'were'} said by the desk to be earlier than the tap.`;
export const offlineWords = (n, unsure, of) => `${n} of ${of} ${of === 1 ? 'wait' : 'waits'} ${n === 1 ? 'uses' : 'use'} a time recorded offline${unsure ? `; for ${unsure} the time is unsure` : ''}.`;
export const underMinuteWords = (n, of) => `${n} of ${of} ${of === 1 ? 'wait was' : 'waits were'} under 1 minute.`;
const SESSION_TYPE = 'clinic';

const blank = () => ({ waitToBeSeenMedianSec: null, seen: 0, underMinute: 0, arrivedEarlier: 0, clockCrossed: 0, offline: 0, offlineUnsure: 0, corrections: 0, missed: 0, leftUnseen: 0, lateStarts: 0, noTimes: 0, lateStartsMaybe: 0, lateStartsNobodyHere: 0, sessions: 0, waits: [] });
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
// Whole seconds between two taps, as a stopwatch shows them (core/walk.js counts a walk the same way).
const ms = (t) => (typeof t === 'number' ? t : Date.parse(t));
const tapSec = (a, b) => Math.max(0, Math.floor(ms(b) / 1000) - Math.floor(ms(a) / 1000));
// One patient's wait to be seen, by the one definition (#355, #365): from the Arrived tap, never the
// booked time. Finished visit: Arrived tap to first call. Still waiting (arrived, not called): Arrived
// tap to now. Anything else (not arrived, with the clinician, done, an undone step): null.
export const visitWaitSec = (a) => (a?.arrivedAt && a?.calledAt ? tapSec(a.arrivedAt, a.calledAt) : null);
export const liveWaitSec = (a, now) => (a?.state === 'arrived' && a.arrivedAt && Number.isFinite(ms(now)) ? tapSec(a.arrivedAt, now) : null);
// Whole minutes as minWords says them ("under 1 min" is 0), for screens that keep a minutes field.
export const waitMinutesOf = (sec) => (sec == null ? null : sec < 60 ? 0 : Math.round(sec / 60));
// The words every screen puts after a clinic wait, so no two different waits share one name (#365).
export const SINCE_ARRIVING = 'since arriving';

// Taps added from another phone's file (core/clinic-pool.js, #398 #404) sit in this log after the
// taps already here, so a nurse phone's Call in can come before the desk phone's Arrived for the same
// visit. With any such tap, the measures read the log in the order things happened (stable: taps at the
// same moment keep the log's order). The clinics planned come first, as stored: a phone set up after
// another phone's taps still holds the clinics they were tapped in. A log with none is read exactly as stored.
// Exported (#426) so the queue, Now and Both sites read a combined log the same way as the measures.
const PLANNING = new Set(['slot.template-set', 'session.planned']);
export function inTimeOrder(events) {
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
export function clinicMeasures(events, { from, to, entities = [], offsetMinutes = null, catalogue = null, lateMarginMinutes = LATE_START_MARGIN_MINUTES, lateStarts = true, now = null, clockJumps = [] } = {}) {
  const nowMs = now == null ? null : ms(now);
  const counting = Number.isFinite(nowMs);
  const lo = typeof from === 'number' ? from : from == null ? -Infinity : Date.parse(from);
  const hi = typeof to === 'number' ? to : to == null ? Infinity : Date.parse(to);
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const d = deriveSlots(inTimeOrder(events || []), { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
  const siteOf = siteFinder(entities);
  // #501 item 4: each appointment's last own Arrived and Call in, by their place on this phone.
  const seqs = new Map();
  if (clockJumps.length) {
    for (const e of events || []) {
      if (!Number.isInteger(e?.seq) || typeof e.data?.pool === 'string') continue;
      if (e.type === 'appointment.arrived') (seqs.get(e.subject) || seqs.set(e.subject, {}).get(e.subject)).arrived = e.seq;
      if (e.type === 'appointment.called') (seqs.get(e.subject) || seqs.set(e.subject, {}).get(e.subject)).called = e.seq;
    }
  }
  const bySite = {};
  const fresh = () => (counting ? { ...blank(), neverClosed: 0 } : blank());
  const both = fresh();
  for (const s of d.sessions.values()) {
    if (s.sessionType !== SESSION_TYPE || s.state === 'cancelled' || !(s.startMs >= lo && s.startMs < hi)) continue;
    const site = siteOf(s.placeId);
    const key = site?.id || NO_SITE;
    const m = (bySite[key] ||= fresh());
    const ended = counting && nowMs >= s.endMs;
    const add = (f, n = 1) => { m[f] += n; both[f] += n; };
    for (const id of s.appointments) {
      const a = d.appointments.get(id);
      if (!a) continue;
      if (a.arrivedAt && a.calledAt) { const w = visitWaitSec(a); m.waits.push(w); both.waits.push(w); add('seen'); if (w < 60) add('underMinute'); if (a.arrivedEarlierMin) add('arrivedEarlier'); const off = waitOfflineMark(a); if (off) add('offline'); if (off === 'time-unsure') add('offlineUnsure'); if (clockJumps.length && crossesJump(seqs.get(id)?.arrived, seqs.get(id)?.called, clockJumps)) add('clockCrossed'); }
      else if (a.noTimes) add('noTimes');
      if (a.corrections?.length) add('corrections', a.corrections.length); // #501: Clinic day's "steps undone as marked by mistake"
      if (a.state === 'no-show') add('missed');
      if (a.state === 'cancelled' && a.arrivedAt) add('leftUnseen');
      if (ended && a.state === 'arrived') add('neverClosed');
    }
    const first = firstCalledVsStart(d, { sessionId: s.id });
    if (first.minutes == null) continue;
    add('sessions');
    const margin = Number.isFinite(site?.lateStartMarginMinutes) ? site.lateStartMarginMinutes : lateMarginMinutes;
    if (first.minutes > margin) {
      add(first.atMost ? 'lateStartsMaybe' : 'lateStarts');
      if (!first.atMost && first.nobodyHereAtStart) add('lateStartsNobodyHere'); // #144: the first patient came after the start
    }
  }
  // #371: with late starts off, the figure is not given at all (never a 0).
  const done = (m) => { const { waits, lateStarts: ls, lateStartsMaybe, lateStartsNobodyHere, ...rest } = m; return { ...rest, ...(lateStarts ? { lateStarts: ls, lateStartsMaybe, lateStartsNobodyHere } : {}), waitToBeSeenMedianSec: median(waits) }; };
  return { bySite: Object.fromEntries(Object.entries(bySite).map(([k, m]) => [k, done(m)])), both: done(both) };
}

// Patients waiting to be seen now (#365): the ONE source for the live clinic wait on the queue card,
// Now's flow strip, Both sites now and the shift handover. For each clinic session not cancelled
// (only those on `date`, the site's calendar, when given): each appointment arrived and not yet
// called, with waitSec = liveWaitSec (Arrived tap to now, whole seconds), longest first (a tie: by
// appointment id). Per site (NO_SITE when a place has no site) and for all together: the list, the
// longest wait and every appointment tied at it. Pure: the caller passes the time.
//   { asOf, bySite: { <siteId>: { waiting: [{ appointmentId, code, sessionId, placeId, siteId, arrivedAt, waitSec }], longestSec, longest: [ids] } }, all: {...} }
export function waitingNowIn(d, { now, entities = [], date = null } = {}) {
  const siteOf = siteFinder(entities);
  const rows = [];
  for (const s of d.sessions.values()) {
    if (s.sessionType !== SESSION_TYPE || s.state === 'cancelled' || (date && s.date !== date)) continue;
    const siteId = siteOf(s.placeId)?.id || NO_SITE;
    for (const id of s.appointments || []) {
      const a = d.appointments.get(id);
      const waitSec = liveWaitSec(a, now);
      if (waitSec != null) rows.push({ appointmentId: a.id, code: a.code, sessionId: s.id, placeId: s.placeId, siteId, arrivedAt: a.arrivedAt, waitSec });
    }
  }
  rows.sort((x, y) => y.waitSec - x.waitSec || (x.appointmentId < y.appointmentId ? -1 : 1));
  const group = (list) => ({ waiting: list, longestSec: list.length ? list[0].waitSec : null, longest: list.filter((r) => r.waitSec === list[0].waitSec).map((r) => r.appointmentId) });
  const bySite = {};
  for (const r of rows) (bySite[r.siteId] ||= []).push(r);
  return { asOf: typeof now === 'number' ? new Date(now).toISOString() : now, bySite: Object.fromEntries(Object.entries(bySite).map(([k, v]) => [k, group(v)])), all: group(rows) };
}
// The same from the event log, as clinicMeasures reads it.
export function waitingNow(events, { now, entities = [], date = null, offsetMinutes = null, catalogue = null } = {}) {
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  return waitingNowIn(deriveSlots(inTimeOrder(events || []), { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) }), { now, entities, date });
}
// The name of the all-sites figure: "Both sites", "All sites", with what it is counted from on this
// device when it says (core/clinic-pool.js clinicScope, #398): "Both sites (this phone only)".
export const allSitesName = (count, scope) => `${count === 2 ? 'Both sites' : 'All sites'}${scope?.label ? ` (${scope.label})` : ''}`;

// The four figures in words, by the one rounding rule (core/durations.js: times across visits in whole minutes).
export function measureWords(m) {
  return {
    wait: m.waitToBeSeenMedianSec == null ? NOT_ENOUGH_DATA : minWords(m.waitToBeSeenMedianSec),
    missed: String(m.missed), leftUnseen: String(m.leftUnseen), ...('lateStarts' in m ? { lateStarts: String(m.lateStarts), lateStartsNobodyHere: String(m.lateStartsNobodyHere ?? 0) } : {}),
  };
}

// #411: the four measures week by week. `weeks` clinic weeks (Monday 00:00 to Monday 00:00 on the site's
// calendar, #486) up to `end` (ISO or ms; the device clock for "the last 4 weeks"; the latest week ends
// at `end`), oldest first: [{ n: 1..weeks, from, to (ms, to not included),
// bySite, both }], each one clinicMeasures for its week, so a week reads the same as a day or a month.
// maps (optional): the walk maps; each week then lists the changes marked on them in it (changeMarks).
export const WEEK_MS = 7 * 864e5;
// Weeks that end before this device's first clinic (the earliest clinic, not cancelled, with a
// patient on it) are left out, so a phone that started on Mon 4 Jan shows no empty December weeks
// (#411, lane B r8/r9): the first week kept holds the first clinic, and weeks are numbered from it.
// With no clinic yet, all `weeks` are kept (nothing to count from).
export function clinicWeeks(events, { end, weeks = 4, maps = null, ...opts } = {}) {
  const hi = typeof end === 'number' ? end : Date.parse(end);
  const marks = changeMarks(maps);
  const first = firstClinicMs(events, opts);
  // #486 (SIM-1 layer 2 week 2): clinic weeks, not 7 days back to now. Each week starts Monday 00:00
  // on the site's calendar; the latest runs from this week's Monday to `end`, so a Friday read never
  // takes in the Friday before.
  const off = opts.offsetMinutes ?? ((opts.entities || []).find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const local = new Date(hi - 1 + off * 60e3);
  const monday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - ((local.getUTCDay() + 6) % 7) * 864e5 - off * 60e3;
  const all = Array.from({ length: weeks }, (_, i) => monday - (weeks - 1 - i) * WEEK_MS);
  const kept = first == null ? all : all.filter((from, i) => i === weeks - 1 || from + WEEK_MS > first);
  return kept.map((from, i) => {
    const to = Math.min(from + WEEK_MS, hi);
    return { n: i + 1, from, to, ...clinicMeasures(events, { ...opts, from, to }), changes: marks.filter((x) => x.at >= from && x.at < to) };
  });
}
// The planned start (ms) of the earliest clinic on this device that is not cancelled and has a
// patient on it; null when there is none.
export function firstClinicMs(events, { entities = [], offsetMinutes = null, catalogue = null } = {}) {
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const d = deriveSlots(inTimeOrder(events || []), { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
  let first = null;
  for (const s of d.sessions.values()) {
    if (s.sessionType !== SESSION_TYPE || s.state === 'cancelled' || !(s.appointments || []).length || !Number.isFinite(s.startMs)) continue;
    if (first == null || s.startMs < first) first = s.startMs;
  }
  return first;
}

// The change a person marked on each walk map (ospeli_maps_change_set: walks 1 to N before it), dated
// as the dated walk chart marks it (modules/result-chart.js markAt): the start of the first walk after
// the mark, or just after the last walk when none is after it yet.
// [{ mapId, title, siteId, afterWalk, at (ms), firstAfter, lastBefore }]: firstAfter and lastBefore are
// the walks' own start times (null when there is none). One function for Clinic day's week view and
// the monthly report (modules/monthly-report.js, #422), so the two always name the same date for a map.
// before (ms, optional): only the walks that started before it (a report month's end).
// siteId: the site a map was walked at, when the map says so; null means it counts for every site.
export function changeMarks(maps, { before = Infinity } = {}) {
  const out = [];
  // Each map's walks in date order, its mark counted in that order (core/walk-order.js, #444).
  for (const m of (Array.isArray(maps) ? maps : []).map(inDateOrder)) {
    if (!(Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0)) continue;
    const recs = (Array.isArray(m.walks) ? m.walks : []).filter((r) => r?.startedAt && Date.parse(r.startedAt) < before);
    if (!recs.length) continue;
    const afterWalk = Math.min(m.changeAfterWalk, recs.length);
    const next = recs[afterWalk];
    const at = next ? Date.parse(next.startedAt) : Date.parse(recs[recs.length - 1].startedAt) + 1;
    if (Number.isFinite(at)) {
      out.push({ mapId: m.id, title: m.title || '', siteId: typeof m.siteId === 'string' && m.siteId ? m.siteId : null, afterWalk, at,
        firstAfter: next?.startedAt ?? null, lastBefore: recs[afterWalk - 1]?.startedAt ?? null });
    }
  }
  return out;
}

// The long-wait check-in, counted (ospeli/ospeli#395; founder decision 6 Dec 2026: a clinic-level
// count only). For clinic sessions whose planned start falls in [from, to), per site and for all
// sites together:
//   pastLimit  patients whose wait since arriving reached the long-wait limit in force at that time
//              (the limit the queue's "Check in with them" uses, P9 #339), or who were checked in with
//              during the wait (a check-in is only taken while the prompt shows). The wait ends at the
//              first call, when the patient left before being seen, or at `now` (the end of the period
//              when no `now`) while still waiting. A patient closed as "Seen, no times" has no known
//              wait end, so counts only when checked in with.
//   spokenTo   of those, patients with at least one check-in during that wait that was not undone.
// Patients, never taps: two check-ins with one patient count once. Never by a person or a role:
// the result holds only these two numbers per site, whoever tapped.
//   off        the prompt was Off (no limit) for the whole period up to now: nothing is counted.
//   offPart    Off during part of some patient's wait: the count covers the time it was on. Also when
//              a wait's Arrived was tapped on a phone whose prompt was Off then (#479, `limitOff`).
//   limitMinutes the limit in force at the end (now, within the period); null: Off.
// limitStart: the limit before any entry in the log (clinics/logic.js defaultWaitLimit: the
// example's 30 minutes, or Off for a site set up as its own, #394). Pure: the caller passes `now`.
export const LONG_WAIT_OFF_WORDS = 'not counted: long-wait prompt is Off';
export function longWaitCount(events, { from, to, now = null, entities = [], offsetMinutes = null, catalogue = null, limitStart = WAIT_LIMIT_MINUTES } = {}) {
  const lo = typeof from === 'number' ? from : from == null ? -Infinity : Date.parse(from);
  const hi = typeof to === 'number' ? to : to == null ? Infinity : Date.parse(to);
  const nowMs = now == null ? null : ms(now);
  const end = Number.isFinite(nowMs) && nowMs < hi ? Math.max(lo, nowMs) : hi;
  // In time order, as clinicMeasures and waitingNow read it: a log combined from several phones is in
  // file order, and a Call in read before its Arrived left the patient "still waiting" (audit, 10 Dec).
  const list = inTimeOrder(events || []);
  const offset = offsetMinutes ?? (entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const d = deriveSlots(list, { offsetMinutes: offset, ...(catalogue ? { catalogue } : {}) });
  // The limit over time, from the log (#394: { off: true } is null, never 0), ordered by time.
  const sets = list.filter((e) => e.type === WAIT_LIMIT_SET && (e.data?.off === true || Number.isInteger(e.data?.minutes)))
    .map((e) => ({ t: ms(e.at), v: e.data.off === true ? null : e.data.minutes })).filter((x) => Number.isFinite(x.t))
    .map((x, i) => ({ ...x, i })).sort((a, b) => a.t - b.t || a.i - b.i);
  const limitAt = (t) => { let v = limitStart; for (const x of sets) { if (x.t > t) break; v = x.v; } return v; };
  // Reached the limit at some moment between arrival a and the end of the wait b, the limit in force then.
  // By the queue's own rule (#351 item 3): the wait as the row shows it, so a patient prompted at a shown
  // "30 min" is counted (clinics/logic.js checkInPrompt; Off, a null limit, is never due).
  const dueAt = (a, t, v) => checkInPrompt({ state: 'arrived', arrivedMs: a, nowMs: t, limit: v }).due;
  const reached = (a, b) => {
    let v = limitAt(a);
    for (const x of sets) {
      if (x.t <= a) continue;
      if (x.t >= b) break;
      if (dueAt(a, x.t, v)) return true;
      v = x.v;
    }
    return dueAt(a, b, v);
  };
  // Check-ins still standing (an undo takes back the latest), per appointment, in ms.
  const checks = new Map();
  for (const e of list) {
    if (e.type === CHECKED_IN) { if (!checks.has(e.subject)) checks.set(e.subject, []); checks.get(e.subject).push(ms(e.at)); }
    else if (e.type === CHECK_IN_UNDONE) checks.get(e.subject)?.pop();
  }
  // #479 point 3: an Arrived tapped on a phone whose long-wait prompt was Off then (`limitOff`, set in
  // its clinic taps file): that wait is not counted as past the limit, as no prompt was shown there.
  const offArrival = new Map();
  for (const e of list) if (e.type === 'appointment.arrived') offArrival.set(e.subject, e.data?.limitOff === true);
  const onAt = [limitAt(lo === -Infinity ? (sets[0]?.t ?? 0) - 1 : lo), ...sets.filter((x) => x.t > lo && x.t <= end).map((x) => x.v)];
  const off = onAt.every((v) => v == null);
  // Off at some moment of a wait (the arrival up to its end): said beside the count, so a count made
  // while the prompt was partly Off is not read as the whole of it. Off while nobody waited is not.
  const offDuring = (a, b) => limitAt(a) == null || sets.some((x) => x.t > a && x.t < b && x.v == null);
  let offPart = false;
  const blankCount = () => ({ pastLimit: 0, spokenTo: 0 });
  const siteOf = siteFinder(entities);
  const bySite = {};
  const both = blankCount();
  if (!off) {
    for (const s of d.sessions.values()) {
      if (s.sessionType !== SESSION_TYPE || s.state === 'cancelled' || !(s.startMs >= lo && s.startMs < hi)) continue;
      const key = siteOf(s.placeId)?.id || NO_SITE;
      const m = (bySite[key] ||= blankCount());
      for (const id of s.appointments) {
        const a = d.appointments.get(id);
        if (!a?.arrivedAt) continue;
        const arrived = ms(a.arrivedAt);
        const until = a.calledAt ? ms(a.calledAt) : a.state === 'arrived' ? end : a.state === 'cancelled' ? ms(a.closedAt) : null;
        const spoken = (checks.get(id) || []).some((t) => t >= arrived && (until == null ? t <= ms(a.closedAt ?? end) : t <= until));
        const offThere = offArrival.get(id) === true;
        const past = spoken || (!offThere && until != null && until > arrived && reached(arrived, until));
        if (offThere || offDuring(arrived, until ?? ms(a.closedAt ?? end))) offPart = true;
        if (past) { m.pastLimit += 1; both.pastLimit += 1; }
        if (spoken) { m.spokenTo += 1; both.spokenTo += 1; }
      }
    }
  }
  return { off, offPart, limitMinutes: limitAt(end), bySite, both };
}
// The count in words, the same on Clinic day and in the monthly report: "9 waited past the limit; 6
// were spoken to", or "not counted: long-wait prompt is Off". c: one site's count (or both); of: the
// whole result (for off and offPart).
export function longWaitWords(c, of = {}) {
  if (of.off) return LONG_WAIT_OFF_WORDS;
  const n = c || { pastLimit: 0, spokenTo: 0 };
  // The app only knows the taps: with none, it says none were recorded, never "0 were spoken to" (#503 item 3).
  const spoken = n.spokenTo ? `${n.spokenTo} ${n.spokenTo === 1 ? 'was' : 'were'} spoken to` : 'none recorded as spoken to';
  return `${n.pastLimit} waited past the limit; ${spoken}${of.offPart ? '; the prompt was Off during some waits' : ''}`;
}
