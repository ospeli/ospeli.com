// Maternity and children's flow (A7), slice 2: closures to admissions. The charge midwife records
// that the unit is closed to admissions, with a reason picked from a list and the role that
// decided, and records the reopening; a slip is taken back with Undo within 10 minutes (a new
// event, nothing erased). The closures log and the "Unit closure hours" measure are recomputed
// from the event log with hand-checked numbers. The fourth guide rule (the same reason again and
// again) suggests a review, and is silent with the guide off. An agent's closure is a proposal;
// Undo is people only. Attack tests. Synthetic data only; a role is recorded, never a person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { findIdentifierFields } from '../../web/app/core/core.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/maternity/commands.js';
import { closuresOf, closureHours, guideSuggestions, CLOSURE_REASONS, GUIDE_RULES } from '../../web/app/modules/maternity/logic.js';

const NOW = '2026-12-04T18:00:00.000Z';
const SINCE = '2026-12-04T00:00:00.000Z';
const UNIT = 'ward-c1';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const T = (hhmm, day = '2026-12-04') => `${day}T${hhmm}:00.000Z`;
let seq = 0;
const ev = (type, at, data = null, actorRole = 'midwife-in-charge', subject = UNIT) => ({ seq: ++seq, type, subject, actorRole, at, data });

// ---- a day of closures, built by hand ----
// A: 22:00 the day before to 01:00 (no birthing room free): 1 h inside the day
// B: 02:00 to 05:00 (not enough staff), decided by the patient flow coordinator: 3 h
// C: 10:00, taken back at 10:03 (a slip): left out
// D: 12:00 to 13:00, then the reopening at 13:00 taken back at 13:04, so it runs on; ended 16:00: 4 h
// E: 17:00, still closed at 18:00: 1 h
// Another unit's closure (ward-c2) 06:00 to 09:00: not this unit's.
function handLog() {
  seq = 0;
  const E = [];
  E.push(ev('maternity.closure-started', T('22:00', '2026-12-03'), { reason: 'no-birthing-room', decidedBy: 'midwife-in-charge' }));
  E.push(ev('maternity.closure-ended', T('01:00')));
  E.push(ev('maternity.closure-started', T('02:00'), { reason: 'staffing', decidedBy: 'bed-manager' }));
  E.push(ev('maternity.closure-ended', T('05:00'), null, 'bed-manager'));
  E.push(ev('maternity.closure-started', T('06:00'), { reason: 'staffing', decidedBy: 'ops-manager' }, 'bed-manager', 'ward-c2'));
  E.push(ev('maternity.closure-ended', T('09:00'), null, 'bed-manager', 'ward-c2'));
  const c = ev('maternity.closure-started', T('10:00'), { reason: 'neonatal-full', decidedBy: 'midwife-in-charge' }); E.push(c);
  E.push(ev('maternity.closure-taken-back', T('10:03'), { seq: c.seq }));
  E.push(ev('maternity.closure-started', T('12:00'), { reason: 'staffing', decidedBy: 'midwife-in-charge' }));
  const r = ev('maternity.closure-ended', T('13:00')); E.push(r);
  E.push(ev('maternity.closure-taken-back', T('13:04'), { seq: r.seq }));
  E.push(ev('maternity.closure-ended', T('16:00')));
  E.push(ev('maternity.closure-started', T('17:00'), { reason: 'no-postnatal-bed', decidedBy: 'midwife-in-charge' }));
  return E;
}

test('the closures log and "Unit closure hours", recomputed from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  const { closures, current, last } = closuresOf(E, UNIT);
  assert.deepEqual(closures.map((c) => [c.from.slice(11, 16), c.to?.slice(11, 16) ?? null, c.reason, c.takenBack]), [
    ['22:00', '01:00', 'no-birthing-room', false], ['02:00', '05:00', 'staffing', false], ['10:00', null, 'neonatal-full', true],
    ['12:00', '16:00', 'staffing', false], ['17:00', null, 'no-postnatal-bed', false]]);
  assert.equal(closures[1].decidedBy, 'bed-manager', 'who decided: a role, never a person');
  assert.equal(current.from, T('17:00'));
  assert.deepEqual([last.what, last.at], ['start', T('17:00')]);
  // Hours closed inside 00:00-18:00: A 1 + B 3 + D 4 + E 1 = 9 of 18 hours = 0.5. C is a slip, left out.
  assert.deepEqual(closureHours(E, { since: SINCE, until: NOW, unitId: UNIT }), { value: 0.5, numerator: 9, denominator: 18, n: 4, takenBack: 1, closedNow: true });
  // The other unit: 3 of 18 hours, one closure.
  assert.deepEqual(closureHours(E, { since: SINCE, until: NOW, unitId: 'ward-c2' }), { value: 3 / 18, numerator: 3, denominator: 18, n: 1, takenBack: 0, closedNow: false });
  // A period with no closure: 0, not "no data".
  assert.deepEqual(closureHours(E, { since: T('06:00'), until: T('09:00'), unitId: UNIT }), { value: 0, numerator: 0, denominator: 3, n: 0, takenBack: 0, closedNow: false });
});

