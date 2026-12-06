// Performance reporting (area D4): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// Slice 1: every measure the core KPI library counts (bed board, engineering) for a chosen period
// with the period before, its definition, source, what it leaves out and how it was counted; a
// one-page flow report for the site, printable and exported as CSV on the device; and the report's
// sign-off. An agent may propose a draft; only a person marks a report checked. Ospeli sends nothing.
// Reports flows and services, never people: no figure names, times or ranks a person.

import { CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, FORMAT, WRITE_STATUS, EVENT_SEQS, NOT_A_NAME, checkTypedText, isSynthetic, everyWardOrOutside } from '../../core/kit.js';
import { roleById, currentWords } from '../../core/model.js';
import {
  PERIODS, GUIDE_SUBJECT, GUIDE_RULES, MIN_CASES, periodBounds, measureRows, guideOn, ruleTooFew, csvOf, reportIdOf, reportStatus, valuesOf, changedSince,
} from './logic.js';

export const id = 'reporting';
export const PREFIX = 'ospeli_reporting_';
export const EVENT_PREFIX = 'reporting.';

export const SIGN_ROLES = ['ops-manager', 'coo'];
export const NOT_FOR = 'Reports flows and services, never people: no figure names, times or ranks a member of staff. No clinical quality judgement. Ospeli does not send a report: it makes a file a person sends. Targets shown are example settings, not standards.';
export const SIGN_NOTE = 'The check records the role, not a named person: anyone using a device set to this role can mark it checked. Named sign-off waits for the site server\'s sign-in.';

const PERIOD = { type: 'string', enum: Object.keys(PERIODS), description: 'this-week (Monday to now, site time), last-week (Monday to Monday) or this-month (the 1st to now).' };
const SITE = { ...ID, description: 'The site the report is for, for example site-main. The example hospital has site-main, site-north and site-east.' };
const NOTE = { type: 'string', maxLength: 200, description: 'Optional short note, at most 200 characters, about the figures (what was checked). Never a person\'s name or details.' };

// ---- reading the record, once per call ----
async function load(core) {
  const [events, beds, sites] = await Promise.all([core.events(), core.listEntities('bed'), core.listEntities('site')]);
  const offsetMinutes = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  return { events, bedCount: beds.length, sites, offsetMinutes, now: core.now() };
}
const guide = (events, rows) => {
  const on = guideOn(events.filter((e) => e.type === 'reporting.guide-set'));
  return { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions: on ? ruleTooFew(rows) : [] };
};
function siteOf(st, siteId) {
  const s = st.sites.find((x) => x.id === siteId);
  if (!s) throw new CommandError('not-found', `No site with that id. Sites here: ${st.sites.map((x) => x.id).join(', ') || 'none'}.`);
  return s;
}
const siteName = (s) => currentWords(s.hospital ? `${s.hospital}, ${s.name}` : s.name);
// What the figures are counted for: the whole hospital, until measures record a site (#262).
const countedFor = (s) => currentWords(`${s.hospital || s.name}, whole hospital (all sites)`);
const SCOPE = 'The measures are counted for the whole hospital: they do not record a site yet. Counting for one site is planned, not built.';

async function report(core, input) {
  const st = await load(core);
  const site = siteOf(st, input.siteId);
  const period = periodBounds(input.period, st.now, st.offsetMinutes);
  const measures = measureRows(st.events, { period, bedCount: st.bedCount, offsetMinutes: st.offsetMinutes });
  const reportId = reportIdOf(site.id, period.id);
  const status = reportStatus(st.events, reportId);
  const g = guide(st.events, measures);
  const named = (x) => (x ? { ...x, byRoleName: roleById(x.byRole)?.name || x.byRole } : null);
  const out = {
    asOf: st.now, synthetic: await isSynthetic(core), reportId, site: { id: site.id, name: siteName(site), countedFor: countedFor(site) }, scope: SCOPE, utcOffsetMinutes: st.offsetMinutes, period,
    measures, status: status.status, drafted: named(status.drafted), checked: named(status.checked),
    changedSinceCheck: status.checked ? changedSince(status.checked.values, measures) : [],
    mayCheck: !period.partial, mayUndo: status.mayUndo,
    history: status.history.map((x) => ({ step: x.step, at: x.at, byRole: x.byRole, byRoleName: roleById(x.byRole)?.name || x.byRole, ...(x.takenBack ? { takenBack: true } : {}), ...(x.step === 'undone' ? { tookBack: x.tookBack, reason: x.reason } : {}) })),
    tooFew: g.on ? g.suggestions : [], guide: g, signNote: SIGN_NOTE, notFor: NOT_FOR,
  };
  out.csv = csvOf(out);
  return { out, st, period, measures, reportId, status, site };
}

