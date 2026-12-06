// The shared roster or shift object: staffing levels by role for a team at a place, shift by
// shift. A ward's nursing team, the emergency department, the operating rooms and a clinic each
// add their teams as configuration (SHIFT_TEAMS in a module's commands.js) and write no roster
// code of their own. Staffing and rosters (C1) is built on it first.
//
// Measure flows, never people. A shift is counts, not people: for each staff role, how many were
// needed and how many were there, and how the gap was covered (own staff, extra hours, staff pool,
// agency, moved from another area), all as numbers. No field takes a name, a staff number, a
// phone, a person's hours or any free text, and no list or measure can be read for one person.
// Every event records the role that acted (the app role), never a named person.
//
// Derived only from the event log, like the bed board, tasks, stock, slots and codes: nothing
// about a pattern or a shift is stored except events, so a list, a measure and an auditor read
// one record.
//
// Times. A pattern has a start and an end as the site's own wall clock ("07:00", "19:30"). An end
// at or before the start runs into the next day (a night shift). When shifts are planned, each
// gets its moments (startAt, endAt, UTC) worked out with the site's utcOffsetMinutes, passed in
// by the caller and kept in the event, so this file has no clock and reads no other core file.

const MIN = 60e3;
const DAY = 864e5;

export const PATTERN_ID_PATTERN = '^spat-[0-9]{5,}$';
export const SHIFT_ID_PATTERN = '^shift-[0-9]{5,}$';
export const DATE_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
export const HHMM_PATTERN = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
export const STAFF_ROLE_PATTERN = '^[a-z][a-z0-9-]{1,30}$';

// Planning is bounded: one call plans at most this many days of one pattern.
export const MAX_PLAN_DAYS = 42;
// The most staff roles one shift has, and the most of one role on one shift. Plain bounds that
// stop a typing slip, not a standard.
export const MAX_ROLES = 12;
export const MAX_COUNT = 99;
// A count of who is there is taken at the handover: from this many minutes before the start.
export const RECORD_EARLY_MINUTES = 60;
// A late change is for the shift as it runs: up to this many hours after its end, to catch up.
export const LATE_CHANGE_HOURS_AFTER_END = 12;

// How a place on a shift was filled. Own: the team's own rostered staff. The rest is how a gap
// was covered. "Not covered" is not typed: it is what is still missing (needed minus filled).
export const COVER_TYPES = {
  own: 'Own staff',
  extraHours: 'Extra hours',
  staffPool: 'Staff pool',
  agency: 'Agency',
  moved: 'Moved from another area',
};
export const COVER_KEYS = Object.keys(COVER_TYPES);
export const NOT_COVERED = 'Not covered';

// Why the count changed after it was recorded. A pick, never text. No reason says anything about
// a person's health or conduct: "Left the shift early" is all that is kept, whatever the cause.
export const LATE_REASONS = {
  down: ['Did not arrive', 'Left the shift early', 'Moved to another area', 'Counted in error', 'Other'],
  up: ['Extra cover arranged', 'Moved in from another area', 'Arrived late', 'Counted in error', 'Other'],
};
export const ALL_LATE_REASONS = [...new Set([...LATE_REASONS.down, ...LATE_REASONS.up])];

export const SHIFT_STATES = { planned: { name: 'Planned' }, recorded: { name: 'Recorded' } };
export const ROSTER_EVENT_TYPES = ['roster.pattern-set', 'roster.planned', 'roster.recorded', 'roster.late-change', 'roster.record-taken-back'];

