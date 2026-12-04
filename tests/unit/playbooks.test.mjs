// Playbooks (X2), slice 1: the one-page monthly report. Every figure is recomputed here from a
// hand-built event log (clinic appointments, feedback) and a walk timed through the walk commands,
// with hand-checked numbers. The report's one action is the shared action object. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, commandByName, CommandError } from '../../web/app/core/commands.js';
import * as logic from '../../web/app/modules/playbooks/logic.js';

const END = '2026-12-04T18:00:00.000Z'; // 14:00 on 4 Dec on the example site (UTC-4)
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const MGR = 'ops-manager';

// A hand-built log. Times are UTC; the site is UTC-4, so 1 Nov 00:00 local is 1 Nov 04:00Z.
function clinicEvents() {
  const ev = [];
  const e = (at, type, subject, data = null, role = 'clinic-receptionist') => ev.push({ at, type, subject, actorRole: role, data });
  const session = (id, date, placeId, at) => e(at, 'session.planned', id, { sessionType: 'clinic', service: 'eye', placeId, date, start: '09:00', minutes: 240, slotMinutes: 15, runByRole: 'clinic-nurse', released: true }, 'outpatient-manager');
  const book = (id, sessionId, at, slotTime) => e(at, 'appointment.booked', id, { sessionId, sessionType: 'clinic', slotTime, code: `pc-${id.slice(4)}`, slotType: 'new' }, 'booking-clerk');
  // November, outpatients
  session('ses-00001', '2026-11-10', 'dept-outpatients', '2026-11-01T12:00:00Z');
  for (const [i, t] of [[1, '09:00'], [2, '09:15'], [3, '09:30'], [4, '09:45'], [5, '10:00']]) book(`apt-0000${i}`, 'ses-00001', '2026-11-02T12:00:00Z', t);
  e('2026-11-10T13:05:00Z', 'appointment.arrived', 'apt-00001'); e('2026-11-10T13:47:00Z', 'appointment.called', 'apt-00001'); e('2026-11-10T14:00:00Z', 'appointment.finished', 'apt-00001'); // 42 min
  e('2026-11-10T13:10:00Z', 'appointment.arrived', 'apt-00002'); e('2026-11-10T13:20:00Z', 'appointment.called', 'apt-00002'); e('2026-11-10T13:30:00Z', 'appointment.finished', 'apt-00002'); // 10 min
  e('2026-11-10T13:15:00Z', 'appointment.arrived', 'apt-00003'); e('2026-11-10T14:30:00Z', 'appointment.cancelled', 'apt-00003', { by: 'patient', reason: 'Left before being seen' }); // left
  e('2026-11-10T13:20:00Z', 'appointment.arrived', 'apt-00004'); e('2026-11-10T15:00:00Z', 'appointment.seen-no-times', 'apt-00004'); // seen, no wait
  e('2026-11-10T15:00:00Z', 'appointment.no-show', 'apt-00005', { reason: 'Did not arrive' }); // missed: in no figure
  // November, another department: in none of the outpatients figures
  session('ses-00002', '2026-11-12', 'dept-imaging', '2026-11-01T12:00:00Z');
  book('apt-00006', 'ses-00002', '2026-11-02T12:00:00Z', '09:00');
  e('2026-11-12T13:00:00Z', 'appointment.arrived', 'apt-00006'); e('2026-11-12T14:30:00Z', 'appointment.called', 'apt-00006'); e('2026-11-12T14:40:00Z', 'appointment.finished', 'apt-00006');
  // October, outpatients. apt-00007 ends at 23:30 on 31 Oct local (03:30Z on 1 Nov): October.
  session('ses-00003', '2026-10-31', 'dept-outpatients', '2026-10-01T12:00:00Z');
  book('apt-00007', 'ses-00003', '2026-10-02T12:00:00Z', '09:00');
  e('2026-11-01T02:40:00Z', 'appointment.arrived', 'apt-00007'); e('2026-11-01T02:55:00Z', 'appointment.called', 'apt-00007'); e('2026-11-01T03:30:00Z', 'appointment.finished', 'apt-00007'); // 15 min
  session('ses-00004', '2026-10-20', 'dept-outpatients', '2026-10-01T12:00:00Z');
  book('apt-00008', 'ses-00004', '2026-10-02T12:00:00Z', '09:00'); book('apt-00009', 'ses-00004', '2026-10-02T12:00:00Z', '09:15');
  e('2026-10-20T13:00:00Z', 'appointment.arrived', 'apt-00008'); e('2026-10-20T14:00:00Z', 'appointment.cancelled', 'apt-00008', { by: 'patient', reason: 'Left before being seen' });
  e('2026-10-20T13:00:00Z', 'appointment.arrived', 'apt-00009'); e('2026-10-20T13:20:00Z', 'appointment.called', 'apt-00009'); e('2026-10-20T13:40:00Z', 'appointment.finished', 'apt-00009'); // 20 min
  // December so far, outpatients: one seen on 2 Dec
  session('ses-00005', '2026-12-02', 'dept-outpatients', '2026-11-20T12:00:00Z');
  book('apt-00010', 'ses-00005', '2026-11-21T12:00:00Z', '09:00');
  e('2026-12-02T13:00:00Z', 'appointment.arrived', 'apt-00010'); e('2026-12-02T13:05:00Z', 'appointment.called', 'apt-00010'); e('2026-12-02T13:20:00Z', 'appointment.finished', 'apt-00010'); // 5 min
  // Feedback: two for outpatients in November (one received in October, logged in November), one for imaging, one card in October.
  const fb = (id, at, kind, serviceId, receivedAt) => e(at, 'feedback.logged', id, { kind, channel: 'in-person', serviceId, ...(receivedAt ? { receivedAt } : {}) }, 'patient-liaison');
  fb('fb-00001', '2026-11-05T15:00:00Z', 'complaint', 'dept-outpatients');
  fb('fb-00002', '2026-11-06T15:00:00Z', 'compliment', 'dept-outpatients');
  fb('fb-00003', '2026-11-07T15:00:00Z', 'complaint', 'dept-imaging');
  fb('fb-00004', '2026-11-03T15:00:00Z', 'card', 'dept-outpatients', '2026-10-28T15:00:00.000Z');
  return ev;
}

