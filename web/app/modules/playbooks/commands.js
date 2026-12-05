// Playbooks (area X2), slice 1: the one-page monthly report for a department. The pack: plain data
// and pure functions, no screen code, so the same file runs in the browser, in tests and on a
// site's own server.
//
// The report is read, never stored: every figure is worked out again from the event log (clinic
// appointments, patient feedback) and from the process walks' maps each time it is opened, so the
// page, the print and an agent read the same thing. Its one action is the shared action object
// (core/actions.js) with the source kind "report" and the source id rep-YYYYMM, placed at the
// department: who (a role), what (typed by a person, checked for personal details) and by when.
// This module writes no action command of its own; declaring ACTION_SOURCES gives it the core's
// ospeli_actions_* commands. The guide only suggests words for the action, and can be switched off.

import { CommandError, ALL_ROLES, TIME, SYNTHETIC, WRITE_STATUS, EVENT_SEQS, isSynthetic } from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import {
  KPIS, GUIDE_RULES, GUIDE_SUBJECT, REPORT_ID_PATTERN, MAPS_KEY, MONTH_PATTERN, REPORT_KIND, FEEDBACK_KINDS, buildReport, guideOn, guideSuggestions,
  monthOf, monthsOffered, monthName, whereWords, waitText, changeWords, validMonth,
} from './logic.js';

export const id = 'playbooks';
export const PREFIX = 'ospeli_playbooks_';
export const EVENT_PREFIX = 'playbooks.';
export { KPIS };

// Who writes the report's action, and checks later that it worked. Roles that exist today; the
// owner of an action may be any role.
export const REPORT_ROLES = ['ops-manager', 'coo', 'outpatient-manager'];
// The report's id is rep-YYYYMM of a real month: an id of a month that cannot be is refused.
export const ACTION_SOURCES = [{ kind: REPORT_KIND, roles: REPORT_ROLES, idPattern: REPORT_ID_PATTERN, idExamples: ['rep-202611', 'rep-202610'] }];

const NOT_FOR = 'Operations only: counts of patients and minutes of waiting at a department, never a person, a diagnosis or a clinical decision. The guide suggests words for an action; a person decides what is done, who does it and by when.';

// ---- the record, read once per call ----
let wordsCache = null;
// The words people use for each clinic service (an eye clinic, a skin clinic), from the modules'
// session types. Read when first needed: the list of modules imports this file, so it cannot be
// imported at load.
async function serviceWords() {
  if (wordsCache) return wordsCache;
  const [{ MODULE_PACKS }, { slotCatalogue }] = await Promise.all([import('../../core/modules.js'), import('../../core/slots.js')]);
  const out = {};
  for (const t of slotCatalogue(MODULE_PACKS, null).sessionTypes.values()) for (const [k, w] of Object.entries(t.services || {})) out[k] = w;
  wordsCache = out;
  return out;
}
async function state(core) {
  const [events, ents, store] = await Promise.all([core.events(), core.listEntities(), core.getMeta(MAPS_KEY, null)]);
  const offsetMinutes = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const departments = ents.filter((e) => e.type === 'department').map((e) => ({ id: e.id, name: currentWords(e.name) }));
  return { events, maps: Array.isArray(store?.maps) ? store.maps : [], offsetMinutes, departments, now: core.now() };
}

const FIGURE_OUT = { type: 'object', required: ['id', 'name', 'unit', 'definition', 'source', 'value', 'before', 'change'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' },
  source: { type: 'string', description: 'Where the definition comes from: "local definition" for every figure in this slice.' },
  value: { type: ['integer', 'null'], description: 'This period. null: nothing to measure, no records for the period, or (patients seen and left) a department with no booked clinic sessions.' },
  before: { type: ['integer', 'null'], description: 'The period before (the same days while the month is running). null when the site\'s records start after its first day: it is never read as 0.' },
  change: { type: 'string', description: 'The change in plain words, for example "Up 3 from 2 patients", "No records before 4 November: no fair comparison" or "Not counted here: no booked clinic sessions".' } } };
