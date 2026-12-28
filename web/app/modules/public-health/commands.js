// Public health operations (area E3): the module's pack (see core/modules.js). Plain data and pure
// functions; no screen code, so the same file runs in the browser, in tests and on a site's own server.
//
// Immunisation sessions (a fixed session at the clinic, outreach points) are sessions of the shared
// slot object (ospeli_slots_*), planned by the immunisation programme manager with a capacity (the
// people expected). Vaccines are items of the shared stock item (ospeli_stock_*, category "vaccines").
// This module writes no booking or stock command of its own. Its own commands: two reads (today; the
// programme review with the measures and the guide), the session report (held or not held; vials
// opened and doses given per vaccine, as counts for the session), a fridge or cold box reading, an
// undo for a slip, and the guide switch.
//
// Operations only: no person, no individual vaccination record, no dose for a person, no eligibility
// and no decision whether vaccine is fit to use. Counts sessions and devices, never a person.
// Nothing here calls a model. Every event records the role, never a person.

import { CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, MIN, HOUR, DAY, everyWardOrOutside } from '../../core/kit.js';
import { SESSION_ID_PATTERN, DATE_PATTERN, SESSION_STATES, validDate, localDate, localInstant, addDays, weekdayOf } from '../../core/slots.js';
import {
  SESSION_TYPE, GUIDE_SUBJECT, SERVICES, DEVICES, DEVICE_IDS, SAFE_MIN, SAFE_MAX, MIN_CELSIUS, MAX_CELSIUS, VACCINES, VACCINE_IDS, vaccineById, NOT_HELD_REASONS, UNDO_REASONS,
  UNDO_MINUTES, LOOK_BACK_DAYS, MAX_DOSES, MAX_VIALS, READ_TYPES, GUIDE_RULES, guideOn, inRange, dosesInVials, dosesGiven, derivePublicHealth, outcomeOf, excursionsOf,
  sessionsHeld, sessionsRunning, openVialWastage, excursionTime, guideSuggestions,
} from './logic.js';

export const id = 'public-health';
export const PREFIX = 'ospeli_publichealth_';
export const EVENT_PREFIX = 'publichealth.';
export { SERVICES, DEVICES };

const OUTREACH = 'outreach-worker';
const MANAGER = 'immunisation-manager';
const PLACE = 'dept-primary-care';

export const SESSION_TYPES = [{
  id: SESSION_TYPE, word: 'Immunisation session', timed: false, placeTypes: ['department'], services: SERVICES,
  runByRoles: [OUTREACH], planRoles: [MANAGER], bookRoles: [MANAGER], stepRoles: [OUTREACH],
}];
export const STOCK_CATEGORIES = { vaccines: { name: 'Vaccines', roles: {
  count: [OUTREACH, MANAGER], request: [], issue: [], receive: [MANAGER], transfer: [MANAGER], use: [], writeOff: [MANAGER],
  hold: [MANAGER], release: [MANAGER], levels: [MANAGER], itemAdd: [MANAGER] } } };
export const STOCK_ITEMS = VACCINES.map((v) => ({ ...v }));