async function site({ walk = true } = {}) {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  await core.appendEvents(clinicEvents(), 'system', 'test log');
  if (walk) {
    // A walk in outpatients on 20 Nov: 3 min at reception, then 55 min waiting before the doctor.
    const at = (iso) => { time.now = iso; };
    const tap = (n, input = {}) => runCommand(core, n, input, human('ops-manager'));
    at('2026-11-20T14:00:00.000Z'); await tap('ospeli_walks_start', { title: 'Morning clinic visit', department: 'outpatients', guidanceSeen: true });
    await tap('ospeli_walks_step_start', { offList: true });
    at('2026-11-20T14:03:00.000Z'); await tap('ospeli_walks_step_done');
    await tap('ospeli_walks_step_name', { name: 'Checked in at reception', role: 'Reception', nameFrom: 'chosen', roleFrom: 'chosen' });
    at('2026-11-20T14:58:00.000Z'); await tap('ospeli_walks_step_start', { offList: true });
    at('2026-11-20T15:10:00.000Z'); await tap('ospeli_walks_step_done');
    await tap('ospeli_walks_step_name', { name: 'Seen by a doctor', role: 'Doctor', nameFrom: 'chosen', roleFrom: 'chosen' });
    await tap('ospeli_walks_finish', {});
    at(END);
  }
  return { core, time };
}
const report = (core, input = {}, role = MGR) => runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: 'dept-outpatients', ...input }, human(role));
const fig = (r, id) => r.figures.find((f) => f.id === id);

