// Emergency department flow (area A2): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// Each attendance is a shared patient code (core/codes.js, ospeli_codes_*) of the kind
// "ed-attendance": a new arrival is ospeli_codes_open (with the stage "Arrived"), each next stage is
// ospeli_codes_stage, and a code made by mistake is closed "Opened in error". This module writes no
// code command of its own. Its own commands: two reads (the board, the overview with the measures,
// the escalation level and the guide) and five writes (how the patient came, the ambulance handover,
// the area and what the patient is waiting for, the escalation level, the guide switch).
//
// Operations only: stages and times. No triage category, no clinical sign, no diagnosis, no advice
// on who is seen first: the board is in order of time in the department only. A patient is a code
// ("Patient P12"). Every event records the role, never a person. Nothing here calls a model.

import { CommandError, ALL_ROLES, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, PROPOSAL_OUT, isSynthetic, everyWardOrOutside } from '../../core/kit.js';
import { CODE_EVENT_TYPES, CODE_ID_PATTERN } from '../../core/codes.js';
import {
  CODE_KIND, SERVICE, PLACE, GUIDE_SUBJECT, ESCALATION_SUBJECT, S, STAGES, STAGE_WORDS, STAGE_STATE, MODES, AREAS, WAITING_FOR, LEVELS, SETTINGS, GUIDE_RULES, HOLD_SECONDS, PUT_BACK_MINUTES,
  MODULE_EVENT_TYPES, deriveEd, isIn, recentlyLeft, leftWord, counts, escalationOf, triggersOf, guideOn, suggestions,
  timeInDepartment, timeToTriage, decisionToDeparture, handoverTime, leftBeforeSeen,
} from './logic.js';

export const id = 'ed';
export const PREFIX = 'ospeli_ed_';
export const EVENT_PREFIX = 'ed.';

const NURSE = ['ae-nic'];
export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Emergency attendance', services: { [SERVICE]: 'Emergency department' }, sources: ['walk-in', 'referral', 'transfer-in'], placeTypes: ['department'],
    openRoles: NURSE, stageRoles: NURSE, closeRoles: NURSE, stages: STAGES, openStage: S.arrived, reopenMinutes: PUT_BACK_MINUTES },
];

// Every number has a definition and a source. No target is set: limits are example settings.
const LOCAL = 'Example setting, not a standard: set locally.';
const WELCH = 'Welch et al. 2011, Ann Emerg Med 58(1):33-40, PMID 21067846, doi:10.1016/j.annemergmed.2010.08.040';
export const KPIS = [
  { id: 'time-in-department', name: 'Time in department within the local limit', unit: '%',
    definition: `Attendances that left the department in the period within ${SETTINGS.inDepartmentHours} hours of arrival, divided by all attendances that left in the period (left before being seen included). Shown with the median time in the department.`,
    counts: `Attendances whose "Left the department" or "Left before being seen" is at most ${SETTINGS.inDepartmentHours} hours after "Arrived".`,
    outOf: 'Attendances that left the department in the period.', leavesOut: 'Codes closed as opened in error. Patients still in the department (shown live on the board).',
    source: `local definition; interval names as in ${WELCH}`, target: null, targetText: `${SETTINGS.inDepartmentHours} hours: ${LOCAL}` },
  { id: 'ed-time-to-triage', name: 'ED time to triage', unit: 'minutes',
    definition: 'Minutes between "Arrived" and "Triaged", median, for attendances triaged in the period. Only the time is recorded: no triage category is kept.',
    counts: 'Attendances triaged in the period.', outOf: 'None (a median).', leavesOut: 'Attendances that left with no triage recorded (seen straight away, or left before triage): their number is shown beside it.',
    source: `local definition; interval named as in ${WELCH}`, target: null, targetText: 'No target set: track the trend.' },
  { id: 'decision-to-departure', name: 'Decision to admit to departure', unit: 'hours',
    definition: `Hours from the first "Decision: admit" to "Left the department", median, for admitted patients who left in the period; with how many waited over ${SETTINGS.admitWaitHours} hours.`,
    counts: 'Admitted attendances that left the department in the period.', outOf: 'None (a median).',
    leavesOut: 'Patients still waiting for a bed (shown live on "Waiting for a bed"). The bed board\'s own measure (decision to bed) counts the bed board\'s stays, not these codes.',
    source: `local definition; interval named as in ${WELCH}`, target: null, targetText: `${SETTINGS.admitWaitHours} hours: ${LOCAL}` },
  { id: 'ambulance-handover', name: 'Ambulance handover time', unit: 'minutes',
    definition: `Minutes from an ambulance arrival ("Arrived") to "Handed over", median, for handovers done in the period; with how many took over ${SETTINGS.handoverMinutes} minutes.`,
    counts: 'Ambulance arrivals handed over in the period.', outOf: 'None (a median).', leavesOut: 'Ambulances still waiting (shown live on "Ambulance handover").',
    source: 'local definition (no published standard found for the limit)', target: null, targetText: `${SETTINGS.handoverMinutes} minutes: ${LOCAL}` },
  { id: 'left-before-seen', name: 'Left before being seen', unit: '%',
    definition: 'Attendances that left before being seen, divided by all attendances that left the department in the period.',
    counts: 'Attendances whose last stage is "Left before being seen".', outOf: 'Attendances that left the department in the period.', leavesOut: 'Codes closed as opened in error.',
    source: `local definition; term as in ${WELCH}`, target: null, targetText: 'No target set: track the trend.' },
];
const CALC = { 'time-in-department': timeInDepartment, 'ed-time-to-triage': timeToTriage, 'decision-to-departure': decisionToDeparture, 'ambulance-handover': handoverTime, 'left-before-seen': leftBeforeSeen };

