// IT, digital and cyber operations (area D3): the module's pack (see core/modules.js). Plain data and
// pure functions; no screen code, so the same file runs in the browser, in tests and on a site's own
// server.
//
// Built on the shared core, as configuration:
// - an IT problem report is a task of the shared task object (ospeli_tasks_*): five kinds, one per
//   "what" (login, printer, network, device, app), asked for at a ward or department by any role, done
//   by the IT service desk. "How urgent for work" is the task's detail, picked from a list. The desk's
//   queue with ages is the shared task queue.
// - a follow-up from a security check ("patch the ward PCs") is an action of the shared action object
//   (ospeli_actions_*), raised from the check as its source (kind audit).
// The medical equipment fault and work order object (core/workorders.js) was looked at for devices and
// not used: its asset kinds, fault lists and teams are fixed in the core and every fault starts from a
// registered asset, while most IT problems (a login, an app, the network) have no asset. See the issue.
//
// The module's own commands: one read (the desk: KPIs, guide, security checks and the picks), recording
// a security check (people only), and the guide switch (people only).
//
// Operations only: no clinical content, no patient, no person. Nothing is typed in a report; the one
// typed field is the shared action's short title, checked for personal details by the core. Measures the
// desk and the checks, never a person. Nothing here calls a model.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, everyWardOrOutside, DAY,
} from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import { deriveActions } from '../../core/actions.js';
import {
  TEAM, PROBLEMS, URGENCY, URGENT_DETAIL, CHECK_AREAS, CHECK_AREA_IDS, CHECK_RESULTS, CHECK_ID_PATTERN, GUIDE_SUBJECT, READ_TYPES, GUIDE_RULES,
  PICKUP_MINUTES, REPEAT_COUNT, REPEAT_HOURS, KPI_FUNCTIONS, itReports, deriveChecks, nextCheckId, actionsFor, guideOn, guideSuggestions,
  WITHDRAW_REASONS, PASSWORD_LINE, AFTER_SENT,
} from './logic.js';
import { seedIt } from './seed.js';

export const id = 'it';
export const PREFIX = 'ospeli_it_';
export const EVENT_PREFIX = 'it.';
export { PROBLEMS, URGENCY, CHECK_AREAS };
// Thirty days of fictional IT history for the example hospital (see seed.js).
export const seed = seedIt;

const DESK = 'it-desk';
const LEAD = 'it-lead';

export const TASK_TEAMS = { [TEAM]: 'IT service desk' };
// Any member of staff may report; the desk picks up, hands back and marks fixed.
export const TASK_KINDS = PROBLEMS.map((p) => ({
  id: p.id, name: p.word, team: TEAM, details: [...URGENCY], placeTypes: ['ward', 'department'],
  startLabel: 'Pick up', startedName: 'Being worked on', doneLabel: 'Fixed',
  requestRoles: [...ALL_ROLES], doRoles: [DESK, LEAD], leadRoles: [LEAD, DESK],
  // A login or a computer is one person's problem, so two at one place are two jobs; a printer or the
  // network is shared, so a second report with the same urgency while one is open is the same job
  // (the core names the open one; the screen says "already reported").
  ...(p.repeatable ? { repeatable: true } : {}),
}));
// Security checks end in follow-up actions of the shared action object.
export const ACTION_SOURCES = [{ kind: 'audit', roles: [LEAD, DESK], checkRoles: [LEAD] }];