test('the report\'s figures are recomputed from the log: November against October, hand-checked', async () => {
  const { core } = await site();
  const r = await report(core);
  assert.equal(r.department.name, 'Outpatients');
  assert.equal(r.reportId, 'rep-202611');
  assert.equal(r.period.partial, false);
  assert.equal(r.period.since, '2026-11-01T04:00:00.000Z');
  assert.equal(r.period.until, '2026-12-01T04:00:00.000Z');
  // Longest wait: the walk's 55 min before the doctor beats the clinic's 42 min. October: 20 min in clinic.
  assert.equal(fig(r, 'longest-wait').value, 55);
  assert.equal(fig(r, 'longest-wait').before, 20);
  assert.equal(r.longestWait.now.from, 'walk');
  assert.match(r.longestWait.now.where, /Morning clinic visit.*before "Seen by a doctor"/);
  assert.equal(r.longestWait.before.from, 'clinic');
  assert.match(r.longestWait.before.where, /from arrived to called in/);
  // Seen: apt-1, apt-2, apt-4 (no times) = 3; October: apt-7 (ends 23:30 on 31 Oct) and apt-9 = 2.
  assert.equal(fig(r, 'patients-seen').value, 3);
  assert.equal(fig(r, 'patients-seen').before, 2);
  assert.equal(fig(r, 'patients-seen').change, 'Up 1 from 2 patients');
  // Left before being seen: apt-3; October apt-8.
  assert.equal(fig(r, 'left-unseen').value, 1);
  assert.equal(fig(r, 'left-unseen').before, 1);
  assert.match(fig(r, 'left-unseen').change, /^The same as before/);
  // Feedback: fb-1 and fb-2 in November; fb-4 was received in October (logged in November); fb-3 is imaging.
  assert.equal(fig(r, 'feedback-received').value, 2);
  assert.equal(fig(r, 'feedback-received').before, 1);
  assert.deepEqual(r.feedbackByKind.map((k) => [k.kind, k.value, k.before]), [['complaint', 1, 0], ['concern', 0, 0], ['compliment', 1, 0], ['card', 0, 1]]);
  assert.deepEqual(r.completeness.now, { patientsCalled: 2, walks: 1, walksLeftOut: 0, feedback: 2 });
});

test('without the walk the longest wait is the clinic\'s, named by its service and day', async () => {
  const { core } = await site({ walk: false });
  const r = await report(core);
  assert.equal(fig(r, 'longest-wait').value, 42);
  assert.equal(r.longestWait.now.from, 'clinic');
  assert.match(r.longestWait.now.where, /^Eye clinic on 2026-11-10: from arrived to called in$/);
  // Another department sees only its own: imaging's 90 min wait and nothing of outpatients.
  const img = await report(core, { departmentId: 'dept-imaging' });
  assert.equal(fig(img, 'longest-wait').value, 90);
  assert.equal(fig(img, 'patients-seen').value, 1);
  assert.equal(fig(img, 'left-unseen').value, 0);
  assert.equal(fig(img, 'feedback-received').value, 1);
});

test('the month still running is compared with the same days of the month before', async () => {
  const { core } = await site();
  const r = await report(core, { month: '2026-12' });
  assert.equal(r.period.partial, true);
  assert.equal(r.period.until, END);
  assert.equal(r.period.previous.since, '2026-11-01T04:00:00.000Z');
  assert.equal(r.period.previous.until, '2026-11-04T18:00:00.000Z', 'three days and 14 hours of November, the same as December so far');
  assert.match(r.period.label, /1 to 4 December \(month so far\)/);
  assert.match(r.period.previous.label, /1 to 4 November \(the same days\)/);
  assert.equal(fig(r, 'patients-seen').value, 1);
  assert.equal(fig(r, 'patients-seen').before, 0, 'November\'s patients were seen on the 10th, after the same days');
  assert.equal(fig(r, 'longest-wait').value, 5);
  assert.equal(fig(r, 'longest-wait').before, null);
  assert.equal(fig(r, 'longest-wait').change, 'No figure before to compare');
  // The default is this month, and the first department with clinic sessions.
  const d = await runCommand(core, 'ospeli_playbooks_report', {}, human('ward-nurse'));
  assert.equal(d.month, '2026-12'); assert.equal(d.department.id, 'dept-outpatients');
  assert.equal(d.months[0].month, '2026-12'); assert.equal(d.months.length, 12);
});

test('every figure has a written definition with its source', () => {
  assert.equal(logic.KPIS.length, 4);
  for (const k of logic.KPIS) {
    for (const f of ['definition', 'counts', 'outOf', 'leavesOut', 'source']) assert.ok(typeof k[f] === 'string' && k[f].length > 10, `${k.id}.${f}`);
    assert.match(k.source, /local definition|DOI|PMID|standard/i, k.id);
  }
});

test('refusals: a month not started, a made-up department, a badly written month, a field it does not know', async () => {
  const { core } = await site({ walk: false });
  await assert.rejects(report(core, { month: '2027-01' }), (e) => e.code === 'invalid-input' && /has not started/.test(e.message));
  await assert.rejects(report(core, { departmentId: 'dept-made-up' }), (e) => code('not-found')(e) && !/made-up/.test(e.message), 'the error never echoes a made-up id');
  await assert.rejects(report(core, { month: '2026-13' }), code('invalid-input'));
  await assert.rejects(report(core, { month: 'November' }), code('invalid-input'));
  await assert.rejects(report(core, { departmentId: 'ward-a1' }), code('invalid-input'));
  await assert.rejects(report(core, { name: 'x' }), code('invalid-input'));
});

