// "Beds at 2 p.m.": will the wards run out of beds this afternoon? (founder, 2 Jan 2027.)
// One sum, worked out from the event log and nothing else; no AI:
//   empty beds with a nurse + leaving in time - waiting for a ward bed - usual new patients by 2 p.m.
// Zero or below is the warning. It is a count, not a proven forecast, and the screen says so.
// It errs towards a warning: a bed counts only if it has a nurse and should be clean by 2 p.m., a
// patient past their planned time is not counted, and the usual figure is rounded up.
// It never says who goes home or when: it only adds up the leaving times ward teams gave
// (ospeli/ospeli#502), and discharges before noon are never a target (decision of 9 Nov 2026, docs repo).
// Pure functions over (beds, wards, events), so the screen, the log of past days and an auditor all
// read the same record.
import { deriveBoard, isMaternityWard } from './beds.js';

export const TARGET_HOUR = 14; // 2 p.m., the site's clock
export const CHECK_HOURS = [10, 11, 12, 13]; // the log keeps the count at these hours
export const LOOK_BACK_DAYS = 28; // the usual new patients: the same hours on weekdays, or on weekend days
export const MIN_DAYS = { weekday: 5, weekend: 3 }; // fewer such days of records than this: not known yet
export const CLEAN_DAYS = 14;
export const MIN_CLEANS = 10;
export const LEAST_CLEAN_MINUTES = 30; // taps made together would say a bed is ready at once
export const CLEAN_MINUTES = 60; // until the log holds MIN_CLEANS: an example setting, not a standard
export const LOG_DAYS = 14;
export const OWNER_ROLE = 'bed-manager'; // one owner: the patient flow coordinator
export const AT_2PM = '2 p.m.';

// What the owner can tick as done about a warning. A fixed list, so no typed text (and no name) is kept,
// and none of them is about sending a patient home.
export const AHEAD_DONE = {
  'wards-checked': 'Checked the numbers with the wards',
  'nurse-asked': 'Asked for nurse cover',
  'cleaning-first': 'Asked for beds to be cleaned first',
  'beds-opened': 'Opened more beds',
  'ed-told': 'Told the emergency department',
  'manager-told': 'Told the operations manager',
  'nothing-possible': 'Nothing could be done',
};
// Why a patient was taken off the waiting list.
export const OFF_LIST_REASONS = {
  'not-needed': 'No longer needs a ward bed', 'went-home': 'Went home', 'moved-elsewhere': 'Went to another hospital', mistake: 'Added by mistake',
};

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ms = (x) => (typeof x === 'number' ? x : Date.parse(x));
const iso = (t) => new Date(t).toISOString();

// The instant of the site's midnight at the start of the day `at` falls on, and that day as "2026-12-25".
export const dayStart = (at, offsetMinutes = 0) => { const local = ms(at) + offsetMinutes * MIN; return local - (((local % DAY) + DAY) % DAY) - offsetMinutes * MIN; };
export const dayKey = (at, offsetMinutes = 0) => iso(ms(at) + offsetMinutes * MIN).slice(0, 10);
const isWeekend = (day, offsetMinutes) => [0, 6].includes(new Date(day + offsetMinutes * MIN).getUTCDay());

// When the site knew of an event: a tap made with no connection is known once it arrives, not at the tap.
// So a past day's count is what a person could have seen then.
const knownAt = (e) => (e.offline && e.recordedAt ? Math.max(ms(e.at), ms(e.recordedAt)) : ms(e.at));

