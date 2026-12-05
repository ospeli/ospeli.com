// Operating rooms (module theatres, area A4): the five measures recomputed from a hand-built event
// log (hand-checked numbers), the case stamps through the shared slot and patient code commands
// (order, double tap, undo), cancellations on the day with a picked reason, the module's own commands
// with their refusals and attack tests, an agent's write waiting for a person, people-only commands
// refused for an agent, the guide and its switch, and the synthetic history. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/theatres/commands.js';
import {
  deriveTheatres, sessionUtilisation, onTimeStarts, onTheDayCancellations, theatreTurnaround, checklistComplete, ruleLateStartNoReason, ruleCancelReasonRising, guideOn,
} from '../../web/app/modules/theatres/logic.js';

const OFFSET = -240;
const MIN = 60e3;
const DAY = 864e5;
const NOW = '2026-11-06T18:00:00.000Z'; // Friday 14:00 at the example site (UTC-4)
const SINCE = '2026-10-30T00:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - OFFSET * MIN).toISOString();
const ev = (type, subject, atIso, data = null, actorRole = 'theatre-coordinator') => ({ type, subject, actorRole, at: atIso, data });

// ---- a small theatre history, built by hand ----
// L1 Theatre 1, general surgery, Mon 2 Nov 08:00-12:00 (240 min), held:
//   A in theatre 08:10 (10 min after the start: on time), out 09:10 (60 min); checklist all three done
//   B in theatre 09:30 (turnaround 20), out 10:30 (60 min); sign-out recorded "not done"
//   C cancelled on the day at 07:00, "No ward bed" (usually avoidable)
// L2 Theatre 2, orthopaedics, Tue 3 Nov 08:00-12:00, held, late start reason "Ward bed not ready":
//   D in theatre 08:40 (40 min late), out 11:40 (180 min); nothing recorded on the checklist
//   E in theatre 11:55 (turnaround 15), out 12:30 (5 min inside the session); checklist all done
//   F cancelled by the patient on 1 Nov (before the day: not counted)
// L3 Theatre 3, Wed 4 Nov 08:00, given back on 1 Nov (3 days ahead: counted as 240 unused minutes)
// L4 Theatre 4, Thu 5 Nov 08:00, given back on 20 Oct (16 days ahead: left out)
// L5 Theatre 1, ent, Thu 5 Nov 13:00-17:00, one case G booked, nobody ever in theatre (unused)
function handLog() {
  const E = [];
  const list = (id, theatre, service, date, start) => E.push(ev('session.planned', id, '2026-10-15T12:00:00.000Z',
    { sessionType: theatre, service, placeId: 'dept-theatres', date, start, minutes: 240, capacity: 4, runByRole: 'theatre-coordinator', released: true }));
  let n = 0;
  const book = (sessionId, theatre, order) => {
    n++;
    const c = `pc-${String(n).padStart(5, '0')}`; const a = `apt-${String(n).padStart(5, '0')}`;
    E.push(ev('code.opened', c, '2026-10-20T12:00:00.000Z', { kind: 'theatre-case', service: 'general-surgery', source: 'referral', placeId: 'dept-theatres' }),
      ev('code.stage', c, '2026-10-20T12:00:01.000Z', { stage: 'theatre.listed' }),
      ev('appointment.booked', a, '2026-10-20T12:00:02.000Z', { sessionId, sessionType: theatre, visitOrder: order, code: c, slotType: 'case', bookedFrom: 'referral' }));
    return a;
  };
  const stamps = (a, date, arrived, called, finished) => E.push(ev('appointment.arrived', a, at(date, arrived), null, 'theatre-nurse'),
    ev('appointment.called', a, at(date, called), null, 'theatre-nurse'), ev('appointment.finished', a, at(date, finished), null, 'theatre-nurse'));
  const check = (a, date, hhmm, pause, done) => E.push(ev('theatres.checklist-recorded', a, at(date, hhmm), { pause, done }, 'theatre-nurse'));
  list('ses-00001', 'theatre-1', 'general-surgery', '2026-11-02', '08:00');
  list('ses-00002', 'theatre-2', 'orthopaedics', '2026-11-03', '08:00');
  list('ses-00003', 'theatre-3', 'gynaecology', '2026-11-04', '08:00');
  list('ses-00004', 'theatre-4', 'urology', '2026-11-05', '08:00');
  list('ses-00005', 'theatre-1', 'ent', '2026-11-05', '13:00');
  const A = book('ses-00001', 'theatre-1', 1); const B = book('ses-00001', 'theatre-1', 2); const C = book('ses-00001', 'theatre-1', 3);
  const D = book('ses-00002', 'theatre-2', 1); const Ec = book('ses-00002', 'theatre-2', 2); const F = book('ses-00002', 'theatre-2', 3);
  book('ses-00005', 'theatre-1', 1);
  E.push(ev('session.cancelled', 'ses-00004', '2026-10-20T13:00:00.000Z', { reason: 'List given back' }));
  E.push(ev('appointment.cancelled', F, '2026-11-01T14:00:00.000Z', { by: 'patient', reason: 'Patient asked to cancel' }));
  E.push(ev('session.cancelled', 'ses-00003', '2026-11-01T15:00:00.000Z', { reason: 'List given back' }));
  E.push(ev('appointment.cancelled', C, at('2026-11-02', '07:00'), { by: 'site', reason: 'No ward bed' }));
  stamps(A, '2026-11-02', '07:55', '08:10', '09:10');
  for (const p of ['sign-in', 'time-out', 'sign-out']) check(A, '2026-11-02', '08:30', p, true);
  stamps(B, '2026-11-02', '09:20', '09:30', '10:30');
  check(B, '2026-11-02', '09:25', 'sign-in', true); check(B, '2026-11-02', '09:40', 'time-out', true); check(B, '2026-11-02', '10:25', 'sign-out', false);
  stamps(D, '2026-11-03', '08:20', '08:40', '11:40');
  stamps(Ec, '2026-11-03', '11:45', '11:55', '12:30');
  for (const p of ['sign-in', 'time-out', 'sign-out']) check(Ec, '2026-11-03', '12:20', p, true);
  E.push(ev('theatres.late-start-reason', 'ses-00002', at('2026-11-03', '09:00'), { reason: 'Ward bed not ready' }));
  E.push(ev('session.held', 'ses-00001', at('2026-11-02', '13:00')), ev('session.held', 'ses-00002', at('2026-11-03', '13:00')));
  return E.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}
