// Staffing and rosters (area C1): pure functions. The teams this module rosters (configuration for
// the shared roster or shift object, core/rosters.js), the gaps a person raises on a shift that has
// not started, the four measures and the two guide rules. No screen code, no storage, no clock
// (`now` is passed in).
//
// Measure flows, never people. A shift is counts by staff role (grade). A gap is "this shift is
// short of N of this role", raised by a person before the shift starts and marked covered by a
// person (staff pool, extra hours, agency, moved from another area). Nothing here holds or can be
// read for one person: no name, no staff number, no one person's hours, no ranking.
// Once a shift has been counted at its start (roster.recorded), the count is the record: an open
// gap on it is "overtaken by the count", and cover after that is a late change on the shift.

import { deriveRosters, rosterCatalogue, staffingOf, rosterKpis, localDate, addDays, COVER_TYPES } from '../../core/rosters.js';

const MIN = 60e3;
const HOUR = 3600e3;

export const SHIFTS = [{ id: 'day', word: 'Day', start: '07:00', end: '19:30' }, { id: 'night', word: 'Night', start: '19:00', end: '07:30' }];
const PLAN = ['unit-manager', 'staffing-coordinator'];
export const SHIFT_TEAMS = [
  { id: 'ward-nursing', word: 'Ward nursing team', placeTypes: ['ward'],
    staffRoles: { 'registered-nurse': 'Registered nurse', 'nursing-assistant': 'Nursing assistant', midwife: 'Midwife' },
    shifts: SHIFTS, planRoles: PLAN, recordRoles: ['ward-nurse', 'staffing-coordinator'] },
  { id: 'ed-nursing', word: 'Emergency department nursing team', placeTypes: ['department'],
    staffRoles: { 'registered-nurse': 'Registered nurse', 'nursing-assistant': 'Nursing assistant' },
    shifts: SHIFTS, planRoles: PLAN, recordRoles: ['ae-nic', 'staffing-coordinator'] },
];
export const TEAM_IDS = SHIFT_TEAMS.map((t) => t.id);
export const GRADE_WORDS = Object.assign({}, ...SHIFT_TEAMS.map((t) => t.staffRoles));
export const CATALOGUE = rosterCatalogue([{ id: 'staffing', SHIFT_TEAMS }], null);

// How a gap is covered: every way the shared roster counts, except the team's own rostered staff.
export const GAP_COVER = Object.fromEntries(Object.entries(COVER_TYPES).filter(([k]) => k !== 'own'));
export const GAP_COVER_KEYS = Object.keys(GAP_COVER);
// Why a gap is closed without cover. A pick, never text, and nothing about a person.
export const CLOSE_REASONS = ['Raised in error', 'No longer needed'];
// Why a cover is taken back (the last one marked on the gap). A pick, never text. Both the cover and the
// take-back stay in the log; the gap is open again (Expert panel D1, ospeli/ospeli#282).
export const UNCOVER_REASONS = ['Marked covered by mistake', 'The cover fell through'];
export const GAP_ID_PATTERN = '^gap-[0-9]{5,}$';
const GAP_ID = new RegExp(GAP_ID_PATTERN);
export const GAP_EVENT_TYPES = ['staffing.gap-raised', 'staffing.gap-covered', 'staffing.gap-closed', 'staffing.gap-cover-taken-back'];

// Example settings, not standards.
export const SOON_HOURS = 36;            // guide rule 1 looks this far ahead
export const NOT_COUNTED_MINUTES = 60;   // guide rule 2: a running shift not counted after this long

export const GUIDE_RULES = [
  { id: 'gaps-soon', name: 'Gaps on the next shifts',
    basis: `Example setting, not a standard: a shift that starts in the next ${SOON_HOURS} hours still has gaps nobody has covered. It names the unit, the shift and the staff roles, never a person. Context only: in a simulation, planning staff for average demand left many shifts short (Saville C et al., BMJ Qual Saf 2021;30(1):7-16, doi:10.1136/bmjqs-2019-010569), which is why gaps are shown shift by shift.` },
  { id: 'not-counted', name: 'A running shift not counted',
    basis: `Example setting, not a standard: a shift started more than ${NOT_COUNTED_MINUTES} minutes ago and nobody has counted who is there, so its gaps cannot be seen.` },
];