const NO_TARGET = 'No target set: track the trend.';
export const KPIS = [
  { id: 'it-open-reports', name: 'Open IT problem reports', unit: 'reports',
    definition: 'IT problem reports (login, printer, network or Wi-Fi, computer or device, app or system) waiting or being worked on at the moment of reading.',
    counts: 'Reports not yet marked fixed or cancelled.', outOf: 'None (a count).', leavesOut: 'Fixed and cancelled reports.',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'it-minutes-to-pickup', name: 'Time to pick up', unit: 'minutes',
    definition: 'For reports picked up by the IT service desk in the period, the median minutes from the report to the pick-up. A report handed back and picked up again counts to its later pick-up.',
    counts: 'Each report picked up in the period.', outOf: 'None (a median).', leavesOut: 'Reports still waiting, and reports cancelled before pick-up.',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'it-hours-to-fix', name: 'Time to fix', unit: 'hours',
    definition: 'For reports marked fixed in the period, the median hours from the report to "Fixed", to one decimal place.',
    counts: 'Each report marked fixed in the period.', outOf: 'None (a median).', leavesOut: 'Open and cancelled reports.',
    source: 'local definition', target: null, targetText: NO_TARGET },
  { id: 'it-urgent-picked-up', name: '"Cannot work at all" picked up in time', unit: '%',
    definition: `Of the reports marked "${URGENT_DETAIL}" made in the period, the share picked up within ${PICKUP_MINUTES} minutes of the report. A report still waiting counts as late once ${PICKUP_MINUTES} minutes have passed; one still inside the window is left out. The ${PICKUP_MINUTES}-minute window is an example setting, not a standard.`,
    counts: `Reports picked up within ${PICKUP_MINUTES} minutes.`, outOf: `"${URGENT_DETAIL}" reports picked up, or waiting longer than ${PICKUP_MINUTES} minutes.`,
    leavesOut: `Reports cancelled before pick-up, and reports younger than ${PICKUP_MINUTES} minutes still waiting.`,
    source: 'local definition', target: PICKUP_MINUTES, targetText: `Within ${PICKUP_MINUTES} minutes: example setting, not a standard.` },
  { id: 'it-gaps-with-action', name: 'Security checks with gaps that have a follow-up', unit: '%',
    definition: 'Of the security checks recorded in the period with "Gaps found", the share with at least one follow-up action raised from the check (open, in progress or done). A dropped action does not count. Ospeli records the check and the actions; it does not test the systems.',
    counts: 'Checks with gaps and at least one action not dropped.', outOf: 'Checks with gaps recorded in the period.', leavesOut: 'Checks with no gaps found.',
    source: 'local definition (check areas named from NIST CSF 2.0 and ISO/IEC 27001:2022 Annex A as the basis for an operational check only)', target: null, targetText: NO_TARGET },
];
const NOT_FOR = 'Operations only: Ospeli holds no clinical content and no patient or staff details. A report is picks only (what, where, how urgent for work); call the desk for anything that needs words. A security check records an area and a result: Ospeli does not scan or test systems, and the named controls are a basis for an operational check, never a claim of compliance or certification.';
const COMING_LATER = [
  { id: 'status', name: 'A system status list (up, slow or down, since when, the areas affected), and declaring and ending downtime: planned' },
  { id: 'devices', name: 'Devices as assets, with repeat faults per device (when the shared asset object takes a module\'s kinds)' },
  { id: 'access', name: 'Access requests for starters and leavers, as tasks' },
];

const conflict = (why, detail = null) => new CommandError('conflict', why, detail);
const ev = (type, subject, role, at, data = null) => ({ type, subject, actorRole: role, at, data });

async function state(core, fresh = null) {
  const [events, ents] = await Promise.all([fresh ?? core.events(), core.listEntities()]);
  return { events, now: core.now(), entities: new Map(ents.map((e) => [e.id, e])) };
}
const placeName = (st, id) => { const p = id ? st.entities.get(id) : null; return p ? currentWords(p.name) : null; };
async function placeFor(core, placeId) {
  if (placeId == null) return null;
  const p = await core.getEntity(placeId);
  if (!p || !['site', 'ward', 'department'].includes(p.type)) throw new CommandError('not-found', 'No ward, department or site with that id. Use a ward or department id, for example ward-a1 or dept-imaging, or leave placeId out for the whole site.');
  return p.id;
}
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, definition: { type: 'string' }, source: { type: 'string' },
  value: { type: ['number', 'null'] }, numerator: { type: ['number', 'null'] }, denominator: { type: ['number', 'null'] }, targetText: { type: 'string' } } };
const CHECK_OUT = { type: 'object', required: ['id', 'area', 'result', 'at'], properties: {
  id: { type: 'string' }, area: { type: 'string', enum: CHECK_AREA_IDS }, areaWord: { type: 'string' }, basis: { type: 'string' }, suggest: { type: 'string' },
  result: { type: 'string', enum: Object.keys(CHECK_RESULTS) }, resultWord: { type: 'string' }, placeId: { type: ['string', 'null'] }, placeName: { type: ['string', 'null'] },
  at: TIME, byRole: { type: 'string', description: 'The role that recorded it. No person is recorded.' },
  actions: { type: 'object', description: 'Follow-up actions raised from this check: open (or in progress), done, dropped.' } } };