const WAIT_OUT = { type: ['object', 'null'], properties: {
  minutes: { type: 'integer' }, atLeast: { type: 'boolean' }, from: { type: 'string', enum: ['clinic', 'walk'] }, where: { type: 'string' }, text: { type: 'string' } } };

export const COMMANDS = [
  {
    name: 'ospeli_playbooks_report',
    summary: 'The one-page monthly report for one department, worked out again from the event log every time: the longest wait and where it was, patients seen, patients who left before being seen, and feedback received, each beside the month before (the same days while the month is running), each with its written definition and source. Also the report\'s id (the source of its action, kind "report"), the months and departments to pick from, and the guide\'s suggested wording for an action (empty while the guide is off). Counts and minutes only; never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true, freeText: true,
    input: { type: 'object', additionalProperties: false, properties: {
      month: { type: 'string', pattern: MONTH_PATTERN, maxLength: 7, description: 'The month, as YYYY-MM on the site\'s own calendar, for example "2026-11". Default: this month so far.' },
      departmentId: { type: 'string', pattern: '^dept-[a-z0-9-]+$', maxLength: 64, description: 'The department, for example dept-outpatients. Default: the department with the most clinic sessions. The answer lists the departments.' } } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'month', 'department', 'reportId', 'period', 'figures', 'longestWait', 'care', 'guide', 'departments', 'months', 'notFor'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, month: { type: 'string' }, monthName: { type: 'string' },
      department: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'string' }, name: { type: 'string' } } },
      reportId: { type: 'string', description: 'The report\'s id, rep-YYYYMM: send it as the source id (kind "report") to ospeli_actions_create, with the department as placeId.' },
      period: { type: 'object', required: ['since', 'until', 'partial', 'label', 'covered', 'recordsFrom', 'previous'], properties: { since: TIME, until: TIME, partial: { type: 'boolean' },
        label: { type: 'string', description: 'The period in words; says when the records start if after its first day, for example "November 2026 (records from 4 November)".' },
        covered: { type: 'boolean', description: 'true: the site\'s records start on or before the period\'s first day.' },
        recordsFrom: { type: ['string', 'null'], description: 'When the site\'s first clinic, feedback or walk record was made (ISO time); null: none yet.' },
        previous: { type: 'object', description: 'The period before, with covered: false when the records start after its first day (its figures are then null).' } } },
      figures: { type: 'array', items: FIGURE_OUT },
      longestWait: { type: 'object', required: ['now', 'before'], properties: { now: WAIT_OUT, before: WAIT_OUT } },
      feedbackByKind: { type: 'array', items: { type: 'object', required: ['kind', 'name', 'value', 'before'], properties: { kind: { type: 'string' }, name: { type: 'string' }, value: { type: ['integer', 'null'] }, before: { type: ['integer', 'null'] } } } },
      completeness: { type: 'object', description: 'What the figures rest on: patients called (with a wait), walks finished, walks left out because their clock was set back, feedback items.' },
      care: { type: 'object', required: ['flag', 'setting', 'basis'], description: 'Few records: when the longest wait rests on fewer waits than the setting, flag is true and text says "Few records this month: read with care". Shown on the sheet and on paper.',
        properties: { flag: { type: 'boolean' }, setting: { type: 'integer' }, waits: { type: 'integer' }, text: { type: ['string', 'null'] }, basis: { type: 'string' } } },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' },
        suggestions: { type: 'array', items: { type: 'object', required: ['rule', 'text', 'why', 'basis'], properties: { rule: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' }, basis: { type: 'string' } } } } } },
      departments: { type: 'array', items: { type: 'object', required: ['id', 'name'] } },
      months: { type: 'array', items: { type: 'object', required: ['month', 'name'] } },
      notFor: { type: 'string' } } },
    async run(core, input) {
      const st = await state(core);
      if (!st.departments.length) throw new CommandError('not-found', 'This site has no departments yet, so there is nothing to report on.');
      const month = input.month ?? monthOf(st.now, st.offsetMinutes);
      if (!validMonth(month)) throw new CommandError('invalid-input', 'month is YYYY-MM, for example "2026-11".');
      // Default: the department with the most clinic sessions (the first listed on a tie), else the first.
      const sessions = new Map();
      for (const e of st.events) if (e.type === 'session.planned' && e.data?.placeId) sessions.set(e.data.placeId, (sessions.get(e.data.placeId) || 0) + 1);
      const busiest = [...st.departments].sort((a, b) => (sessions.get(b.id) || 0) - (sessions.get(a.id) || 0))[0];
      const dept = input.departmentId ? st.departments.find((d) => d.id === input.departmentId) : busiest;
      if (!dept) throw new CommandError('not-found', `No department with that id. Pick one of: ${st.departments.map((d) => d.id).join(', ')}.`, { departments: st.departments.map((d) => d.id) });
      const r = buildReport(st.events, st.maps, { placeId: dept.id, month, now: st.now, offsetMinutes: st.offsetMinutes });
      if (!r) throw new CommandError('invalid-input', `${monthName(month)} has not started yet on this site's calendar. Pick this month or one before it.`, { thisMonth: monthOf(st.now, st.offsetMinutes) });
      const words = await serviceWords();
      const how = (k) => ({ noRecordsBefore: r.period.previous.covered ? null : r.period.recordsFromDay, notCounted: !r.hasSessions && (k.id === 'patients-seen' || k.id === 'left-unseen') });
      const wait = (x) => (x ? { minutes: x.minutes, atLeast: x.atLeast, from: x.from, where: whereWords(x, { serviceWords: words }), text: waitText(x) } : null);
      const on = guideOn(st.events);
      return {
        asOf: st.now, synthetic: await isSynthetic(core), month, monthName: r.period.monthName, department: dept, reportId: r.reportId,
        period: { since: r.period.since, until: r.period.until, partial: r.period.partial, label: r.period.label, covered: r.period.covered, recordsFrom: r.period.recordsFrom, previous: { ...r.period.previous } },
        figures: KPIS.map((k) => ({ ...k, value: r.now.values[k.id], before: r.before.values[k.id], change: changeWords(r.now.values[k.id], r.before.values[k.id], k.unit, how(k)) })),
        longestWait: { now: wait(r.now.longest), before: wait(r.before.longest) },
        feedbackByKind: Object.entries(FEEDBACK_KINDS).map(([kind, name]) => ({ kind, name, value: r.now.feedback[kind], before: r.before.feedback[kind] })),
        completeness: { now: r.now.completeness, before: r.before.completeness },
        care: { ...r.care },
        guide: { on, rules: GUIDE_RULES.map((x) => ({ ...x })), suggestions: guideSuggestions(r, { on }) },
        departments: st.departments, months: monthsOffered(st.now, st.offsetMinutes).map((m) => ({ month: m, name: monthName(m) })),
        notFor: NOT_FOR,
      };
    },
    example: { input: { month: '2026-11', departmentId: 'dept-outpatients' } },
  },
  {
    name: 'ospeli_playbooks_guide_set',
    summary: 'Switch the report\'s guide on or off for this site. The guide is two fixed rules that suggest the wording of an action (from the longest wait; when more patients left before being seen than before); it never records anything. With it off the report and its action work the same. People only (operations manager, COO, outpatient manager).',
    kind: 'write', roles: REPORT_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) {
      if (guideOn(await core.events({ type: 'playbooks.guide-set' })) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
    },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
        return [{ type: 'playbooks.guide-set', subject: GUIDE_SUBJECT, actorRole: actor.role, at: core.now(), data: { on: input.on } }];
      });
      await core.recordAs(actor, 'playbooks.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((x) => x.seq) };
    },
    example: { input: { on: false } },
  },
];