const view = (events) => deriveTheatres(events, { pack, offsetMinutes: OFFSET });

test('the five measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const v = view(handLog());
  const p = { since: SINCE, until: NOW };
  // 1. Utilisation: used 60 + 60 (L1) + 180 + 5 (L2) = 305; planned 240 x 4 (L1, L2, L3 given back late, L5 unused); L4 left out.
  const u = sessionUtilisation(v, p);
  assert.deepEqual([u.numerator, u.denominator, u.releasedEarly, u.releasedLate, u.unused, u.leftOut], [305, 960, 1, 1, 1, 0]);
  assert.equal(u.value, 305 / 960);
  // 2. On-time starts: L1 +10 (on time), L2 +40 (late); L5 had nobody in theatre; 1 of 2.
  assert.deepEqual(onTimeStarts(v, p), { value: 1 / 2, numerator: 1, denominator: 2, late: 1 });
  // 3. Cancellations on the day: listed A B C D E G = 6 (F was cancelled before the day); cancelled C.
  const c = onTheDayCancellations(v, p);
  assert.deepEqual([c.numerator, c.denominator, c.avoidable, c.byReason], [1, 6, 1, { 'No ward bed': 1 }]);
  assert.deepEqual(c.cases.map((x) => x.label), ['Patient P3']);
  // 4. Turnaround: 09:10 to 09:30 = 20, 11:40 to 11:55 = 15; median 17.5.
  assert.deepEqual(theatreTurnaround(v, p), { value: 17.5, n: 2, leftOut: 0 });
  // 5. Checklist recorded complete: out of theatre A B D E; complete A and E; B has "not done"; D has nothing.
  assert.deepEqual(checklistComplete(v, p), { value: 2 / 4, numerator: 2, denominator: 4, notDone: 1, missing: 1 });
  // By service: orthopaedics only (L2): 185 of 240.
  assert.equal(sessionUtilisation(v, { ...p, service: 'orthopaedics' }).value, 185 / 240);
});

