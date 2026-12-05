// Maternity and children's flow (area A7): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// A stay on the maternity unit is a shared patient code with a stage timeline (core/codes.js,
// ospeli_codes_*): opened on arrival in the assessment area, moved to a birthing room, a postnatal
// bed and "Ready to go home", and closed when the patient leaves. This module writes no code
// command of its own. Its own commands: the flow board (a read), the unit's counts (birthing rooms
// open, neonatal care spaces open and in use: counts a person declares) and the guide switch.
//
// Operations only: stages, places, times and counts. No clinical observation, no obstetric
// decision, no partograph, no dose, no risk score, no priority. A patient is a code ("Patient
// P5012"); two codes are never matched as one person. Measures the unit's flow, never a midwife
// or nurse. Nothing here calls a model. Every event records the role, never a person.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, WRITE_STATUS, EVENT_SEQS, PROPOSAL_OUT, isSynthetic, MIN, HOUR, DAY,
} from '../../core/kit.js';
import { currentWords, roleById } from '../../core/model.js';
import { CODE_EVENT_TYPES, deriveCodes, codeLabel, nextStages, localDate } from '../../core/codes.js';
import { deriveBoard, countStates } from '../../core/beds.js';
import {
  CODE_KIND, SERVICE, GUIDE_SUBJECT, CAPACITY_EVENT, GUIDE_EVENT, WENT_HOME, OPENED_IN_ERROR, COLUMNS, STAGES, BACK_TO, UNDO_MINUTES, COUNT_KEYS, COUNTS_OLD_HOURS, GUIDE_RULES,
  guideOn, isMaternityUnit, countsAt, boardOf, assessmentWait, readyToLeft, careSpaceOccupancy, flowCounts, guideSuggestions,
} from './logic.js';

export const id = 'maternity';
export const PREFIX = 'ospeli_maternity_';
export const EVENT_PREFIX = 'maternity.';

const FLOW_ROLES = ['midwife-in-charge', 'bed-manager'];
const COUNT_ROLES = ['midwife-in-charge', 'neonatal-nic', 'bed-manager'];
const GUIDE_ROLES = ['bed-manager', 'ops-manager'];

export const CODE_CLOSE_REASONS = [WENT_HOME];
export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Maternity stay', services: { [SERVICE]: 'Maternity unit' }, sources: ['walk-in', 'referral', 'transfer-in'], placeTypes: ['ward'],
    openRoles: FLOW_ROLES, stageRoles: FLOW_ROLES, closeRoles: FLOW_ROLES, stages: STAGES, openStage: 'assessment' },
];

const NO_TARGET = 'No target set: track the trend.';
export const KPIS = [
  { id: 'assessment-wait', name: 'Wait in the assessment area', unit: 'minutes',
    definition: 'Minutes from arrival (the stay opened in the assessment area) to leaving the assessment area (moved to a birthing room or a postnatal bed, ready to go home, or left the unit), median, for stays that left the assessment area in the period. Shown with the number still waiting there now.',
    counts: 'Stays on the unit that left the assessment area in the period.', outOf: 'None (a median).',
    leavesOut: `Stays opened in error; a move taken back within ${UNDO_MINUTES} minutes (a correction: the time stays with the place before); patients still waiting (counted beside the median).`,
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'ready-to-left', name: 'Ready to go home to leaving', unit: 'minutes',
    definition: 'Minutes from the last "Ready to go home" to the stay closed as "Went home", median, for stays that went home in the period.',
    counts: 'Stays closed as "Went home" in the period that were marked ready to go home first.', outOf: 'None (a median).',
    leavesOut: 'Stays that went home without being marked ready (counted beside it), stays that moved to other care, and patients still ready to go home (counted beside it).',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'care-space-occupancy', name: 'Neonatal care space occupancy, average over the period', unit: '%',
    definition: 'Care-space-hours in use divided by care-space-hours open and staffed, from the counts the neonatal unit declares (each count holds until the next). An average over the period, so it can differ from the count now; it can pass 100% when more care spaces are in use than open.',
    counts: 'Care-space-hours in use, as declared.', outOf: 'Care-space-hours open and staffed, as declared.',
    leavesOut: 'The part of the period before the first declared count (its hours are shown).',
    source: 'local definition', target: null, targetText: NO_TARGET },
];
const PLANNED = [
  { id: 'children-ward', name: 'Children\'s ward and neonatal unit as their own boards', note: 'Planned, not built yet: the example hospital has one maternity ward; the neonatal unit is shown as counts.' },
  { id: 'transfers', name: 'Transfers in and out, with reason category', note: 'Planned, not built yet.' },
  { id: 'closures', name: 'Closures to admissions log, with reason and the deciding role', note: 'Planned, not built yet.' },
  { id: 'mother-baby', name: 'Mother and baby codes kept together across moves', note: 'Planned, not built yet.' },
];
const NOT_FOR = 'Not for clinical decisions: Ospeli does not assess labour, decide or rank who is seen or moved, or judge whether a baby is accepted. Holds no names, dates of birth or record numbers: a patient is a code. Measures the unit\'s flow, never a midwife or nurse.';
const OFFLINE = 'No connection needed: this works on the phone and keeps what you save.';