// The first moment each patient needed a ward bed: asked for one, was held one, or arrived in one
// (a planned admission has no request). known: when the site knew it; offAt: when the site knew they had
// been added by mistake, so never needed one.
function firstNeeds(list) {
  const open = new Map(); const out = []; // encounter -> { at, known, offAt, wardId, bedId }
  for (const { e, known } of list) {
    const enc = e.type === 'bed.allocated' ? e.data?.encounter : e.subject;
    const had = open.get(enc);
    if (e.type === 'bed.request-cancelled') { if (had && e.data?.reason === 'mistake') had.offAt = known; continue; }
    if (!enc || (had && had.offAt === Infinity) || !['bed.requested', 'bed.allocated', 'patient.admitted'].includes(e.type)) continue;
    const need = { at: ms(e.at), known, offAt: Infinity, wardId: e.data?.wardId ?? null, bedId: e.type === 'bed.allocated' ? e.subject : e.data?.bedId ?? null };
    open.set(enc, need); out.push(need);
  }
  return out;
}
// Each finished clean: when the bed was ready, and the minutes since the patient left it.
function turnarounds(list, counts) {
  const left = new Map(); const out = [];
  for (const { e, known } of list) {
    if (!counts(e.subject)) continue;
    if (e.type === 'bed.vacated') left.set(e.subject, ms(e.at));
    else if (e.type === 'bed.cleaned' && left.has(e.subject)) {
      const minutes = (ms(e.at) - left.get(e.subject)) / MIN; left.delete(e.subject);
      if (minutes >= 0) out.push({ known, minutes });
    }
  }
  return out;
}
// A day has records when a ward worked on its beds that day. An admission alone does not show that (one
// typed in later, for a patient already here, would make an empty day look like a day with no new
// patients), and nor does maternity, or a nurse mark.
const WORKED = new Set(['bed.requested', 'bed.allocated', 'bed.vacated', 'bed.clean-started', 'bed.cleaned', 'patient.discharged', 'patient.expected-discharge']);

// What the log holds before any sum: read once, then asked about any moment.
export function aheadRecord(beds, wards, events, offsetMinutes = 0) {
  const list = events.filter((e) => /^(bed|patient|ae|beds)\./.test(e.type)).map((e) => ({ e, known: knownAt(e) }));
  const maternity = new Set(wards.filter(isMaternityWard).map((w) => w.id));
  const wardOf = new Map(beds.map((b) => [b.id, b.parentId]));
  const wardIds = new Set(wards.map((w) => w.id));
  const general = (bedId) => wardIds.has(wardOf.get(bedId)) && !maternity.has(wardOf.get(bedId));
  const worked = list.filter(({ e }) => WORKED.has(e.type) && (e.type === 'bed.requested' ? !maternity.has(e.data?.wardId) : general(e.data?.bedId ?? e.subject)));
  const days = new Map(); // a day with records -> when the site first knew of one
  for (const { e, known } of worked) { const d = dayStart(e.at, offsetMinutes); days.set(d, Math.min(known, days.get(d) ?? Infinity)); }
  return { beds: beds.filter((b) => wardIds.has(b.parentId)), wards, offsetMinutes, list, maternity, wardOf, days,
    needs: firstNeeds(list).filter((n) => !maternity.has(n.wardId ?? wardOf.get(n.bedId))),
    cleans: turnarounds(list, general), firstAt: worked.reduce((t, { e }) => Math.min(t, ms(e.at)), Infinity),
    touched: new Set(list.map(({ e }) => dayStart(e.at, offsetMinutes))) };
}

// How long a bed here usually takes to be ready after a patient leaves: the median of the last 14 days.
function cleanTime(rec, at) {
  const xs = rec.cleans.filter((c) => c.known <= at && c.known > at - CLEAN_DAYS * DAY).map((c) => c.minutes).sort((a, b) => a - b);
  if (xs.length < MIN_CLEANS) return { minutes: CLEAN_MINUTES, known: false };
  const mid = xs.length / 2;
  const median = xs.length % 2 ? xs[Math.floor(mid)] : (xs[mid - 1] + xs[mid]) / 2;
  return { minutes: Math.max(LEAST_CLEAN_MINUTES, Math.ceil(median / 5) * 5), known: true };
}

// Usual new patients between this time of day and 2 p.m.: the average of the same hours on earlier days
// of the same kind (weekdays, or weekend days) that have records, rounded up. count null: too few days.
function usualNew(rec, at) {
  const today = dayStart(at, rec.offsetMinutes);
  const from = at - today; const to = TARGET_HOUR * HOUR;
  const weekend = isWeekend(today, rec.offsetMinutes);
  const perDay = new Map();
  for (let k = 1; k <= LOOK_BACK_DAYS; k++) {
    const d = today - k * DAY;
    if (isWeekend(d, rec.offsetMinutes) === weekend && rec.firstAt <= d + from && rec.days.get(d) <= at) perDay.set(d, 0);
  }
  const need = MIN_DAYS[weekend ? 'weekend' : 'weekday'];
  const out = { days: perDay.size, need, weekend, average: null, count: null, most: null };
  if (perDay.size < need) return out;
  for (const n of rec.needs) {
    if (n.known > at || n.offAt <= at) continue; // only what the site knew by then
    const d = dayStart(n.at, rec.offsetMinutes);
    if (perDay.has(d) && n.at - d >= from && n.at - d < to) perDay.set(d, perDay.get(d) + 1);
  }
  const all = [...perDay.values()];
  const average = all.reduce((a, b) => a + b, 0) / all.length;
  return { ...out, average, count: Math.ceil(average), most: Math.max(...all) };
}