const isCount = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
const before = (a, b) => !b || Date.parse(a) < Date.parse(b);

// The roster (this module's teams only) and the gaps, from the event log.
//   gap { id, shiftId, placeId, grade, count, raisedAt, raisedByRole, covers: [{ at, cover, count, byRole }],
//         covered, coveredAt, closedAt, closedReason, closedByRole, takenBack: [{ at, cover, count, byRole, reason }] }
// An event that does not fit (a shift that does not exist or is already counted, a grade the shift
// does not have, more than the shift needs, cover for more than is left) is ignored, and only the
// fields above are kept, so an imported file cannot bend a list or a measure.
export function deriveStaffing(events) {
  const d = deriveRosters(events, { catalogue: CATALOGUE });
  const shifts = new Map([...d.shifts].filter(([, s]) => TEAM_IDS.includes(s.team)));
  const patterns = new Map([...d.patterns].filter(([, p]) => TEAM_IDS.includes(p.team)));
  const gaps = new Map();
  for (const e of events) {
    if (!GAP_EVENT_TYPES.includes(e.type)) continue;
    const x = e.data || {};
    if (e.type === 'staffing.gap-raised') {
      if (!GAP_ID.test(e.subject || '') || gaps.has(e.subject)) continue;
      const s = shifts.get(x.shiftId);
      const role = s?.roles.find((r) => r.staffRole === x.grade);
      if (!role || !before(e.at, s.recordedAt) || !isCount(x.count, role.needed)) continue;
      const others = [...gaps.values()].filter((g) => g.shiftId === s.id && g.grade === x.grade).reduce((n, g) => n + gapLeft(g), 0);
      if (others + x.count > role.needed) continue;
      gaps.set(e.subject, { id: e.subject, shiftId: s.id, placeId: s.placeId, grade: x.grade, count: x.count, raisedAt: e.at, raisedByRole: e.actorRole,
        covers: [], covered: 0, coveredAt: null, closedAt: null, closedReason: null, closedByRole: null, takenBack: [] });
      continue;
    }
    const g = gaps.get(e.subject);
    if (!g || g.closedAt || !before(e.at, shifts.get(g.shiftId).recordedAt)) continue;
    if (e.type === 'staffing.gap-covered') {
      if (!GAP_COVER_KEYS.includes(x.cover) || !isCount(x.count, gapLeft(g))) continue;
      g.covers.push({ at: e.at, cover: x.cover, count: x.count, byRole: e.actorRole });
      g.covered += x.count;
      if (!gapLeft(g)) g.coveredAt = e.at;
    } else if (e.type === 'staffing.gap-closed') {
      if (!gapLeft(g) || !CLOSE_REASONS.includes(x.reason)) continue;
      Object.assign(g, { closedAt: e.at, closedReason: x.reason, closedByRole: e.actorRole });
    } else if (e.type === 'staffing.gap-cover-taken-back') {
      // Takes back the last cover still standing: that cover no longer counts, the gap is open again.
      if (!g.covers.length || !UNCOVER_REASONS.includes(x.reason)) continue;
      const last = g.covers.pop();
      g.covered -= last.count;
      g.coveredAt = null;
      g.takenBack.push({ at: e.at, cover: last.cover, count: last.count, byRole: e.actorRole, reason: x.reason });
    }
  }
  return { patterns, shifts, teams: d.teams, gaps };
}

export const gapLeft = (g) => (g.closedAt ? 0 : g.count - g.covered);
// open: still to cover; covered: all of it; closed: closed without cover; counted: the shift was
// counted at its start while the gap was open, so the count says what happened.
export function gapState(g, shift) {
  if (g.closedAt) return 'closed';
  if (!gapLeft(g)) return 'covered';
  return shift?.state === 'recorded' ? 'counted' : 'open';
}
export const GAP_STATE_WORDS = { open: 'Open', covered: 'Covered', closed: 'Closed', counted: 'Shift counted' };
export const gapsOf = (st, shiftId) => [...st.gaps.values()].filter((g) => g.shiftId === shiftId);

