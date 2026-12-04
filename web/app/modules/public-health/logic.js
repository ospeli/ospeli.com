// Public health operations (area E3): pure functions. Derive immunisation sessions, their reports
// and cold chain readings from the event log, compute each measure and run each guide rule.
// No screen code, no storage, no clock: `now` is passed in.
//
// Operations only: a session report is counts (vials opened, doses given) per vaccine for the whole
// session, never a person, a dose for a person, an eligibility or a clinical decision. A reading is a
// device and a temperature. Every event records the role, never a person.

import { deriveSlots, localDate, localInstant } from '../../core/slots.js';

const MIN = 60e3;
const HOUR = 3600e3;

export const SESSION_TYPE = 'immunisation';
export const GUIDE_SUBJECT = 'publichealth-guide';
// Where the programme holds its sessions: a pick list (never an address).
export const SERVICES = {
  fixed: 'Fixed session at the clinic',
  'point-north': 'Outreach point North',
  'point-hill': 'Outreach point Hill',
  'point-river': 'Outreach point River',
};
// The fridges and cold boxes whose temperature is read. Example devices of the example site.
export const DEVICES = [
  { id: 'fridge-1', name: 'Vaccine fridge 1', kind: 'fridge', where: 'Primary care' },
  { id: 'fridge-2', name: 'Vaccine fridge 2', kind: 'fridge', where: 'Primary care' },
  { id: 'coldbox-1', name: 'Cold box 1', kind: 'cold-box', where: 'Outreach team' },
  { id: 'coldbox-2', name: 'Cold box 2', kind: 'cold-box', where: 'Outreach team' },
];
export const DEVICE_IDS = DEVICES.map((d) => d.id);
// The usual storage range for most vaccines, from WHO guidance; a site sets its own per device later.
export const SAFE_MIN = 2;
export const SAFE_MAX = 8;
export const MIN_CELSIUS = -40;
export const MAX_CELSIUS = 60;
// The vaccines the programme counts (the shared stock item, category "vaccines"). Example items.
export const VACCINES = [
  { id: 'vac-bcg', name: 'BCG vaccine', unit: 'vial', category: 'vaccines', coldChain: true, dosesPerVial: 20, tracer: true },
  { id: 'vac-opv', name: 'Oral polio vaccine', unit: 'vial', category: 'vaccines', coldChain: true, dosesPerVial: 20, tracer: true },
  { id: 'vac-penta', name: 'Pentavalent vaccine', unit: 'vial', category: 'vaccines', coldChain: true, dosesPerVial: 1, tracer: true },
  { id: 'vac-mr', name: 'Measles-rubella vaccine', unit: 'vial', category: 'vaccines', coldChain: true, dosesPerVial: 10, tracer: true },
  { id: 'vac-td', name: 'Tetanus-diphtheria vaccine', unit: 'vial', category: 'vaccines', coldChain: true, dosesPerVial: 10, tracer: false },
];
export const VACCINE_IDS = VACCINES.map((v) => v.id);
export const vaccineById = (id) => VACCINES.find((v) => v.id === id) || null;
export const NOT_HELD_REASONS = ['Staff not available', 'Vehicle not available', 'Vaccine not available', 'Weather or access', 'Community not told in time', 'Other'];
export const UNDO_REASONS = ['Recorded by mistake'];
// A slip can be undone this long after it was recorded. Example setting, not a standard.
export const UNDO_MINUTES = 30;
// A fridge with no reading for this long is flagged by the guide. Example setting, not a standard
// (many programmes read each fridge twice a day).
export const READING_GAP_HOURS = 12;
// A session with no report this long after its planned end is flagged. Example setting.
export const REPORT_LATE_HOURS = 24;
// One look-back for every list that asks for a missing report and for the measures: the waiting list
// on Today, the guide's "nothing recorded" rule and the programme review's default period (ospeli/ospeli#270,
// Critic point 3). A session older than this is in no list and no measure. Example setting.
export const LOOK_BACK_DAYS = 28;
export const MAX_DOSES = 2000;
export const MAX_VIALS = 500;

export const EVENT_TYPES = ['publichealth.session-reported', 'publichealth.report-undone', 'publichealth.temperature-recorded', 'publichealth.reading-undone', 'publichealth.guide-set'];
export const READ_TYPES = ['session.planned', 'session.held', 'session.cancelled', 'session.reduced', 'session.released', ...EVENT_TYPES];

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'publichealth.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

export const inRange = (c) => c >= SAFE_MIN && c <= SAFE_MAX;
export const dosesInVials = (lines) => lines.reduce((n, l) => n + l.vialsOpened * (vaccineById(l.itemId)?.dosesPerVial || 0), 0);
export const dosesGiven = (lines) => lines.reduce((n, l) => n + l.dosesGiven, 0);