const NOT_FOR = 'Not for clinical decisions: Ospeli does not triage, suggest a category, decide who is seen first, or decide admission or discharge. The board is in order of time in the department only. Holds no names or clinical details: a patient is a code. Measures the department\'s flow, never a nurse, doctor or shift.';
export const COMING_LATER = [
  { id: 'happened-earlier', name: '"It happened earlier" for a stage logged late' },
  { id: 'triage-screen', name: 'A screen for the triage nurse' },
  { id: 'crew-view', name: 'A view for the ambulance crew' },
  { id: 'bed-board', name: 'Decisions to admit shown on the bed board' },
  { id: 'escalation-actions', name: 'Actions listed for each escalation level' },
];

// ---- the record, read once per call ----
const READ_TYPES = [...new Set([...CODE_EVENT_TYPES, ...MODULE_EVENT_TYPES])];
async function state(core) {
  const events = await core.events({ type: READ_TYPES });
  return { events, now: core.now(), d: deriveEd(events) };
}
const label = (code) => { const m = /^pc-0*(\d+)$/.exec(code); return m ? `Patient P${m[1]}` : code; };
const minsSince = (iso, now) => Math.max(0, Math.floor((Date.parse(now) - Date.parse(iso)) / 60e3));
const nextOf = (a) => (a.endStage ? [] : STAGES.filter((s) => s.id !== a.stage && s.after.includes(a.stage)).map((s) => s.id));

function rowOf(a, now) {
  return {
    code: a.code, label: label(a.code), stage: a.stage, stageWord: STAGE_WORDS[a.stage] || null, status: STAGE_STATE[a.stage] || null,
    arrivedAt: a.arrivedAt, minutesIn: minsSince(a.arrivedAt, now), mode: a.mode, modeWord: MODES[a.mode] || null,
    handedOver: Boolean(a.handoverAt), handoverAt: a.handoverAt, doorMinutes: a.mode === 'ambulance' ? minsSince(a.arrivedAt, a.handoverAt || now) : null,
    area: a.area, areaWord: AREAS[a.area] || null, waitingFor: a.waitingFor, waitingWord: WAITING_FOR[a.waitingFor] || null,
    admitAt: a.admitAt, hoursSinceDecision: a.admitAt ? Math.floor(minsSince(a.admitAt, now) / 60) : null, bedAsked: Boolean(a.bedAt),
    nextStages: nextOf(a),
  };
}
const ROW = { type: 'object', required: ['code', 'label', 'stage', 'minutesIn'], properties: {
  code: { type: 'string' }, label: { type: 'string', description: 'What to call the patient on screen, for example "Patient P12". Never a name.' },
  stage: { type: ['string', 'null'] }, stageWord: { type: ['string', 'null'] }, status: { type: ['string', 'null'], description: 'What the stage means the patient waits for next, for example "Waiting to be seen".' },
  arrivedAt: TIME, minutesIn: { type: 'integer', minimum: 0, description: 'Whole minutes since arrival.' },
  mode: { type: ['string', 'null'] }, modeWord: { type: ['string', 'null'] }, handedOver: { type: 'boolean' }, handoverAt: { type: ['string', 'null'] },
  doorMinutes: { type: ['integer', 'null'], description: 'Ambulance arrivals only: minutes from arrival to handover, or to now while still waiting.' },
  area: { type: ['string', 'null'] }, areaWord: { type: ['string', 'null'] }, waitingFor: { type: ['string', 'null'] }, waitingWord: { type: ['string', 'null'] },
  admitAt: { type: ['string', 'null'] }, hoursSinceDecision: { type: ['integer', 'null'] }, bedAsked: { type: 'boolean' },
  nextStages: { type: 'array', items: { type: 'string' }, description: 'The stages that may be marked next (ospeli_codes_stage).' } } };
