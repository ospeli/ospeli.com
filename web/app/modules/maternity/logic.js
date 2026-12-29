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
// Closures to admissions (slice 2): started with a reason and the role that decided, ended when
// the unit reopens; a slip is taken back (a new event naming the step's seq; nothing is erased).
export const CLOSURE_STARTED = 'maternity.closure-started';
export const CLOSURE_ENDED = 'maternity.closure-ended';
export const CLOSURE_TAKEN_BACK = 'maternity.closure-taken-back';
export const CLOSURE_TYPES = [CLOSURE_STARTED, CLOSURE_ENDED, CLOSURE_TAKEN_BACK];
// Why the unit closed: operational reasons only, never a patient's condition.
export const CLOSURE_REASONS = {
  'no-birthing-room': 'No birthing room free',
  'no-postnatal-bed': 'No postnatal bed free',
  'neonatal-full': 'Neonatal care spaces full',
  staffing: 'Not enough staff on shift',
  'infection-control': 'Infection control measures',
  'building-equipment': 'Building or equipment problem',
  other: 'Another reason',
};
// The roles that may decide a closure (who decided is recorded as a role, never a person).
export const CLOSURE_DECIDERS = ['midwife-in-charge', 'bed-manager', 'ops-manager', 'coo'];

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
  // seen: where a patient is now, recorded by a person who was there (people only; security read, 29 Dec).
  { id: 'birthing-room', word: 'In a birthing room', after: [...A, 'postnatal'], seen: true },
  { id: 'postnatal', word: 'In a postnatal bed', after: [...A, 'birthing-room', 'ready-home'], seen: true },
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
export const REPEAT_CLOSURES = 3;           // guide rule 4: closures for the same reason ...
export const REPEAT_DAYS = 7;               // ... within this many days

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
  { id: 'closure-repeat', name: 'Closed again and again for the same reason',
    when: `The unit closed to admissions ${REPEAT_CLOSURES} or more times in ${REPEAT_DAYS} days for the same reason (slips taken back are left out).`,
    suggests: 'Review that cause with the operations manager, using the closures log. A suggestion only; a person decides.',
    basis: `${BASIS} ${REPEAT_CLOSURES} closures in ${REPEAT_DAYS} days are examples.` },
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

// ---- closures to admissions ----
// Read one unit's closures from its events, in order.
//   closures: [{ seq, from, to (null while closed), reason, decidedBy, byRole, endedBy, endSeq, takenBack }]
//   current: the closure in force now, or null. last: the latest step not taken back
//   ({ seq, what: 'start' | 'end', at }), which is the only one an undo may take back.
// A start while closed, an end while open, a reason off the list, or a take-back that does not
// name the latest step are ignored (the commands refuse them; an import cannot add them).
export function closuresOf(events, unitId) {
  const list = []; const steps = [];
  const open = () => list.findLast((c) => !c.takenBack && c.to == null) || null;
  for (const e of events) {
    if (e.subject !== unitId) continue;
    if (e.type === CLOSURE_STARTED) {
      const d = e.data || {};
      if (open() || !CLOSURE_REASONS[d.reason] || !CLOSURE_DECIDERS.includes(d.decidedBy)) continue;
      const c = { seq: e.seq ?? null, from: e.at, to: null, reason: d.reason, decidedBy: d.decidedBy, byRole: e.actorRole, endedBy: null, endSeq: null, takenBack: false };
      list.push(c); steps.push({ seq: e.seq ?? null, what: 'start', at: e.at, c, back: false });
    } else if (e.type === CLOSURE_ENDED) {
      const c = open();
      if (!c) continue;
      c.to = e.at; c.endedBy = e.actorRole; c.endSeq = e.seq ?? null;
      steps.push({ seq: e.seq ?? null, what: 'end', at: e.at, c, back: false });
    } else if (e.type === CLOSURE_TAKEN_BACK) {
      const st = steps.findLast((x) => !x.back);
      if (!st || st.seq == null || st.seq !== e.data?.seq) continue;
      st.back = true;
      if (st.what === 'start') st.c.takenBack = true;
      else { st.c.to = null; st.c.endedBy = null; st.c.endSeq = null; }
    }
  }
  const last = steps.findLast((x) => !x.back);
  return { closures: list, current: open(), last: last ? { seq: last.seq, what: last.what, at: last.at } : null };
}