// Replay the log. Returns { sessions: Map(id -> session + report), devices: Map(id -> { readings }) }.
// A report or undo that does not fit (a second report, an undo with nothing to undo) is ignored.
export function derivePublicHealth(events, { pack, offsetMinutes = 0 } = {}) {
  const slots = deriveSlots(events, { packs: [pack], offsetMinutes });
  const sessions = new Map();
  for (const s of slots.sessions.values()) {
    if (s.sessionType !== SESSION_TYPE) continue;
    sessions.set(s.id, { ...s, report: null, history: [] });
  }
  const devices = new Map(DEVICES.map((d) => [d.id, { ...d, readings: [] }]));
  for (const e of events) {
    const d = e.data || {};
    if (e.type === 'publichealth.session-reported') {
      const s = sessions.get(e.subject);
      if (!s || s.report) continue;
      const lines = d.outcome === 'held' && Array.isArray(d.lines) ? d.lines.filter((l) => vaccineById(l?.itemId) && Number.isInteger(l.vialsOpened) && Number.isInteger(l.dosesGiven)).map((l) => ({ itemId: l.itemId, vialsOpened: l.vialsOpened, dosesGiven: l.dosesGiven })) : [];
      if (d.outcome !== 'held' && d.outcome !== 'not-held') continue;
      s.report = { outcome: d.outcome, reason: d.outcome === 'not-held' ? d.reason ?? null : null, lines, at: e.at, byRole: e.actorRole };
      s.history.push({ ...s.report, undone: null });
    } else if (e.type === 'publichealth.report-undone') {
      const s = sessions.get(e.subject);
      if (!s?.report) continue;
      s.history[s.history.length - 1].undone = { at: e.at, byRole: e.actorRole, reason: d.reason ?? null };
      s.report = null;
    } else if (e.type === 'publichealth.temperature-recorded') {
      const dev = devices.get(e.subject);
      if (!dev || typeof d.celsius !== 'number' || !Number.isFinite(d.celsius)) continue;
      dev.readings.push({ celsius: d.celsius, at: e.at, byRole: e.actorRole });
    } else if (e.type === 'publichealth.reading-undone') {
      const dev = devices.get(e.subject);
      if (!dev?.readings.length) continue;
      const i = dev.readings.findIndex((r) => r.at === d.readingAt);
      if (i === dev.readings.length - 1) dev.readings.pop();
    }
  }
  for (const dev of devices.values()) dev.readings.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { sessions, devices, offsetMinutes };
}

// What became of a session: held (a report, or the shared "held"), not held (a report, or the
// shared "cancelled"), or nothing recorded yet.
export function outcomeOf(s) {
  if (s.report) return s.report.outcome;
  if (s.state === 'held') return 'held';
  if (s.state === 'cancelled') return 'not-held';
  return null;
}
const inPeriod = (s, since, until) => s.startMs >= Date.parse(since) && s.startMs < Date.parse(until);

// ---- measures ----
// 1. Sessions held as planned: held / planned, for sessions whose planned start is in the period.
// A session with nothing recorded that has not ended by `until` (still running) is left out and
// counted beside, as area E2's measure of the same name does (one shared definition).
export function sessionsHeld(v, { since, until }) {
  const hi = Date.parse(until);
  const list = [...v.sessions.values()].filter((s) => inPeriod(s, since, until)).filter((s) => outcomeOf(s) || s.endMs <= hi);
  const held = list.filter((s) => outcomeOf(s) === 'held').length;
  const notHeld = list.filter((s) => outcomeOf(s) === 'not-held').length;
  const byReason = {};
  for (const s of list) if (outcomeOf(s) === 'not-held') { const r = s.report?.reason || s.reason || 'No reason recorded'; byReason[r] = (byReason[r] || 0) + 1; }
  return { value: list.length ? held / list.length : null, numerator: held, denominator: list.length, notHeld, noReport: list.length - held - notHeld, byReason };
}
// The sessions measure 1 leaves out: started in the period, not ended by `until`, nothing recorded.
export function sessionsRunning(v, { since, until }) {
  const hi = Date.parse(until);
  return [...v.sessions.values()].filter((s) => inPeriod(s, since, until) && !outcomeOf(s) && s.endMs > hi).length;
}

// 2. Open vial wastage: (doses in the vials opened - doses given) / doses in the vials opened,
// over the sessions held in the period with a report. A session held with no report is left out.
export function openVialWastage(v, { since, until, itemId = null }) {
  let opened = 0; let given = 0; let sessions = 0; let noCounts = 0;
  for (const s of v.sessions.values()) {
    if (!inPeriod(s, since, until) || outcomeOf(s) !== 'held') continue;
    if (!s.report) { noCounts++; continue; }
    const lines = s.report.lines.filter((l) => !itemId || l.itemId === itemId);
    sessions++;
    opened += dosesInVials(lines); given += dosesGiven(lines);
  }
  return { value: opened ? (opened - given) / opened : null, numerator: opened - given, denominator: opened, sessions, noCounts };
}