const TEAM_ID = /^[a-z][a-z0-9-]{1,30}$/;
const STAFF_ROLE = new RegExp(STAFF_ROLE_PATTERN);
const HHMM = new RegExp(HHMM_PATTERN);
const DATE = new RegExp(DATE_PATTERN);
const PATTERN_ID = new RegExp(PATTERN_ID_PATTERN);
const SHIFT_ID = new RegExp(SHIFT_ID_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const plainId = (v) => (typeof v === 'string' && PLAIN_ID.test(v) ? v : null);
const shortWord = (w) => typeof w === 'string' && w.trim() && w.length <= 40;
const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_COUNT;
export const ROSTER_PLACE_TYPES = ['site', 'building', 'department', 'ward'];
const TEAM_KEYS = ['id', 'word', 'placeTypes', 'staffRoles', 'shifts', 'planRoles', 'recordRoles'];
const SHIFT_KEYS = ['id', 'word', 'start', 'end'];
// A key on a pack's team that would hold a person is named in the refusal so the author sees why.
const PERSON_KEY = /name|staff|person|people|phone|mobile|email|employee|payroll|badge|nurse|doctor|who/i;

// Put the modules' teams together. A team is refused (throws at load, so a test catches it) when
// it is malformed, reuses an id, carries a key it does not know (a list of people cannot ride in
// on a pack), or names a role or a kind of place that does not exist (roleIds null: the roles are
// not checked, for a caller that only replays the log).
// packs: [{ id, SHIFT_TEAMS? }]. A team:
//   { id, word,                         'ward-nursing', 'Ward nursing team'
//     placeTypes: ['ward'],             where its shifts are (site, building, department, ward)
//     staffRoles: { id: word },         the staff roles it rosters, by count: 'registered-nurse'
//     shifts: [{ id, word, start, end }],   default shift times: day 07:00-19:30, night 19:00-07:30
//     planRoles, recordRoles }          the app roles that plan, and that record who is there
export function rosterCatalogue(packs = [], roleIds = []) {
  const teams = new Map();
  for (const p of packs) {
    for (const t of p.SHIFT_TEAMS || []) {
      const bad = (why) => { throw new Error(`module ${p.id}: shift team ${t?.id}: ${why}`); };
      if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !TEAM_ID.test(t.id)) bad('id must be lower-case letters, digits and hyphens');
      for (const k of Object.keys(t)) {
        if (!TEAM_KEYS.includes(k)) bad(PERSON_KEY.test(k) ? `"${k}" is not allowed: a roster holds counts by role, never people` : `unknown key ${k}`);
      }
      if (teams.has(t.id)) bad('this id is already used');
      if (!shortWord(t.word)) bad('word is required (what people call it, for example "Ward nursing team")');
      if (!Array.isArray(t.placeTypes) || !t.placeTypes.length) bad('placeTypes is required');
      for (const x of t.placeTypes) if (!ROSTER_PLACE_TYPES.includes(x)) bad(`unknown place type ${x}`);
      const roles = Object.entries(t.staffRoles || {});
      if (!roles.length || roles.length > MAX_ROLES || !roles.every(([id, w]) => STAFF_ROLE.test(id) && shortWord(w))) bad(`staffRoles is a pick list { id: word } with 1 to ${MAX_ROLES} roles`);
      const shifts = new Map();
      for (const s of t.shifts || []) {
        if (!s || typeof s !== 'object') bad('a shift is { id, word, start, end }');
        for (const k of Object.keys(s)) if (!SHIFT_KEYS.includes(k)) bad(`shift ${s.id}: unknown key ${k}`);
        if (typeof s.id !== 'string' || !TEAM_ID.test(s.id)) bad(`shift id ${s.id} must be lower-case letters, digits and hyphens`);
        if (shifts.has(s.id)) bad(`shift ${s.id} is listed twice`);
        if (!shortWord(s.word)) bad(`shift ${s.id}: word is required`);
        if (!HHMM.test(s.start || '') || !HHMM.test(s.end || '')) bad(`shift ${s.id}: start and end are HH:MM`);
        if (s.start === s.end) bad(`shift ${s.id}: start and end are the same`);
        shifts.set(s.id, { id: s.id, word: s.word, start: s.start, end: s.end });
      }
      if (!shifts.size) bad('shifts lists at least one default shift time');
      for (const list of ['planRoles', 'recordRoles']) {
        if (!Array.isArray(t[list]) || !t[list].length) bad(`${list} is required`);
        for (const r of t[list]) if (roleIds && !roleIds.includes(r)) bad(`unknown role ${r} in ${list}`);
      }
      teams.set(t.id, {
        id: t.id, word: t.word, module: p.id, placeTypes: [...t.placeTypes], staffRoles: Object.fromEntries(roles), shifts,
        planRoles: [...t.planRoles], recordRoles: [...t.recordRoles],
      });
    }
  }
  return { teams };
}