const PICKS = () => ({ modes: MODES, areas: AREAS, waitingFor: WAITING_FOR, levels: LEVELS, stages: STAGE_WORDS, holdSeconds: HOLD_SECONDS, putBackMinutes: PUT_BACK_MINUTES, kind: CODE_KIND, service: SERVICE, placeId: PLACE });

async function board(core, input) {
  const st = await state(core);
  let rows = [...st.d.values()].filter(isIn).map((a) => rowOf(a, st.now));
  if (input.area) rows = rows.filter((r) => r.area === input.area);
  rows.sort((a, b) => b.minutesIn - a.minutesIn || (a.code < b.code ? -1 : 1));
  const p = page(rows, input.limit, 200);
  const esc = escalationOf(st.events);
  const today = new Date(Date.parse(st.now) - 24 * 3600e3).toISOString();
  const recentHandovers = [...st.d.values()].filter((a) => !a.error && a.mode === 'ambulance' && a.handoverAt && a.handoverAt >= today)
    .sort((a, b) => (a.handoverAt < b.handoverAt ? 1 : -1)).slice(0, 20).map((a) => rowOf(a, st.now));
  // Left in the last PUT_BACK_MINUTES, newest first: a "Left" saved by mistake is put back from here (ospeli/ospeli#307).
  const left = [...st.d.values()].filter((a) => recentlyLeft(a, st.now)).sort((a, b) => (a.closedAt < b.closedAt ? 1 : -1)).slice(0, 20)
    .map((a) => ({ ...rowOf(a, st.now), leftWord: leftWord(a), leftAt: a.endedAt, closedAt: a.closedAt }));
  return { asOf: st.now, synthetic: await isSynthetic(core), counts: counts(st.d), patients: p.items, total: p.total, truncated: p.truncated,
    recentHandovers, recentlyLeft: left, putBackMinutes: PUT_BACK_MINUTES, escalation: { level: esc.level, levelWord: LEVELS[esc.level], setAt: esc.setAt, byRole: esc.byRole },
    handoverMinutes: SETTINGS.handoverMinutes, picks: PICKS(), note: NOT_FOR };
}

async function overview(core, input) {
  const st = await state(core);
  const days = input.days ?? 7;
  const period = { since: new Date(Date.parse(st.now) - days * 864e5).toISOString(), until: st.now, days };
  const kpis = KPIS.map((k) => ({ ...CALC[k.id](st.d, period), id: k.id, name: k.name, unit: k.unit,
    ...(input.format === 'short' ? {} : { definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source, targetText: k.targetText }) }));
  const n = counts(st.d);
  const tr = triggersOf(n);
  const esc = escalationOf(st.events);
  const on = guideOn(st.events);
  return { asOf: st.now, synthetic: await isSynthetic(core), period, counts: n, kpis,
    escalation: { level: esc.level, levelWord: LEVELS[esc.level], setAt: esc.setAt, byRole: esc.byRole, history: esc.history.map((x) => ({ ...x, levelWord: LEVELS[x.level] })), triggers: tr, triggersMet: tr.filter((t) => t.met).length, levels: LEVELS },
    guide: { on, rules: GUIDE_RULES, suggestions: on ? suggestions(st.d, st.events, { now: st.now }) : [] },
    comingLater: COMING_LATER, note: NOT_FOR };
}