test('the report\'s action is the shared action object: who (a role), what (typed), by when; at the department', async () => {
  const { core } = await site({ walk: false });
  const r = await report(core);
  const make = (over = {}, role = MGR) => runCommand(core, 'ospeli_actions_create', {
    title: 'Open a second check-in desk on clinic mornings', ownerRole: 'outpatient-manager', source: { kind: 'report', id: r.reportId },
    dueDate: '2026-12-31', placeId: 'dept-outpatients', ...over }, human(role));
  const out = await make();
  assert.equal(out.status, 'done');
  const list = await runCommand(core, 'ospeli_actions_list', { sourceKind: 'report', sourceId: r.reportId, placeId: 'dept-outpatients' }, human('coo'));
  assert.equal(list.actions.length, 1);
  assert.deepEqual([list.actions[0].title, list.actions[0].ownerRole, list.actions[0].dueDate], ['Open a second check-in desk on clinic mornings', 'outpatient-manager', '2026-12-31']);
  // Who may raise one: the report's roles only.
  await assert.rejects(make({ title: 'Something else to do' }, 'ward-nurse'), code('forbidden'));
  // The source id is a short prefix and digits (rep-YYYYMM): words or a second dash are refused.
  await assert.rejects(make({ source: { kind: 'report', id: 'rep-2026-11' } }), code('invalid-input'));
  // Attack: a name or a phone number in the title is refused, nothing written.
  const before = (await core.events({ type: 'action.created' })).length;
  await assert.rejects(make({ title: 'Ask Dr Smith to open the desk' }), code('invalid-input'));
  await assert.rejects(make({ title: 'Call 0123 456 7890 about the desk' }), code('invalid-input'));
  assert.equal((await core.events({ type: 'action.created' })).length, before);
});

test('an agent\'s action waits for a person; an agent cannot switch the guide; the report is for agents allowed everywhere only', async () => {
  const { core } = await site({ walk: false });
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'helper', role: MGR, wards, days: 30 }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'one-ward', role: MGR, wards: [wards[0]], days: 30 }, human('coo'));
  const bot = (name) => ({ type: 'agent', role: MGR, agent: name });
  // A read for the whole department: refused to an agent allowed on one ward.
  await assert.rejects(runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: 'dept-outpatients' }, bot('one-ward')), (e) => /every ward/.test(e.message));
  const before = (await core.events({ type: 'action.created' })).length;
  const p = await runCommand(core, 'ospeli_actions_create', { title: 'Walk the clinic visit again', ownerRole: MGR, source: { kind: 'report', id: 'rep-202611' }, placeId: 'dept-outpatients' }, bot('helper'));
  assert.equal(p.status, 'proposed');
  assert.equal((await core.events({ type: 'action.created' })).length, before, 'nothing is recorded until a person accepts');
  await assert.rejects(runCommand(core, 'ospeli_playbooks_guide_set', { on: false }, bot('helper')));
});

test('the guide only suggests wording, says why and on what basis, and can be switched off', async () => {
  const { core } = await site();
  const on = await report(core);
  assert.equal(on.guide.on, true);
  assert.equal(on.guide.rules.length, 2);
  for (const r of on.guide.rules) assert.match(r.basis, /example setting, not a standard/i);
  const s = on.guide.suggestions.find((x) => x.rule === 'longest-wait');
  assert.match(s.text, /Seen by a doctor/);
  assert.ok(s.text.length <= 80, 'short enough to be an action title');
  assert.match(s.why, /55 min/);
  // left-unseen is 1 against 1: no suggestion from rule 2.
  assert.equal(on.guide.suggestions.some((x) => x.rule === 'left-unseen-up'), false);
  // A suggestion records nothing.
  assert.equal((await core.events({ type: 'action.created' })).length, 0);
  // Off: no suggestions; the figures are the same.
  await assert.rejects(runCommand(core, 'ospeli_playbooks_guide_set', { on: false }, human('ward-nurse')), code('forbidden'));
  await runCommand(core, 'ospeli_playbooks_guide_set', { on: false }, human(MGR));
  await assert.rejects(runCommand(core, 'ospeli_playbooks_guide_set', { on: false }, human(MGR)), code('conflict'));
  const off = await report(core);
  assert.equal(off.guide.on, false);
  assert.deepEqual(off.guide.suggestions, []);
  assert.deepEqual(off.figures.map((f) => f.value), on.figures.map((f) => f.value));
  // Rule 2 by itself, from the pure function: more left unseen than before.
  const fake = { now: { longest: null, values: { 'left-unseen': 3 } }, before: { values: { 'left-unseen': 1 } } };
  assert.deepEqual(logic.guideSuggestions(fake).map((x) => x.rule), ['left-unseen-up']);
  assert.deepEqual(logic.guideSuggestions(fake, { on: false }), []);
});