test('the fourth guide rule: the same reason three times in seven days suggests a review with the operations manager; fewer, or taken back, does not', () => {
  const nowMs = Date.parse(NOW);
  const cl = (day, reason, takenBack = false) => ({ from: T('09:00', day), to: T('10:00', day), reason, takenBack });
  const three = [cl('2026-11-28', 'staffing'), cl('2026-12-01', 'staffing'), cl('2026-12-04', 'staffing'), cl('2026-12-02', 'other')];
  const s = guideSuggestions({ board: [], counts: null, nowMs, closures: three });
  assert.deepEqual(s.map((x) => [x.rule, x.tell]), [['closure-repeat', 'ops-manager']]);
  assert.match(s[0].text, /^Closed to admissions 3 times in 7 days for the same reason: not enough staff on shift\./i);
  assert.match(s[0].basis, /Example setting, not a standard/);
  // One of them eight days ago, or one a slip taken back: no suggestion.
  assert.deepEqual(guideSuggestions({ board: [], counts: null, nowMs, closures: [cl('2026-11-26', 'staffing'), ...three.slice(1)] }), []);
  assert.deepEqual(guideSuggestions({ board: [], counts: null, nowMs, closures: [cl('2026-11-28', 'staffing', true), ...three.slice(1)] }), []);
  assert.equal(GUIDE_RULES.length, 4);
  assert.ok(GUIDE_RULES.every((r) => /Example setting, not a standard/.test(r.basis)));
});

// A site with the example hospital's places (and the maternity ward), then the given events.
async function site(events = [], { modules = false, end = NOW } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules });
  if (events.length) await core.appendEvents(events, 'system', 'hand-built maternity history');
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * 60e3; } };
}

