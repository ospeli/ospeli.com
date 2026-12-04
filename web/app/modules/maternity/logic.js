// Maternity and children's flow (area A7): pure functions for the flow board, the measures and
// the guide. No screen code, no storage and no clock: the caller passes `now`.
//
// The unit's flow is read from the shared patient code with a stage timeline (core/codes.js):
// one code per stay on the unit ("Patient P5012", never a name), opened on arrival in the
// assessment area, moved through the places of the unit, and closed when the patient leaves.
// Birthing rooms and neonatal care spaces are counts a person declares (maternity.capacity-declared);
// postnatal ward beds are the bed board's own, read only (core/beds.js).
//
// Operations only: stages, places, times and counts. No clinical observation, no obstetric
// decision, no partograph, no dose, no risk score, no priority. Measures the unit's flow,
// never a midwife or nurse: every event records a role, never a person.

const MIN = 60e3;
const HOUR = 3600e3;

export const CODE_KIND = 'maternity-stay';
export const SERVICE = 'maternity-care';
export const GUIDE_SUBJECT = 'maternity-guide';
export const CAPACITY_EVENT = 'maternity.capacity-declared';
export const GUIDE_EVENT = 'maternity.guide-set';
export const WENT_HOME = 'Went home';
export const OPENED_IN_ERROR = 'Opened in error';

// The places a stay passes through, in board order. A stage id names where the patient is.
// "assessment.back" is the same place as "assessment": the first stage may only come first
// (core/codes.js), so going back to the assessment area (a correction, or a real move back) is
// its own id and is shown in the same column.
export const COLUMNS = [
  { id: 'assessment', word: 'Waiting in assessment area', short: 'Assessment', stages: ['assessment', 'assessment.back'] },
  { id: 'birthing-room', word: 'In a birthing room', short: 'Birthing room', stages: ['birthing-room'] },
  { id: 'postnatal', word: 'In a postnatal bed', short: 'Postnatal', stages: ['postnatal'] },
  { id: 'ready-home', word: 'Ready to go home', short: 'Ready to go home', stages: ['ready-home'] },
];
export const STAGE_COLUMN = Object.fromEntries(COLUMNS.flatMap((c) => c.stages.map((s) => [s, c.id])));
export const columnOf = (stage) => STAGE_COLUMN[stage] ?? null;

const A = ['assessment', 'assessment.back'];
export const STAGES = [
  { id: 'assessment', word: 'Waiting in assessment area', after: [] },
  { id: 'assessment.back', word: 'Back in assessment area', after: ['birthing-room', 'postnatal', 'ready-home'] },
  { id: 'birthing-room', word: 'In a birthing room', after: [...A, 'postnatal'] },
  { id: 'postnatal', word: 'In a postnatal bed', after: [...A, 'birthing-room', 'ready-home'] },
  { id: 'ready-home', word: 'Ready to go home', after: [...A, 'birthing-room', 'postnatal'] },
];
// The stage that puts a patient back in a column (an undo marks this).
export const BACK_TO = { assessment: 'assessment.back', 'birthing-room': 'birthing-room', postnatal: 'postnatal', 'ready-home': 'ready-home' };

// Example settings, not standards. A site sets its own.
export const UNDO_MINUTES = 10;            // a move back to the place before within this time is read as a correction
export const ASSESSMENT_LONG_MINUTES = 60;  // guide rule 1: a wait in the assessment area this long
export const ASSESSMENT_LONG_COUNT = 3;     // guide rule 1: this many waiting that long
export const SPACES_FREE_AT_MOST = 1;         // guide rule 2: free care spaces at or below this
export const READY_LONG_HOURS = 4;          // guide rule 3: ready to go home this long
export const COUNTS_OLD_HOURS = 12;         // the counts are shown as old after this long