// One ward's numbers. Counted: empty (toClean of them still to be cleaned), leaving, waiting.
// heldNoNurse of waiting have a bed held that has no nurse.
// Not counted, each said on screen: noNurse, dirtyLate, pastTime, noTime, leavingLate, leavingAfter.
const blank = () => ({ empty: 0, toClean: 0, leaving: 0, waiting: 0, heldNoNurse: 0, noNurse: 0, dirtyLate: 0, pastTime: 0, noTime: 0, leavingLate: 0, leavingAfter: 0 });

// live: this moment, so everything stored is known, even a tap stamped ahead of a clock that moved back.
function tally(rec, at, clean, live = false) {
  const day = dayStart(at, rec.offsetMinutes); const target = day + TARGET_HOUR * HOUR;
  const board = deriveBoard(rec.beds, (live ? rec.list : rec.list.filter((x) => x.known <= at)).map((x) => x.e));
  const byWard = new Map(rec.wards.map((w) => [w.id, blank()]));
  const any = blank(); // waiting for any ward
  const row = (wardId) => byWard.get(wardId) || any;
  const inTime = at + clean * MIN <= target;
  let oldMarks = 0;
  for (const b of board.beds.values()) {
    const r = row(rec.wardOf.get(b.id));
    const empty = ['available', 'vacated', 'cleaning'].includes(b.state);
    const t = b.timeSet ? ms(b.expectedAt) : null;
    const going = b.state === 'expected-discharge';
    if (b.noNurse && (empty || (going && (t == null || t <= target)))) { r.noNurse += 1; if (!rec.maternity.has(rec.wardOf.get(b.id)) && ms(b.noNurseSince) < day) oldMarks += 1; }
    else if (b.state === 'available') r.empty += 1;
    else if (empty) { if (inTime) { r.empty += 1; r.toClean += 1; } else r.dirtyLate += 1; }
    else if (going) {
      if (t == null) r.noTime += 1;
      else if (t < at) r.pastTime += 1;
      else if (t + clean * MIN <= target) r.leaving += 1;
      else if (t <= target) r.leavingLate += 1;
      else if (t < day + DAY) r.leavingAfter += 1;
    }
  }
  // Waiting: no bed held, or one held with nobody to look after them there. By the ward they need, not the
  // ward of the held bed; a planned patient held a bed has no request, so the bed's own ward.
  const asked = new Map(board.waiting.map((w) => [w.encounter, w]));
  for (const w of board.waiting) if (!w.allocatedBed) row(w.wardId).waiting += 1;
  for (const b of board.beds.values()) if (b.state === 'allocated' && b.noNurse) {
    const w = asked.get(b.encounter); const r = row(w ? w.wardId : rec.wardOf.get(b.id));
    r.waiting += 1; r.heldNoNurse += 1;
  }
  return { byWard, any, board, day, target, oldMarks };
}
const add = (rows) => rows.reduce((t, r) => { for (const k of Object.keys(t)) t[k] += r[k]; return t; }, blank());

