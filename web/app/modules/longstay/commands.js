// Mental health and long-stay beds (area A9, slice 1): the module's pack (see core/modules.js for
// the contract). Plain data and pure functions; no screen code, so the same file runs in the
// browser, in tests and on a site's own server.
//
// The patient is the shared patient code (core/codes.js): an admission is opened with the shared
// ospeli_codes_open (kind "longstay-stay", where it came from as the service), and this module
// writes no code command of its own. Its own events (longstay.*) record the two wards' beds (closed
// or open), admission to a bed, the team's planned date for leaving, what a stay past that date is
// waiting for (a named wait type), leave out and back (a place and times), and leaving.
// Follow-up actions on a long-stay wait are the shared action object's (ACTION_SOURCES below: owner
// role, due date, done people only); the module writes no action command of its own.
//
// Operations only. Ospeli records what people decided or saw. It never records a diagnosis,
// clinical detail, a risk score, observations, legal status or anything about the patient's mind,
// and never decides leave, readiness to leave or who goes first. Leave holds a place and times,
// never a reason or a condition. No typed text at all (every input is a pick, a date or an id).
// Admission, leave out, back from leave and leaving are witness facts (the core's witness rule,
// #227): a person who was there records them, and an agent is refused outright. Measures the
// wards' flow, never a person.

import { CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, WRITE_STATUS, EVENT_SEQS, isSynthetic, everyWardOrOutside, MIN, HOUR, DAY } from '../../core/kit.js';
import { CODE_ID_PATTERN, nextCodeId, codeLabel } from '../../core/codes.js';
import { deriveActions, ACTION_EVENT_TYPES, isOverdue, localDate } from '../../core/actions.js';
import {
  CODE_KIND, GUIDE_SUBJECT, UNITS, BEDS, BED_IDS, bedWord, FROM, LEAVE_PLACES, WAIT_TYPES, LEFT_TO, CLOSE_REASONS, NO_WAIT_TYPE_DAYS, NO_ACTION_DAYS, UNDO_MINUTES, LEAVE_MAX_DAYS,
  UNDOABLE, READ_TYPES, touches, guideOn, deriveWard, countsOf, occupancy, delayDays, delayedNow, delaysNow, delayStart, GUIDE_RULES, ruleNoWaitType, ruleNoAction,
} from './logic.js';

export const id = 'longstay';
export const PREFIX = 'ospeli_longstay_';
export const EVENT_PREFIX = 'longstay.';

const NURSES = ['mh-nurse', 'mh-ward-manager'];
const PLANNERS = ['mh-nurse', 'mh-ward-manager', 'discharge-coordinator'];
const GUIDE_ROLES = ['mh-ward-manager', 'discharge-coordinator', 'ops-manager'];

export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Mental health or long-stay admission', services: FROM, sources: ['referral', 'transfer-in'], placeTypes: ['department', 'ward'],
    openRoles: NURSES, stageRoles: NURSES, closeRoles: NURSES,
    stages: [{ id: 'ls.waiting', word: 'Waiting for a bed', after: [] }], openStage: 'ls.waiting' },
];
// Follow-up actions on a long-stay wait, on the shared action object. The source is the stay's
// patient code (pc-00001: a short prefix and digits, the default shape). The action object has no
// "long-stay wait" kind yet, so the kind is "other" (a decision for the founder: a new kind is a core change).
export const ACTION_SOURCES = [{ kind: 'other', roles: PLANNERS, checkRoles: ['mh-ward-manager', 'discharge-coordinator'] }];