// ---- the record, read once per call ----
const READ_TYPES = [...new Set([...CODE_EVENT_TYPES, CAPACITY_EVENT, GUIDE_EVENT])];
const BED_TYPES = ['bed.allocated', 'bed.allocation-cancelled', 'bed.back-in-service', 'bed.clean-started', 'bed.clean-stopped', 'bed.cleaned', 'bed.out-of-service', 'bed.requested', 'bed.vacated',
  'patient.admitted', 'patient.discharged', 'patient.expected-discharge', 'patient.expected-discharge-cancelled', 'ae.decision-to-admit'];
async function state(core) {
  const [events, ents] = await Promise.all([core.events({ type: READ_TYPES }), core.listEntities()]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const units = ents.filter(isMaternityUnit).sort((a, b) => (a.id < b.id ? -1 : 1));
  return { events, ents, units, now: core.now(), offsetMinutes, d: deriveCodes(events, { packs: [{ id, CODE_KINDS, CODE_CLOSE_REASONS }] }) };
}
const unitName = (u) => currentWords(u.name);
function unitOr(st, unitId, { need = false } = {}) {
  if (unitId == null) {
    if (!st.units.length && need) throw new CommandError('conflict', 'This site has no maternity unit set up: no ward is marked as one.');
    return st.units[0] || null;
  }
  const u = st.units.find((x) => x.id === unitId);
  if (!u) throw new CommandError('not-found', `No maternity unit with that id. Units: ${st.units.map((x) => x.id).join(', ') || 'none on this site'}.`, { units: st.units.map((x) => x.id) });
  return u;
}
const defaultUnitId = async (core, input) => input.unitId || (await core.listEntities('ward')).filter(isMaternityUnit).sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id || null;
const hhmm = (st, iso) => (iso ? new Date(Date.parse(iso) + st.offsetMinutes * MIN).toISOString().slice(11, 16) : null);

const NULLABLE = (t) => ({ type: [t, 'null'] });
const UNIT = { ...ID, description: 'The maternity unit\'s ward id, for example ward-c1. Leave out for the first maternity unit of the site. ospeli_maternity_board lists the units.' };
const COUNT = (what) => ({ type: 'integer', minimum: 0, maximum: 99, description: what });
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was counted in the period.' },
  n: NULLABLE('integer'), waiting: NULLABLE('integer'), notMarked: NULLABLE('integer'), numerator: NULLABLE('number'), denominator: NULLABLE('number'), uncountedHours: NULLABLE('number'),
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };
const STAY_OUT = { type: 'object', required: ['code', 'label', 'stage', 'since', 'minutes'], properties: {
  code: { type: 'string' }, label: { type: 'string', description: 'What to call the patient on screen, for example "Patient P5012". Never a name.' },
  stage: { type: 'string' }, stageWord: { type: 'string' }, since: TIME, sinceClock: { type: 'string', description: 'The time the patient came to this place, HH:MM at the site.' },
  minutes: { type: 'integer', description: 'Minutes in this place so far.' }, nextStages: { type: 'array', items: { type: 'string' }, description: 'Stages that may be marked next (ospeli_codes_stage).' },
  backTo: { type: ['string', 'null'], description: 'The stage that puts the patient back where they were before (an undo, within the undo window), or null.' },
  backWord: NULLABLE('string') } };