test('guide rules: a late start with no reason; one cancellation reason rising (needs 16 weeks of lists); the switch', () => {
  const E = handLog();
  // Rule 1 on Monday 2 Nov 10:00 is quiet (L1 started on time); on Tuesday 09:00 L2 is late but has a reason.
  assert.deepEqual(ruleLateStartNoReason(view(E), { now: at('2026-11-02', '10:00'), offsetMinutes: OFFSET }), []);
  const noReason = E.filter((e) => e.type !== 'theatres.late-start-reason');
  const s = ruleLateStartNoReason(view(noReason), { now: at('2026-11-03', '10:00'), offsetMinutes: OFFSET });
  assert.deepEqual(s.map((x) => [x.rule, x.listId]), [['late-start-no-reason', 'ses-00002']]);
  assert.match(s[0].text, /40 minutes after the planned start/);
  // Rule 2: only one "No ward bed" and no lists 16 weeks back: nothing.
  assert.deepEqual(ruleCancelReasonRising(view(E), { now: NOW }), []);
  // Add an old list (20 weeks back) and three recent "No ward bed" cancellations: it fires, 3 against an average of 0.
  const more = [...E, ev('session.planned', 'ses-00009', '2026-06-01T12:00:00.000Z', { sessionType: 'theatre-4', service: 'urology', placeId: 'dept-theatres', date: '2026-06-15', start: '08:00', minutes: 240, capacity: 4, runByRole: 'theatre-coordinator', released: true })];
  for (const [i, d] of [[11, '2026-11-02'], [12, '2026-11-03'], [13, '2026-11-05']]) {
    const sesId = `ses-000${i}`;
    more.push(ev('session.planned', sesId, '2026-10-15T12:00:00.000Z', { sessionType: 'theatre-3', service: 'urology', placeId: 'dept-theatres', date: d, start: '13:00', minutes: 240, capacity: 4, runByRole: 'theatre-coordinator', released: true }),
      ev('code.opened', `pc-000${i}`, '2026-10-20T12:00:00.000Z', { kind: 'theatre-case', service: 'urology', source: 'referral' }),
      ev('appointment.booked', `apt-000${i}`, '2026-10-20T12:00:02.000Z', { sessionId: sesId, sessionType: 'theatre-3', visitOrder: 1, code: `pc-000${i}`, slotType: 'case', bookedFrom: 'referral' }),
      ev('appointment.cancelled', `apt-000${i}`, at(d, '11:00'), { by: 'site', reason: 'No ward bed' }));
  }
  more.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
  const r = ruleCancelReasonRising(view(more), { now: NOW });
  assert.deepEqual(r.map((x) => [x.reason, x.count, x.priorAverage]), [['No ward bed', 4, 0]]);
  assert.deepEqual(r[0].cases.map((x) => x.label), ['Patient P3', 'Patient P11', 'Patient P12', 'Patient P13']);
  assert.equal(guideOn([...E, ev('theatres.guide-set', 'theatres-guide', NOW, { on: false })]), false);
});