const NO_TARGET = 'No target set: track the trend.';
export const KPIS = [
  { id: 'sessions-held', name: 'Sessions held as planned', unit: '%',
    definition: 'Immunisation sessions recorded as held, divided by sessions planned, for sessions whose planned start is in the period. A session the manager cancelled counts as planned and not held.',
    counts: 'Sessions recorded as held (by the outreach worker\'s report, or marked held on the shared session record).',
    outOf: 'Sessions planned to start in the period that have ended or have something recorded.',
    leavesOut: 'Sessions still running with nothing recorded (their number is shown beside it). Sessions that have ended with nothing recorded count as planned and not held; their number is shown beside it, and Today lists them to be recorded.',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'open-vial-wastage', name: 'Open vial wastage', unit: '%',
    definition: 'Doses in the vials opened at sessions minus doses given, divided by doses in the vials opened, for sessions held in the period. Doses in a vial come from the vaccine\'s doses per vial. Counts for the session, never for a person.',
    counts: 'Doses in opened vials that were not given.',
    outOf: 'Doses in the vials opened.',
    leavesOut: 'Sessions held with no counts recorded (their number is shown beside it); unopened vials lost to expiry, heat or freezing (these are stock write-offs).',
    source: 'local definition; the idea of wastage in opened vials follows World Health Organization guidance on monitoring vaccine wastage', target: null, targetText: NO_TARGET },
  { id: 'excursion-time', name: 'Cold chain excursion time', unit: 'hours',
    definition: `Hours from the first reading of a fridge or cold box outside ${SAFE_MIN} to ${SAFE_MAX} °C to the next reading back inside it, for excursions that ended in the period; total, with the longest. Readings are taken by hand, so the true time out of range may be longer or shorter.`,
    counts: 'Each excursion with a reading out of range and a later reading back in range.',
    outOf: 'None (a total).',
    leavesOut: 'Excursions still open (no reading back in range yet): their number is shown beside it.',
    source: `local definition; the ${SAFE_MIN} to ${SAFE_MAX} °C range is from World Health Organization guidance (Effective Vaccine Management)`, target: null, targetText: NO_TARGET },
];
const COMING_LATER = [
  { id: 'planner', name: 'Campaign planner: sessions by site and date with team, transport and stock needed against held' },
  { id: 'stock-move', name: 'Vials opened at a session taken from stock in the same step' },
  { id: 'stock-out-days', name: 'Measure: vaccine stock-out days by site' },
  { id: 'transfers', name: 'Guide rule: move near-expiry vaccine to a site with sessions booked' },
  { id: 'device-ranges', name: 'Each device\'s own range and alarm readings from a data logger' },
];
const NOT_FOR = 'Operations only: Ospeli counts sessions, vials, doses and temperatures for the whole session. It holds no person, no individual vaccination record and no dose for a person, and it does not decide who is vaccinated or whether vaccine is fit to use. Counts sessions and devices, never a person.';
const OFFLINE = 'No connection to the site: write the counts and readings on paper and enter them when back in signal.';

const pack = { id, SESSION_TYPES };
async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ? fresh.filter((e) => READ_TYPES.includes(e.type)) : core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const now = core.now();
  return { events, now, offsetMinutes, today: localDate(now, offsetMinutes), view: derivePublicHealth(events, { pack, offsetMinutes }) };
}
const hhmm = (st, iso) => (iso ? new Date(Date.parse(iso) + st.offsetMinutes * MIN).toISOString().slice(11, 16) : null);
const undoUntil = (iso) => new Date(Date.parse(iso) + UNDO_MINUTES * MIN).toISOString();
const NULLABLE = (t) => ({ type: [t, 'null'] });

function sessionOut(st, s) {
  const outcome = outcomeOf(s);
  const r = s.report;
  const nowMs = Date.parse(st.now);
  const mayUndo = r && nowMs <= Date.parse(undoUntil(r.at));
  return {
    sessionId: s.id, service: s.service, place: SERVICES[s.service] || 'Session', date: s.date, start: s.start, end: hhmm(st, new Date(s.endMs).toISOString()),
    expected: s.capacity, state: s.state, stateName: SESSION_STATES[s.state]?.name || s.state, outcome, cancelReason: s.state === 'cancelled' ? s.reason : null,
    report: r ? { outcome: r.outcome, reason: r.reason, clock: hhmm(st, r.at), byRole: r.byRole,
      lines: r.lines.map((l) => ({ ...l, vaccine: vaccineById(l.itemId)?.name || l.itemId, dosesInVials: dosesInVials([l]) })),
      dosesGiven: dosesGiven(r.lines), dosesInVials: dosesInVials(r.lines) } : null,
    mayReport: !r && s.state !== 'cancelled' && s.date <= st.today,
    undo: mayUndo ? { until: undoUntil(r.at), command: 'ospeli_publichealth_undo', input: { sessionId: s.id } } : null,
  };
}
function deviceOut(st, dev) {
  const last = dev.readings.at(-1) || null;
  const open = excursionsOf(dev).find((x) => !x.endAt) || null;
  const today = dev.readings.filter((r) => localDate(r.at, st.offsetMinutes) === st.today);
  const nowMs = Date.parse(st.now);
  return {
    deviceId: dev.id, name: dev.name, kind: dev.kind, where: dev.where,
    last: last ? { celsius: last.celsius, clock: hhmm(st, last.at), date: localDate(last.at, st.offsetMinutes), at: last.at, inRange: inRange(last.celsius), byRole: last.byRole } : null,
    readingsToday: today.map((r) => ({ celsius: r.celsius, clock: hhmm(st, r.at), inRange: inRange(r.celsius) })),
    openExcursion: open ? { since: open.startAt, clock: hhmm(st, open.startAt), date: localDate(open.startAt, st.offsetMinutes), worst: open.worst } : null,
    undo: last && nowMs <= Date.parse(undoUntil(last.at)) ? { until: undoUntil(last.at), command: 'ospeli_publichealth_undo', input: { deviceId: dev.id } } : null,
  };
}
const PICKS = () => ({
  vaccines: VACCINES.map((v) => ({ itemId: v.id, name: v.name, dosesPerVial: v.dosesPerVial })),
  notHeldReasons: [...NOT_HELD_REASONS], devices: DEVICES.map((d) => ({ ...d })), range: { min: SAFE_MIN, max: SAFE_MAX }, undoMinutes: UNDO_MINUTES,
});