const NO_TARGET = 'No target set: track the trend. Any target would be an example setting, not a standard.';
export const KPIS = [
  { id: 'ls-occupancy', name: 'Bed occupancy (average)', unit: '%',
    definition: 'Occupied bed-hours divided by open bed-hours on the two wards in the period: an average over time. A bed whose patient is on leave is held, so it counts as occupied; the hours on leave are shown beside it. The board shows the count right now, which can differ from the average.',
    counts: 'Hours each bed had a patient (admitted until left), on leave included.', outOf: 'Hours each bed was open.',
    leavesOut: 'Closed beds. Beds on other wards of the hospital.', source: 'local definition (beds on leave counted as held is a site setting)', target: null, targetText: NO_TARGET },
  { id: 'ls-delay-days', name: 'Delayed discharge days', unit: 'days',
    definition: 'For each stay with a planned date, the days from the midnight after that date (site time) to leaving, or to the end of the period if still in, counted inside the period and added up. Split by the wait type recorded last. Places define "delayed" differently, so the definition is shown beside the number.',
    counts: 'Days past the planned date, inside the period.', outOf: 'Not a rate: a total, with the number of patients.',
    leavesOut: 'Stays with no planned date recorded; days before the planned date.', source: 'local definition (consistent terms as asked by Teale AL et al., Int J Ment Health Syst 2024;18:14, PMID 38582904, doi:10.1186/s13033-024-00635-9)', target: null, targetText: NO_TARGET },
  { id: 'ls-delayed-now', name: 'Patients past their planned date', unit: '%',
    definition: 'Patients in a bed (on leave included) who are past the midnight after their planned date, divided by all patients in a bed, at the moment of reading.',
    counts: 'Patients past their planned date now.', outOf: 'Patients in a bed now.', leavesOut: 'Patients with no planned date are counted below the line, never above it.',
    source: 'local definition', target: null, targetText: NO_TARGET },
];
export const PLANNED = [
  { id: 'placements', name: 'Placements', note: 'Coming later: placement requests by stage (requested, assessed, funded, accepted, moved) and patients placed far from their home area.' },
  { id: 'bed-board', name: 'These wards on the bed board', note: 'Coming later: this hospital\'s bed board has no mental health or long-stay ward yet, so the two wards\' beds are kept on this page.' },
];
const NOT_FOR = 'Operations only. Records beds, planned dates, named waits, leave as a place and a time, and follow-up actions. Does not decide leave, readiness to leave or who goes first: the team decides; Ospeli records it. Holds no diagnosis, clinical detail, risk, observations or legal status, and no names. Never scores staff or wards.';
const LEAVE_NOTE = 'Ospeli does not alert anyone. Follow the site\'s own policy if a patient has not returned.';

// ---- the record ----
const ev = (type, subject, actor, core, data = null) => ({ type, subject, actorRole: actor.role, at: core.now(), data });
const mine = (events) => events.filter((e) => READ_TYPES.includes(e.type));
async function siteInfo(core) {
  const ents = await core.listEntities();
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  return { offsetMinutes };
}
const label = codeLabel;

const CODE = { type: 'string', pattern: CODE_ID_PATTERN, maxLength: 20, description: 'The patient code of the stay, for example pc-00001. ospeli_longstay_board lists them. Never a name.' };
const BED = { type: 'string', enum: BED_IDS, description: `One of the two wards' beds, for example ${BED_IDS[0]} or ${BED_IDS[BED_IDS.length - 1]}.` };
const enumOf = (o, what) => ({ type: 'string', enum: Object.keys(o), description: `${what}: ${Object.entries(o).map(([k, v]) => `${k} (${v})`).join(', ')}.` });
const WRITE_OUT = { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: { type: 'object' } } };
const isRealDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) && new Date(`${x}T00:00:00Z`).toISOString().slice(0, 10) === x;

const conflict = (msg, detail = null) => new CommandError('conflict', msg, detail);
const invalid = (msg, detail = null) => new CommandError('invalid-input', msg, detail);
const stayOr = (w, code) => { const s = w.stays.get(code); if (!s) throw new CommandError('not-found', 'No mental health or long-stay admission has that code. ospeli_longstay_board lists the patients on the two wards.'); return s; };
const inOr = (w, code) => { const s = stayOr(w, code); if (s.state !== 'in') throw conflict(`${label(code)} is not in a bed on these wards.`); return s; };

// A write: check against the log (in precheck, and again inside appendChecked on the fresh log), then append.
function write({ name, summary, roles, input, check, make, audit, example, agents, witness }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(agents === false ? { agents: false } : {}), ...(witness ? { witness } : {}),
    input: { type: 'object', additionalProperties: false, ...input },
    output: WRITE_OUT,
    target: (inp) => ({ id: inp.code || inp.bedId || GUIDE_SUBJECT, word: inp.code ? 'patient' : inp.bedId ? 'bed' : 'guide' }),
    wardOf: (core) => everyWardOrOutside(core), // the two wards are site-wide until they are wards on the bed board
    async precheck(core, inp, ctx) { const events = mine(await core.events({ type: READ_TYPES })); await check(core, inp, events, deriveWard(events), ctx); },
    async run(core, inp, ctx) {
      const recs = await core.appendChecked(async (all) => {
        const events = mine(all);
        const w = deriveWard(events);
        await check(core, inp, events, w, ctx);
        return make(core, inp, ctx.actor, w, events);
      });
      const [what, subject, data] = audit(inp);
      await core.recordAs(ctx.actor, what, subject, data);
      return { status: 'done', events: recs.map((r) => r.seq) };
    },
    example,
  };
}