export function shiftWord(shift) {
  const t = SHIFT_TEAMS.find((x) => x.id === shift.team);
  const s = t?.shifts.find((x) => x.start === shift.start && x.end === shift.end);
  return s ? s.word.toLowerCase() : `${shift.start} to ${shift.end}`;
}
export function dayWord(date, today) {
  if (date === today) return 'today';
  if (date === addDays(today, 1)) return 'tomorrow';
  if (date === addDays(today, -1)) return 'yesterday';
  return date;
}
const plural = (word, n) => (n === 1 ? word : word.endsWith('wife') ? `${word.slice(0, -4)}wives` : `${word}s`);
export const gradeCount = (grade, n) => `${n} ${plural((GRADE_WORDS[grade] || grade).toLowerCase(), n)}`;

// ---- measures (places and staff roles, never a person) ----
const inPeriod = (s, since, until, seen) => { const t = Date.parse(s.startAt); return t >= Date.parse(since) && t < Date.parse(until) && (!seen || seen(s)); };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const one = (x) => Math.round(x * 10) / 10;
function median(xs) {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export const KPIS = [
  { id: 'staffing-fill-rate', name: 'Fill rate', unit: '%',
    definition: 'Places filled as a share of places needed, on shifts that start in the period and were counted at their start, after late changes. For each staff role on each shift, places filled count up to the number needed, so an extra person in one role does not hide a gap in another. Shown for each unit.',
    counts: 'Places filled, up to the number needed, by staff role and shift.', outOf: 'Places needed on counted shifts.',
    leavesOut: 'Shifts never counted (shown beside it as "not counted", never as filled or unfilled); shifts that have not started.',
    source: 'local definition (the shared roster object\'s fill rate, by unit)', target: null },
  { id: 'staffing-unfilled-hours', name: 'Unfilled hours', unit: 'h',
    definition: 'For counted shifts that start in the period: each place needed that nobody filled, times the length of the shift, added up. A measure of places and shift length, never of any person\'s hours. Also given as a share of the place-hours needed. Shown for each unit.',
    counts: 'Place-hours not covered.', outOf: 'Place-hours needed on counted shifts (for the share).',
    leavesOut: 'Shifts never counted; shifts that have not started.', source: 'local definition', target: null },
  { id: 'staffing-covered-before-start', name: 'Gaps covered before the shift', unit: '%',
    definition: 'Gaps raised on shifts that start in the period that were fully covered before the shift started, as a share of those gaps.',
    counts: 'Gaps fully covered before the start.', outOf: 'Gaps raised on shifts that start in the period.',
    leavesOut: 'Gaps closed as raised in error or no longer needed.', source: 'local definition', target: null },
  { id: 'staffing-time-to-cover', name: 'Time to cover a gap', unit: 'h',
    definition: 'For gaps fully covered in the period: the hours from raised to fully covered, median, with the 90th percentile and n beside it. This measures how long cover takes to find, not who found it.',
    counts: 'Gaps fully covered in the period.', outOf: 'None (a median).',
    leavesOut: 'Gaps still open, closed, or overtaken by the count at the shift start (counted in the measure above).', source: 'local definition', target: null },
];
export const NO_TARGET = 'No target set. A site sets its own if it wants one (example setting, not a standard).';

export function fillRate(st, { since, until, now = null, seen = null }) {
  const v = rosterKpis(st, { since, until, now, seen });
  return { value: v.fillRate, numerator: v.filled, denominator: v.needed, recorded: v.recorded, notRecorded: v.notRecorded };
}
export function unfilledHours(st, { since, until, seen = null }) {
  let missing = 0; let needed = 0;
  for (const s of st.shifts.values()) {
    if (s.state !== 'recorded' || !inPeriod(s, since, until, seen)) continue;
    const hours = (Date.parse(s.endAt) - Date.parse(s.startAt)) / HOUR;
    for (const r of staffingOf(s)) { missing += r.notCovered * hours; needed += r.needed * hours; }
  }
  return { value: one(missing), numerator: one(missing), denominator: one(needed), share: pct(missing, needed) };
}
const countedGaps = (st, since, until, seen) => [...st.gaps.values()].filter((g) => !g.closedAt && inPeriod(st.shifts.get(g.shiftId), since, until, seen));
export function coveredBeforeStart(st, { since, until, seen = null }) {
  const all = countedGaps(st, since, until, seen);
  const n = all.filter((g) => g.coveredAt && before(g.coveredAt, st.shifts.get(g.shiftId).startAt)).length;
  return { value: pct(n, all.length), numerator: n, denominator: all.length };
}
export function timeToCover(st, { since, until, seen = null }) {
  const lo = Date.parse(since); const hi = Date.parse(until);
  const hours = [...st.gaps.values()].filter((g) => g.coveredAt && Date.parse(g.coveredAt) >= lo && Date.parse(g.coveredAt) < hi && (!seen || seen(st.shifts.get(g.shiftId))))
    .map((g) => (Date.parse(g.coveredAt) - Date.parse(g.raisedAt)) / HOUR);
  const m = median(hours);
  return { value: m == null ? null : one(m), numerator: hours.length, denominator: null };
}
// The 90th percentile of the same hours (nearest rank), with n: shown beside the median.
export function timeToCover90(st, { since, until, seen = null }) {
  const lo = Date.parse(since); const hi = Date.parse(until);
  const hours = [...st.gaps.values()].filter((g) => g.coveredAt && Date.parse(g.coveredAt) >= lo && Date.parse(g.coveredAt) < hi && (!seen || seen(st.shifts.get(g.shiftId))))
    .map((g) => (Date.parse(g.coveredAt) - Date.parse(g.raisedAt)) / HOUR).sort((a, b) => a - b);
  return { value: hours.length ? one(hours[Math.ceil(0.9 * hours.length) - 1]) : null, n: hours.length };
}
// The same, for each unit that has shifts in the period, in the order first planned.
export function byUnit(st, { since, until, now = null, seen = null }) {
  const places = [...new Set([...st.shifts.values()].filter((s) => inPeriod(s, since, until, seen)).map((s) => s.placeId))];
  return places.map((placeId) => {
    const mine = (s) => s.placeId === placeId && (!seen || seen(s));
    const f = fillRate(st, { since, until, now, seen: mine });
    const c = coveredBeforeStart(st, { since, until, seen: mine });
    return { placeId, fillRate: f.value, needed: f.denominator, filled: f.numerator, recorded: f.recorded, notRecorded: f.notRecorded,
      unfilledHours: unfilledHours(st, { since, until, seen: mine }).value, gapsRaised: c.denominator, coveredBeforeStart: c.numerator };
  });
}

// ---- the guide: two fixed rules; each suggests, a person decides ----
export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'staffing.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}
const BASIS = Object.fromEntries(GUIDE_RULES.map((r) => [r.id, r.basis]));
export function ruleGapsSoon(st, { now, offsetMinutes = 0, placeName = (x) => x, seen = null }) {
  const t = Date.parse(now); const today = localDate(now, offsetMinutes);
  const out = [];
  const soon = [...st.shifts.values()].filter((s) => s.state === 'planned' && Date.parse(s.startAt) >= t && Date.parse(s.startAt) < t + SOON_HOURS * HOUR && (!seen || seen(s)))
    .sort((a, b) => (a.startAt < b.startAt ? -1 : a.startAt > b.startAt ? 1 : 0));
  for (const s of soon) {
    const by = new Map();
    for (const g of gapsOf(st, s.id)) if (gapLeft(g)) by.set(g.grade, (by.get(g.grade) || 0) + gapLeft(g));
    const open = [...by.values()].reduce((n, x) => n + x, 0);
    if (!open) continue;
    const list = [...by].map(([grade, n]) => gradeCount(grade, n)).join(', ');
    out.push({ rule: 'gaps-soon', id: s.id, shiftId: s.id, placeId: s.placeId, open,
      text: `${open} gap${open === 1 ? '' : 's'} open on ${placeName(s.placeId)}, ${dayWord(s.date, today)} ${shiftWord(s)} shift: ${list}.`,
      why: `The shift starts in ${Math.max(0, Math.round((Date.parse(s.startAt) - t) / HOUR))} hours. Ask the staff pool, extra hours or agency now? A person decides.`, basis: BASIS['gaps-soon'] });
  }
  return out;
}
export function ruleNotCounted(st, { now, offsetMinutes = 0, placeName = (x) => x, seen = null }) {
  const t = Date.parse(now); const today = localDate(now, offsetMinutes);
  return [...st.shifts.values()]
    .filter((s) => s.state === 'planned' && Date.parse(s.startAt) + NOT_COUNTED_MINUTES * MIN <= t && t < Date.parse(s.endAt) && (!seen || seen(s)))
    .map((s) => ({ rule: 'not-counted', id: s.id, shiftId: s.id, placeId: s.placeId,
      text: `${placeName(s.placeId)}, ${dayWord(s.date, today)} ${shiftWord(s)} shift has not been counted: count who is there?`,
      why: `Started ${Math.round((t - Date.parse(s.startAt)) / MIN)} minutes ago. Until it is counted its gaps cannot be seen.`, basis: BASIS['not-counted'] }));
}

// ---- screens: which a role has, and where an agent's proposal is decided (modules/screens.js) ----
export const SCREEN_TITLES = { today: 'Gaps today and tomorrow', week: 'Roster for the week', summary: 'Fill rate by unit' };
const NURSE_IN_CHARGE = ['ward-nurse', 'ae-nic'];
const MANAGERS = ['staffing-coordinator', 'unit-manager'];
export function screensFor(role) {
  if (NURSE_IN_CHARGE.includes(role)) return ['today', 'week'];
  if (role === 'staffing-coordinator') return ['today', 'week', 'summary'];
  if (MANAGERS.includes(role) || ['ops-manager', 'coo'].includes(role)) return ['summary', 'week', 'today'];
  return ['week'];
}
// A gap proposal (raise, cover, close) is decided on the gaps screen; the guide switch on the summary.
export function shownOn(p) {
  if (/^ospeli_staffing_gap_/.test(p.command || '')) return ['today'];
  if (/^ospeli_rosters_/.test(p.command || '')) return ['week'];
  return ['summary'];
}

// ---- counting who is there (the count sheet, ospeli/ospeli#282 D5) ----
// A count keeps where cover came from: the sheet starts each staff role's "of these, from cover" with
// the gaps covered for it (a closed gap and a cover taken back left out), and the person can change
// it. Own staff is the rest. `role` is a role of a shift from ospeli_staffing_gaps.
export function coverFromGaps(role) {
  const out = Object.fromEntries(GAP_COVER_KEYS.map((k) => [k, 0]));
  for (const g of role?.gaps || []) {
    if (g.state === 'closed') continue;
    for (const c of g.covers || []) if (Object.hasOwn(out, c.cover)) out[c.cover] += c.count || 1;
  }
  return out;
}
// The count of one role on the sheet: the total picked, and each way of cover (picked, or else from
// the gaps). own is what is left; null while the total is not picked or more came from cover than counted.
export function countOfRole(role, pick = {}) {
  if (!Number.isInteger(pick.total) || pick.total < 0) return null;
  const from = coverFromGaps(role);
  const cover = Object.fromEntries(GAP_COVER_KEYS.map((k) => [k, Number.isInteger(pick[k]) && pick[k] >= 0 ? pick[k] : from[k]]));
  const own = pick.total - Object.values(cover).reduce((n, v) => n + v, 0);
  return own < 0 ? null : { staffRole: role.grade, own, ...cover };
}
// The input for ospeli_rosters_record from the sheet's picks ({ grade: { total, staffPool, … } }),
// or null until every role has a total that its covers fit in.
export function countInput(roles, picks = {}) {
  const out = roles.map((r) => countOfRole(r, picks[r.grade]));
  return out.every(Boolean) ? out : null;
}