const SUGGESTION = { type: 'object', required: ['rule', 'id', 'text', 'why', 'basis'], properties: {
  rule: { type: 'string' }, id: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' }, basis: { type: 'string' }, tell: { type: 'string', description: 'The role this is for (a role, never a person).' }, tellName: { type: 'string' }, code: { type: 'string' } } };

// ---- the board ----
async function board(core, input) {
  const st = await state(core);
  const unit = unitOr(st, input.unitId);
  const days = input.days ?? 7;
  const until = st.now; const since = new Date(Date.parse(until) - days * DAY).toISOString();
  const synthetic = await isSynthetic(core);
  const on = guideOn(st.events);
  const base = { asOf: st.now, synthetic, units: st.units.map((u) => ({ id: u.id, name: unitName(u) })), notFor: NOT_FOR, offlineNote: OFFLINE, planned: PLANNED.map((x) => ({ ...x })) };
  if (!unit) {
    return { ...base, unit: null, columns: [], capacity: null, counts: null, kpis: [], guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: [] }, total: 0, truncated: false,
      note: 'No maternity unit on this site yet: no ward is marked as one. An example hospital made before this page has none.' };
  }
  const cols = boardOf(st.d, { unitId: unit.id, now: st.now });
  const limit = input.limit ?? 50;
  const short = input.format === 'short';
  let total = 0; let truncated = false;
  const stageWord = Object.fromEntries(STAGES.map((s) => [s.id, s.word]));
  const kind = st.d.kinds.get(CODE_KIND);
  const columns = cols.map((c) => {
    total += c.stays.length;
    const list = c.stays.slice(0, limit);
    if (c.stays.length > limit) truncated = true;
    return { id: c.id, word: c.word, short: c.short, count: c.stays.length,
      stays: short ? [] : list.map((s) => {
        const code = st.d.codes.get(s.code);
        const prev = code.stages.at(-2);
        const fresh = prev && (Date.parse(st.now) - Date.parse(code.stageAt)) <= UNDO_MINUTES * MIN;
        const back = fresh ? BACK_TO[COLUMNS.find((x) => x.stages.includes(prev.stage))?.id] : null;
        return { code: s.code, label: codeLabel(s.code), stage: s.stage, stageWord: stageWord[s.stage] || s.stage, since: s.since, sinceClock: hhmm(st, s.since), minutes: s.minutes,
          nextStages: nextStages(kind, code).map((x) => x.id), backTo: back || null, backWord: back ? stageWord[back] : null };
      }) };
  });
  // Counts declared by a person, and the postnatal ward's beds from the bed board (read only).
  const counts = countsAt(st.events, unit.id);
  const inLabour = cols.find((c) => c.id === 'birthing-room').stays.length;
  const beds = st.ents.filter((e) => e.type === 'bed' && e.parentId === unit.id);
  let bedCounts = null;
  if (beds.length) {
    const bedEvents = await core.events({ type: BED_TYPES });
    const b = countStates([...deriveBoard(beds, bedEvents).beds.values()]);
    bedCounts = { total: beds.length, occupied: b.occupied + b['expected-discharge'] + b.allocated, free: b.available, toClean: b.vacated + b.cleaning, outOfService: b['out-of-service'] };
  }
  const ageHours = counts ? (Date.parse(st.now) - Date.parse(counts.at)) / HOUR : null;
  const capacity = {
    roomsOpen: counts?.roomsOpen ?? null, roomsInUse: inLabour, spacesOpen: counts?.spacesOpen ?? null, spacesInUse: counts?.spacesInUse ?? null,
    spacesFree: counts ? counts.spacesOpen - counts.spacesInUse : null, declaredAt: counts?.at ?? null, declaredClock: hhmm(st, counts?.at), declaredBy: counts ? (roleById(counts.byRole)?.name || null) : null,
    old: counts ? ageHours >= COUNTS_OLD_HOURS : null, postnatalBeds: bedCounts };
  const p = { since, until, unitId: unit.id };
  const aw = assessmentWait(st.d, p); const rl = readyToLeft(st.d, p); const co = careSpaceOccupancy(st.events, p);
  const kpiDef = (k) => { const x = KPIS.find((y) => y.id === k); return short ? {} : { definition: x.definition, counts: x.counts, outOf: x.outOf, leavesOut: x.leavesOut, source: x.source, targetText: x.targetText }; };
  const kpis = [
    { id: 'assessment-wait', name: KPIS[0].name, unit: 'minutes', value: aw.value, n: aw.n, waiting: aw.waiting, ...kpiDef('assessment-wait') },
    { id: 'ready-to-left', name: KPIS[1].name, unit: 'minutes', value: rl.value, n: rl.n, notMarked: rl.notMarked, waiting: rl.waiting, ...kpiDef('ready-to-left') },
    { id: 'care-space-occupancy', name: KPIS[2].name, unit: '%', value: co.value == null ? null : Math.round(co.value * 1000) / 10, numerator: co.numerator, denominator: co.denominator, uncountedHours: co.uncountedHours, ...kpiDef('care-space-occupancy') },
  ];
  const suggestions = on ? guideSuggestions({ board: cols, counts, nowMs: Date.parse(st.now) }).map((s) => ({ ...s, tellName: roleById(s.tell)?.name || s.tell })) : [];
  const today = localDate(st.now, st.offsetMinutes);
  const startToday = new Date(Date.parse(`${today}T00:00:00.000Z`) - st.offsetMinutes * MIN).toISOString();
  return {
    ...base, unit: { id: unit.id, name: unitName(unit) }, period: { since, until, days }, columns, capacity,
    today: flowCounts(st.d, { since: startToday, until: st.now, unitId: unit.id }), flow: flowCounts(st.d, p),
    kpis, guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    picks: { sources: { 'walk-in': 'Walked in', referral: 'Referred in', 'transfer-in': 'Transfer in' }, leave: [WENT_HOME, 'Moved to other care', OPENED_IN_ERROR], undoMinutes: UNDO_MINUTES },
    total, truncated,
  };
}

// ---- the counts: birthing rooms open, neonatal care spaces open and in use ----
function decideCounts(st, input) {
  const unit = unitOr(st, input.unitId, { need: true });
  const given = COUNT_KEYS.filter((k) => input[k] !== undefined);
  if (!given.length) throw new CommandError('invalid-input', `Send at least one count: ${COUNT_KEYS.join(', ')}. For example { "spacesInUse": 6 }.`);
  const cur = countsAt(st.events, unit.id);
  if (!cur && given.length < COUNT_KEYS.length) throw new CommandError('invalid-input', `This unit has no counts yet, so send all three the first time: ${COUNT_KEYS.join(', ')}.`, { missing: COUNT_KEYS.filter((k) => input[k] === undefined) });
  if (input.seenAt !== undefined && (cur?.at ?? null) !== input.seenAt) throw new CommandError('conflict', 'The counts changed since you opened them. Read them again (ospeli_maternity_board).', { declaredAt: cur?.at ?? null });
  const next = Object.fromEntries(COUNT_KEYS.map((k) => [k, input[k] !== undefined ? input[k] : cur[k]]));
  const same = cur && COUNT_KEYS.every((k) => cur[k] === next[k]);
  return { unit, next, same };
}

const ev = (type, subject, actor, core, data) => ({ type, subject, actorRole: actor.role, at: core.now(), data });

export const COMMANDS = [
  {
    name: 'ospeli_maternity_board',
    summary: 'The maternity unit\'s flow board now: each place (waiting in the assessment area, in a birthing room, in a postnatal bed, ready to go home) with the patients in it by code ("Patient P5012", never a name) and how long they have been there; birthing rooms open and in use; neonatal care spaces open, in use and free as last declared; the postnatal ward\'s beds from the bed board; arrivals and leavings today; three measures with definitions and sources; and the guide\'s suggestions with their basis (empty while the guide is off). Moves are marked with ospeli_codes_stage, arrivals with ospeli_codes_open, leaving with ospeli_codes_close. Places, times and counts only: no clinical detail. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      unitId: UNIT,
      days: { type: 'integer', minimum: 1, maximum: 30, description: 'The period for the measures: the last this many days. Default 7.' },
      format: FORMAT('counts and measure values only, no patient list and no definitions', 'with each patient by code and each measure\'s definition'),
      limit: LIMIT(50, 200, 'patients in each place') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'unit', 'units', 'columns', 'capacity', 'kpis', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, unit: { type: ['object', 'null'] }, units: { type: 'array' }, period: { type: 'object' },
      columns: { type: 'array', items: { type: 'object', required: ['id', 'word', 'count', 'stays'], properties: { id: { type: 'string' }, word: { type: 'string' }, short: { type: 'string' }, count: { type: 'integer' }, stays: { type: 'array', items: STAY_OUT } } } },
      capacity: { type: ['object', 'null'], description: 'Birthing rooms open (declared) and in use (from the board); neonatal care spaces open, in use and free (declared, with when and by which role); the postnatal ward\'s beds from the bed board (read only).' },
      today: { type: 'object' }, flow: { type: 'object' }, kpis: { type: 'array', items: KPI_OUT },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array', items: SUGGESTION } } },
      picks: { type: 'object' }, planned: { type: 'array' }, notFor: { type: 'string' }, offlineNote: { type: 'string' }, note: { type: 'string' }, total: TOTAL, truncated: TRUNCATED } },
    wardOf: defaultUnitId,
    async run(core, input) { return board(core, input); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_maternity_counts_set',
    summary: 'Declare the unit\'s counts: birthing rooms open (staffed and usable), neonatal care spaces open (staffed), and neonatal care spaces in use. Numbers only, never names. Send the ones that changed; the others are kept (all three the first time). The same counts again write nothing. Ospeli records the counts; it does not decide whether a baby or a patient is accepted.',
    kind: 'write', roles: COUNT_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, properties: {
      unitId: UNIT,
      roomsOpen: COUNT('Birthing rooms open and staffed now.'),
      spacesOpen: COUNT('Neonatal care spaces open and staffed now.'),
      spacesInUse: COUNT('Neonatal care spaces with a baby in them now. May be more than open (shown as over).'),
      seenAt: { ...TIME, description: 'Optional: declaredAt of the counts the caller last saw. If they changed since, the command is refused (conflict).' } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, roomsOpen: { type: 'integer' }, spacesOpen: { type: 'integer' }, spacesInUse: { type: 'integer' },
      previous: { type: ['object', 'null'], description: 'The counts before this change (for an undo), or null.' }, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    wardOf: defaultUnitId,
    target: (input) => ({ id: `counts-${input.unitId || 'unit'}`, word: 'counts' }),
    async precheck(core, input) { decideCounts(await state(core), input); },
    async run(core, input, { actor }) {
      let res = null; let prev = null;
      const recs = await core.appendChecked(async (events) => {
        const st = { ...(await state(core)), events: events.filter((e) => READ_TYPES.includes(e.type)) };
        res = decideCounts(st, input);
        prev = countsAt(st.events, res.unit.id);
        return res.same ? [] : [ev(CAPACITY_EVENT, res.unit.id, actor, core, res.next)];
      });
      if (recs.length) await core.recordAs(actor, CAPACITY_EVENT, res.unit.id, res.next);
      return { status: 'done', unitId: res.unit.id, ...res.next, previous: prev ? Object.fromEntries(COUNT_KEYS.map((k) => [k, prev[k]])) : null, events: recs.map((r) => r.seq) };
    },
    example: { input: { spacesInUse: 6 } },
  },
  {
    name: 'ospeli_maternity_guide_set',
    summary: 'Switch the maternity guide on or off for this site. The guide is three fixed rules (several waiting long in the assessment area, neonatal care spaces nearly full, ready to go home and still here) that suggest; a person decides. With it off everything else works the same. People only.',
    kind: 'write', roles: GUIDE_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: GUIDE_EVENT })) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === GUIDE_EVENT)) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev(GUIDE_EVENT, GUIDE_SUBJECT, actor, core, { on: input.on })];
      });
      await core.recordAs(actor, GUIDE_EVENT, GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// Every example runs as written on a fresh example hospital (it has counts and a maternity ward).
export async function prepareExample() { return {}; }

// ---- synthetic history: thirty days of Example General Hospital's maternity unit ----
// Entirely fictional, generic patterns only: arrivals through the day and night in the assessment
// area; most move to a birthing room then a postnatal bed, some go home from assessment, some go to
// a postnatal bed without a birthing room; "Ready to go home" some hours before leaving; now and then
// a move taken back a moment later (a correction). Counts declared at each shift change by the
// midwife in charge (birthing rooms) and the neonatal unit nurse in charge (care spaces).
export function seed({ r, startMs, endMs, entities, events = [] }) {
  const unit = entities.filter(isMaternityUnit).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  if (!unit || !site) return [];
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { if (t < endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  // Codes are numbered after any the history already holds, and from 5001 at least.
  let n = 5000;
  for (const e of events) { const m = e.type === 'code.opened' ? /^pc-(\d+)$/.exec(e.subject) : null; if (m) n = Math.max(n, Number(m[1])); }
  push(startMs + 5 * MIN, GUIDE_EVENT, GUIDE_SUBJECT, 'bed-manager', { on: true });

  // Counts at each shift change (07:30 and 19:30 at the site), by role.
  const off = site.utcOffsetMinutes;
  let rooms = 4; let spacesOpen = 10; let inUse = 6;
  const firstDay = Math.floor((startMs + off * MIN) / DAY) * DAY - off * MIN;
  for (let day = firstDay; day < endMs; day += DAY) {
    for (const hh of [7.5, 19.5]) {
      const t = day + hh * HOUR;
      if (t < startMs + 10 * MIN) continue;
      rooms = r.weighted([[4, 6], [3, 2], [5, 2]]);
      spacesOpen = r.weighted([[10, 6], [9, 2], [8, 2]]);
      inUse = Math.max(3, Math.min(spacesOpen, inUse + r.int(inUse > 7 ? -2 : -1, inUse < 6 ? 2 : 1)));
      push(t, CAPACITY_EVENT, unit.id, 'midwife-in-charge', { roomsOpen: rooms, spacesOpen, spacesInUse: inUse });
      push(t + 20 * MIN, CAPACITY_EVENT, unit.id, 'neonatal-nic', { roomsOpen: rooms, spacesOpen, spacesInUse: Math.min(spacesOpen, inUse + r.int(0, 1)) });
    }
  }

  // Stays: about seven arrivals a day, round the clock.
  for (let t = startMs + HOUR; t < endMs;) {
    t += r.lognormal(3.2, 0.6) * HOUR;
    if (t >= endMs) break;
    const code = `pc-${String(++n).padStart(5, '0')}`;
    const role = r.chance(0.85) ? 'midwife-in-charge' : 'bed-manager';
    const source = r.weighted([['walk-in', 5], ['referral', 3.5], ['transfer-in', 1.5]]);
    push(t, 'code.opened', code, role, { kind: CODE_KIND, service: SERVICE, source, placeId: unit.id });
    push(t, 'code.stage', code, role, { stage: 'assessment', placeId: unit.id });
    let at = t + Math.min(6 * HOUR, r.lognormal(45, 0.7) * MIN);
    const path = r.weighted([[['birthing-room', 'postnatal', 'ready-home'], 55], [['ready-home'], 20], [['postnatal', 'ready-home'], 25]]);
    const stay = { labour: () => r.lognormal(6, 0.5) * HOUR, postnatal: () => r.lognormal(28, 0.5) * HOUR, ready: () => r.lognormal(2.5, 0.6) * HOUR };
    let last = 'assessment'; let lastAt = t;
    for (const stage of path) {
      // Now and then a move is taken back a moment later (a correction), then made properly.
      if (r.chance(0.03) && stage !== 'birthing-room' && last !== 'birthing-room' && at - 15 * MIN > lastAt + MIN) {
        push(at - 15 * MIN, 'code.stage', code, 'midwife-in-charge', { stage: 'birthing-room', placeId: unit.id });
        push(at - 13 * MIN, 'code.stage', code, 'midwife-in-charge', { stage: BACK_TO[last], placeId: unit.id });
      }
      push(at, 'code.stage', code, 'midwife-in-charge', { stage, placeId: unit.id });
      last = stage; lastAt = at;
      at += stage === 'birthing-room' ? stay.labour() : stage === 'postnatal' ? stay.postnatal() : stay.ready();
    }
    push(at, 'code.closed', code, 'midwife-in-charge', { reason: r.chance(0.95) ? WENT_HOME : 'Moved to other care' });
  }
  return out;
}

// ---- KPI counting for a chosen period (ospeli/ospeli#262) ----
// The board's own measures over [since, until) for the unit the board opens on with no unit picked
// (the first maternity unit by id), rounded as the board shows them; unitId says which. A site with
// no maternity unit gives null (no data). core/kpi-registry.js reads this; no KPI definition above changes.
function maternityKpi(kpiId) {
  return (events, { since, until, entities = [] }) => {
    const unit = entities.filter(isMaternityUnit).sort((a, b) => (a.id < b.id ? -1 : 1))[0] || null;
    if (!unit) return { value: null, numerator: null, denominator: null, n: 0, unitId: null };
    const evs = events.filter((e) => READ_TYPES.includes(e.type));
    const p = { since, until, unitId: unit.id };
    if (kpiId === 'care-space-occupancy') {
      const co = careSpaceOccupancy(evs, p);
      return { value: co.value == null ? null : Math.round(co.value * 1000) / 10, numerator: co.numerator, denominator: co.denominator, uncountedHours: co.uncountedHours, unitId: unit.id };
    }
    const d = deriveCodes(evs, { packs: [{ id, CODE_KINDS, CODE_CLOSE_REASONS }] });
    const v = kpiId === 'assessment-wait' ? assessmentWait(d, p) : readyToLeft(d, p);
    return { ...v, numerator: null, denominator: null, unitId: unit.id };
  };
}
export const KPI_COMPUTE = Object.fromEntries(KPIS.map((k) => [k.id, maternityKpi(k.id)]));
