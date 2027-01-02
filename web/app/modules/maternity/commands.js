// Maternity and children's flow (area A7): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// A stay on the maternity unit is a shared patient code with a stage timeline (core/codes.js,
// ospeli_codes_*): opened on arrival in the assessment area, moved to a birthing room, a postnatal
// bed and "Ready to go home", and closed when the patient leaves. This module writes no code
// command of its own. Its own commands: the flow board (a read), the unit's counts (birthing rooms
// open, neonatal care spaces open and in use: counts a person declares), the guide switch, and
// (slice 2) closures to admissions: close with a reason and the role that decided, reopen, take a
// slip back within the undo window, and the closures log with "Unit closure hours".
//
// Operations only: stages, places, times and counts. No clinical observation, no obstetric
// decision, no partograph, no dose, no risk score, no priority. A patient is a code ("Patient
// P5012"); two codes are never matched as one person. Measures the unit's flow, never a midwife
// or nurse. Nothing here calls a model. Every event records the role, never a person.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, WRITE_STATUS, EVENT_SEQS, PROPOSAL_OUT, isSynthetic, page, MIN, HOUR, DAY,
} from '../../core/kit.js';
import { currentWords, roleById } from '../../core/model.js';
import { CODE_EVENT_TYPES, deriveCodes, codeLabel, nextStages, localDate } from '../../core/codes.js';
import { deriveBoard, countStates, canHold } from '../../core/beds.js';
import {
  CODE_KIND, SERVICE, GUIDE_SUBJECT, CAPACITY_EVENT, GUIDE_EVENT, WENT_HOME, OPENED_IN_ERROR, COLUMNS, STAGES, BACK_TO, UNDO_MINUTES, COUNT_KEYS, COUNTS_OLD_HOURS, GUIDE_RULES,
  guideOn, isMaternityUnit, countsAt, boardOf, assessmentWait, readyToLeft, careSpaceOccupancy, flowCounts, guideSuggestions,
  CLOSURE_STARTED, CLOSURE_ENDED, CLOSURE_TAKEN_BACK, CLOSURE_TYPES, CLOSURE_REASONS, CLOSURE_DECIDERS, closuresOf, closureHours,
  TRANSFER_OUT, TRANSFER_TAKEN_BACK, TRANSFER_TYPES, TRANSFER_REASONS, TRANSFER_PLACES, CAPACITY_REASONS, AGAIN_MINUTES, transfersOutOf, transfersForCapacity,
} from './logic.js';

export const id = 'maternity';
export const PREFIX = 'ospeli_maternity_';
export const EVENT_PREFIX = 'maternity.';

const FLOW_ROLES = ['midwife-in-charge', 'bed-manager'];
const COUNT_ROLES = ['midwife-in-charge', 'neonatal-nic', 'bed-manager'];
const GUIDE_ROLES = ['bed-manager', 'ops-manager'];
const CLOSE_ROLES = ['midwife-in-charge', 'bed-manager'];
const TRANSFER_ROLES = ['neonatal-nic', 'midwife-in-charge', 'bed-manager'];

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
  { id: 'closure-hours', name: 'Unit closure hours', unit: '%',
    definition: 'Hours the unit was closed to admissions divided by the hours in the period, for one unit, from the closures recorded (each runs from its closing to its reopening; one still in force runs to now).',
    counts: 'Hours closed to admissions in the period.', outOf: 'Hours in the period.',
    leavesOut: `Closures taken back as a slip within ${UNDO_MINUTES} minutes (counted beside it).`,
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'transfers-out-capacity', name: 'Transfers out for capacity', unit: '%',
    definition: 'Babies transferred out of the neonatal care spaces because no care space was free, divided by all babies transferred out, in the period, from the transfers out recorded. Shown with the count for each reason.',
    counts: 'Transfers out in the period with the reason "No neonatal care space free".',
    outOf: 'All transfers out in the period, whatever the reason.',
    leavesOut: `Transfers out taken back as a slip within ${UNDO_MINUTES} minutes (counted beside it). "Not enough staff to open a care space" is counted in the total and shown apart, not as capacity.`,
    source: 'local definition', target: null, targetText: NO_TARGET },
];
const PLANNED = [
  { id: 'children-ward', name: 'Children\'s ward and neonatal unit as their own boards', note: 'Planned, not built yet: the example hospital has one maternity ward; the neonatal unit is shown as counts.' },
  { id: 'transfers', name: 'Transfers in, and transfer requests and acceptance', note: 'Planned, not built yet: transfers out of the neonatal care spaces are recorded now; vehicle journeys are in Transfers and vehicles.' },
  { id: 'mother-baby', name: 'Mother and baby codes kept together across moves', note: 'Planned, not built yet.' },
];
const NOT_FOR = 'Not for clinical decisions: Ospeli does not assess labour, decide or rank who is seen or moved, or judge whether a baby is accepted. Holds no names, dates of birth or record numbers: a patient is a code. Measures the unit\'s flow, never a midwife or nurse.';
const OFFLINE = 'No connection needed: this works on the phone and keeps what you save.';