const ev = (type, subject, actor, core, data) => ({ type, subject, actorRole: actor.role, at: core.now(), data });
const ROW_OUT = { type: 'object', required: ['id', 'module', 'name', 'unit', 'value', 'numerator', 'denominator', 'before', 'counts', 'outOf', 'leavesOut', 'source', 'howCounted'] };

export const COMMANDS = [
  {
    name: 'ospeli_reporting_measures',
    summary: 'Every measure the reports hold, for one period (this week, last week or this month) beside the period before: value with what was counted and out of what, definition, source, what it leaves out, and how it was counted. Values are each module\'s own calculation on the event log, never counted a second way. Short gives values only. Read-only; whole-hospital numbers.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true,
    input: { type: 'object', additionalProperties: false, properties: { period: PERIOD, format: FORMAT('id, value, parts and the period before only', 'every definition and the how-counted line') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'period', 'measures', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, period: { type: 'object' }, measures: { type: 'array', items: { type: 'object', required: ['id', 'name', 'value'] } },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'] }, notFor: { type: 'string' }, total: { type: 'integer' }, truncated: { type: 'boolean' } } },
    async run(core, input) {
      const st = await load(core);
      const period = periodBounds(input.period ?? 'last-week', st.now, st.offsetMinutes);
      const rows = measureRows(st.events, { period, bedCount: st.bedCount, offsetMinutes: st.offsetMinutes });
      const measures = input.format === 'short'
        ? rows.map((r) => ({ id: r.id, name: r.name, unit: r.unit, value: r.value, numerator: r.numerator, denominator: r.denominator, before: r.before.value }))
        : rows;
      return { asOf: st.now, synthetic: await isSynthetic(core), period, measures, guide: guide(st.events, rows), notFor: NOT_FOR, total: rows.length, truncated: false };
    },
    example: { input: { period: 'last-week', format: 'short' } },
  },
  {
    name: 'ospeli_reporting_report_get',
    summary: 'The one-page flow report for a site and a period: every measure with its definition and the period before, whether it is drafted or checked (by which role, when, and which figures changed since), and the same report as CSV text to save on the device. Ospeli sends nothing. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false, siteWide: true, freeText: true,
    input: { type: 'object', additionalProperties: false, required: ['siteId', 'period'], properties: { siteId: SITE, period: PERIOD } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'reportId', 'site', 'period', 'measures', 'status', 'checked', 'mayCheck', 'csv', 'guide'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, reportId: { type: 'string' }, site: { type: 'object', description: 'The site asked for (id, name) and countedFor: what the figures cover (the whole hospital, until measures record a site).' }, scope: { type: 'string' }, utcOffsetMinutes: { type: 'number', description: 'Site time offset from UTC, in minutes; times on the report read in site time.' }, period: { type: 'object' },
      measures: { type: 'array', items: ROW_OUT }, status: { type: 'string', enum: ['not-started', 'drafted', 'checked'] },
      drafted: { type: ['object', 'null'] }, checked: { type: ['object', 'null'], description: 'The role that marked it checked, when, the values frozen then and an optional note (typed text).' },
      changedSinceCheck: { type: 'array', items: { type: 'string' } }, mayCheck: { type: 'boolean', description: 'False while the period is still running.' },
      mayUndo: { type: ['string', 'null'], enum: ['drafted', 'checked', null], description: 'The step ospeli_reporting_report_undo would take back (the latest still standing), or null.' },
      history: { type: 'array', items: { type: 'object', required: ['step', 'at', 'byRole'] }, description: 'Every step on this report in order: drafted, checked and undone. A step taken back stays, marked takenBack.' },
      tooFew: { type: 'array' }, guide: { type: 'object' }, csv: { type: 'string' }, signNote: { type: 'string' }, notFor: { type: 'string' } } },
    async run(core, input) { return (await report(core, input)).out; },
    example: { input: { siteId: 'site-main', period: 'last-week' } },
  },
  {
    name: 'ospeli_reporting_report_draft',
    summary: 'Mark a flow report as a draft ready for checking, keeping its figures as they are now. An agent may ask for this: it becomes a proposal a person accepts. It does not mark the report checked (ospeli_reporting_report_check, people only).',
    kind: 'write', roles: SIGN_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['siteId', 'period'], properties: { siteId: SITE, period: PERIOD } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, reportId: { type: 'string' }, events: EVENT_SEQS } },
    target: (input) => ({ id: `${input.siteId}-${input.period}`, word: 'report' }),
    wardOf: (core) => everyWardOrOutside(core),
    async precheck(core, input) {
      const { status } = await report(core, input);
      if (status.checked) throw new CommandError('conflict', 'This report is already marked checked. Nothing to draft.');
    },
    async run(core, input, { actor }) {
      const { period, measures, reportId } = await report(core, input);
      const values = valuesOf(measures);
      const recs = await core.appendChecked(async (events) => {
        const s = reportStatus(events, reportId);
        if (s.checked) throw new CommandError('conflict', 'This report is already marked checked. Nothing to draft.');
        return [ev('reporting.report-drafted', reportId, actor, core, { siteId: input.siteId, period: period.id, since: period.since, until: period.until, values })];
      });
      await core.recordAs(actor, 'reporting.report-drafted', reportId, { siteId: input.siteId, period: period.id });
      return { status: 'done', reportId, events: recs.map((r) => r.seq) };
    },
    example: { input: { siteId: 'site-main', period: 'last-week' } },
  },
  {
    name: 'ospeli_reporting_report_check',
    summary: 'Mark a flow report checked by your role, freezing its figures as they are now, so a later change shows. For a period that has ended only. People only: designed so that an agent proposes a draft and never signs. It records the role, not a named person. Ospeli sends nothing.',
    kind: 'write', roles: SIGN_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['siteId', 'period'], properties: { siteId: SITE, period: PERIOD, note: NOTE, notAName: NOT_A_NAME } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, reportId: { type: 'string' }, checkedAt: TIME, events: EVENT_SEQS } },
    check: (input) => checkTypedText(input, ['note']),
    async precheck(core, input) {
      const { period } = await report(core, input);
      if (period.partial) throw new CommandError('conflict', `${PERIODS[input.period]} has not ended, so its figures can still change. Check a period that has ended, for example last-week.`);
    },
    async run(core, input, { actor }) {
      checkTypedText(input, ['note']);
      const { period, measures, reportId } = await report(core, input);
      if (period.partial) throw new CommandError('conflict', `${PERIODS[input.period]} has not ended, so its figures can still change. Check a period that has ended, for example last-week.`);
      const values = valuesOf(measures);
      const recs = await core.appendChecked(async (events) => {
        const s = reportStatus(events, reportId);
        if (s.checked && !changedSince(s.checked.values, measures).length) throw new CommandError('conflict', `This report is already marked checked by ${roleById(s.checked.byRole)?.name || s.checked.byRole}, and no figure has changed since.`);
        return [ev('reporting.report-checked', reportId, actor, core, { siteId: input.siteId, period: period.id, since: period.since, until: period.until, values, ...(input.note ? { note: input.note.trim() } : {}) })];
      });
      // The audit entry holds ids only, never the note.
      await core.recordAs(actor, 'reporting.report-checked', reportId, { siteId: input.siteId, period: period.id, note: !!input.note });
      return { status: 'done', reportId, checkedAt: recs[0].at, events: recs.map((r) => r.seq) };
    },
    example: { input: { siteId: 'site-main', period: 'last-week' } },
  },
  {
    name: 'ospeli_reporting_report_undo',
    summary: 'Take back the latest step on a flow report, made by mistake: a check (the report goes back to the draft or to not started) or, with no check standing, a draft. Recorded as a new step in the log; the check or draft it takes back stays in the log and in the report\'s history, nothing is deleted, and the figures are counted again from the event log. Optional short reason, never a name. People only, the same roles that mark a report checked.',
    kind: 'write', roles: SIGN_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['siteId', 'period'], properties: { siteId: SITE, period: PERIOD, reason: { ...NOTE, description: 'Optional short reason, at most 200 characters, for example "checked the wrong week". Never a person\'s name or details.' }, notAName: NOT_A_NAME } },
    output: { type: 'object', required: ['status', 'tookBack', 'now'], properties: { status: WRITE_STATUS, reportId: { type: 'string' }, tookBack: { type: 'string', enum: ['drafted', 'checked'] }, now: { type: 'string', enum: ['not-started', 'drafted', 'checked'] }, events: EVENT_SEQS } },
    check: (input) => checkTypedText(input, ['reason']),
    async precheck(core, input) {
      const { status } = await report(core, input);
      if (!status.mayUndo) throw new CommandError('conflict', 'This report has no draft or check to take back.');
    },
    async run(core, input, { actor }) {
      checkTypedText(input, ['reason']);
      const { period, reportId } = await report(core, input);
      let step = null;
      const recs = await core.appendChecked(async (events) => {
        step = reportStatus(events, reportId).mayUndo;
        if (!step) throw new CommandError('conflict', 'This report has no draft or check to take back.');
        return [ev('reporting.report-undone', reportId, actor, core, { siteId: input.siteId, period: period.id, step, ...(input.reason ? { reason: input.reason.trim() } : {}) })];
      });
      // The audit entry holds ids only, never the reason.
      await core.recordAs(actor, 'reporting.report-undone', reportId, { siteId: input.siteId, period: period.id, step, reason: !!input.reason });
      const now = reportStatus(await core.events(), reportId).status;
      return { status: 'done', reportId, tookBack: step, now, events: recs.map((r) => r.seq) };
    },
    example: { input: { siteId: 'site-main', period: 'last-week', reason: 'Marked checked by mistake' }, needs: 'A flow report with a draft or a check standing: ospeli_reporting_report_draft (then ospeli_reporting_report_check for a check) makes one, and ospeli_reporting_report_get says which step would be taken back (mayUndo).' },
  },
  {
    name: 'ospeli_reporting_guide_set',
    summary: `Switch the reporting guide on or off. The guide is one fixed rule: a measure counted from fewer than ${MIN_CASES} cases (example setting, not a standard) is flagged "too few cases to read". With it off every report, export and check works the same. People only.`,
    kind: 'write', roles: SIGN_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the flags. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'reporting.guide-set' })) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'reporting.guide-set')) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('reporting.guide-set', GUIDE_SUBJECT, actor, core, { on: input.on })];
      });
      await core.recordAs(actor, 'reporting.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

// Every example runs as written on a fresh example hospital, except the undo, which needs a step
// to take back: a person drafts last week's report and checks it.
export async function prepareExample(core, command, { run }) {
  if (command.name !== 'ospeli_reporting_report_undo') return {};
  await run('ospeli_reporting_report_draft', { siteId: 'site-main', period: 'last-week' }, 'ops-manager');
  await run('ospeli_reporting_report_check', { siteId: 'site-main', period: 'last-week' }, 'coo');
  return {};
}