// ---- dates and times on the site's own calendar ----
export function validDate(date) {
  if (typeof date !== 'string' || !DATE.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00.000Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
}
// Monday = 1 … Sunday = 7.
export const weekdayOf = (date) => new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00.000Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY);
export const localDate = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * MIN).toISOString().slice(0, 10);
const localInstant = (date, hhmm, offsetMinutes = 0) => Date.parse(`${date}T${hhmm}:00.000Z`) - offsetMinutes * MIN;
// An end at or before the start is the next day's (a night shift across midnight).
export const isOvernight = (start, end) => end <= start;
export function shiftMoments(date, start, end, offsetMinutes = 0) {
  const s = localInstant(date, start, offsetMinutes);
  const e = localInstant(isOvernight(start, end) ? addDays(date, 1) : date, end, offsetMinutes);
  return { startAt: new Date(s).toISOString(), endAt: new Date(e).toISOString(), minutes: (e - s) / MIN };
}

// ---- reading the log ----
const sumCover = (c) => COVER_KEYS.reduce((n, k) => n + (c[k] || 0), 0);
const zeroCover = () => Object.fromEntries(COVER_KEYS.map((k) => [k, 0]));
// A list of { staffRole, needed } as the commands write it; anything else is dropped.
function neededList(v) {
  if (!Array.isArray(v) || !v.length || v.length > MAX_ROLES) return null;
  const out = []; const seen = new Set();
  for (const r of v) {
    if (!r || !STAFF_ROLE.test(r.staffRole || '') || seen.has(r.staffRole) || !isCount(r.needed)) return null;
    seen.add(r.staffRole);
    out.push({ staffRole: r.staffRole, needed: r.needed });
  }
  return out;
}
// A recorded count for one staff role: only the cover keys, each a count.
function coverOf(r) {
  if (!r || typeof r !== 'object') return null;
  const c = zeroCover();
  for (const k of COVER_KEYS) {
    if (r[k] == null) continue;
    if (!isCount(r[k])) return null;
    c[k] = r[k];
  }
  return c;
}