const BASIS = 'Example setting, not a standard: a site sets its own level. Fixed rule, not AI; it suggests and a person decides.';
export const GUIDE_RULES = [
  { id: 'assessment-queue', name: 'Several waiting long in the assessment area',
    when: `${ASSESSMENT_LONG_COUNT} or more patients have waited in the assessment area for ${ASSESSMENT_LONG_MINUTES} minutes or more.`,
    suggests: 'Look at what holds the assessment area: a free birthing room or postnatal bed, or a pair of hands. Ospeli does not judge who should be seen first.',
    basis: `${BASIS} ${ASSESSMENT_LONG_COUNT} patients and ${ASSESSMENT_LONG_MINUTES} minutes are examples.` },
  { id: 'spaces-short', name: 'Neonatal care spaces nearly full',
    when: `The neonatal unit's free care spaces (open and staffed, less in use, as last declared) are ${SPACES_FREE_AT_MOST} or fewer.`,
    suggests: 'Tell the patient flow coordinator early, citing these counts. Whether a baby is accepted or moved is the clinical team\'s decision.',
    basis: `${BASIS} ${SPACES_FREE_AT_MOST} free care space is an example.` },
  { id: 'ready-home-wait', name: 'Ready to go home, still here',
    when: `A patient has been ready to go home for ${READY_LONG_HOURS} hours or more.`,
    suggests: 'Check what holds the going home: paperwork, medicines to take home, or transport. A reminder only; Ospeli sends nothing.',
    basis: `${BASIS} ${READY_LONG_HOURS} hours is an example.` },
];

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === GUIDE_EVENT && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// The wards that are a maternity unit: a ward marked unitType "maternity", or (an example hospital
// made before that attribute) a ward whose specialty is maternity.
export const isMaternityUnit = (w) => w?.type === 'ward' && (w.unitType === 'maternity' || (w.unitType == null && /maternity/i.test(String(w.specialty || ''))));

// ---- counts declared by a person ----
export const COUNT_KEYS = ['roomsOpen', 'spacesOpen', 'spacesInUse'];
const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= 99;
// The counts for one unit in force at `atMs` (default: the latest), or null when none declared.
//   { roomsOpen, spacesOpen, spacesInUse, at, byRole }
export function countsAt(events, unitId, atMs = Infinity) {
  let cur = null;
  for (const e of events) {
    if (e.type !== CAPACITY_EVENT || e.subject !== unitId || Date.parse(e.at) > atMs) continue;
    const d = e.data || {};
    if (!COUNT_KEYS.every((k) => isCount(d[k]))) continue;
    cur = { roomsOpen: d.roomsOpen, spacesOpen: d.spacesOpen, spacesInUse: d.spacesInUse, at: e.at, byRole: e.actorRole };
  }
  return cur;
}

// ---- a stay's moves, with corrections taken out ----
// [{ column, at }] in order, one entry per place: a move to another place that was followed,
// within UNDO_MINUTES, by a move back to the place before is read as a correction (both marks
// left out, the time stays with the place before), and two marks in the same column are one.
export function placesOf(code) {
  const raw = code.stages.map((s) => ({ column: columnOf(s.stage), at: s.at, ms: Date.parse(s.at) })).filter((x) => x.column);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i]; const next = raw[i + 1]; const prev = out.at(-1);
    if (prev && next && x.column !== prev.column && next.column === prev.column && next.ms - x.ms <= UNDO_MINUTES * MIN) { i++; continue; }
    if (prev && prev.column === x.column) continue;
    out.push(x);
  }
  return out.map(({ column, at }) => ({ column, at }));
}
// How many corrections a stay holds (moves taken back within UNDO_MINUTES).
export function correctionsOf(code) {
  const raw = code.stages.map((s) => ({ column: columnOf(s.stage), ms: Date.parse(s.at) })).filter((x) => x.column);
  let n = 0;
  for (let i = 1; i + 1 < raw.length; i++) if (raw[i].column !== raw[i - 1].column && raw[i + 1].column === raw[i - 1].column && raw[i + 1].ms - raw[i].ms <= UNDO_MINUTES * MIN) { n++; i++; }
  return n;
}
// Minutes in each place, in order: [{ column, from, to, minutes }]. The last runs to the closing,
// or to `now` while the stay is open.
export function placeTimes(code, now) {
  const p = placesOf(code);
  return p.map((x, i) => {
    const to = p[i + 1]?.at ?? code.closedAt ?? now ?? null;
    return { column: x.column, from: x.at, to, minutes: to ? Math.max(0, (Date.parse(to) - Date.parse(x.at)) / MIN) : null };
  });
}