const SESSION_OUT = { type: 'object', required: ['sessionId', 'place', 'date', 'start', 'outcome', 'mayReport'], properties: {
  sessionId: { type: 'string' }, service: NULLABLE('string'), place: { type: 'string' }, date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' },
  expected: NULLABLE('integer'), state: { type: 'string' }, stateName: { type: 'string' }, outcome: { type: ['string', 'null'], enum: ['held', 'not-held', null] }, cancelReason: NULLABLE('string'),
  report: { type: ['object', 'null'], description: 'What the outreach worker recorded: outcome, reason (not held), lines per vaccine (vials opened, doses given, doses in the vials), totals, clock and role.' },
  mayReport: { type: 'boolean', description: 'true: on or after its day, not cancelled, nothing recorded yet.' },
  undo: { type: ['object', 'null'], description: `For ${UNDO_MINUTES} minutes after a report: the command and input that undo it.` } } };
const DEVICE_OUT = { type: 'object', required: ['deviceId', 'name', 'last'], properties: {
  deviceId: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' }, where: { type: 'string' },
  last: { type: ['object', 'null'], description: 'The latest reading: celsius, clock, date, inRange, the role that read it.' },
  readingsToday: { type: 'array' }, openExcursion: { type: ['object', 'null'] }, undo: { type: ['object', 'null'] } } };
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was counted in the period.' },
  numerator: NULLABLE('number'), denominator: NULLABLE('number'), beside: { type: 'object' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };

// ---- reads ----
async function today(core, input) {
  const st = await state(core);
  const date = input.date ?? st.today;
  if (!validDate(date)) throw new CommandError('invalid-input', 'date is not a real date. Use YYYY-MM-DD, for example "2026-11-09".');
  const all = [...st.view.sessions.values()].filter((s) => s.date === date).sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
  const cut = page(all, input.limit, 20);
  // Earlier sessions still waiting for a report, over the same look-back as the measures and the guide,
  // so every session the measure counts as "nothing recorded" is also asked for here.
  const waiting = [...st.view.sessions.values()].filter((s) => s.date < date && s.date >= addDays(date, -LOOK_BACK_DAYS) && !outcomeOf(s)).sort((a, b) => a.startMs - b.startMs);
  const on = guideOn(st.events);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), date,
    sessions: cut.items.map((s) => sessionOut(st, s)), total: cut.total, truncated: cut.truncated,
    waiting: waiting.map((s) => sessionOut(st, s)),
    devices: [...st.view.devices.values()].map((d) => deviceOut(st, d)),
    guide: { on, suggestions: on ? guideSuggestions(st.view, { now: st.now }) : [] },
    picks: PICKS(), offlineNote: OFFLINE, note: NOT_FOR,
  };
}
function kpisOut(st, { since, until }, short) {
  const p = { since, until };
  const h = sessionsHeld(st.view, p); const w = openVialWastage(st.view, p); const x = excursionTime(st.view, p);
  const values = {
    'sessions-held': { value: h.value, numerator: h.numerator, denominator: h.denominator, beside: { notHeld: h.notHeld, nothingRecorded: h.noReport, running: sessionsRunning(st.view, p), byReason: h.byReason } },
    'open-vial-wastage': { value: w.value, numerator: w.numerator, denominator: w.denominator, beside: { sessions: w.sessions, heldNoCounts: w.noCounts,
      byVaccine: Object.fromEntries(VACCINES.map((v) => [v.id, openVialWastage(st.view, { ...p, itemId: v.id }).value])) } },
    'excursion-time': { value: x.value, numerator: null, denominator: null, beside: { excursions: x.n, longestHours: x.longest, stillOpen: x.open, byDevice: x.byDevice } },
  };
  return KPIS.map((k) => {
    const v = values[k.id];
    const base = { id: k.id, name: k.name, unit: k.unit, ...v, targetText: k.targetText };
    return short ? base : { ...base, definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source };
  });
}
async function review(core, input) {
  const st = await state(core);
  const days = input.days ?? LOOK_BACK_DAYS;
  const since = new Date(Date.parse(st.now) - days * DAY).toISOString();
  const short = input.format === 'short';
  const nowMs = Date.parse(st.now);
  const past = [...st.view.sessions.values()].filter((s) => s.startMs >= Date.parse(since) && s.startMs < nowMs).sort((a, b) => b.startMs - a.startMs);
  const cut = page(past, input.limit, 40);
  const on = guideOn(st.events);
  const excursions = [...st.view.devices.values()].flatMap((d) => excursionsOf(d).filter((x) => !x.endAt || Date.parse(x.endAt) >= Date.parse(since))
    .map((x) => ({ deviceId: d.id, device: d.name, kind: x.kind, worst: x.worst, start: `${localDate(x.startAt, st.offsetMinutes)} ${hhmm(st, x.startAt)}`,
      end: x.endAt ? `${localDate(x.endAt, st.offsetMinutes)} ${hhmm(st, x.endAt)}` : null, hours: x.endAt ? (Date.parse(x.endAt) - Date.parse(x.startAt)) / HOUR : null })));
  return {
    asOf: st.now, synthetic: await isSynthetic(core), period: { since, until: st.now, days },
    sessions: cut.items.map((s) => sessionOut(st, s)), total: cut.total, truncated: cut.truncated,
    kpis: kpisOut(st, { since, until: st.now }, short), excursions,
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: on ? guideSuggestions(st.view, { now: st.now }) : [] },
    ...(short ? {} : { comingLater: COMING_LATER.map((x) => ({ ...x })), picks: PICKS() }),
    note: NOT_FOR,
  };
}