test('the charge midwife closes the unit to admissions with a reason and who decided, takes a slip back with Undo, and reopens; the board and the log follow', async () => {
  const { core, run, advance } = await site();
  let b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  out('ospeli_maternity_board', b);
  assert.deepEqual([b.closure.closed, b.closure.since, b.closure.undo], [false, null, null]);
  assert.deepEqual(Object.keys(b.picks.closureReasons), Object.keys(CLOSURE_REASONS));
  assert.deepEqual(b.picks.deciders.map((x) => x.id), ['midwife-in-charge', 'bed-manager', 'ops-manager', 'coo']);
  await assert.rejects(run('ospeli_maternity_reopen', {}, 'midwife-in-charge'), code('conflict'), 'not closed: nothing to reopen');

  // A slip: closed, then Undo.
  const c1 = await run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge');
  out('ospeli_maternity_close', c1);
  assert.deepEqual([c1.status, c1.unitId, c1.closed, c1.reason, c1.events.length], ['done', UNIT, true, 'staffing', 1]);
  await assert.rejects(run('ospeli_maternity_close', { reason: 'other', decidedBy: 'bed-manager' }, 'bed-manager'), code('conflict'), 'already closed: a second closure is refused (a double tap too)');
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.deepEqual([b.closure.closed, b.closure.reasonWord, b.closure.decidedByName, b.closure.undo?.seq, b.closure.undo?.what], [true, 'Not enough staff on shift', 'Charge midwife', c1.events[0], 'start']);
  const u = await run('ospeli_maternity_closure_undo', { seq: c1.events[0] }, 'midwife-in-charge');
  out('ospeli_maternity_closure_undo', u);
  assert.deepEqual([u.status, u.closed], ['done', false]);
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: c1.events[0] }, 'midwife-in-charge'), code('conflict'), 'taken back already');
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.equal(b.closure.closed, false);
  let log = await run('ospeli_maternity_closures', {}, 'ops-manager');
  out('ospeli_maternity_closures', log);
  assert.deepEqual([log.total, log.closures.length, log.kpi.takenBack], [0, 0, 1], 'a slip taken back is not in the log; it is counted beside it');
  assert.ok((await core.events({ type: 'maternity.closure-started' })).length === 1, 'nothing erased: the slip stays in the record');

  // A real closure: two hours, then reopened; the reopening is a slip and is taken back; then reopened for real.
  const c2 = await run('ospeli_maternity_close', { reason: 'neonatal-full', decidedBy: 'bed-manager' }, 'midwife-in-charge');
  advance(120);
  const r1 = await run('ospeli_maternity_reopen', {}, 'midwife-in-charge');
  out('ospeli_maternity_reopen', r1);
  assert.equal(r1.closed, false);
  await assert.rejects(run('ospeli_maternity_reopen', {}, 'midwife-in-charge'), code('conflict'), 'a double tap on reopen');
  await run('ospeli_maternity_closure_undo', { seq: r1.events[0] }, 'midwife-in-charge');
  b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.deepEqual([b.closure.closed, b.closure.since], [true, (await core.events({ type: 'maternity.closure-started' })).at(-1).at], 'closed again from the same start');
  advance(60);
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: c2.events[0] }, 'midwife-in-charge'), code('conflict'), 'after the undo window the start cannot be taken back');
  const r2 = await run('ospeli_maternity_reopen', {}, 'bed-manager');
  log = await run('ospeli_maternity_closures', {}, 'ops-manager');
  assert.equal(log.total, 1);
  const x = log.closures[0];
  assert.deepEqual([x.reason, x.reasonWord, x.decidedBy, x.decidedByName, x.recordedByName, x.reopenedByName, x.openNow], ['neonatal-full', 'Neonatal care spaces full', 'bed-manager', 'Patient flow coordinator', 'Charge midwife', 'Patient flow coordinator', false]);
  assert.ok(Math.abs(x.hours - 3) < 0.01, `about 3 hours closed (${x.hours})`);
  assert.equal(log.kpi.id, 'closure-hours');
  assert.equal(log.kpi.source, 'local definition');
  assert.ok(Math.abs(log.kpi.numerator - x.hours) < 0.01, "the log's hours (two decimals) and the measure agree");
  assert.equal(r2.events.length, 1);
  // The role is recorded, never a person; the audit entry holds picks only.
  for (const e of await core.events({ type: ['maternity.closure-started', 'maternity.closure-ended', 'maternity.closure-taken-back'] })) {
    assert.ok(['midwife-in-charge', 'bed-manager'].includes(e.actorRole));
    assert.deepEqual(findIdentifierFields({ entities: [], events: [e] }), []);
  }
  const audit = (await core.auditLog()).filter((a) => a.action.startsWith('maternity.closure'));
  assert.deepEqual(audit.map((a) => a.action), ['maternity.closure-started', 'maternity.closure-taken-back', 'maternity.closure-started', 'maternity.closure-ended', 'maternity.closure-taken-back', 'maternity.closure-ended']);
});

test('who may: the charge midwife and the patient flow coordinator record closures; the others read the log', async () => {
  const { run } = await site();
  for (const r of ['ward-nurse', 'neonatal-nic', 'ops-manager']) await assert.rejects(run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'ops-manager' }, r), code('forbidden'), r);
  const c = await run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'ops-manager' }, 'bed-manager');
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: c.events[0] }, 'ward-nurse'), code('forbidden'));
  for (const r of ['ward-nurse', 'neonatal-nic', 'ops-manager', 'coo']) assert.equal((await run('ospeli_maternity_closures', {}, r)).closures.length, 1, r);
});