test('a walk whose clock was set back is left out and counted; walks elsewhere are not this department\'s', () => {
  const rec = (id, finishedAt, waitSec, extra = {}) => ({ id, startedAt: finishedAt, finishedAt, steps: [{ stepId: 'map-001-s1', waitSec, workSec: 60 }], ...extra });
  const maps = [
    { id: 'map-001', title: 'Clinic visit', walk: { id: 'w1', department: 'outpatients' }, today: [{ id: 'map-001-s1', name: 'Seen by a nurse' }],
      walks: [rec('w1', '2026-11-10T15:00:00Z', 600), rec('w2', '2026-11-11T15:00:00Z', 3000, { clockMoved: true })] },
    { id: 'map-002', title: 'Ward discharge', walk: { id: 'w3', department: 'wards' }, today: [{ id: 'map-002-s1', name: 'Discharge letter' }], walks: [rec('w3', '2026-11-12T15:00:00Z', 9000)] },
  ];
  const w = logic.walkFigures(maps, { placeId: 'dept-outpatients', since: '2026-11-01T04:00:00Z', until: '2026-12-01T04:00:00Z' });
  assert.equal(w.walks, 1); assert.equal(w.clockMovedLeftOut, 1);
  assert.equal(w.longest.minutes, 10); assert.equal(w.longest.step, 'Seen by a nurse');
});

test('month helpers', () => {
  assert.equal(logic.addMonths('2026-01', -1), '2025-12');
  assert.equal(logic.reportId('2026-11'), 'rep-202611');
  assert.equal(logic.monthOfReport('rep-202611'), '2026-11');
  assert.equal(logic.monthName('2026-02'), 'February 2026');
  assert.equal(logic.changeWords(5, 8, 'min'), 'Down 3 from 8 min');
  assert.ok(commandByName('ospeli_playbooks_report'));
});

// ---- Expert panel (lane B run 4) B2, B3, B4, N1, N2 and the Critic's first blocker (ospeli/ospeli#289) ----

// A log that starts in the middle of a month: the site's first clinic and feedback records are on
// 4 Nov (14:00 site time, 18:00Z), as on the example site.
function midMonthEvents({ called = 3 } = {}) {
  const ev = [];
  const e = (at, type, subject, data = null, role = 'clinic-receptionist') => ev.push({ at, type, subject, actorRole: role, data });
  e('2026-11-04T18:00:00Z', 'session.planned', 'ses-00011', { sessionType: 'clinic', service: 'eye', placeId: 'dept-outpatients', date: '2026-11-10', start: '09:00', minutes: 480, slotMinutes: 15, runByRole: 'clinic-nurse', released: true }, 'outpatient-manager');
  for (let i = 0; i < called; i++) {
    const id = `apt-${String(100 + i).padStart(5, '0')}`;
    const t0 = Date.parse('2026-11-10T13:00:00Z') + i * 60e3;
    e('2026-11-04T19:00:00Z', 'appointment.booked', id, { sessionId: 'ses-00011', sessionType: 'clinic', slotTime: '09:00', code: `pc-${String(100 + i).padStart(5, '0')}`, slotType: 'new' }, 'booking-clerk');
    e(new Date(t0).toISOString(), 'appointment.arrived', id);
    e(new Date(t0 + (10 + i) * 60e3).toISOString(), 'appointment.called', id);
    e(new Date(t0 + (20 + i) * 60e3).toISOString(), 'appointment.finished', id);
  }
  e('2026-11-05T15:00:00Z', 'feedback.logged', 'fb-00011', { kind: 'complaint', channel: 'in-person', serviceId: 'dept-outpatients' }, 'patient-liaison');
  return ev;
}
async function midMonthSite(opts) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  await core.appendEvents(midMonthEvents(opts), 'system', 'test log');
  return core;
}