// ---- the record, read once per call ----
const READ_TYPES = [...new Set([...CODE_EVENT_TYPES, CAPACITY_EVENT, GUIDE_EVENT, ...CLOSURE_TYPES, ...TRANSFER_TYPES])];
const BED_TYPES = ['bed.allocated', 'bed.allocation-cancelled', 'bed.back-in-service', 'bed.clean-started', 'bed.clean-stopped', 'bed.cleaned', 'bed.nurse-back', 'bed.nurse-none', 'bed.out-of-service', 'bed.requested', 'bed.vacated',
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

// ---- closures to admissions ----
const roleName = (id) => (id ? roleById(id)?.name || id : null);
const closureEvents = (st) => st.events.filter((e) => CLOSURE_TYPES.includes(e.type));
function closureKpi(st, unit, p, short = false) {
  const k = closureHours(closureEvents(st), { ...p, unitId: unit.id });
  const def = KPIS.find((x) => x.id === 'closure-hours');
  return { id: def.id, name: def.name, unit: '%', value: k.value == null ? null : Math.round(k.value * 1000) / 10, numerator: k.numerator, denominator: k.denominator, n: k.n, takenBack: k.takenBack, closedNow: k.closedNow,
    ...(short ? {} : { definition: def.definition, counts: def.counts, outOf: def.outOf, leavesOut: def.leavesOut, source: def.source, targetText: def.targetText }) };
}
// The unit's closure now, and the one step an undo may take back (the latest, within the undo window).
function closureNow(st, unit) {
  const { current, last } = closuresOf(closureEvents(st), unit.id);
  const fresh = last && last.seq != null && Date.parse(st.now) - Date.parse(last.at) <= UNDO_MINUTES * MIN;
  return { closed: !!current, since: current?.from ?? null, sinceClock: hhmm(st, current?.from), reason: current?.reason ?? null, reasonWord: current ? CLOSURE_REASONS[current.reason] : null,
    decidedBy: current?.decidedBy ?? null, decidedByName: roleName(current?.decidedBy), recordedByName: roleName(current?.byRole),
    undo: fresh ? { seq: last.seq, what: last.what, at: last.at } : null };
}
const CLOSURE_OUT = { type: 'object', required: ['closed', 'since', 'reason', 'undo'], properties: {
  closed: { type: 'boolean', description: 'true while the unit is closed to admissions.' }, since: { type: ['string', 'null'] }, sinceClock: NULLABLE('string'),
  reason: NULLABLE('string'), reasonWord: NULLABLE('string'), decidedBy: NULLABLE('string'), decidedByName: NULLABLE('string'), recordedByName: NULLABLE('string'),
  undo: { type: ['object', 'null'], description: `The latest closing or reopening, while it may still be taken back (${UNDO_MINUTES} minutes): { seq, what: start | end, at }. Send seq to ospeli_maternity_closure_undo.` },
  kpi: KPI_OUT } };
function decideClosure(st, input, want) {
  const unit = unitOr(st, input.unitId, { need: true });
  const { current } = closuresOf(closureEvents(st), unit.id);
  if (want === 'close' && current) throw new CommandError('conflict', `The unit is already closed to admissions, since ${hhmm(st, current.from)} (${CLOSURE_REASONS[current.reason].toLowerCase()}). Reopen it first with ospeli_maternity_reopen.`, { since: current.from });
  if (want === 'reopen' && !current) throw new CommandError('conflict', 'The unit is not closed to admissions, so there is nothing to reopen. ospeli_maternity_board shows closure.closed.');
  return { unit, current };
}
function decideUndo(st, input) {
  const unit = unitOr(st, input.unitId, { need: true });
  const { last } = closuresOf(closureEvents(st), unit.id);
  const how = `Only the latest closing or reopening of the unit can be taken back, within ${UNDO_MINUTES} minutes. ospeli_maternity_board gives it as closure.undo.seq.`;
  if (!last || last.seq !== input.seq) throw new CommandError('conflict', `That is not a closure step that can be taken back. ${how}`);
  if (Date.parse(st.now) - Date.parse(last.at) > UNDO_MINUTES * MIN) throw new CommandError('conflict', `That step is more than ${UNDO_MINUTES} minutes old, so it stays. ${last.what === 'start' ? 'Reopen the unit with ospeli_maternity_reopen.' : 'Close the unit again with ospeli_maternity_close.'}`);
  return { unit, last };
}
// Run a closure write against the fresh log, so two tabs or a double tap cannot write twice.
async function closureWrite(core, input, actor, decide, make) {
  let res = null;
  const recs = await core.appendChecked(async (events) => {
    const st = { ...(await state(core)), events: events.filter((e) => READ_TYPES.includes(e.type)) };
    res = decide(st, input);
    return [make(res)];
  });
  return { res, recs };
}

// ---- transfers out from the neonatal care spaces ----
const transferEvents = (st) => st.events.filter((e) => TRANSFER_TYPES.includes(e.type));
function transferKpi(st, unit, p) {
  const k = transfersForCapacity(transferEvents(st), { ...p, unitId: unit.id });
  const def = KPIS.find((x) => x.id === 'transfers-out-capacity');
  return { id: def.id, name: def.name, unit: '%', value: k.value == null ? null : Math.round(k.value * 1000) / 10, numerator: k.numerator, denominator: k.denominator, n: k.denominator, takenBack: k.takenBack, byReason: k.byReason,
    definition: def.definition, counts: def.counts, outOf: def.outOf, leavesOut: def.leavesOut, source: def.source, targetText: def.targetText };
}
function decideTransfer(st, input) {
  const unit = unitOr(st, input.unitId, { need: true });
  if (!input.again) {
    const prev = transfersOutOf(transferEvents(st), unit.id).findLast((x) => !x.takenBack);
    if (prev && prev.reason === input.reason && prev.to === input.to && Date.parse(st.now) - Date.parse(prev.at) <= AGAIN_MINUTES * MIN) {
      throw new CommandError('conflict', `A baby was recorded as transferred out the same way ${Math.max(0, Math.round((Date.parse(st.now) - Date.parse(prev.at)) / MIN))} minutes ago. If this is another baby, send it again with again: true; if it was a double tap, nothing more is needed.`, { confirm: 'again', at: prev.at });
    }
  }
  return { unit };
}
function decideTransferUndo(st, input) {
  const unit = unitOr(st, input.unitId, { need: true });
  const x = transfersOutOf(transferEvents(st), unit.id).find((y) => y.seq != null && y.seq === input.seq);
  const how = `Only a transfer out recorded in the last ${UNDO_MINUTES} minutes can be taken back. ospeli_maternity_transfers gives it as undoSeq.`;
  if (!x || x.takenBack) throw new CommandError('conflict', `That is not a transfer out that can be taken back. ${how}`);
  if (Date.parse(st.now) - Date.parse(x.at) > UNDO_MINUTES * MIN) throw new CommandError('conflict', `That transfer out is more than ${UNDO_MINUTES} minutes old, so it stays.`);
  return { unit, x };
}
const TRANSFER_ROW = { type: 'object', required: ['seq', 'at', 'reason', 'to', 'forCapacity', 'undoSeq'], properties: {
  seq: { type: 'integer' }, at: TIME, clock: { type: 'string' }, date: { type: 'string' }, reason: { type: 'string' }, reasonWord: { type: 'string' }, to: { type: 'string' }, toWord: { type: 'string' },
  recordedByName: NULLABLE('string'), forCapacity: { type: 'boolean' },
  undoSeq: { type: ['integer', 'null'], description: `The seq to send to ospeli_maternity_transfer_undo while it may still be taken back (${UNDO_MINUTES} minutes), else null.` } } };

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
    return { ...base, unit: null, columns: [], capacity: null, counts: null, kpis: [], closure: null, guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: [] }, total: 0, truncated: false,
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
    const states = [...deriveBoard(beds, bedEvents).beds.values()]; const b = countStates(states);
    bedCounts = { total: beds.length, occupied: b.occupied + b['expected-discharge'] + b.allocated, free: states.filter(canHold).length, toClean: b.vacated + b.cleaning, outOfService: b['out-of-service'] };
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
  const closures = closuresOf(closureEvents(st), unit.id).closures;
  const suggestions = on ? guideSuggestions({ board: cols, counts, nowMs: Date.parse(st.now), closures }).map((s) => ({ ...s, tellName: roleById(s.tell)?.name || s.tell })) : [];
  const today = localDate(st.now, st.offsetMinutes);
  const startToday = new Date(Date.parse(`${today}T00:00:00.000Z`) - st.offsetMinutes * MIN).toISOString();
  return {
    ...base, unit: { id: unit.id, name: unitName(unit) }, period: { since, until, days }, columns, capacity,
    today: flowCounts(st.d, { since: startToday, until: st.now, unitId: unit.id }), flow: flowCounts(st.d, p),
    kpis, guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    closure: { ...closureNow(st, unit), kpi: closureKpi(st, unit, p, short) },
    picks: { sources: { 'walk-in': 'Walked in', referral: 'Referred in', 'transfer-in': 'Transfer in' }, leave: [WENT_HOME, 'Moved to other care', OPENED_IN_ERROR], undoMinutes: UNDO_MINUTES,
      closureReasons: { ...CLOSURE_REASONS }, deciders: CLOSURE_DECIDERS.map((r) => ({ id: r, name: roleName(r) })) },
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
    summary: 'The maternity unit\'s flow board now: whether the unit is closed to admissions (since when, why, which role decided); each place (waiting in the assessment area, in a birthing room, in a postnatal bed, ready to go home) with the patients in it by code ("Patient P5012", never a name) and how long they have been there; birthing rooms open and in use; neonatal care spaces open, in use and free as last declared; the postnatal ward\'s beds from the bed board; arrivals and leavings today; three measures with definitions and sources; and the guide\'s suggestions with their basis (empty while the guide is off). Moves are marked with ospeli_codes_stage, arrivals with ospeli_codes_open, leaving with ospeli_codes_close. Places, times and counts only: no clinical detail. Read-only.',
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
      closure: { anyOf: [CLOSURE_OUT, { type: 'null' }], description: 'Whether the unit is closed to admissions now, since when, why and which role decided; the step an undo may take back; and the "Unit closure hours" measure for the period. null when the site has no maternity unit.' },
      picks: { type: 'object' }, planned: { type: 'array' }, notFor: { type: 'string' }, offlineNote: { type: 'string' }, note: { type: 'string' }, total: TOTAL, truncated: TRUNCATED } },
    wardOf: defaultUnitId,
    async run(core, input) { return board(core, input); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_maternity_counts_set',
    summary: 'Declare the unit\'s counts: birthing rooms open (staffed and usable), neonatal care spaces open (staffed), and neonatal care spaces in use. Numbers only, never names. Send the ones that changed; the others are kept (all three the first time). The same counts again write nothing. Ospeli records the counts; it does not decide whether a baby or a patient is accepted. Spaces in use is people only: a person who was there counts the babies in the spaces. An agent may propose rooms and spaces open.',
    kind: 'write', roles: COUNT_ROLES, approval: true,
    // Security read, 29 Dec (#316's open entry): babies in the spaces now is seen; rooms and spaces open are a staffing declaration.
    witness: { field: 'spacesInUse', values: ['sent'], read: (input) => (input.spacesInUse != null ? 'sent' : null) },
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
    summary: 'Switch the maternity guide on or off for this site. The guide is four fixed rules (several waiting long in the assessment area, neonatal care spaces nearly full, ready to go home and still here, closed again and again for the same reason) that suggest; a person decides. With it off everything else works the same. People only.',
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
  {
    name: 'ospeli_maternity_close',
    summary: `Record that the maternity unit is closed to admissions now, with a reason picked from the list and the role that decided (a role, never a person). It stays closed until ospeli_maternity_reopen. Ospeli records the closure; it does not decide it, and arrivals can still be recorded while closed. Refused if the unit is already closed. A slip can be taken back within ${UNDO_MINUTES} minutes with ospeli_maternity_closure_undo.`,
    kind: 'write', roles: CLOSE_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['reason', 'decidedBy'], properties: {
      unitId: UNIT,
      reason: { type: 'string', enum: Object.keys(CLOSURE_REASONS), description: `Why: ${Object.entries(CLOSURE_REASONS).map(([k, w]) => `${k} (${w})`).join(', ')}.` },
      decidedBy: { type: 'string', enum: CLOSURE_DECIDERS, description: 'The role that decided the closure, for example midwife-in-charge (Charge midwife) or ops-manager. A role, never a person.' } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, closed: { type: 'boolean' }, since: TIME, reason: { type: 'string' }, decidedBy: { type: 'string' }, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    wardOf: defaultUnitId,
    target: (input) => ({ id: `closure-${input.unitId || 'unit'}`, word: 'closure' }),
    async precheck(core, input) { decideClosure(await state(core), input, 'close'); },
    async run(core, input, { actor }) {
      const data = { reason: input.reason, decidedBy: input.decidedBy };
      const { res, recs } = await closureWrite(core, input, actor, (st, i) => decideClosure(st, i, 'close'), (r) => ev(CLOSURE_STARTED, r.unit.id, actor, core, data));
      await core.recordAs(actor, CLOSURE_STARTED, res.unit.id, data);
      return { status: 'done', unitId: res.unit.id, closed: true, since: recs[0].at, ...data, events: recs.map((r) => r.seq) };
    },
    example: { input: { reason: 'neonatal-full', decidedBy: 'bed-manager' } },
  },
  {
    name: 'ospeli_maternity_reopen',
    summary: `Record that the maternity unit is open to admissions again, ending the closure in force. Refused if the unit is not closed. A slip can be taken back within ${UNDO_MINUTES} minutes with ospeli_maternity_closure_undo.`,
    kind: 'write', roles: CLOSE_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, properties: { unitId: UNIT } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, closed: { type: 'boolean' }, closedSince: TIME, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    wardOf: defaultUnitId,
    target: (input) => ({ id: `closure-${input.unitId || 'unit'}`, word: 'closure' }),
    async precheck(core, input) { decideClosure(await state(core), input, 'reopen'); },
    async run(core, input, { actor }) {
      const { res, recs } = await closureWrite(core, input, actor, (st, i) => decideClosure(st, i, 'reopen'), (r) => ev(CLOSURE_ENDED, r.unit.id, actor, core, null));
      await core.recordAs(actor, CLOSURE_ENDED, res.unit.id, {});
      return { status: 'done', unitId: res.unit.id, closed: false, closedSince: res.current.from, events: recs.map((r) => r.seq) };
    },
    example: { input: {}, needs: 'The unit closed to admissions. ospeli_maternity_board shows closure.closed; ospeli_maternity_close closes it.' },
  },
  {
    name: 'ospeli_maternity_closure_undo',
    summary: `Take back the unit's latest closing or reopening, tapped by mistake, within ${UNDO_MINUTES} minutes: a closing taken back is left out of the log and the measure; a reopening taken back means the closure runs on. Nothing is erased: the step and the undo both stay in the record. People only.`,
    kind: 'write', roles: CLOSE_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['seq'], properties: { unitId: UNIT,
      seq: { type: 'integer', minimum: 1, description: 'The step to take back: closure.undo.seq on ospeli_maternity_board.' } } },
    output: { type: 'object', required: ['status', 'closed'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, closed: { type: 'boolean' }, took: { type: 'string', enum: ['start', 'end'] }, events: EVENT_SEQS } },
    async precheck(core, input) { decideUndo(await state(core), input); },
    async run(core, input, { actor }) {
      const { res, recs } = await closureWrite(core, input, actor, decideUndo, (r) => ev(CLOSURE_TAKEN_BACK, r.unit.id, actor, core, { seq: r.last.seq }));
      await core.recordAs(actor, CLOSURE_TAKEN_BACK, res.unit.id, { seq: res.last.seq, what: res.last.what });
      return { status: 'done', unitId: res.unit.id, closed: res.last.what === 'end', took: res.last.what, events: recs.map((r) => r.seq) };
    },
    example: { input: { seq: 1 }, needs: 'A closing or reopening of the unit in the last 10 minutes. ospeli_maternity_board gives its seq as closure.undo.seq.' },
  },
  {
    name: 'ospeli_maternity_closures',
    summary: 'The closures log of the maternity unit: each closure to admissions in the period, newest first, with its start and end, hours, reason and the role that decided (never a person), and the "Unit closure hours" measure with its definition. Slips taken back are left out and counted. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      unitId: UNIT,
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days. Default 30.' },
      limit: LIMIT(50, 200, 'closures') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'unit', 'closures', 'kpi', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, unit: { type: ['object', 'null'] }, period: { type: 'object' },
      closures: { type: 'array', items: { type: 'object', required: ['closedAt', 'reopenedAt', 'hours', 'reason', 'decidedBy', 'openNow'], properties: {
        closedAt: TIME, closedClock: { type: 'string' }, closedDate: { type: 'string' }, reopenedAt: { type: ['string', 'null'], description: 'null while still closed.' }, reopenedClock: NULLABLE('string'), hours: { type: 'number' },
        reason: { type: 'string' }, reasonWord: { type: 'string' }, decidedBy: { type: 'string' }, decidedByName: { type: 'string' },
        recordedByName: { type: 'string' }, reopenedByName: NULLABLE('string'), openNow: { type: 'boolean' } } } },
      kpi: { anyOf: [KPI_OUT, { type: 'null' }] }, note: { type: 'string' }, total: TOTAL, truncated: TRUNCATED } },
    wardOf: defaultUnitId,
    async run(core, input) {
      const st = await state(core);
      const unit = unitOr(st, input.unitId);
      const synthetic = await isSynthetic(core);
      if (!unit) return { asOf: st.now, synthetic, unit: null, closures: [], kpi: null, total: 0, truncated: false, note: 'No maternity unit on this site yet: no ward is marked as one.' };
      const days = input.days ?? 30;
      const p = { since: new Date(Date.parse(st.now) - days * DAY).toISOString(), until: st.now };
      const lo = Date.parse(p.since); const nowMs = Date.parse(st.now);
      const list = closuresOf(closureEvents(st), unit.id).closures
        .filter((c) => !c.takenBack && (!c.to || Date.parse(c.to) > lo) && Date.parse(c.from) <= nowMs)
        .reverse()
        .map((c) => ({ closedAt: c.from, closedClock: hhmm(st, c.from), closedDate: localDate(c.from, st.offsetMinutes), reopenedAt: c.to, reopenedClock: hhmm(st, c.to),
          hours: Math.round(((c.to ? Date.parse(c.to) : nowMs) - Date.parse(c.from)) / HOUR * 100) / 100,
          reason: c.reason, reasonWord: CLOSURE_REASONS[c.reason], decidedBy: c.decidedBy, decidedByName: roleName(c.decidedBy),
          recordedByName: roleName(c.byRole), reopenedByName: roleName(c.endedBy), openNow: !c.to }));
      const pg = page(list, input.limit, 50);
      return { asOf: st.now, synthetic, unit: { id: unit.id, name: unitName(unit) }, period: { ...p, days }, closures: pg.items, kpi: closureKpi(st, unit, p), total: pg.total, truncated: pg.truncated };
    },
    example: { input: { days: 30 } },
  },
  {
    name: 'ospeli_maternity_transfer_out',
    summary: `Record that a baby left the neonatal care spaces for another unit now: where to (a generic pick, never a hospital's name) and why (a pick: ${Object.values(TRANSFER_REASONS).join('; ')}). No name, age or clinical detail. People only: a person who was there records it. The same picks again within ${AGAIN_MINUTES} minutes is refused with detail { confirm: "again" } (a double tap, or twins): send again: true if it is another baby. A slip can be taken back within ${UNDO_MINUTES} minutes with ospeli_maternity_transfer_undo. Ospeli records the transfer; whether a baby is moved is the clinical team's decision.`,
    kind: 'write', roles: TRANSFER_ROLES, approval: true, witness: true, // #227: a person who was there records this
    input: { type: 'object', additionalProperties: false, required: ['reason', 'to'], properties: {
      unitId: UNIT,
      reason: { type: 'string', enum: Object.keys(TRANSFER_REASONS), description: `Why: ${Object.entries(TRANSFER_REASONS).map(([k, w]) => `${k} (${w})`).join(', ')}.` },
      to: { type: 'string', enum: Object.keys(TRANSFER_PLACES), description: `Where to: ${Object.entries(TRANSFER_PLACES).map(([k, w]) => `${k} (${w})`).join(', ')}.` },
      again: { type: 'boolean', description: `true: this is another baby, though one left the same way in the last ${AGAIN_MINUTES} minutes.` } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, at: TIME, reason: { type: 'string' }, to: { type: 'string' }, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    wardOf: defaultUnitId,
    async precheck(core, input) { decideTransfer(await state(core), input); },
    async run(core, input, { actor }) {
      const data = { reason: input.reason, to: input.to };
      const { res, recs } = await closureWrite(core, input, actor, decideTransfer, (r) => ev(TRANSFER_OUT, r.unit.id, actor, core, data));
      await core.recordAs(actor, TRANSFER_OUT, res.unit.id, data);
      return { status: 'done', unitId: res.unit.id, at: recs[0].at, ...data, events: recs.map((r) => r.seq) };
    },
    example: { input: { reason: 'no-care-space', to: 'network' } },
  },
  {
    name: 'ospeli_maternity_transfer_undo',
    summary: `Take back a transfer out tapped by mistake, within ${UNDO_MINUTES} minutes: it is left out of the log and the measure. Nothing is erased: the step and the undo both stay in the record. People only.`,
    kind: 'write', roles: TRANSFER_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['seq'], properties: { unitId: UNIT,
      seq: { type: 'integer', minimum: 1, description: 'The transfer out to take back: undoSeq on ospeli_maternity_transfers, or the seq ospeli_maternity_transfer_out returned.' } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, unitId: { type: 'string' }, events: EVENT_SEQS } },
    async precheck(core, input) { decideTransferUndo(await state(core), input); },
    async run(core, input, { actor }) {
      const { res, recs } = await closureWrite(core, input, actor, decideTransferUndo, (r) => ev(TRANSFER_TAKEN_BACK, r.unit.id, actor, core, { seq: r.x.seq }));
      await core.recordAs(actor, TRANSFER_TAKEN_BACK, res.unit.id, { seq: res.x.seq });
      return { status: 'done', unitId: res.unit.id, events: recs.map((r) => r.seq) };
    },
    example: { input: { seq: 1 }, needs: 'A transfer out recorded in the last 10 minutes. ospeli_maternity_transfer_out returns its seq.' },
  },
  {
    name: 'ospeli_maternity_transfers',
    summary: 'The transfers out of the neonatal care spaces: each in the period, newest first, with when, where to and why (picks only, no name, age or clinical detail), the role that recorded it, and the "Transfers out for capacity" measure with its definition and the count for each reason. Slips taken back are left out and counted. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      unitId: UNIT,
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period: the last this many days. Default 30.' },
      limit: LIMIT(50, 200, 'transfers out') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'unit', 'transfers', 'kpi', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, unit: { type: ['object', 'null'] }, period: { type: 'object' },
      transfers: { type: 'array', items: TRANSFER_ROW }, kpi: { anyOf: [KPI_OUT, { type: 'null' }] },
      picks: { type: 'object' }, note: { type: 'string' }, total: TOTAL, truncated: TRUNCATED } },
    wardOf: defaultUnitId,
    async run(core, input) {
      const st = await state(core);
      const unit = unitOr(st, input.unitId);
      const synthetic = await isSynthetic(core);
      const picks = { reasons: { ...TRANSFER_REASONS }, places: { ...TRANSFER_PLACES }, capacityReasons: [...CAPACITY_REASONS], undoMinutes: UNDO_MINUTES, againMinutes: AGAIN_MINUTES };
      if (!unit) return { asOf: st.now, synthetic, unit: null, transfers: [], kpi: null, picks, total: 0, truncated: false, note: 'No maternity unit on this site yet: no ward is marked as one.' };
      const days = input.days ?? 30;
      const p = { since: new Date(Date.parse(st.now) - days * DAY).toISOString(), until: st.now };
      const lo = Date.parse(p.since); const nowMs = Date.parse(st.now);
      const list = transfersOutOf(transferEvents(st), unit.id)
        .filter((x) => !x.takenBack && Date.parse(x.at) >= lo && Date.parse(x.at) <= nowMs)
        .reverse()
        .map((x) => ({ seq: x.seq, at: x.at, clock: hhmm(st, x.at), date: localDate(x.at, st.offsetMinutes), reason: x.reason, reasonWord: TRANSFER_REASONS[x.reason], to: x.to, toWord: TRANSFER_PLACES[x.to],
          recordedByName: roleName(x.byRole), forCapacity: CAPACITY_REASONS.includes(x.reason), undoSeq: nowMs - Date.parse(x.at) <= UNDO_MINUTES * MIN ? x.seq : null }));
      const pg = page(list, input.limit, 50);
      return { asOf: st.now, synthetic, unit: { id: unit.id, name: unitName(unit) }, period: { ...p, days }, transfers: pg.items, kpi: transferKpi(st, unit, p), picks, total: pg.total, truncated: pg.truncated };
    },
    example: { input: { days: 30 } },
  },
];