// ---- writes ----
const ev = (type, subject, role, at, data) => ({ type, subject, actorRole: role, at, data });
const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
const invalid = (why, detail = null) => new CommandError('invalid-input', why, detail);
function sessionOr404(st, sessionId) {
  const s = st.view.sessions.get(sessionId);
  if (!s) throw new CommandError('not-found', 'No immunisation session with that id. ospeli_publichealth_today lists today\'s sessions with their ids.');
  return s;
}
const sameLines = (a, b) => JSON.stringify([...a].sort((x, y) => (x.itemId < y.itemId ? -1 : 1))) === JSON.stringify([...b].sort((x, y) => (x.itemId < y.itemId ? -1 : 1)));

function decideReport(st, input, role) {
  const s = sessionOr404(st, input.sessionId);
  const lines = input.lines || [];
  if (input.outcome === 'held') {
    if (input.reason) throw invalid('"held" takes no reason: leave it out.');
    if (!lines.length) throw invalid('A session held needs at least one vaccine line: the vials opened and the doses given.', { example: { itemId: VACCINE_IDS[0], vialsOpened: 2, dosesGiven: 31 } });
    const seen = new Set();
    for (const l of lines) {
      const v = vaccineById(l.itemId);
      if (seen.has(l.itemId)) throw invalid(`${v.name} is listed twice: send one line per vaccine.`);
      seen.add(l.itemId);
      if (l.dosesGiven > l.vialsOpened * v.dosesPerVial) throw invalid(`${v.name}: ${l.dosesGiven} doses given is more than the ${l.vialsOpened * v.dosesPerVial} doses in ${l.vialsOpened} vial${l.vialsOpened === 1 ? '' : 's'} (${v.dosesPerVial} per vial). Check the vials opened.`);
      if (l.vialsOpened === 0 && l.dosesGiven === 0) throw invalid(`${v.name}: no vial opened and no dose given. Leave the line out.`);
    }
  } else {
    if (!input.reason) throw invalid(`A session not held needs a reason: ${NOT_HELD_REASONS.join(', ')}.`, { reasons: NOT_HELD_REASONS });
    if (lines.length) throw invalid('A session not held has no vaccine lines: leave lines out.');
  }
  if (s.report) {
    // The same report again (a double tap, a resend) answers done and writes nothing.
    if (s.report.outcome === input.outcome && (s.report.reason ?? null) === (input.reason ?? null) && sameLines(s.report.lines, lines)) return { events: [] };
    throw conflict(`This session was already recorded as ${s.report.outcome === 'held' ? 'held' : 'not held'} at ${hhmm(st, s.report.at)}. Undo that first (within ${UNDO_MINUTES} minutes), or ask the immunisation programme manager.`);
  }
  if (s.state === 'cancelled') throw conflict(`This session was cancelled by the programme manager (${s.reason || 'no reason'}): there is nothing to record.`);
  if (s.date > st.today) throw conflict(`This session is on ${s.date}. It can be recorded on its day or after.`, { date: s.date });
  const data = input.outcome === 'held' ? { outcome: 'held', lines: lines.map((l) => ({ itemId: l.itemId, vialsOpened: l.vialsOpened, dosesGiven: l.dosesGiven })) } : { outcome: 'not-held', reason: input.reason };
  return { events: [ev('publichealth.session-reported', s.id, role, st.now, data)],
    audit: ['publichealth.session-reported', s.id, { outcome: data.outcome, ...(data.reason ? { reason: data.reason } : { vaccines: data.lines.length, dosesGiven: dosesGiven(data.lines) }) }] };
}
function decideReading(st, input, role) {
  const dev = st.view.devices.get(input.deviceId);
  const celsius = Math.round(input.celsius * 10) / 10;
  const last = dev.readings.at(-1);
  // The same reading again within two minutes is a double tap: done, nothing written.
  if (last && last.celsius === celsius && Date.parse(st.now) - Date.parse(last.at) < 2 * MIN && !input.again) return { events: [] };
  return { events: [ev('publichealth.temperature-recorded', dev.id, role, st.now, { celsius })],
    audit: ['publichealth.temperature-recorded', dev.id, { celsius, inRange: inRange(celsius) }] };
}
function decideUndo(st, input, role) {
  if ((input.sessionId == null) === (input.deviceId == null)) throw invalid('Send sessionId (to undo a session report) or deviceId (to undo the latest reading), not both.');
  const nowMs = Date.parse(st.now);
  if (input.sessionId) {
    const s = sessionOr404(st, input.sessionId);
    if (!s.report) {
      if (s.history.at(-1)?.undone) return { events: [] }; // undone already: a double tap
      throw conflict('Nothing is recorded for this session, so there is nothing to undo.');
    }
    if (nowMs > Date.parse(undoUntil(s.report.at))) throw conflict(`The report was recorded more than ${UNDO_MINUTES} minutes ago. Ask the immunisation programme manager to correct it.`);
    return { events: [ev('publichealth.report-undone', s.id, role, st.now, { reason: input.reason || UNDO_REASONS[0] })], audit: ['publichealth.report-undone', s.id, { outcome: s.report.outcome }] };
  }
  const dev = st.view.devices.get(input.deviceId);
  const last = dev.readings.at(-1);
  if (!last) throw conflict('This device has no reading to undo.');
  if (nowMs > Date.parse(undoUntil(last.at))) throw conflict(`The latest reading was recorded more than ${UNDO_MINUTES} minutes ago: record a new reading instead.`);
  return { events: [ev('publichealth.reading-undone', dev.id, role, st.now, { readingAt: last.at, reason: input.reason || UNDO_REASONS[0] })], audit: ['publichealth.reading-undone', dev.id, { celsius: last.celsius }] };
}