test('B2: a log that starts in the middle of November is never compared with a period it does not cover', async () => {
  const core = await midMonthSite();
  const r = await report(core);
  assert.equal(r.period.recordsFrom, '2026-11-04T18:00:00.000Z', 'the first clinic or feedback record');
  assert.match(r.period.label, /^November 2026 \(records from 4 November\)$/, 'the label says the records start on 4 November');
  assert.equal(r.period.previous.covered, false);
  for (const f of r.figures) {
    assert.equal(f.before, null, `${f.id}: no figure before the records start`);
    assert.equal(f.change, 'No records before 4 November: no fair comparison', f.id);
    assert.doesNotMatch(f.change, /from 0/);
  }
  assert.equal(fig(r, 'patients-seen').value, 3, 'this period still counts what was recorded');
  // December so far against 1 to 4 November: the records start on 4 November, so no fair comparison either.
  const dec = await report(core, { month: '2026-12' });
  assert.equal(dec.period.previous.covered, false);
  assert.ok(dec.figures.every((f) => f.before == null && f.change === 'No records before 4 November: no fair comparison'));
  assert.match(dec.period.label, /^December 2026, 1 to 4 December \(month so far\)$/, 'December is wholly covered');
  // October: no records at all, so no figure and no comparison.
  const oct = await report(core, { month: '2026-10' });
  assert.ok(oct.figures.every((f) => f.value == null && f.before == null), 'October has no records');
  assert.match(oct.period.label, /no records: they start on 4 November/);
  // The pure function says the same.
  assert.equal(logic.changeWords(3, null, 'patients', { noRecordsBefore: '4 November' }), 'No records before 4 November: no fair comparison');
});

test('B2: a log that starts on the first day of the month before is a fair comparison (the hand-checked log)', async () => {
  const { core } = await site();
  const r = await report(core);
  assert.equal(r.period.previous.covered, true);
  assert.equal(r.period.label, 'November 2026');
  assert.equal(fig(r, 'patients-seen').before, 2);
});

test('N2 (Critic 1): a department with no booked clinic sessions says so, never "0 patients, the same as before"', async () => {
  const core = await midMonthSite();
  const r = await report(core, { departmentId: 'dept-emergency' });
  for (const id of ['patients-seen', 'left-unseen']) {
    assert.equal(fig(r, id).value, null, id);
    assert.equal(fig(r, id).change, 'Not counted here: no booked clinic sessions', id);
  }
});

test('B3: a report resting on few waits says so, on the sheet and in the answer', async () => {
  const thin = await report(await midMonthSite({ called: 3 }));
  assert.equal(thin.care.flag, true);
  assert.equal(thin.care.setting, 20);
  assert.match(thin.care.text, /^Few records this month: read with care\./);
  assert.match(thin.care.text, /3 waits/);
  assert.match(thin.care.basis, /example setting, not a standard/i);
  const full = await report(await midMonthSite({ called: 20 }));
  assert.equal(full.completeness.now.patientsCalled, 20);
  assert.equal(full.care.flag, false);
  assert.equal(logic.careFlag({ patientsCalled: 19, walks: 0 }).flag, true);
  assert.equal(logic.careFlag({ patientsCalled: 19, walks: 1 }).flag, false);
});

test('B4 and N1: the example site has patients who left before being seen, and the figure is counted from the log', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END });
  const r = await report(core);
  const left = fig(r, 'left-unseen').value;
  assert.ok(left > 0, `November's Outpatients report shows patients who left before being seen (${left})`);
  // Each one arrived, was never called in, and was closed by the patient as "Left before being seen".
  const ev = await core.events();
  const gone = ev.filter((e) => e.type === 'appointment.cancelled' && e.data?.reason === 'Left before being seen');
  assert.ok(gone.length >= left);
  for (const e of gone) {
    assert.equal(e.data.by, 'patient');
    const mine = ev.filter((x) => x.subject === e.subject).map((x) => x.type);
    assert.ok(mine.includes('appointment.arrived') && !mine.includes('appointment.called'), `${e.subject}: arrived, then left before the call`);
  }
  // N1: the source no longer names a shared helper that counts a different way.
  assert.doesNotMatch(logic.kpiById('left-unseen').source, /leftBeforeSeen/);
});