// A site with the example hospital's places and no theatre history, and a list today that began at 08:00.
const TODAY = '2026-11-06';
async function site({ end = at(TODAY, '08:30') } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  const plan = await run('ospeli_slots_session_plan', { sessionType: 'theatre-2', service: 'general-surgery', placeId: 'dept-theatres', date: TODAY, start: '08:00', minutes: 240, capacity: 4, runByRole: 'theatre-coordinator' }, 'theatre-coordinator');
  const cases = [];
  for (let i = 1; i <= 3; i++) {
    const { code: c } = await run('ospeli_codes_open', { kind: 'theatre-case', service: 'general-surgery', source: 'referral', placeId: 'dept-theatres', ...(i > 1 ? { again: true } : {}) }, 'theatre-coordinator');
    const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: i, code: c, slotType: 'case', bookedFrom: 'referral' }, 'theatre-coordinator');
    cases.push({ code: c, appointmentId });
  }
  const today = async (role = 'theatre-nurse') => (await run('ospeli_theatres_today', {}, role)).lists.find((l) => l.sessionId === plan.sessionId);
  return { core, run, sessionId: plan.sessionId, cases, today, advance: (m) => { t += m * MIN; } };
}
const tap = (run, next, role = 'theatre-nurse') => run(next.command, next.input, role);

test('the theatre nurse runs a case end to end with the shared commands: each stamp once, in order, with its time', async () => {
  const { core, run, today, cases, advance } = await site();
  let l = await today();
  out('ospeli_theatres_today', await run('ospeli_theatres_today', {}, 'theatre-nurse'));
  let c = l.cases[0];
  assert.deepEqual([c.label, c.stageWord, c.next.step, c.next.command, c.skipTo.step], ['Patient P1', 'Listed', 'sent-for', 'ospeli_codes_stage', 'arrived']);
  const order = ['sent-for', 'arrived', 'called', 'finished', 'recovery-left'];
  for (const step of order) {
    c = (await today()).cases[0];
    assert.equal(c.next.step, step);
    await tap(run, c.next);
    // A fast second tap sends the same step again: done, nothing written.
    const n = await core.eventCount();
    const again = await tap(run, c.next);
    assert.equal(again.status, 'done');
    assert.equal(await core.eventCount(), n, `${step}: a second tap writes nothing`);
    advance(20);
  }
  c = (await today()).cases[0];
  assert.equal(c.next, null);
  assert.deepEqual(Object.values(c.times).every((x) => /^\d\d:\d\d$/.test(x)), true, 'every stamp has a time');
  // Out of order is refused: the second case cannot go out of theatre before it is in.
  await assert.rejects(run('ospeli_slots_step', { appointmentId: cases[1].appointmentId, step: 'finished' }, 'theatre-nurse'), code('conflict'));
  // Left recovery cannot come twice, and a stamp on a closed... a stage that does not follow is refused.
  await assert.rejects(run('ospeli_codes_stage', { code: cases[0].code, stage: 'theatre.sent-for' }, 'theatre-nurse'), code('conflict'));
  // An agent's stamp is refused, not turned into a proposal: a stamp is the time a person saw it happen.
  const before = await core.eventCount();
  await assert.rejects(run('ospeli_slots_step', { appointmentId: cases[1].appointmentId, step: 'arrived' }, { type: 'agent', role: 'theatre-nurse', agentId: 'agent-x' }), (e) => e instanceof CommandError);
  assert.equal(await core.eventCount(), before);
  // A role outside the theatre cannot stamp.
  await assert.rejects(run('ospeli_slots_step', { appointmentId: cases[1].appointmentId, step: 'arrived' }, 'ward-nurse'), code('forbidden'));
  l = await today();
  assert.equal(l.firstCase.late, true, 'the first case went into theatre after 08:15');
});