// The excursions of one device: from the first reading outside the range to the next reading back
// inside it. One still out of range (no reading back in range yet) is open: endAt null.
export function excursionsOf(dev) {
  const out = []; let cur = null;
  for (const r of dev.readings) {
    if (!inRange(r.celsius)) {
      if (!cur) cur = { deviceId: dev.id, startAt: r.at, endAt: null, worst: r.celsius, kind: r.celsius > SAFE_MAX ? 'warm' : 'cold' };
      else if (Math.abs(r.celsius - 5) > Math.abs(cur.worst - 5)) cur.worst = r.celsius;
    } else if (cur) { cur.endAt = r.at; out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}

// 3. Cold chain excursion time: hours from the first reading out of range to the next reading back
// in range, for excursions that ended in the period; total and longest. Open ones are shown beside.
export function excursionTime(v, { since, until }) {
  let total = 0; let longest = 0; let n = 0; let open = 0;
  const byDevice = {};
  for (const dev of v.devices.values()) {
    for (const x of excursionsOf(dev)) {
      if (!x.endAt) { if (Date.parse(x.startAt) < Date.parse(until)) open++; continue; }
      const end = Date.parse(x.endAt);
      if (end < Date.parse(since) || end >= Date.parse(until)) continue;
      const hours = (end - Date.parse(x.startAt)) / HOUR;
      total += hours; n++; longest = Math.max(longest, hours);
      byDevice[dev.id] = (byDevice[dev.id] || 0) + hours;
    }
  }
  return { value: n ? total : null, n, longest: n ? longest : null, open, byDevice };
}

// ---- guide rules: fixed and checkable; they suggest, a person decides ----
export const GUIDE_RULES = [
  { id: 'out-of-range', name: 'A fridge or cold box reads outside 2 to 8 °C',
    when: 'The latest reading of a fridge or cold box is below 2 °C or above 8 °C.',
    suggests: 'Check the device and its door, keep the vaccine cold, read it again, and ask the immunisation programme manager before vaccine that was out of range is used.',
    basis: 'The +2 °C to +8 °C storage range for most vaccines in World Health Organization guidance (Effective Vaccine Management). Ospeli does not decide whether vaccine is fit to use.' },
  { id: 'no-reading', name: 'A fridge has no recent reading',
    when: `A vaccine fridge has had no reading for ${READING_GAP_HOURS} hours.`,
    suggests: 'Read the fridge and record it.',
    basis: `Example setting, not a standard: ${READING_GAP_HOURS} hours (many programmes read each fridge twice a day).` },
  { id: 'no-report', name: 'A session has nothing recorded',
    when: `A session ended more than ${REPORT_LATE_HOURS} hours ago, in the last ${LOOK_BACK_DAYS} days, with nothing recorded (held or not held).`,
    suggests: 'The outreach worker records whether it was held, with the vials opened and the doses given.',
    basis: `Example settings, not standards: ${REPORT_LATE_HOURS} hours, and the last ${LOOK_BACK_DAYS} days (the same look-back as the list on Today and the measures). Sessions held can only be counted when they are recorded.` },
];

const hhmm = (iso, off) => new Date(Date.parse(iso) + off * MIN).toISOString().slice(11, 16);
export function guideSuggestions(v, { now }) {
  const out = [];
  const nowMs = Date.parse(now);
  for (const dev of v.devices.values()) {
    const last = dev.readings.at(-1);
    if (last && !inRange(last.celsius) && Date.parse(last.at) <= nowMs) {
      out.push({ rule: 'out-of-range', deviceId: dev.id, text: `${dev.name} read ${last.celsius} °C at ${hhmm(last.at, v.offsetMinutes)} (${localDate(last.at, v.offsetMinutes)}): outside 2 to 8 °C. ${GUIDE_RULES[0].suggests}`, why: GUIDE_RULES[0].basis });
    }
    if (dev.kind === 'fridge' && (!last || nowMs - Date.parse(last.at) > READING_GAP_HOURS * HOUR)) {
      out.push({ rule: 'no-reading', deviceId: dev.id, text: `${dev.name}: no reading for ${last ? Math.floor((nowMs - Date.parse(last.at)) / HOUR) : 'more than ' + READING_GAP_HOURS} hours. ${GUIDE_RULES[1].suggests}`, why: GUIDE_RULES[1].basis });
    }
  }
  for (const s of v.sessions.values()) {
    if (outcomeOf(s) || s.endMs + REPORT_LATE_HOURS * HOUR > nowMs || s.startMs < nowMs - LOOK_BACK_DAYS * 24 * HOUR) continue;
    out.push({ rule: 'no-report', sessionId: s.id, text: `${SERVICES[s.service] || 'Session'} on ${s.date} at ${s.start}: nothing recorded. ${GUIDE_RULES[2].suggests}`, why: GUIDE_RULES[2].basis });
  }
  return out;
}

export { localDate, localInstant };