function writeCommand({ name, summary, roles, people = false, witness, required = [], properties, target, decide, example }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}), ...(witness ? { witness } : {}),
    input: { type: 'object', additionalProperties: false, required, properties },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } },
    target, wardOf: everyWardOrOutside, // sessions and devices are site-wide
    async precheck(core, input, { actor } = {}) { decide(await state(core), input, actor?.role); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (evs) => { res = decide(await state(core, evs), input, actor.role); return res.events; });
      if (res.audit && recs.length) await core.recordAs(actor, ...res.audit);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example,
  };
}

const SESSION = { type: 'string', pattern: SESSION_ID_PATTERN, maxLength: 20, description: 'An immunisation session id, for example ses-08001. ospeli_publichealth_today lists today\'s sessions with their ids.' };
const DEVICE = { type: 'string', enum: DEVICE_IDS, description: `The fridge or cold box: ${DEVICES.map((d) => `${d.id} (${d.name})`).join(', ')}.` };
const DATE = (what) => ({ type: 'string', pattern: DATE_PATTERN, maxLength: 10, description: `${what} As YYYY-MM-DD on the site's own calendar.` });

export const COMMANDS = [
  {
    name: 'ospeli_publichealth_today',
    summary: 'Today\'s immunisation sessions (a fixed session at the clinic, outreach points) with what was recorded for each (held or not, vials opened and doses given per vaccine), earlier sessions in the last 28 days (the measures\' period) still waiting for a report, each fridge and cold box with its latest temperature and any excursion still open, and the guide\'s suggestions. Counts for the session, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { date: DATE('The day to list. Default: today.'), limit: LIMIT(20, 50, 'sessions') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'date', 'sessions', 'total', 'truncated', 'waiting', 'devices', 'guide', 'picks'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, date: { type: 'string' }, sessions: { type: 'array', items: SESSION_OUT }, total: TOTAL, truncated: TRUNCATED,
      waiting: { type: 'array', items: SESSION_OUT, description: `Sessions of the last ${LOOK_BACK_DAYS} days (the measures' period) with nothing recorded yet.` },
      devices: { type: 'array', items: DEVICE_OUT }, guide: { type: 'object' }, picks: { type: 'object' }, offlineNote: { type: 'string' }, note: { type: 'string' } } },
    wardOf: everyWardOrOutside,
    async run(core, input) { return today(core, input); },
    example: { input: {} },
  },
  {
    name: 'ospeli_publichealth_review',
    summary: 'The programme review: the three measures (sessions held as planned, open vial wastage, cold chain excursion time) with definitions and sources, each session of the period with what was recorded, the cold chain excursions, and the guide\'s rules and suggestions (empty while the guide is off). Sessions and devices, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days. Default 28.' },
      format: FORMAT('figures only', 'with definitions, sources, pick lists and what is coming later'), limit: LIMIT(40, 400, 'sessions') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'sessions', 'kpis', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, sessions: { type: 'array', items: SESSION_OUT }, total: TOTAL, truncated: TRUNCATED,
      kpis: { type: 'array', items: KPI_OUT }, excursions: { type: 'array' },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array' } } },
      comingLater: { type: 'array' }, picks: { type: 'object' }, note: { type: 'string' } } },
    wardOf: everyWardOrOutside,
    async run(core, input) { return review(core, input); },
    example: { input: { format: 'short' } },
  },
  writeCommand({
    name: 'ospeli_publichealth_session_report', roles: [OUTREACH, MANAGER],
    witness: { field: 'outcome', values: ['held'] }, // #316: a session that ran, with doses given, is seen, as ospeli_slots_session_change "held"
    summary: `Record what happened at an immunisation session, on its day or after: "held" with one line per vaccine (vials opened and doses given, as counts for the whole session), or "not held" with a reason picked from a list. Doses given can never be more than the doses in the vials opened. The same report sent twice writes nothing; a different one is refused until the first is undone (ospeli_publichealth_undo, within ${UNDO_MINUTES} minutes). Counts only: no person, no individual record.`,
    required: ['sessionId', 'outcome'],
    properties: { sessionId: SESSION, outcome: { type: 'string', enum: ['held', 'not-held'], description: 'held: it ran. not-held: it did not run.' },
      reason: { type: 'string', enum: NOT_HELD_REASONS, description: `Only for not-held: ${NOT_HELD_REASONS.join(', ')}.` },
      lines: { type: 'array', minItems: 1, maxItems: VACCINES.length, description: 'Only for held: one line per vaccine used.', items: { type: 'object', additionalProperties: false, required: ['itemId', 'vialsOpened', 'dosesGiven'], properties: {
        itemId: { type: 'string', enum: VACCINE_IDS, description: `The vaccine: ${VACCINES.map((v) => `${v.id} (${v.name}, ${v.dosesPerVial} dose${v.dosesPerVial === 1 ? '' : 's'} per vial)`).join(', ')}.` },
        vialsOpened: { type: 'integer', minimum: 0, maximum: MAX_VIALS, description: 'Vials opened at the session.' },
        dosesGiven: { type: 'integer', minimum: 0, maximum: MAX_DOSES, description: 'Doses given at the session, a count for the session.' } } } } },
    target: (input) => ({ id: input.sessionId, word: 'immunisation session' }),
    decide: decideReport,
    example: { input: { sessionId: 'ses-08001', outcome: 'held', lines: [{ itemId: 'vac-mr', vialsOpened: 3, dosesGiven: 24 }] }, needs: 'An immunisation session today or earlier with nothing recorded: ospeli_publichealth_today lists them (mayReport).' },
  }),
  writeCommand({
    name: 'ospeli_publichealth_temperature_record', roles: [OUTREACH, MANAGER], witness: true, // #316: a reading from a thermometer is seen, as ospeli_stock_count
    summary: `Record a fridge or cold box temperature in °C, read from its thermometer. A reading outside ${SAFE_MIN} to ${SAFE_MAX} °C starts an excursion; the next reading back inside ends it. The same reading again within two minutes is a double tap and writes nothing (send again: true for a real second reading). Ospeli does not decide whether vaccine is fit to use.`,
    required: ['deviceId', 'celsius'],
    properties: { deviceId: DEVICE, celsius: { type: 'number', minimum: MIN_CELSIUS, maximum: MAX_CELSIUS, description: `The temperature in °C, for example 4.5. Rounded to one decimal. From ${MIN_CELSIUS} to ${MAX_CELSIUS}.` },
      again: { type: 'boolean', description: 'true: a real second reading of the same value within two minutes.' } },
    target: (input) => ({ id: input.deviceId, word: 'device' }),
    decide: decideReading,
    example: { input: { deviceId: 'fridge-1', celsius: 4.5 } },
  }),
  writeCommand({
    name: 'ospeli_publichealth_undo', roles: [OUTREACH, MANAGER], people: true,
    summary: `Undo a slip within ${UNDO_MINUTES} minutes: send sessionId to undo that session's report (it can then be recorded again), or deviceId to undo that device's latest reading. Nothing is erased: the slip and the undo both stay in the log. People only.`,
    properties: { sessionId: SESSION, deviceId: DEVICE, reason: { type: 'string', enum: UNDO_REASONS, description: `Optional: ${UNDO_REASONS.join(', ')}.` } },
    target: (input) => ({ id: input.sessionId || input.deviceId || 'none', word: input.sessionId ? 'immunisation session' : 'device' }),
    decide: decideUndo,
    example: { input: { deviceId: 'fridge-1' }, needs: `A reading of fridge-1 recorded in the last ${UNDO_MINUTES} minutes: ospeli_publichealth_temperature_record makes one.` },
  }),
  {
    name: 'ospeli_publichealth_guide_set',
    summary: 'Switch the public health guide on or off for this site. The guide is three fixed rules (a fridge or cold box out of 2 to 8 °C; a fridge with no recent reading; a session with nothing recorded) that suggest; a person decides. With it off everything else works the same. People only.',
    kind: 'write', roles: [MANAGER], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'publichealth.guide-set' })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'publichealth.guide-set')) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('publichealth.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'publichealth.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// The examples that need a session or a reading in place.
export async function prepareExample(core, command, { run }) {
  if (command.name === 'ospeli_publichealth_undo') { await run('ospeli_publichealth_temperature_record', { deviceId: 'fridge-1', celsius: 4.5, again: true }, MANAGER); return {}; }
  if (command.name !== 'ospeli_publichealth_session_report') return {};
  const st = await state(core);
  const plan = await run('ospeli_slots_session_plan', { sessionType: SESSION_TYPE, service: 'point-hill', placeId: PLACE, date: st.today, start: '00:00', minutes: 60, capacity: 30, runByRole: OUTREACH }, MANAGER);
  return { sessionId: plan.sessionId };
}

// ---- synthetic history: thirty days of the example site's immunisation programme ----
// Entirely fictional, generic patterns only: a fixed session at the clinic each weekday morning and
// outreach sessions on Tuesdays and Thursdays at three outreach points; about one outreach session in
// eight not held (mostly vehicle or weather); multi-dose vials opened with wastage higher at outreach;
// fridges read twice a day, cold boxes at the start and end of outreach days; two warm excursions and
// one cold one; vaccine received at the start and counted weekly. Sessions planned for the coming week.
const FIXED = ['08:30', 240];
const OUTREACH_AT = ['09:00', 300];
const POINTS = ['point-north', 'point-hill', 'point-river'];
const USE = { 'vac-bcg': [3, 10], 'vac-opv': [8, 25], 'vac-penta': [8, 25], 'vac-mr': [4, 15], 'vac-td': [2, 10] };
export function seed({ r, startMs, endMs, entities }) {
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  if (!entities.some((e) => e.id === PLACE) || !site) return []; // an older example hospital: no history
  const off = site.utcOffsetMinutes;
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const dateOf = (t) => localDate(new Date(t).toISOString(), off);
  const at = (date, h) => localInstant(date, h, off);
  let nSes = 8000; // numbered from ses-08001, clear of the ids other histories (community care's rounds take ses-07001 on) and the examples use
  push(startMs + 13 * MIN, 'publichealth.guide-set', GUIDE_SUBJECT, MANAGER, { on: true });
  // Vaccine received at the clinic at the start; fill-to levels set.
  const bal = { 'vac-bcg': 40, 'vac-opv': 120, 'vac-penta': 400, 'vac-mr': 90, 'vac-td': 50 };
  push(startMs + 20 * MIN, 'stock.received', PLACE, MANAGER, { lines: VACCINES.map((v) => ({ itemId: v.id, qty: bal[v.id] })), source: 'Transfer from outside', orderRef: null });
  for (const v of VACCINES) push(startMs + 21 * MIN, 'stock.level-set', PLACE, MANAGER, { itemId: v.id, level: Math.round(bal[v.id] * 0.6) });
  const sessions = [];
  const first = addDays(dateOf(startMs), 1); const last = addDays(dateOf(endMs), 7);
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const wd = weekdayOf(date);
    if (wd > 5) continue;
    const add = (service, [start, minutes], capacity) => {
      const startAt = at(date, start);
      const plannedAt = Math.max(startMs + HOUR + sessions.length * 1000, startAt - 14 * DAY);
      if (plannedAt >= endMs) return;
      sessions.push({ id: `ses-${String(++nSes).padStart(5, '0')}`, service, date, start, minutes, capacity, startMs: startAt, endMs: startAt + minutes * MIN, plannedAt });
    };
    add('fixed', FIXED, 40);
    if (wd === 2 || wd === 4) add(POINTS[(Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY) + wd) % 3], OUTREACH_AT, 30);
  }
  let used = Object.fromEntries(VACCINES.map((v) => [v.id, 0]));
  let lastCount = startMs;
  const count = (t) => {
    push(t, 'stock.counted', PLACE, MANAGER, { lines: VACCINES.map((v) => ({ itemId: v.id, qty: Math.max(0, bal[v.id] - used[v.id]) })) });
    for (const v of VACCINES) { bal[v.id] = Math.max(0, bal[v.id] - used[v.id]); used[v.id] = 0; }
  };
  for (const s of sessions) {
    push(s.plannedAt, 'session.planned', s.id, MANAGER, { sessionType: SESSION_TYPE, service: s.service, placeId: PLACE, date: s.date, start: s.start, minutes: s.minutes, capacity: s.capacity, runByRole: OUTREACH, released: true });
    const reportAt = s.endMs + r.int(20, 120) * MIN;
    if (reportAt > endMs) continue;
    if (s.startMs - lastCount > 7 * DAY) { count(s.startMs - 2 * HOUR); lastCount = s.startMs; }
    const outreach = s.service !== 'fixed';
    if (outreach && r.chance(0.13)) {
      push(reportAt, 'publichealth.session-reported', s.id, OUTREACH, { outcome: 'not-held', reason: r.weighted([['Vehicle not available', 4], ['Weather or access', 3], ['Staff not available', 2], ['Community not told in time', 1]]) });
      continue;
    }
    if (r.chance(0.04)) continue; // a few left with nothing recorded (the guide asks for them)
    const lines = [];
    for (const v of VACCINES) {
      if (v.id === 'vac-bcg' && (outreach || r.chance(0.5))) continue;
      const [lo, hi] = USE[v.id];
      const doses = r.int(lo, hi) + (outreach ? r.int(0, 6) : 0);
      const vials = Math.max(1, Math.ceil(doses / v.dosesPerVial) + (v.dosesPerVial > 1 && r.chance(outreach ? 0.35 : 0.15) ? 1 : 0));
      lines.push({ itemId: v.id, vialsOpened: vials, dosesGiven: Math.min(doses, vials * v.dosesPerVial) });
      used[v.id] += vials;
    }
    push(reportAt, 'publichealth.session-reported', s.id, OUTREACH, { outcome: 'held', lines });
  }
  // Temperatures: fridges at 08:00 and 16:00 each day; cold boxes at the start and end of outreach days.
  const reading = () => Math.round((4 + r.int(-15, 25) / 10) * 10) / 10;
  const warm = [7, 19]; const cold = 12; // day numbers of the excursions
  for (let k = 0, date = dateOf(startMs); date <= dateOf(endMs); k++, date = addDays(date, 1)) {
    for (const dev of ['fridge-1', 'fridge-2']) {
      for (const [hh, i] of [['08:00', 0], ['16:00', 1]]) {
        const t = at(date, hh) + r.int(-20, 40) * MIN;
        if (t < startMs || t > endMs || r.chance(0.03)) continue;
        let c = reading();
        if (dev === 'fridge-2' && k === warm[0] && i === 1) c = 9.6;
        if (dev === 'fridge-1' && k === cold && i === 0) c = 0.8;
        push(t, 'publichealth.temperature-recorded', dev, i === 0 ? MANAGER : OUTREACH, { celsius: c });
      }
    }
  }
  for (const s of sessions.filter((x) => x.service !== 'fixed' && x.endMs < endMs)) {
    const box = 'coldbox-1';
    push(s.startMs - 30 * MIN, 'publichealth.temperature-recorded', box, OUTREACH, { celsius: reading() });
    const k = Math.floor((s.startMs - startMs) / DAY);
    push(s.endMs + 10 * MIN, 'publichealth.temperature-recorded', box, OUTREACH, { celsius: k >= warm[1] && k < warm[1] + 2 ? 9.1 : reading() });
  }
  return out.filter((e) => e.t >= startMs && e.t <= endMs).sort((x, y) => x.t - y.t);
}