test('Undo: offered for 2 minutes after "In theatre", gone at 2 minutes 1 second; the shared undo puts it back and keeps both in the log', async () => {
  const { core, run, today, advance } = await site();
  let c = (await today()).cases[0];
  await tap(run, c.skipTo); // already here: "Patient arrived" without "sent for"
  c = (await today()).cases[0];
  await tap(run, c.next); // In theatre
  c = (await today()).cases[0];
  assert.equal(c.undo.step, 'called');
  advance(1); // the clock ticks a second per call as well
  c = (await today()).cases[0];
  assert.ok(c.undo, 'still offered within two minutes');
  const until = Date.parse(c.undo.until);
  advance((until - Date.parse(core.now())) / MIN + 1 / 60); // exactly 1 second past the 2 minutes
  c = (await today()).cases[0];
  assert.equal(c.undo, null, 'gone after 2 minutes');
  // Within the window, the undo itself runs (people only) and the case is back to arrived.
  const fresh = await site();
  let f = (await fresh.today()).cases[0];
  await tap(fresh.run, f.skipTo); f = (await fresh.today()).cases[0]; await tap(fresh.run, f.next);
  f = (await fresh.today()).cases[0];
  await assert.rejects(fresh.run(f.undo.command, f.undo.input, { type: 'agent', role: 'theatre-nurse', agentId: 'agent-x' }), (e) => e instanceof CommandError, 'an agent cannot undo');
  await fresh.run(f.undo.command, f.undo.input, 'theatre-nurse');
  f = (await fresh.today()).cases[0];
  assert.deepEqual([f.state, f.times.inTheatre, f.next.step], ['arrived', null, 'called']);
  assert.equal((await fresh.core.events({ type: 'appointment.called' })).length, 1, 'the wrong step stays in the log');
});

test('cancel on the day: the coordinator picks a reason; the nurse cannot; not after the patient is sent for; it counts on the day', async () => {
  const { run, today, cases } = await site();
  await assert.rejects(run('ospeli_slots_cancel', { appointmentId: cases[2].appointmentId, by: 'site', reason: 'No ward bed' }, 'theatre-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_slots_cancel', { appointmentId: cases[2].appointmentId, by: 'site', reason: 'Because I said so' }, 'theatre-coordinator'), (e) => e instanceof CommandError, 'a reason not on the list is refused');
  await run('ospeli_slots_cancel', { appointmentId: cases[2].appointmentId, by: 'site', reason: 'No ward bed' }, 'theatre-coordinator');
  const l = await today('theatre-coordinator');
  assert.deepEqual([l.cases[2].stageWord, l.cases[2].cancelled.reason, l.cases[2].cancelled.onTheDay], ['Cancelled', 'No ward bed', true]);
  assert.equal(l.cases[0].mayCancel, true);
  await tap(run, l.cases[0].next);
  assert.equal((await today()).cases[0].mayCancel, false, 'not offered once the patient is sent for');
  const summary = (await run('ospeli_theatres_today', {}, 'ops-manager')).summary;
  assert.equal(summary.cancelledOnTheDay, 1);
});