// ---- writes ----
const CODE = { type: 'string', pattern: CODE_ID_PATTERN, maxLength: 20, description: 'An emergency department patient code, for example pc-00012: from ospeli_ed_board. Never a name or record number.' };
const NEED_CODE = 'A patient code in the department now: ospeli_ed_board lists them, and ospeli_codes_open (kind ed-attendance) makes one. pc-00001 is an example id.';
const everyWard = everyWardOrOutside; // codes are site-wide, as in the shared code object
const ev = (type, subject, actor, core, data) => ({ type, subject, actorRole: actor.role, at: core.now(), data });
const conflict = (why, detail) => new CommandError('conflict', why, detail);
function inDept(d, code) {
  const a = d.get(code);
  if (!a || a.error) throw new CommandError('not-found', 'No emergency department patient with that code. ospeli_ed_board lists the patients in the department now.');
  if (!isIn(a)) throw conflict(`${label(code)} has left the department.`, { stage: a.stage });
  return a;
}
function write({ name, summary, roles, people = false, required, properties, target, decide, example }) {
  return {
    name, summary, kind: 'write', roles, approval: true, ...(people ? { agents: false } : {}),
    input: { type: 'object', additionalProperties: false, required, properties },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, events: EVENT_SEQS, proposal: PROPOSAL_OUT, code: { type: 'string' }, level: { type: 'integer' }, on: { type: 'boolean' } } },
    ...(target ? { target } : {}), wardOf: everyWard,
    async precheck(core, input) { decide(deriveEd(await core.events({ type: READ_TYPES })), await core.events({ type: READ_TYPES }), input, core); },
    async run(core, input, { actor }) {
      let res = null;
      const recs = await core.appendChecked(async (events) => {
        const mine = events.filter((e) => READ_TYPES.includes(e.type));
        res = decide(deriveEd(mine), mine, input, core, actor);
        return res.events.map(([type, subject, data]) => ev(type, subject, actor, core, data));
      });
      if (recs.length) await core.recordAs(actor, res.audit[0], res.audit[1], res.audit[2]);
      return { status: 'done', ...res.out, events: recs.map((r) => r.seq) };
    },
    example,
  };
}