// The count at one moment, for every ward but maternity (its beds cannot take other patients).
// state: 'past'       from 2 p.m. to midnight: nothing left to count to;
//        'short'      zero or below (also when it is already so before any new patient);
//        'not-known'  too few days of records to say how many new patients are usual;
//        'if-staffed' above zero, but nobody has checked today that the empty beds have a nurse;
//        'spare'      above zero. Never "safe": it holds only if everyone leaves on time.
export function aheadAt(rec, now, { live = false } = {}) {
  const at = ms(now);
  const clean = cleanTime(rec, at);
  const { byWard, any, day, target, oldMarks } = tally(rec, at, clean.minutes, live);
  const general = rec.wards.filter((w) => !rec.maternity.has(w.id));
  const t = add([...general.map((w) => byWard.get(w.id)), any]);
  const usual = usualNew(rec, at);
  const past = at >= target;
  const before = t.empty + t.leaving - t.waiting;
  const count = past || usual.count == null ? null : before - usual.count; // from 2 p.m. there is nothing left to count to
  const checked = rec.list.filter(({ e, known }) => e.type === 'beds.nurse-cover-checked' && ms(e.at) >= day && (live || known <= at)).pop();
  const warn = !past && (count ?? before) <= 0;
  const state = past ? 'past' : warn ? 'short' : count == null ? 'not-known' : checked ? 'spare' : 'if-staffed';
  return { asOf: iso(at), day: dayKey(at, rec.offsetMinutes), targetAt: iso(target), state, warn, count, before, ...t, usual, clean, oldMarks,
    anyWardWaiting: any.waiting, nurseCoverCheckedAt: checked?.e.at ?? null,
    wards: rec.wards.map((w) => ({ id: w.id, name: w.name, inTotal: !rec.maternity.has(w.id), ...byWard.get(w.id) })),
    wardsShort: general.filter((w) => { const r = byWard.get(w.id); return r.waiting > r.empty + r.leaving; }).map((w) => w.id) };
}

// What 2 p.m. turned out to be: clean empty beds with a nurse, less the patients still waiting then.
function outcomeOf(rec, day) {
  const { byWard, any } = tally(rec, day + TARGET_HOUR * HOUR, CLEAN_MINUTES);
  const t = add([...rec.wards.filter((w) => !rec.maternity.has(w.id)).map((w) => byWard.get(w.id)), any]);
  return { count: t.empty - t.waiting, empty: t.empty, waiting: t.waiting, none: t.empty - t.waiting <= 0 };
}

// The log, newest day first: the count at 10, 11, 12 and 1 p.m., the first of them that was zero or
// below, what the owner ticked, and what 2 p.m. turned out to be. Worked out again from the events each
// time, from what was known at each hour, so every phone shows the same. Today is always in it; an earlier
// day with nothing entered on the bed board is left out.
export function aheadLog(rec, now, days = LOG_DAYS) {
  const at = ms(now); const today = dayStart(at, rec.offsetMinutes);
  const out = [];
  for (let k = 0; k < days; k++) {
    const d = today - k * DAY; const key = dayKey(d, rec.offsetMinutes);
    if ((k > 0 && !rec.touched.has(d)) || rec.firstAt > d + CHECK_HOURS[0] * HOUR) continue;
    const checks = CHECK_HOURS.filter((h) => d + h * HOUR <= at).map((hour) => {
      const a = aheadAt(rec, d + hour * HOUR);
      return { hour, count: a.count ?? a.before, state: a.state, warn: a.warn };
    });
    const acted = rec.list.filter(({ e, known }) => e.type === 'beds.ahead-acted' && e.data?.day === key && known <= at)
      .map(({ e }) => ({ at: e.at, done: (e.data.done || []).filter((x) => Object.hasOwn(AHEAD_DONE, x)), count: e.data.count ?? null }));
    if (!checks.length && !acted.length) continue;
    out.push({ day: key, checks, warning: checks.find((c) => c.warn) ?? null, acted, outcome: d + TARGET_HOUR * HOUR <= at ? outcomeOf(rec, d) : null });
  }
  return out;
}
// How the count did over the finished days of a log: counts of days, never a score for a person.
export function aheadScore(log) {
  const done = log.filter((d) => d.outcome && d.checks.length);
  return { days: done.length, warned: done.filter((d) => d.warning).length, warnedRight: done.filter((d) => d.warning && d.outcome.none).length,
    missed: done.filter((d) => !d.warning && d.outcome.none).length };
}

// "3 beds short", "No beds to spare", "4 beds to spare": one wording everywhere.
export const spareWords = (n) => (n < 0 ? `${-n} ${n === -1 ? 'bed' : 'beds'} short` : n === 0 ? 'No beds to spare' : `${n} ${n === 1 ? 'bed' : 'beds'} to spare`);

// The same words on the screen, in the log and in a command's answer. Above zero is never said plainly
// while nurse cover is unchecked, and never at all while the usual new patients are unknown.
export function aheadWords({ state, count, before }) {
  if (state === 'past') return 'It is past 2 p.m.';
  if (state === 'not-known') return 'Not known yet';
  return `${state === 'if-staffed' ? 'Up to ' : ''}${spareWords(count ?? before)}`;
}