// Stays of this kind on one unit (codes of this kind sit on the unit's ward id).
const stays = (d, unitId) => [...d.codes.values()].filter((c) => c.kind === CODE_KIND && (!unitId || c.placeId === unitId));
const real = (c) => c.closeReason !== OPENED_IN_ERROR;

// The board now: each column with the stays in it, longest there first.
//   [{ id, word, short, stays: [{ code, stage, since, minutes, corrections }] }]
export function boardOf(d, { unitId = null, now } = {}) {
  const nowMs = Date.parse(now);
  const cols = COLUMNS.map((c) => ({ id: c.id, word: c.word, short: c.short, stays: [] }));
  const byId = Object.fromEntries(cols.map((c) => [c.id, c]));
  for (const c of stays(d, unitId)) {
    if (c.state !== 'open') continue;
    const p = placesOf(c);
    const here = p.at(-1);
    if (!here) continue;
    byId[here.column].stays.push({ code: c.code, stage: c.stage, since: here.at, minutes: Math.max(0, Math.round((nowMs - Date.parse(here.at)) / MIN)), corrections: correctionsOf(c) });
  }
  for (const c of cols) c.stays.sort((a, b) => b.minutes - a.minutes || (a.code < b.code ? -1 : 1));
  return cols;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const inPeriod = ({ since = null, until }) => {
  if (!until) throw new Error('until is required');
  const lo = since == null ? -Infinity : Date.parse(since); const hi = Date.parse(until);
  return (iso) => iso != null && Date.parse(iso) >= lo && Date.parse(iso) < hi;
};

// KPI 1. Wait in the assessment area: minutes from arrival (the stay opened in the assessment
// area) to leaving it (moved to another place, or the stay closed), median, for stays that left
// the assessment area in the period. Stays opened in error are left out; corrections are taken
// out first. Shown with the number still waiting there now. Local definition.
//   { value, n, waiting }
export function assessmentWait(d, { since, until, unitId = null } = {}) {
  const ok = inPeriod({ since, until });
  const xs = []; let waiting = 0;
  for (const c of stays(d, unitId)) {
    if (!real(c)) continue;
    const t = placeTimes(c, null);
    const first = t[0];
    if (!first || first.column !== 'assessment') continue;
    const leftAt = t[1]?.from ?? c.closedAt;
    if (!leftAt) { if (c.state === 'open') waiting++; continue; }
    if (ok(leftAt)) xs.push((Date.parse(leftAt) - Date.parse(first.from)) / MIN);
  }
  return { value: median(xs), n: xs.length, waiting };
}

// KPI 2. Ready to go home to leaving: minutes from the last "Ready to go home" to the stay closed
// as "Went home", median, for stays that went home in the period. Stays that went home without
// being marked ready are counted apart (notMarked). Local definition.
//   { value, n, notMarked, waiting }
export function readyToLeft(d, { since, until, unitId = null } = {}) {
  const ok = inPeriod({ since, until });
  const xs = []; let notMarked = 0; let waiting = 0;
  for (const c of stays(d, unitId)) {
    const p = placesOf(c);
    const last = p.at(-1);
    if (c.state === 'open') { if (last?.column === 'ready-home') waiting++; continue; }
    if (c.closeReason !== WENT_HOME || !ok(c.closedAt)) continue;
    if (last?.column !== 'ready-home') { notMarked++; continue; }
    xs.push((Date.parse(c.closedAt) - Date.parse(last.at)) / MIN);
  }
  return { value: median(xs), n: xs.length, notMarked, waiting };
}

// KPI 3. Neonatal care space occupancy, average over the period: care-space-hours in use divided by care-space-hours
// open and staffed, from the counts declared by a person (each count holds until the next one).
// The part of the period before the first count is left out (uncounted hours shown). Can pass
// 100% when more care spaces are in use than open. Local definition.
//   { value, numerator (care-space-hours in use), denominator (care-space-hours open), uncountedHours }
export function careSpaceOccupancy(events, { since, until, unitId }) {
  const lo = Date.parse(since); const hi = Date.parse(until);
  const decl = events.filter((e) => e.type === CAPACITY_EVENT && e.subject === unitId && COUNT_KEYS.every((k) => isCount(e.data?.[k])))
    .map((e) => ({ ms: Date.parse(e.at), open: e.data.spacesOpen, used: e.data.spacesInUse })).sort((a, b) => a.ms - b.ms);
  let used = 0; let open = 0; let uncounted = 0;
  let cur = null; let t = lo;
  for (const x of decl) {
    if (x.ms <= lo) { cur = x; continue; }
    if (x.ms >= hi) break;
    const hrs = (x.ms - t) / HOUR;
    if (cur) { used += cur.used * hrs; open += cur.open * hrs; } else uncounted += hrs;
    cur = x; t = x.ms;
  }
  const hrs = (hi - t) / HOUR;
  if (cur) { used += cur.used * hrs; open += cur.open * hrs; } else uncounted += hrs;
  const r = (x) => Math.round(x * 1000) / 1000;
  return { value: open > 0 ? used / open : null, numerator: r(used), denominator: r(open), uncountedHours: r(uncounted) };
}

// Arrivals and leavings in the period (counts for the board's footer and the manager view).
export function flowCounts(d, { since, until, unitId = null } = {}) {
  const ok = inPeriod({ since, until });
  let arrived = 0; let left = 0; let wentHome = 0; let moved = 0; let corrections = 0;
  for (const c of stays(d, unitId)) {
    if (!real(c)) continue;
    if (ok(c.openedAt)) arrived++;
    if (c.state === 'closed' && ok(c.closedAt)) { left++; if (c.closeReason === WENT_HOME) wentHome++; else moved++; }
    corrections += correctionsOf(c);
  }
  return { arrived, left, wentHome, otherwise: moved, corrections };
}

// ---- the guide: fixed rules, each with its basis ----
// [{ rule, id, text, why, basis, tell }]. Nothing here acts; a person decides.
export function guideSuggestions({ board, counts, nowMs }) {
  const out = [];
  const a = board.find((c) => c.id === 'assessment')?.stays.filter((s) => s.minutes >= ASSESSMENT_LONG_MINUTES) || [];
  if (a.length >= ASSESSMENT_LONG_COUNT) {
    out.push({ rule: 'assessment-queue', id: 'assessment-queue', tell: 'midwife-in-charge',
      text: `${a.length} patients have waited ${ASSESSMENT_LONG_MINUTES} minutes or more in the assessment area. ${GUIDE_RULES[0].suggests}`,
      why: `Longest wait ${Math.max(...a.map((s) => s.minutes))} minutes, from the board.`, basis: GUIDE_RULES[0].basis });
  }
  if (counts) {
    const free = counts.spacesOpen - counts.spacesInUse;
    const ageH = (nowMs - Date.parse(counts.at)) / HOUR;
    if (free <= SPACES_FREE_AT_MOST) {
      out.push({ rule: 'spaces-short', id: 'spaces-short', tell: 'bed-manager',
        text: `${free <= 0 ? 'No neonatal care space is free' : `${free} neonatal care space free`}: ${counts.spacesInUse} in use of ${counts.spacesOpen} open. ${GUIDE_RULES[1].suggests}`,
        why: `Counts declared ${Math.round(ageH)} hours ago.`, basis: GUIDE_RULES[1].basis });
    }
  }
  const r = board.find((c) => c.id === 'ready-home')?.stays.filter((s) => s.minutes >= READY_LONG_HOURS * 60) || [];
  for (const s of r) {
    out.push({ rule: 'ready-home-wait', id: `ready-home-wait-${s.code}`, tell: 'midwife-in-charge', code: s.code,
      text: `${s.code.replace(/^pc-0*/, 'Patient P')} has been ready to go home for ${Math.floor(s.minutes / 60)} hours. ${GUIDE_RULES[2].suggests}`,
      why: `Marked ready to go home ${Math.floor(s.minutes / 60)} h ${String(s.minutes % 60).padStart(2, '0')} min ago, from the board.`, basis: GUIDE_RULES[2].basis });
  }
  return out;
}