// Most examples run as written on a fresh example hospital (it has counts and a maternity ward).
// Reopening and taking a step back need a closure first: made the way a person would on screen.
export async function prepareExample(core, command, { run }) {
  if (command.name === 'ospeli_maternity_reopen') { await run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge').catch(() => {}); return {}; }
  if (command.name === 'ospeli_maternity_transfer_undo') { const out = await run('ospeli_maternity_transfer_out', { reason: 'other', to: 'network', again: true }, 'neonatal-nic'); return { seq: out.events[0] }; }
  if (command.name === 'ospeli_maternity_closure_undo') { const out = await run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'); return { seq: out.events[0] }; }
  return {};
}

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

  // Closures to admissions (slice 2): four in thirty days, each for a different reason, a few hours
  // each, recorded by the charge midwife. Drawn after everything above, so the stays and counts
  // are the same as before. All ended well before now: none is in force on a fresh example hospital.
  const closeAt = [[26, 'staffing'], [19, 'neonatal-full'], [12, 'no-birthing-room'], [5, 'building-equipment']];
  for (const [back, reason] of closeAt) {
    const t = endMs - back * DAY + r.int(0, 20) * HOUR;
    if (t <= startMs + HOUR) continue;
    const decidedBy = r.weighted([['midwife-in-charge', 6], ['bed-manager', 3], ['ops-manager', 1]]);
    push(t, CLOSURE_STARTED, unit.id, 'midwife-in-charge', { reason, decidedBy });
    push(t + Math.min(10 * HOUR, r.lognormal(3, 0.5) * HOUR), CLOSURE_ENDED, unit.id, 'midwife-in-charge', null);
  }

  // Transfers out of the neonatal care spaces (slice 3): about one a week, mostly for want of a
  // care space, recorded by the neonatal unit charge nurse. Drawn last, so everything above is the same.
  const why = [['no-care-space', 5], ['staffing', 1], ['care-not-here', 2], ['nearer-home', 2]];
  for (const back of [27, 22, 16, 11, 6, 2]) {
    const t = endMs - back * DAY + r.int(1, 22) * HOUR;
    if (t <= startMs + HOUR) continue;
    const reason = r.weighted(why);
    push(t, TRANSFER_OUT, unit.id, r.chance(0.8) ? 'neonatal-nic' : 'bed-manager', { reason, to: reason === 'care-not-here' ? 'specialist' : r.weighted([['network', 4], ['other-unit', 1]]) });
  }
  return out;
}