test('the checklist: done or not done per pause, by role; only once the patient has arrived; people only (an agent is refused, not proposed)', async () => {
  const { core, run, today, cases } = await site();
  const a = cases[0].appointmentId;
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'sign-in', done: true }, 'theatre-nurse'), code('conflict'), 'not before the patient has arrived');
  await run('ospeli_slots_step', { appointmentId: a, step: 'arrived' }, 'theatre-nurse');
  await run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'sign-in', done: true }, 'theatre-nurse');
  const n = await core.eventCount();
  await run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'sign-in', done: true }, 'theatre-nurse');
  assert.equal(await core.eventCount(), n, 'the same pick again writes nothing');
  await run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'sign-in', done: false }, 'theatre-coordinator');
  const c = (await today()).cases[0];
  assert.deepEqual([c.checklist['sign-in'].done, c.checklist['sign-in'].byRole, c.checklist['time-out']], [false, 'theatre-coordinator', null]);
  const e = (await core.events({ type: 'theatres.checklist-recorded' })).at(-1);
  assert.deepEqual(Object.keys(e.data).sort(), ['done', 'pause'], 'a pause and yes or no: no content, no person');
  // Attacks: a role outside the list, a made-up case, a pause that is not on the list, a field it does not know, typed text.
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'time-out', done: true }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: 'apt-99999', pause: 'time-out', done: true }, 'theatre-nurse'), code('not-found'));
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'swab-count', done: true }, 'theatre-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'time-out', done: true, note: 'Dr Smith 0712345678' }, 'theatre-nurse'), code('invalid-input'));
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'time-out', done: 'yes' }, 'theatre-nurse'), code('invalid-input'));
  const m = await core.eventCount();
  await assert.rejects(run('ospeli_theatres_checklist_record', { appointmentId: a, pause: 'time-out', done: true }, { type: 'agent', role: 'theatre-nurse', agentId: 'agent-x' }), (err) => err instanceof CommandError);
  assert.equal(await core.eventCount(), m, 'an agent changes nothing');
  assert.equal((await run('ospeli_proposals_list', {}, 'theatre-coordinator')).proposals.length, 0, 'and nothing waits as a proposal');
});