// Replay the event log. Returns { patterns, shifts, teams }; each a Map in the order first seen.
// An event that does not fit the record it names (a plan of a pattern never set, a second record
// of a shift, a change that takes a count below zero) is ignored, so a bad import cannot bend a
// list or a measure. Only the fields below are ever kept: anything else in an event's data (an
// imported file could carry a name or a staff number) is dropped here and never handed back.
//   pattern { id, team, placeId, start, end, weekdays: [1..7], roles: [{ staffRole, needed }], setAt, setByRole }
//   shift { id, patternId, team, placeId, date, start, end, startAt, endAt, overnight, roles: [{ staffRole, needed }],
//           plannedAt, plannedByRole, state, recordedAt, recordedByRole,
//           atStart: { staffRole: { own, extraHours, staffPool, agency, moved } }, now: { … the same, after late changes },
//           changes: [{ at, staffRole, cover, change, reason, byRole }], takenBack: [{ at, byRole }] }
// A record taken back (made on the wrong shift by mistake) puts the shift back to planned: its
// counts and late changes leave the shift and the measures, while both events stay in the log.
export function deriveRosters(events, { packs = [], catalogue = null } = {}) {
  const { teams } = catalogue || rosterCatalogue(packs, null);
  const patterns = new Map();
  const shifts = new Map();
  const byPatternDate = new Set();
  for (const e of events) {
    if (!ROSTER_EVENT_TYPES.includes(e.type)) continue;
    const d = e.data || {};
    switch (e.type) {
      case 'roster.pattern-set': {
        if (!PATTERN_ID.test(e.subject || '')) break;
        const team = typeof d.team === 'string' && TEAM_ID.test(d.team) ? d.team : null;
        const placeId = plainId(d.placeId);
        const roles = neededList(d.roles);
        if (!team || !placeId || !HHMM.test(d.start || '') || !HHMM.test(d.end || '') || d.start === d.end || !roles) break;
        const weekdays = Array.isArray(d.weekdays) && d.weekdays.length && d.weekdays.every((w) => Number.isInteger(w) && w >= 1 && w <= 7) ? [...new Set(d.weekdays)].sort() : [1, 2, 3, 4, 5, 6, 7];
        const was = patterns.get(e.subject);
        // A pattern keeps its team and place: a change of either is a new pattern.
        if (was && (was.team !== team || was.placeId !== placeId)) break;
        patterns.set(e.subject, { id: e.subject, team, placeId, start: d.start, end: d.end, weekdays, roles, setAt: e.at, setByRole: e.actorRole });
        break;
      }
      case 'roster.planned': {
        if (!SHIFT_ID.test(e.subject || '') || shifts.has(e.subject)) break;
        const p = patterns.get(d.patternId);
        if (!p || !validDate(d.date) || byPatternDate.has(`${p.id}|${d.date}`)) break;
        const roles = neededList(d.roles);
        if (!roles || !HHMM.test(d.start || '') || !HHMM.test(d.end || '')) break;
        const startAt = Date.parse(d.startAt); const endAt = Date.parse(d.endAt);
        if (Number.isNaN(startAt) || Number.isNaN(endAt) || endAt <= startAt || endAt - startAt > DAY) break;
        byPatternDate.add(`${p.id}|${d.date}`);
        shifts.set(e.subject, {
          id: e.subject, patternId: p.id, team: p.team, placeId: p.placeId, date: d.date, start: d.start, end: d.end,
          startAt: new Date(startAt).toISOString(), endAt: new Date(endAt).toISOString(), overnight: isOvernight(d.start, d.end), roles,
          plannedAt: e.at, plannedByRole: e.actorRole, state: 'planned', recordedAt: null, recordedByRole: null, atStart: null, now: null, changes: [], takenBack: [],
        });
        break;
      }
      case 'roster.recorded': {
        const s = shifts.get(e.subject);
        if (!s || s.state !== 'planned' || !Array.isArray(d.roles)) break;
        const counts = {};
        let ok = d.roles.length === s.roles.length;
        for (const r of ok ? d.roles : []) {
          const c = coverOf(r);
          if (!c || !s.roles.some((x) => x.staffRole === r.staffRole) || Object.hasOwn(counts, r.staffRole)) { ok = false; break; }
          counts[r.staffRole] = c;
        }
        if (!ok) break;
        Object.assign(s, { state: 'recorded', recordedAt: e.at, recordedByRole: e.actorRole, atStart: counts, now: JSON.parse(JSON.stringify(counts)) });
        break;
      }
      case 'roster.late-change': {
        const s = shifts.get(e.subject);
        // Own keys only: a staff role named like a built-in key (constructor, toString) is not on the shift.
        if (!s || s.state !== 'recorded' || typeof d.staffRole !== 'string' || !Object.hasOwn(s.now, d.staffRole) || !COVER_KEYS.includes(d.cover)) break;
        if (!Number.isInteger(d.change) || d.change === 0 || Math.abs(d.change) > MAX_COUNT || !ALL_LATE_REASONS.includes(d.reason)) break;
        const next = s.now[d.staffRole][d.cover] + d.change;
        if (next < 0 || next > MAX_COUNT) break;
        s.now[d.staffRole][d.cover] = next;
        s.changes.push({ at: e.at, staffRole: d.staffRole, cover: d.cover, change: d.change, reason: d.reason, byRole: e.actorRole });
        break;
      }
      case 'roster.record-taken-back': {
        const s = shifts.get(e.subject);
        if (!s || s.state !== 'recorded') break;
        Object.assign(s, { state: 'planned', recordedAt: null, recordedByRole: null, atStart: null, now: null, changes: [] });
        s.takenBack.push({ at: e.at, byRole: e.actorRole });
        break;
      }
      default: break;
    }
  }
  return { patterns, shifts, teams };
}

export function nextId(events, type, prefix) {
  let max = 0;
  const re = new RegExp(`^${prefix}-(\\d{5,})$`);
  for (const e of events) { const m = e.type === type ? re.exec(e.subject || '') : null; if (m) max = Math.max(max, Number(m[1])); }
  return (n = 1) => `${prefix}-${String(max + n).padStart(5, '0')}`;
}

// The pattern with the same team, place and times, if one is set already.
export const samePattern = (d, { team, placeId, start, end }) => [...d.patterns.values()].find((p) => p.team === team && p.placeId === placeId && p.start === start && p.end === end) || null;