// A check may be taken back while it stands and has no follow-up open, in progress or done.
function withdrawable(events, checkId) {
  const c = deriveChecks(events, { withWithdrawn: true }).find((x) => x.id === checkId);
  if (!c) throw new CommandError('not-found', 'No security check with that id. ospeli_it_desk lists the checks, for example itc-00001.');
  if (c.withdrawnAt) throw conflict('This check was already taken back.');
  if (actionsFor(deriveActions(events).all, checkId).some((a) => a.status !== 'dropped')) throw conflict('This check has a follow-up. Drop the follow-up first ("Raised by mistake"), then take the check back.');
}

async function desk(core, input) {
  const st = await state(core);
  const days = input.days ?? 28;
  const until = st.now;
  const since = new Date(Date.parse(until) - days * DAY).toISOString();
  const kpis = KPIS.map((k) => {
    const r = KPI_FUNCTIONS[k.id](st.events, { since, until, now: st.now });
    const base = { id: k.id, name: k.name, unit: k.unit, value: r.value, numerator: r.numerator, denominator: r.denominator };
    return input.format === 'short' ? base : { ...base, definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source, targetText: k.targetText };
  });
  const actions = deriveActions(st.events).all;
  const area = Object.fromEntries(CHECK_AREAS.map((a) => [a.id, a]));
  const checks = deriveChecks(st.events).reverse().map((c) => {
    const mine = actionsFor(actions, c.id);
    return { id: c.id, area: c.area, areaWord: area[c.area].word, basis: area[c.area].basis, suggest: area[c.area].suggest, result: c.result, resultWord: CHECK_RESULTS[c.result],
      placeId: c.placeId, placeName: placeName(st, c.placeId), at: c.at, byRole: c.byRole,
      actions: { open: mine.filter((a) => a.status === 'open' || a.status === 'in-progress').length, done: mine.filter((a) => a.status === 'done').length, dropped: mine.filter((a) => a.status === 'dropped').length } };
  });
  const cut = page(checks, input.limit, 20);
  const on = guideOn(st.events);
  const open = itReports(st.events).filter((t) => t.state === 'requested' || t.state === 'started');
  const out = {
    asOf: st.now, synthetic: await isSynthetic(core), period: { since, until, days },
    queue: { open: open.length, waiting: open.filter((t) => t.state === 'requested').length, cannotWork: open.filter((t) => t.detail === URGENT_DETAIL).length },
    kpis, checks: cut.items, total: cut.total, truncated: cut.truncated,
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: guideSuggestions(st.events, { now: st.now }) },
  };
  if (input.format === 'short') return out;
  const places = [...st.entities.values()].filter((e) => e.type === 'ward' || e.type === 'department')
    .map((e) => ({ id: e.id, name: currentWords(e.name), type: e.type })).sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'ward' ? -1 : 1));
  return { ...out,
    picks: { problems: PROBLEMS.map((p) => ({ ...p })), urgency: [...URGENCY], urgentDetail: URGENT_DETAIL, places, checkAreas: CHECK_AREAS.map((a) => ({ ...a })), checkResults: { ...CHECK_RESULTS },
      withdrawReasons: [...WITHDRAW_REASONS], passwordLine: PASSWORD_LINE, afterSent: { ...AFTER_SENT } },
    settings: { pickupMinutes: PICKUP_MINUTES, repeatCount: REPEAT_COUNT, repeatHours: REPEAT_HOURS, note: 'Example settings, not standards.' },
    comingLater: COMING_LATER.map((c) => ({ ...c })), note: NOT_FOR };
}