test('late start: refused while on time; recorded with a pick; an agent\'s pick waits for a person; the guide asks for it and switches off', async () => {
  const { core, run, today, sessionId, cases, advance } = await site();
  // 08:00 list; at 08:30 nobody is in theatre: late, and the guide asks for a reason.
  let s = (await run('ospeli_theatres_today', {}, 'theatre-coordinator'));
  assert.deepEqual(s.guide.suggestions.map((x) => x.listId), [sessionId]);
  await assert.rejects(run('ospeli_theatres_late_start_record', { sessionId, reason: 'Kit not ready' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_theatres_late_start_record', { sessionId: 'ses-99999', reason: 'Kit not ready' }, 'theatre-coordinator'), code('not-found'));
  await assert.rejects(run('ospeli_theatres_late_start_record', { sessionId, reason: 'The surgeon was late' }, 'theatre-coordinator'), code('invalid-input'));
  // An agent with every ward: a proposal that changes nothing until the coordinator accepts.
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'theatre-bot', role: 'theatre-coordinator', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'theatre-coordinator', agent: 'theatre-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_theatres_late_start_record', { sessionId, reason: 'Kit not ready' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing recorded');
  // An agent's cancellation through the shared command waits too.
  const pc = await run('ospeli_slots_cancel', { appointmentId: cases[2].appointmentId, by: 'site', reason: 'List ran out of time' }, bot);
  assert.equal(pc.status, 'proposed');
  assert.equal((await today()).cases[2].state, 'booked');
  await assert.rejects(run('ospeli_theatres_guide_set', { on: false }, { type: 'agent', role: 'theatre-manager', agent: 'theatre-bot' }), (e) => e instanceof CommandError, 'the guide switch is people only');
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'theatre-coordinator');
  assert.equal((await today()).firstCase.reason, 'Kit not ready');
  const entry = (await core.auditLog()).filter((x) => x.action === 'theatres.late-start-reason').at(-1);
  assert.deepEqual([entry.actorType, entry.actorRole], ['human', 'theatre-coordinator']);
  // With a reason, the guide is quiet; switched off it shows nothing and everything else works the same.
  s = await run('ospeli_theatres_today', {}, 'theatre-coordinator');
  assert.deepEqual(s.guide.suggestions, []);
  await assert.rejects(run('ospeli_theatres_guide_set', { on: false }, 'theatre-coordinator'), code('forbidden'));
  await run('ospeli_theatres_guide_set', { on: false }, 'theatre-manager');
  await assert.rejects(run('ospeli_theatres_guide_set', { on: false }, 'theatre-manager'), code('conflict'));
  const r = await run('ospeli_theatres_review', {}, 'theatre-manager');
  out('ospeli_theatres_review', r);
  assert.deepEqual([r.guide.on, r.guide.suggestions], [false, []]);
  assert.equal(r.kpis.length, 5);
  // A list that started on time needs no reason.
  advance(0);
  const plan = await run('ospeli_slots_session_plan', { sessionType: 'theatre-1', service: 'ent', placeId: 'dept-theatres', date: TODAY, start: '08:25', minutes: 120, capacity: 2, runByRole: 'theatre-coordinator' }, 'theatre-coordinator');
  const { code: c } = await run('ospeli_codes_open', { kind: 'theatre-case', service: 'ent', source: 'referral', placeId: 'dept-theatres', again: true }, 'theatre-coordinator');
  const { appointmentId } = await run('ospeli_slots_book', { sessionId: plan.sessionId, visitOrder: 1, code: c, slotType: 'case', bookedFrom: 'referral' }, 'theatre-coordinator');
  await run('ospeli_slots_step', { appointmentId, step: 'arrived' }, 'theatre-nurse');
  await run('ospeli_slots_step', { appointmentId, step: 'called' }, 'theatre-nurse');
  await assert.rejects(run('ospeli_theatres_late_start_record', { sessionId: plan.sessionId, reason: 'Kit not ready' }, 'theatre-coordinator'), code('conflict'));
});

test('the synthetic history: lists, cases and times replay through the shared objects; only picks and roles; reads match their schemas', async () => {
  const end = '2026-11-10T14:00:00.000Z';
  const { events } = generateHospital({ end });
  const mine = events.filter((e) => e.type.startsWith('theatres.'));
  assert.ok(mine.length > 100);
  for (const e of mine) assert.ok(['theatre-coordinator', 'theatre-nurse', 'theatre-manager'].includes(e.actorRole));
  const v = view(events);
  assert.ok(v.lists.size > 100, 'about 30 days of lists in four theatres');
  const p = { since: new Date(Date.parse(end) - 28 * DAY).toISOString(), until: end };
  const u = sessionUtilisation(v, p);
  assert.ok(u.value > 0.3 && u.value < 0.95, `utilisation ${u.value}`);
  assert.ok(u.releasedEarly >= 1 && u.releasedLate >= 1, 'one list given back well ahead, one late');
  const c = onTheDayCancellations(v, p);
  assert.ok(c.numerator > 0 && c.value < 0.2);
  assert.ok(theatreTurnaround(v, p).n > 50);
  // Every case's times are in order.
  for (const l of v.lists.values()) for (const x of l.cases) {
    const ts = [x.sentForAt, x.arrivedAt, x.calledAt, x.finishedAt, x.recoveryLeftAt].filter(Boolean).map(Date.parse);
    assert.deepEqual(ts, [...ts].sort((a, b) => a - b), `${x.id}: stamps in order`);
  }
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(end) });
  await loadSyntheticHospital(core, { end, modules: true });
  const t = await runCommand(core, 'ospeli_theatres_today', {}, human('theatre-coordinator'));
  out('ospeli_theatres_today', t);
  assert.equal(t.lists.length, 8, 'four theatres, morning and afternoon');
  out('ospeli_theatres_review', await runCommand(core, 'ospeli_theatres_review', {}, human('theatre-manager')));
});

// Critic, 4 Dec (#263) blocking 3: every stamp can be undone, so a mis-tap on the wrong case does not
// stay wrong for good in utilisation and turnaround. Each of the five stamps, undone through a shared
// people-only command; the case goes back one step; the measures are worked out again; nothing erased.
test('Undo for every stamp: sent for, arrived, in theatre, out of theatre and left recovery each go back one step; people only; both stay in the log', async () => {
  const { core, run, today, advance } = await site();
  const order = ['sent-for', 'arrived', 'called', 'finished', 'recovery-left'];
  const before = { 'sent-for': 'Listed', arrived: 'Patient sent for', called: 'Patient arrived', finished: 'In theatre', 'recovery-left': 'Out of theatre' };
  for (const step of order) {
    let c = (await today()).cases[0];
    assert.equal(c.next.step, step);
    await tap(run, c.next);
    c = (await today()).cases[0];
    assert.ok(c.undo, `"${step}" offers Undo straight after the tap`);
    assert.equal(c.undo.step, step);
    out('ospeli_theatres_today', await run('ospeli_theatres_today', {}, 'theatre-nurse'));
    // People only: an agent is refused, not turned into a proposal.
    await assert.rejects(run(c.undo.command, c.undo.input, { type: 'agent', role: 'theatre-nurse', agentId: 'agent-x' }), (e) => e instanceof CommandError, `an agent cannot undo "${step}"`);
    // A role outside the theatre cannot undo.
    await assert.rejects(run(c.undo.command, c.undo.input, 'ward-nurse'), code('forbidden'));
    await run(c.undo.command, c.undo.input, 'theatre-nurse');
    // A fast second tap on Undo writes nothing.
    const n = await core.eventCount();
    await run(c.undo.command, c.undo.input, 'theatre-nurse').catch(() => null);
    assert.equal(await core.eventCount(), n, `"${step}": a second Undo writes nothing`);
    c = (await today()).cases[0];
    assert.equal(c.stageWord, before[step], `undo "${step}" goes back one step`);
    assert.equal(c.next.step, step, `"${step}" can be stamped again`);
    await tap(run, c.next); // stamp it again, properly
    advance(5);
  }
  assert.equal((await core.events({ type: 'appointment.finished' })).length, 2, 'the wrong "Out of theatre" stays in the log');
  assert.equal((await core.events({ type: 'code.stage-undone' })).length, 2, 'both code stage undos are in the log');
});

test('Undo "Out of theatre" takes the wrong time out of utilisation and turnaround; Undo is refused once it is no longer the last stamp', async () => {
  const { run, today, advance, sessionId } = await site();
  let c = (await today()).cases[0];
  await tap(run, c.skipTo); c = (await today()).cases[0]; await tap(run, c.next); // in theatre
  advance(30);
  c = (await today()).cases[0]; await tap(run, c.next); // out of theatre (a slip: meant for another case)
  let l = await today();
  assert.equal(l.counts.done, 1);
  c = l.cases[0];
  await run(c.undo.command, c.undo.input, 'theatre-nurse');
  l = await today();
  assert.deepEqual([l.counts.done, l.counts.inTheatre, l.cases[0].times.outOfTheatre], [0, 1, null], 'back in theatre, no out time');
  // Once the next stamp is on, the earlier one cannot be undone by itself.
  c = l.cases[0]; await tap(run, c.next); c = (await today()).cases[0]; await tap(run, c.next); // out, then left recovery
  await assert.rejects(run('ospeli_slots_step_correct', { appointmentId: c.appointmentId, undo: 'finished' }, 'theatre-nurse'), code('conflict'));
  assert.ok(sessionId);
});

test('After the 2 minutes, the theatre nurse no longer sees Undo but the theatre coordinator still does, until the list is finished', async () => {
  const { run, today, advance } = await site();
  let c = (await today()).cases[0];
  await tap(run, c.skipTo); c = (await today()).cases[0]; await tap(run, c.next);
  c = (await today()).cases[0]; await tap(run, c.next); // out of theatre
  advance(10);
  assert.equal((await today('theatre-nurse')).cases[0].undo, null, 'the nurse: gone after 2 minutes');
  assert.ok((await today('theatre-nurse')).cases[0].fixBy, 'the nurse is told who can still put it right');
  const co = (await today('theatre-coordinator')).cases[0];
  assert.equal(co.undo?.step, 'finished', 'the coordinator can still undo it');
  await run(co.undo.command, co.undo.input, 'theatre-coordinator');
  assert.equal((await today()).cases[0].state, 'called');
});