// KPI 4. Unit closure hours: hours closed to admissions divided by hours in the period, for one
// unit. A closure still in force runs to the end of the period; slips taken back are left out
// (counted beside it). Local definition.
//   { value, numerator (hours closed), denominator (hours in period), n (closures in the period), takenBack,
//     closedNow (closed at the period's end) }
export function closureHours(events, { since, until, unitId }) {
  const lo = Date.parse(since); const hi = Date.parse(until);
  const { closures } = closuresOf(events, unitId);
  let hours = 0; let n = 0; let takenBack = 0; let closedNow = false;
  for (const c of closures) {
    const a = Math.max(lo, Date.parse(c.from)); const b = Math.min(hi, c.to ? Date.parse(c.to) : hi);
    if (c.takenBack) { if (Date.parse(c.from) >= lo && Date.parse(c.from) < hi) takenBack++; continue; }
    if (b <= a) continue;
    hours += (b - a) / HOUR; n++;
    if (!c.to || Date.parse(c.to) > hi) closedNow = true;
  }
  const r = (x) => Math.round(x * 1000) / 1000;
  const period = (hi - lo) / HOUR;
  return { value: period > 0 ? hours / period : null, numerator: r(hours), denominator: r(period), n, takenBack, closedNow };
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
export function guideSuggestions({ board, counts, nowMs, closures = [] }) {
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
  const by = new Map();
  for (const c of closures) {
    if (c.takenBack || Date.parse(c.from) < nowMs - REPEAT_DAYS * 24 * HOUR || Date.parse(c.from) > nowMs) continue;
    by.set(c.reason, (by.get(c.reason) || 0) + 1);
  }
  for (const [reason, n] of by) {
    if (n < REPEAT_CLOSURES) continue;
    out.push({ rule: 'closure-repeat', id: `closure-repeat-${reason}`, tell: 'ops-manager',
      text: `Closed to admissions ${n} times in ${REPEAT_DAYS} days for the same reason: ${CLOSURE_REASONS[reason].toLowerCase()}. ${GUIDE_RULES[3].suggests}`,
      why: `${n} closures in the closures log since ${new Date(nowMs - REPEAT_DAYS * 24 * HOUR).toISOString().slice(0, 10)}.`, basis: GUIDE_RULES[3].basis });
  }
  return out;
}

// ---- transfers out from the neonatal care spaces (slice 3, the children's side) ----
// A baby left the neonatal care spaces for another unit: where to (a generic pick) and why (a pick),
// recorded by a person who was there. A slip is taken back (a new event naming the step's seq;
// nothing is erased). No name, no age, no clinical detail: picks only.
export const TRANSFER_OUT = 'maternity.transfer-out';
export const TRANSFER_TAKEN_BACK = 'maternity.transfer-taken-back';
export const TRANSFER_TYPES = [TRANSFER_OUT, TRANSFER_TAKEN_BACK];
export const TRANSFER_REASONS = {
  'no-care-space': 'No neonatal care space free',
  staffing: 'Not enough staff to open a care space',
  'care-not-here': 'Care not offered here (the clinical team\'s decision)',
  'nearer-home': 'Going back nearer home',
  other: 'Another reason',
};
export const TRANSFER_PLACES = {
  network: 'Another hospital in the network',
  specialist: 'A specialist centre',
  'other-unit': 'Another unit on this site',
};
// The reasons counted as "for capacity": no care space free. Staffing is shown apart.
export const CAPACITY_REASONS = ['no-care-space'];
export const AGAIN_MINUTES = 2; // the same picks again within this time is asked about (a double tap, or twins)

// One unit's transfers out, in order: [{ seq, at, reason, to, byRole, takenBack, takenBackAt }].
// A pick off the list, or a take-back that names no transfer of this unit, is ignored.
export function transfersOutOf(events, unitId) {
  const list = []; const bySeq = new Map();
  for (const e of events) {
    if (e.subject !== unitId) continue;
    if (e.type === TRANSFER_OUT) {
      const d = e.data || {};
      if (!TRANSFER_REASONS[d.reason] || !TRANSFER_PLACES[d.to]) continue;
      const x = { seq: e.seq ?? null, at: e.at, reason: d.reason, to: d.to, byRole: e.actorRole, takenBack: false, takenBackAt: null };
      list.push(x); if (x.seq != null) bySeq.set(x.seq, x);
    } else if (e.type === TRANSFER_TAKEN_BACK) {
      const x = bySeq.get(e.data?.seq);
      if (x && !x.takenBack) { x.takenBack = true; x.takenBackAt = e.at; }
    }
  }
  return list;
}

// KPI 5. Transfers out for capacity: transfers out for want of a care space divided by all
// transfers out in the period, for one unit. Slips taken back are left out (counted beside it).
// Local definition. { value (null with none), numerator, denominator, takenBack, byReason }
export function transfersForCapacity(events, { since, until, unitId }) {
  const lo = Date.parse(since); const hi = Date.parse(until);
  const byReason = Object.fromEntries(Object.keys(TRANSFER_REASONS).map((k) => [k, 0]));
  let n = 0; let cap = 0; let takenBack = 0;
  for (const x of transfersOutOf(events, unitId)) {
    const t = Date.parse(x.at);
    if (t < lo || t >= hi) continue;
    if (x.takenBack) { takenBack++; continue; }
    n++; byReason[x.reason]++;
    if (CAPACITY_REASONS.includes(x.reason)) cap++;
  }
  return { value: n ? cap / n : null, numerator: cap, denominator: n, takenBack, byReason };
}