export const COMMANDS = [
  {
    name: 'ospeli_it_desk',
    summary: 'The IT service desk at a glance: how many IT problem reports are open, waiting and "cannot work at all"; the five measures with definitions and sources (open reports, time to pick up, time to fix, "cannot work at all" picked up in time, security checks with gaps that have a follow-up); the security checks with their follow-up action counts; the guide\'s suggestions with their basis (empty while the guide is off); and the pick lists for a report (what, where, how urgent for work). The queue itself is ospeli_tasks_list with team it-desk. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 90, description: 'The period for the measures: the last this many days. Default 28.' },
      format: FORMAT('counts, measure values, checks and guide only', 'with definitions, sources, pick lists, settings and what is coming later'),
      limit: LIMIT(20, 200, 'security checks, newest first') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'queue', 'kpis', 'checks', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, queue: { type: 'object' }, kpis: { type: 'array', items: KPI_OUT },
      checks: { type: 'array', items: CHECK_OUT }, total: TOTAL, truncated: TRUNCATED,
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array' } } },
      picks: { type: 'object' }, settings: { type: 'object' }, comingLater: { type: 'array' }, note: { type: 'string' } } },
    // Counted over the whole site: only an agent allowed on every ward may read it.
    wardOf: everyWardOrOutside,
    async run(core, input) { return desk(core, input); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_it_check_record',
    summary: 'Record one security check that a person did: the area (for example updates and patches on computers, backups and a test restore, accounts of staff who left) and the result, no gaps found or gaps found, optionally for one ward or department. Picks only. Follow-ups are raised with ospeli_actions_create, with { "kind": "audit", "id": <the check id> } as the source. Ospeli does not scan or test systems. People only: a person who did the check records it.',
    kind: 'write', roles: [LEAD, DESK], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['area', 'result'], properties: {
      area: { type: 'string', enum: CHECK_AREA_IDS, description: `What was checked: ${CHECK_AREAS.map((a) => `${a.id} (${a.word})`).join(', ')}.` },
      result: { type: 'string', enum: Object.keys(CHECK_RESULTS), description: 'ok (no gaps found) or gaps (gaps found).' },
      placeId: { ...ID, description: 'Optional: the ward or department checked, for example ward-a1. Leave out for the whole site.' } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, checkId: { type: 'string', pattern: CHECK_ID_PATTERN }, events: EVENT_SEQS } },
    async precheck(core, input) { await placeFor(core, input.placeId); },
    async run(core, input, { actor }) {
      const placeId = await placeFor(core, input.placeId);
      let checkId = null;
      const recs = await core.appendChecked(async (events) => {
        checkId = nextCheckId(events);
        return [ev('it.check-recorded', checkId, actor.role, core.now(), { area: input.area, result: input.result, ...(placeId ? { placeId } : {}) })];
      });
      await core.recordAs(actor, 'it.check-recorded', checkId, { area: input.area, result: input.result, placeId });
      return { status: 'done', checkId, events: recs.map((r) => r.seq) };
    },
    example: { input: { area: 'patching', result: 'gaps', placeId: 'ward-a1' } },
  },
  {
    name: 'ospeli_it_check_withdraw',
    summary: 'Take back a security check recorded by mistake (the wrong area, place or result), with a reason from the list. The check stays in the log, marked withdrawn; the measures and the guide leave it out. To correct one, withdraw it and record it again. A check whose follow-up is still open or done cannot be withdrawn: drop the follow-up first. People only: the person who recorded it, or the lead.',
    kind: 'write', roles: [LEAD, DESK], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['checkId', 'reason'], properties: {
      checkId: { type: 'string', pattern: CHECK_ID_PATTERN, description: 'The check to take back, for example itc-00001 (ospeli_it_desk lists the checks).' },
      reason: { type: 'string', enum: WITHDRAW_REASONS, description: `Why: ${WITHDRAW_REASONS.join(', ')}.` } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, checkId: { type: 'string' }, events: EVENT_SEQS } },
    target: (input) => ({ id: input.checkId, word: 'check' }),
    async precheck(core, input) { withdrawable(await core.events(), input.checkId); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        withdrawable(events, input.checkId);
        return [ev('it.check-withdrawn', input.checkId, actor.role, core.now(), { reason: input.reason })];
      });
      await core.recordAs(actor, 'it.check-withdrawn', input.checkId, { reason: input.reason });
      return { status: 'done', checkId: input.checkId, events: recs.map((r) => r.seq) };
    },
    // Runs as written on a fresh example hospital: itc-00001 is its first security check, with no follow-up.
    example: { input: { checkId: 'itc-00001', reason: WITHDRAW_REASONS[0] } },
  },
  {
    name: 'ospeli_it_guide_set',
    summary: 'Switch the IT guide on or off for this site. The guide is three fixed rules (a "cannot work at all" report waiting too long; several reports of one problem at one place; a security check with gaps and no follow-up) that suggest; a person decides. With it off everything else works the same. People only.',
    kind: 'write', roles: [LEAD], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: READ_TYPES })) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('it.guide-set', GUIDE_SUBJECT, actor.role, core.now(), { on: input.on })];
      });
      await core.recordAs(actor, 'it.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

