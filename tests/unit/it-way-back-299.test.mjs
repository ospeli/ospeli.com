// D3 IT, digital and cyber (ospeli/ospeli#299, the Critic's and Expert panel's blockers):
//   - synthetic history: a fresh example hospital at 09:40 has open IT reports and a "time to pick up",
//     recounted here by hand from the raw events (nothing from the module's logic);
//   - a suspicious email, link or message is a report kind that goes to the front, with what to do now,
//     and the password line;
//   - a security check recorded by mistake is taken back (people only), and the measures and the guide
//     leave it out; it stays in the log;
//   - an agent's proposal on an IT report is decided on the IT queue, never on Cleaning and transport;
//   - staff find IT on the Journey page (search "printer");
//   - the public pages say "In review", not "Built", until MODULE-STATUS records a built verdict.
// Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import * as pack from '../../web/app/modules/it/commands.js';
import { PROBLEMS, URGENT_DETAIL, PASSWORD_LINE, AFTER_SENT, WITHDRAW_REASONS } from '../../web/app/modules/it/logic.js';
import { shownOn as itShownOn, screensFor as itScreens } from '../../web/app/modules/it/screens.js';
import { decidedElsewhere } from '../../web/app/modules/proposals.js';
import { decideAt } from '../../web/app/modules/screens.js';
import { KEEPS_RUNNING, CHIP_NAMES } from '../../web/app/modules/departments.js';
import { moduleById } from '../../web/app/modules/registry.js';

const END = '2026-12-04T09:40:00.000Z'; // a Friday morning
const human = (role) => ({ type: 'human', role });
const agent = (role) => ({ type: 'agent', agent: 'desk-helper', role });
const rejects = async (p, code) => { await assert.rejects(p, (err) => { assert.equal(err.code, code, err.message); return true; }); };
const IT_KINDS = ['it-login', 'it-printer', 'it-network', 'it-device', 'it-app', 'it-suspicious'];

async function site(modules = true) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END, modules });
  return core;
}

test('synthetic history: a fresh example hospital at 09:40 has open IT reports and a time to pick up that a hand recount from the events gives', async () => {
  const { events } = generateHospital({ end: END });
  assert.deepEqual(generateHospital({ end: END }).events, events, 'the same every time');
  const mine = events.filter((e) => e.type.startsWith('it.') || (e.type.startsWith('task.') && IT_KINDS.includes(events.find((x) => x.type === 'task.requested' && x.subject === e.subject)?.data?.kind)));
  assert.ok(mine.filter((e) => e.type === 'task.requested').length >= 60, 'about a month of reports');
  assert.ok(mine.some((e) => e.type === 'it.check-recorded'), 'security checks too');
  for (const e of mine) assert.ok(e.at <= END, 'nothing after the end time');
  for (const e of mine.filter((x) => x.type === 'task.requested')) assert.equal(e.data.toLocationId, null);
  // Hand recount: replay each report's steps in time order.
  const reports = new Map();
  for (const e of mine) {
    const r = reports.get(e.subject);
    if (e.type === 'task.requested') reports.set(e.subject, { at: Date.parse(e.at), state: 'waiting', picked: null });
    else if (e.type === 'task.started' && r?.state === 'waiting') Object.assign(r, { state: 'started', picked: Date.parse(e.at) });
    else if (e.type === 'task.released' && r?.state === 'started') Object.assign(r, { state: 'waiting', picked: null });
    else if (e.type === 'task.completed' && r?.state === 'started') r.state = 'fixed';
    else if (e.type === 'task.cancelled' && r && r.state === 'waiting') r.state = 'cancelled';
  }
  const all = [...reports.values()];
  const open = all.filter((r) => r.state === 'waiting' || r.state === 'started');
  assert.ok(open.length >= 1, 'at least one open report');
  const since = Date.parse(END) - 28 * 864e5;
  const xs = all.filter((r) => r.picked != null && r.picked >= since && r.picked < Date.parse(END)).map((r) => (r.picked - r.at) / 60e3).sort((a, b) => a - b);
  const m = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;

  // The same through the commands, on a fresh site, as the IT service desk sees it.
  const core = await site();
  const d = await runCommand(core, 'ospeli_it_desk', { format: 'short' }, human('it-desk'));
  assert.equal(d.queue.open, open.length);
  assert.equal(d.kpis.find((k) => k.id === 'it-open-reports').value, open.length);
  const pick = d.kpis.find((k) => k.id === 'it-minutes-to-pickup');
  assert.equal(pick.denominator, xs.length);
  assert.equal(pick.value, Math.round(m), 'time to pick up: a number, and the hand recount');
  const q = await runCommand(core, 'ospeli_tasks_list', { team: 'it-desk', state: 'open' }, human('it-desk'));
  assert.ok(q.tasks.some((t) => t.state === 'requested'), 'something waiting in the queue');
  // The seeded open reports are away from the first wards, where people try the report first.
  assert.ok(q.tasks.every((t) => !['ward-a1', 'ward-a2', 'ward-a3'].includes(t.locationId)));
  // Every seeded check stands and has no gaps (a seed writes no follow-up action).
  assert.ok(d.checks.length >= 1 && d.checks.every((c) => c.result === 'ok'));
  // A new report still gets the next task number after all the history.
  const n = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Can wait' }, human('ward-nurse'));
  const max = Math.max(...events.filter((e) => e.type === 'task.requested').map((e) => Number(e.subject.slice(5))));
  assert.equal(n.taskId, `task-${String(max + 1).padStart(5, '0')}`);
});