test('attack: a reason or a role off the list, typed text, a made-up unit, a field the command does not know, an undo of another kind of event', async () => {
  const { core, run } = await site();
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_maternity_close', { reason: 'Mrs Example in room 3', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'Dr Example' }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_close', { reason: 'staffing' }, 'midwife-in-charge'), code('invalid-input'), 'who decided is required');
  await assert.rejects(run('ospeli_maternity_close', { decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'), code('invalid-input'), 'a reason is required');
  await assert.rejects(run('ospeli_maternity_close', { reason: 'staffing', decidedBy: 'midwife-in-charge', note: 'call 555 0100' }, 'midwife-in-charge'), code('invalid-input'));
  await assert.rejects(run('ospeli_maternity_close', { unitId: 'ward-a1', reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'), code('not-found'), 'a medical ward is not a maternity unit');
  await assert.rejects(run('ospeli_maternity_close', { unitId: 'ward-zz9', reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'), (e) => e instanceof CommandError && !/ward-zz9/.test(e.message), 'never echoes a made-up id');
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: 999999 }, 'midwife-in-charge'), (e) => e instanceof CommandError && !/999999/.test(e.message));
  // A counts event's seq is not a closure step.
  const k = await run('ospeli_maternity_counts_set', { roomsOpen: 4, spacesOpen: 10, spacesInUse: 6 }, 'midwife-in-charge');
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: k.events[0] }, 'midwife-in-charge'), code('conflict'));
  await assert.rejects(run('ospeli_maternity_closures', { days: 400 }, 'ops-manager'), code('invalid-input'));
  assert.equal(await core.eventCount(), n + 1, 'only the counts were written');
});

test('agents: a closure from an agent is a proposal that changes nothing until a person accepts; Undo is people only', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'bed-manager', agent: 'flow-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_maternity_close', { reason: 'neonatal-full', decidedBy: 'bed-manager' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal((await run('ospeli_maternity_board', {}, 'midwife-in-charge')).closure.closed, false);
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'midwife-in-charge');
  assert.equal(acc.status, 'accepted');
  const b = await run('ospeli_maternity_board', {}, 'midwife-in-charge');
  assert.equal(b.closure.closed, true);
  await assert.rejects(run('ospeli_maternity_closure_undo', { seq: b.closure.undo.seq }, bot), code('forbidden'));
});

test('the guide: with closures for the same reason the board suggests a review; with the guide off it does not, and the closure is shown the same', async () => {
  const at = (d) => new Date(Date.parse(NOW) - d * 86400e3).toISOString();
  const later = (d, h) => new Date(Date.parse(NOW) - d * 86400e3 + h * 3600e3).toISOString();
  const E = [];
  for (const d of [6, 4, 2]) E.push({ type: 'maternity.closure-started', subject: UNIT, actorRole: 'midwife-in-charge', at: at(d), data: { reason: 'staffing', decidedBy: 'midwife-in-charge' } },
    { type: 'maternity.closure-ended', subject: UNIT, actorRole: 'midwife-in-charge', at: later(d, 2), data: null });
  const { run } = await site(E);
  let b = await run('ospeli_maternity_board', {}, 'ops-manager');
  assert.deepEqual(b.guide.suggestions.filter((s) => s.rule === 'closure-repeat').map((s) => s.tellName), ['Operations manager']);
  assert.equal(b.closure.kpi.n, 3);
  assert.equal(b.closure.kpi.numerator, 6);
  await run('ospeli_maternity_guide_set', { on: false }, 'ops-manager');
  b = await run('ospeli_maternity_board', {}, 'ops-manager');
  assert.deepEqual(b.guide.suggestions, []);
  assert.equal(b.closure.kpi.n, 3, 'everything else the same');
});

test('the synthetic history holds a few closures, each with a listed reason and role, none open at the end, and the guide stays quiet about them', async () => {
  const g = generateHospital({ end: NOW });
  const { closures, current } = closuresOf(g.events.filter((e) => e.type.startsWith('maternity.closure')), UNIT);
  assert.ok(closures.length >= 3 && closures.length <= 8, `${closures.length} closures in thirty days`);
  assert.equal(current, null);
  for (const c of closures) { assert.ok(CLOSURE_REASONS[c.reason]); assert.ok(['midwife-in-charge', 'bed-manager', 'ops-manager', 'coo'].includes(c.decidedBy)); }
  const { run } = await site([], { modules: true });
  const b = await run('ospeli_maternity_board', {}, 'ops-manager');
  out('ospeli_maternity_board', b);
  assert.ok(b.closure.kpi.n >= 0 && b.closure.kpi.value != null);
  assert.ok(!b.guide.suggestions.some((s) => s.rule === 'closure-repeat'));
});