export const COMMANDS = [
  {
    name: 'ospeli_ed_board',
    summary: 'The emergency department now: each patient code in the department, longest in the department first, with its stage, minutes since arrival, how the patient came, the area, what the patient is waiting for and the stages that may come next; counts at the top (in the department, waiting for triage, waiting to be seen, waiting for a bed, ambulances waiting to hand over); ambulance handovers of the last day; patients who left in the last 30 minutes (a "Left" saved by mistake is put back from there with ospeli_codes_reopen, people only); the escalation level. Never sorted by clinical need: no triage category is held. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      area: { type: 'string', enum: Object.keys(AREAS), description: `Only patients in this area: ${Object.entries(AREAS).map(([k, w]) => `${k} (${w})`).join(', ')}. An area is a place, never a priority.` },
      limit: LIMIT(200, 500, 'patients') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'counts', 'patients', 'total', 'truncated', 'escalation'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, counts: { type: 'object' }, patients: { type: 'array', items: ROW }, total: TOTAL, truncated: TRUNCATED,
      recentHandovers: { type: 'array', items: ROW },
      recentlyLeft: { type: 'array', items: { ...ROW, properties: { ...ROW.properties, leftWord: { type: 'string', description: 'Left for the ward, Left the department or Left before being seen.' }, leftAt: { type: ['string', 'null'] }, closedAt: { type: ['string', 'null'] } } },
        description: 'Patients who left in the last putBackMinutes, newest first. A "Left" saved by mistake is put back by a person with ospeli_codes_reopen (takeBackStage: the row\'s stage).' },
      putBackMinutes: { type: 'integer', description: 'Example setting, not a standard.' }, escalation: { type: 'object' }, handoverMinutes: { type: 'integer', description: 'Example setting, not a standard.' }, picks: { type: 'object' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input) { return board(core, input); },
    example: { input: {} },
  },
  {
    name: 'ospeli_ed_overview',
    summary: 'The department in numbers for the operations manager and the charge nurse: the five measures with their definitions and sources (time in department within the local limit, ED time to triage, decision to admit to departure, ambulance handover time, left before being seen), the escalation level with the triggers met now and the last changes with the role that decided, and the guide\'s suggestions with their basis (empty while the guide is off). Measures the department\'s flow, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 1, maximum: 30, description: 'The period for the measures: the last this many days. Default 7.' },
      format: FORMAT('measure values only', 'with each measure\'s definition, what it counts, leaves out, its source and target') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'counts', 'kpis', 'escalation', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, counts: { type: 'object' }, kpis: { type: 'array' }, escalation: { type: 'object' },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array' } } },
      comingLater: { type: 'array' }, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input) { return overview(core, input); },
    example: { input: { format: 'short' } },
  },
  write({
    name: 'ospeli_ed_arrival_mode', roles: NURSE, people: true, target: (i) => ({ id: i.code, word: 'patient code' }),
    summary: 'Record how a patient came: walked in, ambulance or other. An ambulance arrival starts the handover clock from the arrival time and shows on "Ambulance handover" until it is handed over. People only: it sets what a time measure counts.',
    required: ['code', 'mode'], properties: { code: CODE, mode: { type: 'string', enum: Object.keys(MODES), description: `Pick one: ${Object.keys(MODES).join(', ')}.` } },
    decide(d, events, input) {
      const a = inDept(d, input.code);
      if (a.mode === input.mode) return { events: [], out: { code: a.code } };
      if (a.handoverAt) throw conflict(`${label(a.code)} was already handed over by the ambulance crew.`);
      return { events: [['ed.arrival-mode', a.code, { mode: input.mode }]], out: { code: a.code }, audit: ['ed.arrival-mode', a.code, { mode: input.mode }] };
    },
    example: { input: { code: 'pc-00001', mode: 'ambulance' }, needs: NEED_CODE },
  }),
  write({
    name: 'ospeli_ed_handover_done', roles: NURSE, people: true, target: (i) => ({ id: i.code, word: 'patient code' }),
    summary: 'Mark an ambulance arrival as handed over: the crew is free to leave. Stamps the time now. Only for a patient who came by ambulance and has not been handed over; the same tap twice answers done and writes nothing. People only: an agent never stamps a time.',
    required: ['code'], properties: { code: CODE },
    decide(d, events, input) {
      const a = inDept(d, input.code);
      if (a.mode !== 'ambulance') throw conflict(`${label(a.code)} did not come by ambulance. Record how the patient came first (ospeli_ed_arrival_mode).`);
      if (a.handoverAt) return { events: [], out: { code: a.code } };
      return { events: [['ed.handover-done', a.code, null]], out: { code: a.code }, audit: ['ed.handover-done', a.code, {}] };
    },
    example: { input: { code: 'pc-00001' }, needs: `${NEED_CODE} It must have come by ambulance (ospeli_ed_arrival_mode) and not be handed over yet.` },
  }),
  write({
    name: 'ospeli_ed_set_waiting', roles: NURSE, target: (i) => ({ id: i.code, word: 'patient code' }),
    summary: 'Set where a patient is (the area) and what the patient is waiting for, from pick lists; null clears either. A place and a reason, never a priority. An agent\'s change waits as a proposal for a person.',
    required: ['code'], properties: { code: CODE,
      area: { type: ['string', 'null'], enum: [...Object.keys(AREAS), null], description: `The area: ${Object.keys(AREAS).join(', ')}; null clears it.` },
      waitingFor: { type: ['string', 'null'], enum: [...Object.keys(WAITING_FOR), null], description: `What the patient is waiting for: ${Object.keys(WAITING_FOR).join(', ')}; null clears it.` } },
    decide(d, events, input) {
      if (input.area === undefined && input.waitingFor === undefined) throw new CommandError('invalid-input', 'Send area, waitingFor or both, for example { "code": "pc-00012", "waitingFor": "doctor" }.');
      const a = inDept(d, input.code);
      const out = [];
      if (input.area !== undefined && input.area !== a.area) out.push(['ed.area-set', a.code, { area: input.area }]);
      if (input.waitingFor !== undefined && input.waitingFor !== a.waitingFor) out.push(['ed.waiting-for', a.code, { reason: input.waitingFor }]);
      return { events: out, out: { code: a.code }, audit: ['ed.waiting-set', a.code, { area: input.area ?? null, waitingFor: input.waitingFor ?? null }] };
    },
    example: { input: { code: 'pc-00001', waitingFor: 'doctor' }, needs: NEED_CODE },
  }),
  write({
    name: 'ospeli_ed_escalation_set', roles: ['ae-nic', 'ops-manager'], target: () => ({ id: ESCALATION_SUBJECT, word: 'escalation level' }),
    summary: `Set the department's escalation level (four example levels, named locally: ${Object.values(LEVELS).join('; ')}). Always a person's decision: the guide may suggest a level, an agent's change waits as a proposal, and the role that decided is recorded. Send expectedLevel, the level you last saw.`,
    required: ['level'], properties: {
      level: { type: 'integer', minimum: 1, maximum: 4, description: 'The new level, 1 to 4.' },
      expectedLevel: { type: 'integer', minimum: 1, maximum: 4, description: 'The level the caller last saw. If it changed since, the command is refused (conflict).' } },
    decide(d, events, input) {
      const cur = escalationOf(events).level;
      if (input.expectedLevel != null && input.expectedLevel !== cur) throw conflict(`The level changed since you looked: it is ${LEVELS[cur].toLowerCase()} now.`, { level: cur });
      if (cur === input.level) return { events: [], out: { level: cur } };
      return { events: [['ed.escalation-set', ESCALATION_SUBJECT, { level: input.level, from: cur, triggersMet: triggersOf(counts(d)).filter((t) => t.met).map((t) => t.id) }]], out: { level: input.level },
        audit: ['ed.escalation-set', ESCALATION_SUBJECT, { level: input.level, from: cur }] };
    },
    example: { input: { level: 2 } },
  }),
  write({
    name: 'ospeli_ed_guide_set', roles: ['ops-manager'], people: true,
    summary: 'Switch the emergency department guide on or off. The guide is three fixed rules (long waits after a decision to admit, crowding triggers met, an ambulance waiting past the handover limit) that suggest; a person decides. With it off everything else works the same. People only.',
    required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } },
    decide(d, events, input) {
      if (guideOn(events) === input.on) throw conflict(`The guide is already ${input.on ? 'on' : 'off'}.`);
      return { events: [['ed.guide-set', GUIDE_SUBJECT, { on: input.on }]], out: { on: input.on }, audit: ['ed.guide-set', GUIDE_SUBJECT, { on: input.on }] };
    },
    example: { input: { on: false } },
  }),
];