test('a suspicious email, link or message: a report kind that goes to the front, with what to do now; the password line', () => {
  const s = PROBLEMS.find((p) => p.id === 'it-suspicious');
  assert.ok(s, 'the kind exists');
  assert.match(s.word, /suspicious email, link or message/i);
  assert.equal(s.urgent, true, 'urgent by default');
  assert.ok(pack.TASK_KINDS.some((k) => k.id === 'it-suspicious' && k.repeatable === true), 'two people may each report one');
  assert.match(AFTER_SENT['it-suspicious'], /Do not forward it/);
  assert.match(AFTER_SENT['it-suspicious'], /click it again/);
  assert.match(AFTER_SENT['it-suspicious'], /Leave the computer on/);
  assert.equal(PASSWORD_LINE, 'Never type or tell anyone a password here. The IT desk will never ask for it.');
  assert.equal(AFTER_SENT['it-login'], PASSWORD_LINE, 'shown after "Cannot log in"');
});

test('a suspicious email reported by any member of staff with priority urgent is first in the desk queue; the desk read gives the advice and the password line', async () => {
  const core = await site(false);
  const slow = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-device', locationId: 'ward-a2', detail: 'Can work, but slowly' }, human('ward-nurse'));
  const sus = await runCommand(core, 'ospeli_tasks_request', { kind: 'it-suspicious', locationId: 'dept-imaging', detail: 'Can wait', priority: 'urgent' }, human('radiographer'));
  const q = await runCommand(core, 'ospeli_tasks_list', { team: 'it-desk', state: 'open' }, human('it-desk'));
  assert.deepEqual(q.tasks.map((t) => t.id), [sus.taskId, slow.taskId]);
  // The tile counts the urgency people picked, not the priority: the suspicious email "can wait" for work.
  const d = await runCommand(core, 'ospeli_it_desk', {}, human('ward-nurse'));
  assert.equal(d.queue.cannotWork, 0);
  assert.equal(d.picks.passwordLine, PASSWORD_LINE);
  assert.match(d.picks.afterSent['it-suspicious'], /Do not forward/);
  assert.ok(d.picks.problems.find((p) => p.id === 'it-suspicious').urgent);
  assert.ok(d.comingLater.some((c) => /system status/i.test(c.name) && /planned/.test(c.name)), 'outages and downtime: planned, said in the app');
});

test('a check recorded by mistake is taken back by a person: it stays in the log, the measures and the guide leave it out', async () => {
  const core = await site(false);
  const c = await runCommand(core, 'ospeli_it_check_record', { area: 'screen-lock', result: 'gaps' }, human('it-lead'));
  let d = await runCommand(core, 'ospeli_it_desk', {}, human('it-lead'));
  assert.equal(d.kpis.find((k) => k.id === 'it-gaps-with-action').value, 0);
  assert.deepEqual(d.guide.suggestions.map((s) => s.rule), ['gaps-no-action']);
  // Attacks and refusals.
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Recorded by mistake' }, human('ward-nurse')), 'forbidden');
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Because the nurse said so' }, human('it-lead')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Recorded by mistake', note: 'x' }, human('it-lead')), 'invalid-input');
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: 'itc-99999', reason: 'Recorded by mistake' }, human('it-lead')), 'not-found');
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: '../itc-00001', reason: 'Recorded by mistake' }, human('it-lead')), 'invalid-input');
  assert.equal(commandByName('ospeli_it_check_withdraw').agents, false, 'people only');
  // A check with a follow-up open cannot be taken back until the follow-up is dropped.
  const a = await runCommand(core, 'ospeli_actions_create', { title: 'Set screens to lock when left', ownerRole: 'it-desk', source: { kind: 'audit', id: c.checkId } }, human('it-lead'));
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Recorded by mistake' }, human('it-lead')), 'conflict');
  await runCommand(core, 'ospeli_actions_status', { actionId: a.actionId, status: 'dropped', reason: 'Raised by mistake' }, human('it-lead'));
  const out = await runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: WITHDRAW_REASONS[0] }, human('it-desk'));
  assert.equal(out.status, 'done');
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Recorded by mistake' }, human('it-lead')), 'conflict');
  const log = await core.events({ type: ['it.check-recorded', 'it.check-withdrawn'] });
  assert.deepEqual(log.map((e) => [e.type, e.subject, e.actorRole]), [['it.check-recorded', c.checkId, 'it-lead'], ['it.check-withdrawn', c.checkId, 'it-desk']]);
  assert.deepEqual(log[1].data, { reason: 'Recorded by mistake' });
  d = await runCommand(core, 'ospeli_it_desk', {}, human('it-lead'));
  assert.equal(d.checks.length, 0, 'not listed');
  assert.equal(d.kpis.find((k) => k.id === 'it-gaps-with-action').value, null, 'not counted');
  assert.deepEqual(d.guide.suggestions, [], 'the guide asks for nothing');
  // Recorded again with the right result: a new check.
  const again = await runCommand(core, 'ospeli_it_check_record', { area: 'screen-lock', result: 'ok' }, human('it-lead'));
  assert.notEqual(again.checkId, c.checkId);
});