// One shift's staffing, role by role, from a set of counts (atStart or now). null counts: not recorded.
//   [{ staffRole, needed, filled, notCovered, own, extraHours, staffPool, agency, moved }]
export function staffingOf(shift, which = 'now') {
  const counts = shift[which];
  return shift.roles.map((r) => {
    const c = counts && Object.hasOwn(counts, r.staffRole) ? counts[r.staffRole] : null;
    const filled = c ? sumCover(c) : null;
    return { staffRole: r.staffRole, needed: r.needed, filled, notCovered: c ? Math.max(0, r.needed - filled) : null, ...(c || Object.fromEntries(COVER_KEYS.map((k) => [k, null]))) };
  });
}
// Does a recorded shift have a role with fewer there than needed (after late changes)?
export const hasUnfilledRole = (shift) => shift.state === 'recorded' && staffingOf(shift).some((r) => r.filled < r.needed);

// ---- measures (pure; places and staff roles, never a person) ----
// Each one is recomputed from the event log in tests/unit/core-rosters.test.mjs.
export const ROSTER_KPIS = [
  { id: 'roster-fill-rate', name: 'Fill rate', unit: '%',
    definition: 'Places filled as a share of places needed, over recorded shifts that start in the period, after late changes. For each staff role on each shift, the places filled count up to the number needed (an extra person in one role does not hide a gap in another), divided by the sum of places needed. Shifts planned but never recorded are left out and counted apart.',
    source: 'Local definition (Ospeli shared roster object; counts of people by role, not hours).' },
  { id: 'roster-unfilled-shifts', name: 'Shifts with an unfilled role', unit: 'shifts',
    definition: 'Recorded shifts that start in the period where, after late changes, at least one staff role had fewer people than needed. Also given as a share of recorded shifts.',
    source: 'Local definition (Ospeli shared roster object).' },
  { id: 'roster-staff-pool-agency-share', name: 'Share covered by the staff pool or agency', unit: '%',
    definition: 'People counted as staff pool or agency as a share of all people counted on recorded shifts that start in the period, after late changes.',
    source: 'Local definition (Ospeli shared roster object).' },
  { id: 'roster-late-changes', name: 'Late changes per 100 shifts', unit: 'per 100 shifts',
    definition: 'Late changes (a count up or down after the shift was recorded, each one entry) on recorded shifts that start in the period, per 100 recorded shifts that start in the period.',
    source: 'Local definition (Ospeli shared roster object).' },
];

// The measures for shifts that start in [since, until). `seen` (optional) keeps only some shifts
// (an agent's wards). `now` (optional): planned shifts whose start has passed without a record
// are counted apart as notRecorded, so a gap in the data never looks like a good figure.
export function rosterKpis(d, { since = null, until, now = null, seen = null } = {}) {
  if (!until) throw new Error('until is required');
  const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until);
  const inPeriod = [...d.shifts.values()].filter((s) => { const t = Date.parse(s.startAt); return t >= lo && t < hi && (!seen || seen(s)); });
  const recorded = inPeriod.filter((s) => s.state === 'recorded');
  const notRecorded = now ? inPeriod.filter((s) => s.state === 'planned' && s.startAt <= now).length : null;
  let needed = 0; let filledToNeed = 0; let filledToNeedAtStart = 0; let people = 0; let poolAgency = 0; let unfilled = 0; let changes = 0;
  for (const s of recorded) {
    const nowRows = staffingOf(s, 'now'); const startRows = staffingOf(s, 'atStart');
    for (const r of nowRows) { needed += r.needed; filledToNeed += Math.min(r.filled, r.needed); people += r.filled; poolAgency += r.staffPool + r.agency; }
    for (const r of startRows) filledToNeedAtStart += Math.min(r.filled, r.needed);
    if (nowRows.some((r) => r.filled < r.needed)) unfilled++;
    changes += s.changes.length;
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    shifts: inPeriod.length, recorded: recorded.length, notRecorded,
    needed, filled: filledToNeed, fillRate: pct(filledToNeed, needed), fillRateAtStart: pct(filledToNeedAtStart, needed),
    unfilledShifts: unfilled, unfilledShare: pct(unfilled, recorded.length),
    people, staffPoolOrAgency: poolAgency, staffPoolAgencyShare: pct(poolAgency, people),
    lateChanges: changes, lateChangesPer100: recorded.length ? Math.round((changes / recorded.length) * 1000) / 10 : null,
  };
}