// The examples that need a patient in the department: one is opened the way the charge nurse does.
export async function prepareExample(core, command, { run }) {
  if (!['ospeli_ed_arrival_mode', 'ospeli_ed_handover_done', 'ospeli_ed_set_waiting'].includes(command.name)) return {};
  const made = await run('ospeli_codes_open', { kind: CODE_KIND, service: SERVICE, source: 'walk-in', placeId: PLACE, again: true }, 'ae-nic');
  if (command.name === 'ospeli_ed_handover_done') await run('ospeli_ed_arrival_mode', { code: made.code, mode: 'ambulance' }, 'ae-nic');
  return { code: made.code };
}

// ---- synthetic history: fourteen days of Example General Hospital's emergency department ----
// Entirely fictional, generic patterns only: arrivals peak late morning to evening; about a quarter
// come by ambulance, most handed over within half an hour, a few much later; most are triaged within
// a quarter of an hour and seen within a couple of hours; a few leave before being seen; about one in
// four is admitted and waits hours for a bed. Areas and what patients wait for are set on some. One
// escalation change on most days. At the end time: patients at every stage, a few ambulances
// waiting and decisions to admit waiting for a bed. Codes run pc-00101 to pc-00899 at most: pc-00001
// stays free (the shared commands' examples name it), and all stay below the clinics' own range.
const HOURS = [1, 0.7, 0.5, 0.4, 0.4, 0.5, 0.8, 1.3, 2, 2.4, 2.6, 2.6, 2.5, 2.4, 2.3, 2.2, 2.2, 2.1, 2, 1.8, 1.6, 1.4, 1.2, 1];
export function seed({ r, startMs, endMs }) {
  const out = [];
  const MIN = 60e3; const HOUR = 3600e3;
  const push = (t, type, subject, actorRole, data = null) => { if (t <= endMs) out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const from = Math.max(startMs, endMs - 14 * 864e5);
  const pad = (n) => String(n).padStart(5, '0');
  let n = 100; // pc-00101 up: pc-00001 stays free, as the shared commands' examples expect
  const areas = Object.keys(AREAS).filter((a) => a !== 'corridor');
  for (let h = Math.ceil(from / HOUR) * HOUR; h < endMs && n < 899; h += HOUR) {
    const per = HOURS[new Date(h).getUTCHours()] * 1.3;
    const k = Math.floor(per) + (r.chance(per - Math.floor(per)) ? 1 : 0);
    for (let i = 0; i < k && n < 899; i++) {
      const code = `pc-${pad(++n)}`;
      let t = h + r.int(0, 59) * MIN;
      const amb = r.chance(0.25);
      push(t, 'code.opened', code, 'ae-nic', { kind: CODE_KIND, service: SERVICE, source: 'walk-in', placeId: PLACE });
      push(t + 1000, 'code.stage', code, 'ae-nic', { stage: S.arrived, placeId: PLACE });
      if (amb || r.chance(0.3)) push(t + 2000, 'ed.arrival-mode', code, 'ae-nic', { mode: amb ? 'ambulance' : 'walk-in' });
      if (amb) push(t + Math.min(240, r.lognormal(18, 0.6)) * MIN, 'ed.handover-done', code, 'ae-nic');
      const stage = (dt, s) => { t += dt; push(t, 'code.stage', code, 'ae-nic', { stage: s }); };
      const close = () => push(t + 1000, 'code.closed', code, 'ae-nic', { reason: 'Episode finished' });
      if (r.chance(0.6)) push(t + 5 * MIN, 'ed.area-set', code, 'ae-nic', { area: amb ? r.pick(['resus', 'majors', 'majors']) : r.pick(areas) });
      const seenFirst = amb && r.chance(0.08);
      if (!seenFirst) stage(Math.min(120, r.lognormal(12, 0.6)) * MIN, S.triaged);
      if (!seenFirst && r.chance(0.035)) { stage(r.lognormal(90, 0.5) * MIN, S.lbs); close(); continue; }
      if (r.chance(0.5)) push(t + 2 * MIN, 'ed.waiting-for', code, 'ae-nic', { reason: 'doctor' });
      stage(Math.min(420, r.lognormal(45, 0.7)) * MIN, S.seen);
      if (r.chance(0.3)) push(t + 10 * MIN, 'ed.waiting-for', code, 'ae-nic', { reason: r.pick(['test-result', 'specialist']) });
      const admitted = r.chance(0.25);
      stage(Math.min(480, r.lognormal(70, 0.6)) * MIN, admitted ? S.admit : S.home);
      if (admitted) {
        push(t + 60e3, 'ed.waiting-for', code, 'ae-nic', { reason: 'bed' });
        stage(r.lognormal(25, 0.5) * MIN, S.bed);
        stage(Math.min(30 * HOUR, r.lognormal(5.5 * 60, 0.6) * MIN), S.departed);
      } else stage(Math.min(240, r.lognormal(25, 0.6)) * MIN, S.departed);
      close();
    }
  }
  // One escalation change on most days, set by the charge nurse in the busy evening, and back down overnight.
  for (let day = Math.floor(from / 864e5) * 864e5; day < endMs; day += 864e5) {
    if (!r.chance(0.7)) continue;
    const lvl = r.chance(0.3) ? 3 : 2;
    push(day + 18 * HOUR + r.int(0, 90) * MIN, 'ed.escalation-set', ESCALATION_SUBJECT, r.chance(0.7) ? 'ae-nic' : 'ops-manager', { level: lvl, from: 1, triggersMet: [] });
    push(day + 26 * HOUR + r.int(0, 90) * MIN, 'ed.escalation-set', ESCALATION_SUBJECT, 'ae-nic', { level: 1, from: lvl, triggersMet: [] });
  }
  return out.sort((a, b) => a.t - b.t);
}