test('an agent cannot take back a check, even with agents on', async () => {
  const core = await site(false);
  const c = await runCommand(core, 'ospeli_it_check_record', { area: 'backups', result: 'ok' }, human('it-lead'));
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'desk-helper', role: 'it-lead', wards, days: 30 }, human('coo'));
  await rejects(runCommand(core, 'ospeli_it_check_withdraw', { checkId: c.checkId, reason: 'Recorded by mistake' }, agent('it-lead')), 'forbidden');
  assert.equal((await core.events({ type: 'it.check-withdrawn' })).length, 0);
});

test('an agent\'s proposal on an IT report is decided on the IT queue, never on Cleaning and transport', () => {
  const request = { command: 'ospeli_tasks_request', input: { kind: 'it-network', locationId: 'ward-a1', detail: URGENT_DETAIL } };
  const start = { command: 'ospeli_tasks_start', input: { taskId: 'task-01500' } };
  const porter = { command: 'ospeli_tasks_request', input: { kind: 'patient-move', locationId: 'ward-a1', toLocationId: 'dept-imaging' } };
  const itTaskIds = new Set(['task-01500']);
  assert.deepEqual(itShownOn(request), ['queue']);
  assert.deepEqual(itShownOn(start, { itTaskIds }), ['queue']);
  assert.equal(decidedElsewhere(request, 'support'), true, 'not on Cleaning and transport');
  assert.equal(decidedElsewhere(start, 'support', { itTaskIds }), true);
  assert.equal(decidedElsewhere(porter, 'support'), false, 'a porter job stays on the support board');
  assert.equal(decidedElsewhere(request, 'it'), false);
  const moduleOf = (c) => (c.startsWith('ospeli_tasks_') ? 'support' : null);
  assert.deepEqual(decideAt(request, 'it-desk', moduleOf), { moduleId: 'it', screen: 'queue' });
  assert.deepEqual(decideAt(start, 'it-lead', moduleOf, { itTaskIds }), { moduleId: 'it', screen: 'queue' });
  assert.equal(decideAt(request, 'ward-nurse', moduleOf), null, 'a role without the queue has nowhere to decide it');
  assert.deepEqual(decideAt(porter, 'support-supervisor', moduleOf), { moduleId: 'support', screen: 'board' });
  assert.deepEqual(itScreens('it-desk'), ['queue', 'report', 'checks']);
});

test('staff find IT on the Journey page: it is under "Keeps it running", and a search for "printer" or "IT" matches it', () => {
  assert.ok(KEEPS_RUNNING.includes('it'));
  const m = moduleById('it');
  const words = `${m.name} ${CHIP_NAMES.it || ''} ${m.summary}`.toLowerCase();
  for (const q of ['printer', 'it', 'wi-fi', 'suspicious email', 'log in']) assert.ok(words.includes(q), `"${q}" finds it`);
});

test('public pages say "In review" for IT, not "Built", until MODULE-STATUS records a built verdict', () => {
  const overview = readFileSync(new URL('../../web/overview.html', import.meta.url), 'utf8');
  const row = overview.split('\n').find((l) => l.includes('<h3>IT, digital and cyber</h3>'));
  assert.match(row, /<span class="st review">In review<\/span>/);
  assert.doesNotMatch(row, /st built/);
  assert.match(overview, /<a class="r" href="app\/#\/it">/, 'the phone list says In review too');
  const area = readFileSync(new URL('../../web/areas/it-digital-cyber/index.html', import.meta.url), 'utf8');
  assert.match(area, />In review</);
  assert.doesNotMatch(area, /same work-order engine/, 'IT reports are shared tasks, not work orders');
  assert.doesNotMatch(area, /proving recovery works|showing exposure|QR scan/);
  assert.match(area, /System status board \(planned\)/);
  assert.match(area, /Downtime mode \(planned\)/);
  for (const name of ['llms.txt', 'agents.md']) assert.match(readFileSync(new URL(`../../web/${name}`, import.meta.url), 'utf8'), /in review/i);
});