// The latest step a person may still undo on each bed or patient (nothing later touched it).
function undoIndex(events, w, nowMs) {
  const lastTouch = new Map();
  for (const e of events) if (e.type.startsWith('longstay.') && !w.undone.has(e.seq) && UNDOABLE[e.type]) for (const k of touches(e)) lastTouch.set(k, e);
  return (key) => {
    const e = lastTouch.get(key);
    return e && nowMs - Date.parse(e.at) <= UNDO_MINUTES * MIN && touches(e).every((k) => lastTouch.get(k) === e) ? { seq: e.seq, type: e.type, byRole: e.actorRole, command: UNDOABLE[e.type] } : null;
  };
}

export const COMMANDS = [
  {
    name: 'ospeli_longstay_board',
    summary: 'The two mental health and long-stay wards now, for the nurse\'s phone and the delays review: each bed (free, closed, or which patient code, days in, planned date, wait type, on leave with the place and due-back time), counts by ward, patients past their planned date longest first with their open follow-up actions, admissions waiting for a bed, and the guide\'s suggestions. Holds no clinical detail. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { limit: LIMIT(50, 200, 'patients past their planned date and admissions waiting, each list') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'units', 'beds', 'counts', 'delays', 'waiting', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, offsetMinutes: { type: 'integer' }, today: { type: 'string' }, units: { type: 'array' }, beds: { type: 'array' }, counts: { type: 'object' },
      delays: { type: 'array', description: 'Patients past their planned date, longest first: code, bed, days in, days past, wait type, open and overdue follow-up actions.' },
      waiting: { type: 'array', description: 'Admissions opened and waiting for a bed on these wards.' },
      recent: { type: 'array', description: 'Left in the last 12 hours, newest first (for Undo).' },
      total: TOTAL, truncated: TRUNCATED, picks: { type: 'object' }, guide: { type: 'object' }, planned: { type: 'array' }, note: { type: 'string' }, leaveNote: { type: 'string' } } },
    async run(core, input) {
      const now = core.now(); const nowMs = Date.parse(now);
      const [events, actEvents, info] = await Promise.all([core.events({ type: READ_TYPES }), core.events({ type: ACTION_EVENT_TYPES }), siteInfo(core)]);
      const off = info.offsetMinutes;
      const today = localDate(now, off);
      const w = deriveWard(events);
      const actions = deriveActions(actEvents).all;
      const actsOf = (code) => { const a = actions.filter((x) => x.sources.some((s) => s.kind === 'other' && s.id === code) && (x.status === 'open' || x.status === 'in-progress')); return { open: a.length, overdue: a.filter((x) => isOverdue(x, today)).length }; };
      const undoFor = undoIndex(events, w, nowMs);
      const limit = input.limit ?? 50;
      const pastOf = (s) => (s?.plannedDate && delayStart(s.plannedDate, off) <= nowMs ? Math.floor((nowMs - delayStart(s.plannedDate, off)) / DAY) : null);
      const beds = [...w.beds.values()].map((b) => {
        const s = b.code ? w.stays.get(b.code) : null;
        return { id: b.id, word: b.word, unitId: b.unitId, closed: b.closed, reason: b.reason, reasonWord: b.reason ? CLOSE_REASONS[b.reason] : null,
          code: b.code, label: b.code ? label(b.code) : null, since: b.since, daysIn: s ? Math.floor((nowMs - Date.parse(s.admittedAt)) / DAY) : null,
          plannedDate: s?.plannedDate ?? null, daysPast: pastOf(s), waitType: s?.waitType ?? null, waitWord: s?.waitType ? WAIT_TYPES[s.waitType] : null,
          leave: s?.leave ? { place: s.leave.place, placeWord: LEAVE_PLACES[s.leave.place], out: s.leave.out, dueBack: s.leave.dueBack, notBackYet: Date.parse(s.leave.dueBack) < nowMs } : null,
          undo: [undoFor(b.id), b.code ? undoFor(b.code) : null].filter(Boolean).sort((x, y) => y.seq - x.seq)[0] || null };
      });
      const delays = delaysNow(w.stays, now, off).map((x) => ({ code: x.code, label: label(x.code), unitId: x.unitId, bedId: x.bedId, bedWord: bedWord(x.bedId), daysIn: x.daysIn,
        plannedDate: x.plannedDate, daysPast: x.daysPast, waitType: x.waitType, waitWord: x.waitType ? WAIT_TYPES[x.waitType] : null, waitSince: x.waitSince, onLeave: !!x.leave, actions: actsOf(x.code) }));
      const waiting = [...w.stays.values()].filter((x) => x.state === 'waiting').sort((a, b) => (a.openedAt < b.openedAt ? -1 : 1))
        .map((x) => ({ code: x.code, label: label(x.code), from: x.from, fromWord: FROM[x.from], openedAt: x.openedAt, waitMinutes: Math.max(0, Math.round((nowMs - Date.parse(x.openedAt)) / MIN)) }));
      const recent = [...w.stays.values()].filter((x) => x.leftAt && nowMs - Date.parse(x.leftAt) <= 12 * HOUR).sort((a, b) => (a.leftAt < b.leftAt ? 1 : -1)).slice(0, 10)
        .map((x) => ({ code: x.code, label: label(x.code), at: x.leftAt, to: x.to, toWord: LEFT_TO[x.to], undo: undoFor(x.code) }));
      const on = guideOn(events);
      const suggestions = [];
      if (on) {
        const named = (r, i) => (r ? suggestions.push({ ...r, words: GUIDE_RULES[i].words, basis: GUIDE_RULES[i].basis, codes: r.codes.map((c) => ({ ...c, label: label(c.code) })) }) : null);
        named(ruleNoWaitType(w.stays, now, off), 0);
        named(ruleNoAction(w.stays, actions, now, off), 1);
      }
      return {
        asOf: now, synthetic: await isSynthetic(core), offsetMinutes: off, today,
        units: UNITS.map((u) => ({ id: u.id, name: u.name, short: u.short, counts: countsOf(w.beds, u.id) })), beds, counts: countsOf(w.beds),
        delays: delays.slice(0, limit), waiting: waiting.slice(0, limit), recent, total: delays.length + waiting.length, truncated: delays.length > limit || waiting.length > limit,
        picks: { from: { ...FROM }, leavePlaces: { ...LEAVE_PLACES }, waitTypes: { ...WAIT_TYPES }, leftTo: { ...LEFT_TO }, closeReasons: { ...CLOSE_REASONS }, undoMinutes: UNDO_MINUTES, leaveMaxDays: LEAVE_MAX_DAYS },
        guide: { on, rules: GUIDE_RULES, suggestions }, planned: PLANNED, note: NOT_FOR, leaveNote: LEAVE_NOTE,
      };
    },
    example: { input: { limit: 10 } },
  },
  {
    name: 'ospeli_longstay_measures',
    summary: 'The two wards\' measures for a period, each recounted from the record with its definition, what it counts, what it leaves out and its source: bed occupancy (average, beds on leave held), delayed discharge days by wait type, and patients past their planned date now. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: this many days up to now. Default 30.' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'since', 'until', 'kpis'], properties: { asOf: TIME, synthetic: SYNTHETIC, since: TIME, until: TIME, kpis: { type: 'array' }, note: { type: 'string' } } },
    async run(core, input) {
      const now = core.now();
      const [events, info] = await Promise.all([core.events({ type: READ_TYPES }), siteInfo(core)]);
      const until = new Date(Date.parse(now) + 1).toISOString();
      const since = new Date(Date.parse(now) - (input.days ?? 30) * DAY).toISOString();
      const p = { since, until, offsetMinutes: info.offsetMinutes };
      const values = { 'ls-occupancy': occupancy(events, p), 'ls-delay-days': delayDays(events, p), 'ls-delayed-now': delayedNow(events, { at: now, offsetMinutes: info.offsetMinutes }) };
      return { asOf: now, synthetic: await isSynthetic(core), since, until, kpis: KPIS.map((k) => ({ ...k, ...values[k.id] })), note: NOT_FOR };
    },
    example: { input: { days: 7 } },
  },
  write({
    name: 'ospeli_longstay_admit', witness: true,
    summary: 'Record that a patient (a patient code waiting for a bed) is now in one of the two wards\' open, empty beds. The team decides who is admitted; Ospeli records it. Open the admission first with ospeli_codes_open (kind longstay-stay). People only: a person who was there records it.',
    roles: NURSES, input: { required: ['code', 'bedId'], properties: { code: CODE, bedId: BED } },
    check: async (core, inp, ev_, w) => {
      const s = stayOr(w, inp.code);
      if (s.state !== 'waiting') throw conflict(`${label(inp.code)} is not waiting for a bed.`);
      const b = w.beds.get(inp.bedId);
      if (b.closed) throw conflict(`${b.word} is closed. Reopen it first, or pick another bed.`);
      if (b.code) throw conflict(`${b.word} already has a patient. Pick an empty bed.`);
    },
    make: (core, inp, actor) => [ev('longstay.admitted', inp.code, actor, core, { bedId: inp.bedId })],
    audit: (inp) => ['longstay.admitted', inp.code, { bedId: inp.bedId }],
    example: { input: { code: 'pc-00001', bedId: 'ls-m1-bed-01' }, needs: 'An admission waiting for a bed (ospeli_codes_open, kind longstay-stay) and an empty open bed. ospeli_longstay_board lists both.' },
  }),
  write({
    name: 'ospeli_longstay_planned_set',
    summary: 'Record the team\'s planned date for a patient to leave (YYYY-MM-DD, site calendar), or clear it with null. The team decides the date; Ospeli records it. A stay counts as past its planned date from the midnight after it. An agent may propose it; a person decides.',
    roles: PLANNERS, input: { required: ['code', 'date'], properties: { code: CODE, date: { type: ['string', 'null'], pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', maxLength: 10, description: 'The planned date, for example "2026-12-18"; null clears it (and the wait type with it).' } } },
    check: async (core, inp, ev_, w) => {
      const s = inOr(w, inp.code);
      if (inp.date === null) { if (!s.plannedDate) throw conflict(`${label(inp.code)} has no planned date to clear.`); return; }
      if (!isRealDate(inp.date)) throw invalid('date is not a real date. Use YYYY-MM-DD, for example "2026-12-18", or null to clear it.');
      const nowMs = Date.parse(core.now());
      if (Math.abs(Date.parse(`${inp.date}T00:00:00Z`) - nowMs) > 400 * DAY) throw invalid('date must be within about a year of today.');
      if (s.plannedDate === inp.date) throw conflict(`${label(inp.code)} already has that planned date.`);
    },
    make: (core, inp, actor) => [inp.date === null ? ev('longstay.planned-cleared', inp.code, actor, core) : ev('longstay.planned-set', inp.code, actor, core, { date: inp.date })],
    audit: (inp) => [inp.date === null ? 'longstay.planned-cleared' : 'longstay.planned-set', inp.code, { date: inp.date }],
    example: { input: { code: 'pc-00001', date: '2026-12-18' }, needs: 'A patient in a bed. ospeli_longstay_board lists the beds with their patient codes.' },
  }),
  write({
    name: 'ospeli_longstay_wait_set',
    summary: 'Record what a stay with a planned date is waiting for, picked from a list of named waits (waiting for a placement, for funding, for housing and so on; never a clinical reason), or clear it with null. An agent may propose it; a person decides.',
    roles: PLANNERS, input: { required: ['code', 'waitType'], properties: { code: CODE, waitType: { ...enumOf(WAIT_TYPES, 'The wait'), type: ['string', 'null'], enum: [...Object.keys(WAIT_TYPES), null] } } },
    check: async (core, inp, ev_, w) => {
      const s = inOr(w, inp.code);
      if (!s.plannedDate) throw conflict(`${label(inp.code)} has no planned date. Record the planned date first.`);
      if (s.waitType === inp.waitType) throw conflict(inp.waitType ? `${label(inp.code)} is already recorded as ${WAIT_TYPES[inp.waitType].toLowerCase()}.` : `${label(inp.code)} has no wait recorded.`);
    },
    make: (core, inp, actor) => [inp.waitType === null ? ev('longstay.wait-cleared', inp.code, actor, core) : ev('longstay.wait-set', inp.code, actor, core, { waitType: inp.waitType })],
    audit: (inp) => [inp.waitType === null ? 'longstay.wait-cleared' : 'longstay.wait-set', inp.code, { waitType: inp.waitType }],
    example: { input: { code: 'pc-00001', waitType: 'placement' }, needs: 'A patient in a bed with a planned date (ospeli_longstay_planned_set). ospeli_longstay_board lists them.' },
  }),
  write({
    name: 'ospeli_longstay_leave_out', witness: true,
    summary: `Record that a patient went out on leave: where (a place picked from a list) and when they are due back (a time up to ${LEAVE_MAX_DAYS} days ahead). The bed is held. The team decides leave under the site's own policy; Ospeli records no leave type, reason, condition or risk. People only: a person who was there records it.`,
    roles: NURSES, input: { required: ['code', 'place', 'dueBack'], properties: { code: CODE, place: enumOf(LEAVE_PLACES, 'Where'), dueBack: { ...TIME, description: 'When the patient is due back, an ISO time, for example "2026-12-04T18:00:00.000Z".' } } },
    check: async (core, inp, ev_, w) => {
      const s = inOr(w, inp.code);
      if (s.leave) throw conflict(`${label(inp.code)} is already on leave. Record back from leave first.`);
      const due = Date.parse(inp.dueBack); const nowMs = Date.parse(core.now());
      if (Number.isNaN(due)) throw invalid('dueBack is not a time. Use an ISO time, for example "2026-12-04T18:00:00.000Z".');
      if (due <= nowMs) throw invalid('dueBack must be later than now.');
      if (due - nowMs > LEAVE_MAX_DAYS * DAY) throw invalid(`dueBack must be within ${LEAVE_MAX_DAYS} days.`);
    },
    make: (core, inp, actor, w) => [ev('longstay.leave-out', inp.code, actor, core, { bedId: w.stays.get(inp.code).bedId, place: inp.place, dueBack: new Date(Date.parse(inp.dueBack)).toISOString() })],
    audit: (inp) => ['longstay.leave-out', inp.code, { place: inp.place }],
    example: { input: { code: 'pc-00001', place: 'home', dueBack: '2030-01-01T18:00:00.000Z' }, needs: 'A patient in a bed, not on leave, and a due-back time later than now and within 14 days. ospeli_longstay_board lists the patients.' },
  }),
  write({
    name: 'ospeli_longstay_leave_back', witness: true,
    summary: 'Record that a patient on leave is back on the ward. People only: a person who was there records it.',
    roles: NURSES, input: { required: ['code'], properties: { code: CODE } },
    check: async (core, inp, ev_, w) => { if (!inOr(w, inp.code).leave) throw conflict(`${label(inp.code)} is not on leave.`); },
    make: (core, inp, actor, w) => [ev('longstay.leave-back', inp.code, actor, core, { bedId: w.stays.get(inp.code).bedId })],
    audit: (inp) => ['longstay.leave-back', inp.code, {}],
    example: { input: { code: 'pc-00001' }, needs: 'A patient on leave (ospeli_longstay_leave_out). ospeli_longstay_board lists them.' },
  }),
  write({
    name: 'ospeli_longstay_left', witness: true,
    summary: 'Record that a patient left the ward, and where to (home, a placement (residential or nursing care), another hospital, other). The bed becomes free. People only: a person who was there records it.',
    roles: NURSES, input: { required: ['code', 'to'], properties: { code: CODE, to: enumOf(LEFT_TO, 'Where to') } },
    check: async (core, inp, ev_, w) => { inOr(w, inp.code); },
    make: (core, inp, actor, w) => [ev('longstay.left', inp.code, actor, core, { bedId: w.stays.get(inp.code).bedId, to: inp.to })],
    audit: (inp) => ['longstay.left', inp.code, { to: inp.to }],
    example: { input: { code: 'pc-00001', to: 'home' }, needs: 'A patient in a bed. ospeli_longstay_board lists the beds with their patient codes.' },
  }),
  write({
    name: 'ospeli_longstay_bed_close',
    summary: 'Close an empty bed on one of the two wards, with a reason picked from the list. Refused on a bed with a patient, on leave included (the bed is held).',
    roles: NURSES, input: { required: ['bedId', 'reason'], properties: { bedId: BED, reason: enumOf(CLOSE_REASONS, 'Why') } },
    check: async (core, inp, ev_, w) => { const b = w.beds.get(inp.bedId); if (b.closed) throw conflict(`${b.word} is already closed.`); if (b.code) throw conflict(`${b.word} has a patient (or is held for one on leave). Only an empty bed can be closed.`); },
    make: (core, inp, actor) => [ev('longstay.bed-closed', inp.bedId, actor, core, { reason: inp.reason })],
    audit: (inp) => ['longstay.bed-closed', inp.bedId, { reason: inp.reason }],
    example: { input: { bedId: 'ls-m2-bed-10', reason: 'repair' } },
  }),
  write({
    name: 'ospeli_longstay_bed_reopen',
    summary: 'Reopen a closed bed on one of the two wards, so it counts as open again.',
    roles: NURSES, input: { required: ['bedId'], properties: { bedId: BED } },
    check: async (core, inp, ev_, w) => { if (!w.beds.get(inp.bedId).closed) throw conflict(`${bedWord(inp.bedId)} is not closed.`); },
    make: (core, inp, actor) => [ev('longstay.bed-reopened', inp.bedId, actor, core)],
    audit: (inp) => ['longstay.bed-reopened', inp.bedId, {}],
    example: { input: { bedId: 'ls-m2-bed-10' }, needs: 'A closed bed. ospeli_longstay_board shows which beds are closed.' },
  }),
  write({
    name: 'ospeli_longstay_undo',
    summary: `Undo your own tap on this page, within ${UNDO_MINUTES} minutes, when nothing has happened to that bed or patient since. Only the role that made the step may undo it. Nothing is erased: the step and the undo both stay in the record, and the board and measures are worked out again. People only.`,
    roles: [...new Set([...NURSES, ...PLANNERS])], agents: false, input: { required: ['seq'], properties: { seq: { type: 'integer', minimum: 1, description: 'The step to undo: its "undo.seq" on ospeli_longstay_board.' } } },
    check: async (core, inp, events, w, { actor }) => {
      const e = events.find((x) => x.seq === inp.seq);
      if (!e || !UNDOABLE[e.type]) throw new CommandError('not-found', 'There is no step with that number to undo. ospeli_longstay_board gives "undo.seq" where an undo is possible.');
      if (w.undone.has(e.seq)) throw conflict('That step is already undone.');
      if (e.actorRole !== actor.role) throw new CommandError('forbidden', 'Only the role that made that step can undo it here.');
      if (Date.parse(core.now()) - Date.parse(e.at) > UNDO_MINUTES * MIN) throw conflict(`Too late to undo: only within ${UNDO_MINUTES} minutes.`);
      const later = events.some((x) => x.seq > e.seq && UNDOABLE[x.type] && !w.undone.has(x.seq) && touches(x).some((k) => touches(e).includes(k)));
      if (later) throw conflict('Something has happened to that bed or patient since, so it cannot be undone here.');
    },
    make: (core, inp, actor, w, events) => { const e = events.find((x) => x.seq === inp.seq); return [ev('longstay.undone', e.subject, actor, core, { seq: inp.seq, undid: e.type })]; },
    audit: (inp) => ['longstay.undone', String(inp.seq), { seq: inp.seq }],
    example: { input: { seq: 1 }, needs: 'A step you saved in the last 10 minutes. ospeli_longstay_board gives "undo.seq".' },
  }),
  write({
    name: 'ospeli_longstay_guide_set',
    summary: 'Switch the long-stay guide on or off for this site. The guide is two fixed rules (past the planned date with no wait recorded; long past it with no open follow-up action) that suggest; a person decides. With it off everything else works the same. People only.',
    roles: GUIDE_ROLES, agents: false, input: { required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    check: async (core, inp, events) => { if (guideOn(events) === inp.on) throw conflict(`The guide is already ${inp.on ? 'on' : 'off'}.`); },
    make: (core, inp, actor) => [ev('longstay.guide-set', GUIDE_SUBJECT, actor, core, { on: inp.on })],
    audit: (inp) => ['longstay.guide-set', GUIDE_SUBJECT, { on: inp.on }],
    example: { input: { on: false } },
  }),
];

// Examples that need a record in place: open an admission (and admit, plan, leave) with the commands.
export async function prepareExample(core, command, { run }) {
  const n = command.name;
  if (!/^ospeli_longstay_(admit|planned_set|wait_set|leave_out|leave_back|left|bed_reopen|undo)$/.test(n)) return {};
  const board = () => run('ospeli_longstay_board', { limit: 200 }, 'mh-nurse');
  if (n === 'ospeli_longstay_bed_reopen') {
    const free = (await board()).beds.find((b) => !b.closed && !b.code);
    await run('ospeli_longstay_bed_close', { bedId: free.id, reason: 'repair' }, 'mh-nurse');
    return { bedId: free.id };
  }
  if (n === 'ospeli_longstay_undo') { const free = (await board()).beds.find((b) => !b.closed && !b.code); const o = await run('ospeli_longstay_bed_close', { bedId: free.id, reason: 'clean' }, 'mh-nurse'); return { seq: o.events[0] }; }
  const { code } = await run('ospeli_codes_open', { kind: CODE_KIND, service: 'community', source: 'referral' }, 'mh-nurse');
  let free = (await board()).beds.find((b) => !b.closed && !b.code);
  if (!free) { const full = (await board()).beds.find((b) => b.code); await run('ospeli_longstay_left', { code: full.code, to: 'other' }, 'mh-nurse'); free = full; }
  if (n === 'ospeli_longstay_admit') return { code, bedId: free.id };
  await run('ospeli_longstay_admit', { code, bedId: free.id }, 'mh-nurse');
  if (n === 'ospeli_longstay_wait_set') await run('ospeli_longstay_planned_set', { code, date: localDate(core.now()) }, 'mh-nurse');
  const dueBack = new Date(Date.parse(core.now()) + 4 * HOUR).toISOString();
  if (n === 'ospeli_longstay_leave_back') await run('ospeli_longstay_leave_out', { code, place: 'home', dueBack }, 'mh-nurse');
  if (n === 'ospeli_longstay_leave_out') return { code, dueBack };
  return { code };
}

// ---- synthetic history: thirty days of Example General Hospital's two fictional wards ----
// Entirely fictional, generic patterns only. An opening census at the window start (stays that
// began weeks or months earlier, carried as "since"), most beds full, a few admissions and
// leavings in the window, planned dates on a share of stays with some passed and a named wait,
// leave periods of hours with a place and a due-back time, one bed closed for a few days, and one
// bed left free at the end.
export function seed({ r, startMs, endMs, events }) {
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t <= endMs && t >= startMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  let next = Number(nextCodeId(events.map((e) => ({ type: e.type, subject: e.subject }))).slice(3));
  next = Math.max(next, 7001); // well clear of codes other modules, examples and tests name
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const nurse = () => r.pick(NURSES);
  const free = BEDS.filter((b) => b.id !== 'ls-m2-bed-10' && b.id !== 'ls-m1-bed-12'); // bed 10 of M2 closed for a while; bed 12 of M1 kept free at the end
  push(startMs + 5 * MIN, 'longstay.guide-set', GUIDE_SUBJECT, 'mh-ward-manager', { on: true });
  push(startMs + 3 * DAY, 'longstay.bed-closed', 'ls-m2-bed-10', 'mh-ward-manager', { reason: 'repair' });
  push(startMs + 7 * DAY, 'longstay.bed-reopened', 'ls-m2-bed-10', 'mh-ward-manager');
  const stayOn = (bed, t0, census) => {
    // One stay in a bed from t0; returns when the bed is free again (or Infinity if still in).
    const code = `pc-${String(next++).padStart(5, '0')}`;
    const from = r.weighted([['community', 3], ['ed', 2], ['acute-ward', 2], ['other-hospital', 1]]);
    push(t0, 'code.opened', code, nurse(), { kind: CODE_KIND, service: from, source: from === 'other-hospital' ? 'transfer-in' : 'referral' });
    push(t0 + 1000, 'code.stage', code, nurse(), { stage: 'ls.waiting' });
    const admitted = census ? t0 - r.int(10, 160) * DAY : t0 + r.lognormal(6 * HOUR, 0.6);
    push(Math.max(t0 + 2000, census ? t0 + 2000 : admitted), 'longstay.admitted', code, nurse(), { bedId: bed.id, ...(census ? { since: new Date(admitted).toISOString() } : {}) });
    const inAt = census ? t0 + 2000 : admitted;
    const stayLen = r.lognormal(census ? 70 * DAY : 35 * DAY, 0.5);
    const leaveAt = Math.max(admitted + stayLen, inAt + r.lognormal(9 * DAY, 0.6));
    // A planned date on most stays, set some days in; for a share it passes and a named wait follows.
    let plannedMs = null;
    if (r.chance(0.75)) {
      const delayed = r.chance(0.45);
      plannedMs = delayed ? Math.max(admitted + 3 * DAY, Math.min(leaveAt, endMs) - r.lognormal(12 * DAY, 0.7)) : leaveAt - r.int(0, 1) * DAY;
      const setAt = Math.max(inAt + HOUR, Math.min(plannedMs - 3 * DAY, endMs - 2 * DAY));
      push(setAt, 'longstay.planned-set', code, r.pick(PLANNERS), { date: day(plannedMs) });
      if (delayed && plannedMs + 2 * DAY < leaveAt) push(Math.min(Math.max(setAt + HOUR, plannedMs + r.int(1, 3) * DAY), leaveAt - HOUR), 'longstay.wait-set', code, r.pick(PLANNERS),
        { waitType: r.weighted([['placement', 5], ['funding', 3], ['housing', 3], ['community-support', 3], ['placement-assessment', 2], ['family-carer', 1], ['home-area-bed', 1], ['outside-decision', 1], ['other', 1]]) });
    }
    // Leave: a few periods of hours, with a place and a due-back time; most back on time.
    for (let t = inAt + r.lognormal(5 * DAY, 0.6); t < Math.min(leaveAt, endMs) - DAY; t += Math.max(DAY, r.lognormal(6 * DAY, 0.6))) {
      if (!r.chance(0.6)) continue;
      const due = t + r.int(3, 10) * HOUR;
      push(t, 'longstay.leave-out', code, nurse(), { bedId: bed.id, place: r.weighted([['home', 4], ['family', 3], ['community', 3], ['other', 1]]), dueBack: new Date(due).toISOString() });
      push(due + r.int(-60, 90) * MIN, 'longstay.leave-back', code, nurse(), { bedId: bed.id });
    }
    if (leaveAt >= endMs) return Infinity;
    push(leaveAt, 'longstay.left', code, nurse(), { bedId: bed.id, to: r.weighted([['home', 4], ['placement', 3], ['other-hospital', 1], ['other', 1]]) });
    return leaveAt + r.lognormal(1 * DAY, 0.5);
  };
  for (const bed of free) {
    let t = startMs + r.int(1, 60) * MIN;
    let census = r.chance(0.92);
    if (!census) t += r.int(1, 6) * DAY;
    while (t < endMs - DAY) {
      const freeAt = stayOn(bed, t, census);
      census = false;
      t = freeAt;
    }
  }
  return out;
}
