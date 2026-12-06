// Pilot pack P9 (ospeli/ospeli#339): the front-desk long-wait prompt. In the clinic queue, a patient
// waiting longer than the site's own limit (an example setting of 30 minutes, not a standard) shows
// "Check in with them"; the tap is recorded in the event log with the role and the wait at that
// time, never a person's name. After the tap the row says when it was last checked, and the prompt
// comes back only after another full limit. A courtesy check-in, not triage. People only; undo
// keeps both entries in the log. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { checkInPrompt, waitLimitOf, WAIT_LIMIT_MINUTES } from '../../web/app/modules/clinics/logic.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site(end = TUE) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules: true });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
// A patient still booked in the clinic running now, marked arrived at the desk now.
async function arriveOne(run) {
  const q = await run('ospeli_clinics_queue', {}, 'clinic-receptionist');
  const p = q.patients.find((x) => x.state === 'booked');
  assert.ok(p, 'a booked patient in the clinic running now');
  await run('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived' }, 'clinic-receptionist');
  return { sessionId: q.sessionId, id: p.appointmentId };
}
const row = async (run, sessionId, id) => (await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist')).patients.find((x) => x.appointmentId === id);

test('the rule: due once the wait since arrival (or since the last check) reaches the limit; only while waiting', () => {
  const arrived = Date.parse(TUE);
  assert.equal(WAIT_LIMIT_MINUTES, 30, 'the default is an example setting of 30 minutes');
  assert.equal(waitLimitOf([]), 30);
  assert.equal(waitLimitOf([{ type: 'clinics.wait-limit-set', data: { minutes: 45 } }]), 45);
  const at = (m) => arrived + m * MIN;
  assert.deepEqual(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(45), limit: 30, checks: [] }), { due: true, lastCheckedMinutes: null, waitMinutes: 45 });
  assert.deepEqual(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(29), limit: 30, checks: [] }), { due: false, lastCheckedMinutes: null, waitMinutes: 29 });
  assert.equal(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(30), limit: 30, checks: [] }).due, true, '30 minutes or more');
  // Checked at 45: not due again until 75.
  assert.deepEqual(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(45), limit: 30, checks: [at(45)] }), { due: false, lastCheckedMinutes: 0, waitMinutes: 45 });
  assert.equal(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(74), limit: 30, checks: [at(45)] }).due, false);
  assert.deepEqual(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(75), limit: 30, checks: [at(45)] }), { due: true, lastCheckedMinutes: 30, waitMinutes: 75 });
  // A check from before this arrival (an Arrived undone and marked again) does not count.
  assert.equal(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: at(45), limit: 30, checks: [arrived - 5 * MIN] }).due, true);
  // Not waiting: never a prompt.
  for (const state of ['booked', 'called', 'finished', 'no-show', 'cancelled']) assert.equal(checkInPrompt({ state, arrivedMs: arrived, nowMs: at(90), limit: 30, checks: [] }).due, false, state);
});

test('done_when (#339): a 45 min wait shows "Check in with them"; the tap is in the log with the role and the wait; it comes back only after another full limit', async () => {
  const { core, run, advance } = await site();
  const { sessionId, id } = await arriveOne(run);
  advance(10);
  let p = await row(run, sessionId, id);
  assert.equal(p.checkIn.due, false, 'a 10 min wait shows no prompt');
  advance(35); // 45 minutes after arrival
  const q = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  out('ospeli_clinics_queue', q);
  assert.equal(q.waitLimitMinutes, 30);
  p = q.patients.find((x) => x.appointmentId === id);
  assert.equal(p.waitMinutes, 45);
  assert.deepEqual([p.checkIn.due, p.checkIn.lastCheckedMinutes], [true, null], 'a 45 min wait shows the prompt');
  assert.equal(q.checkInWords, 'Check in with them');

  const done = await run('ospeli_clinics_check_in', { appointmentId: id }, 'clinic-receptionist');
  out('ospeli_clinics_check_in', done);
  assert.equal(done.status, 'done');
  const e = (await core.events({ type: 'clinics.checked-in-with' })).at(-1);
  assert.equal(e.subject, id);
  assert.equal(e.actorRole, 'clinic-receptionist', 'the role, never a name');
  assert.equal(e.data.waitMinutes, 45, 'the wait at that time');
  assert.equal(e.data.limitMinutes, 30);
  assert.equal(e.data.sessionId, sessionId);
  assert.ok(!JSON.stringify(e).match(/name/i), 'no name anywhere in the entry');
  const entry = (await core.auditLog()).at(-1);
  assert.deepEqual([entry.action, entry.actorRole], ['clinics.checked-in-with', 'clinic-receptionist']);

  p = await row(run, sessionId, id);
  assert.deepEqual([p.checkIn.due, p.checkIn.lastCheckedMinutes], [false, 0], 'checked 0 min ago');
  advance(29);
  assert.equal((await row(run, sessionId, id)).checkIn.due, false, 'not back before another full limit');
  advance(1);
  p = await row(run, sessionId, id);
  assert.deepEqual([p.checkIn.due, p.checkIn.lastCheckedMinutes], [true, 30], 'back after another full limit');
});

test('a wait under the limit shows no prompt, and the check is refused for a patient not waiting', async () => {
  const { core, run, advance } = await site();
  const { sessionId, id } = await arriveOne(run);
  advance(20);
  assert.equal((await row(run, sessionId, id)).checkIn.due, false);
  const q = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  const booked = q.patients.find((x) => x.state === 'booked');
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: booked.appointmentId }, 'clinic-receptionist'), code('conflict'), 'not here yet');
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: 'apt-99999' }, 'clinic-receptionist'), code('not-found'));
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: id, note: 'x' }, 'clinic-receptionist'), code('invalid-input'));
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: '<b>x</b>' }, 'clinic-receptionist'), code('invalid-input'));
  assert.equal(await core.eventCount(), n, 'nothing written');
});

test('people only: an agent cannot record a check-in (it records a physical fact); a role outside the clinic cannot either', async () => {
  const { core, run, advance } = await site();
  const { id } = await arriveOne(run);
  advance(45);
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: id }, { type: 'agent', role: 'clinic-receptionist', agent: 'clinic-bot' }), (e) => e instanceof CommandError);
  for (const role of ['booking-clerk', 'ward-nurse', 'coo']) await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: id }, role), code('forbidden'), role);
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { minutes: 45 }, { type: 'agent', role: 'outpatient-manager', agent: 'clinic-bot' }), (e) => e instanceof CommandError);
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { minutes: 45 }, 'clinic-receptionist'), code('forbidden'));
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal(commandByName('ospeli_clinics_check_in').agents, false);
});

test('undo: a check tapped by mistake is undone; both entries stay in the log and the prompt comes back', async () => {
  const { core, run, advance } = await site();
  const { sessionId, id } = await arriveOne(run);
  advance(45);
  await run('ospeli_clinics_check_in', { appointmentId: id }, 'clinic-receptionist');
  assert.equal((await row(run, sessionId, id)).checkIn.mayUndo, true);
  const u = await run('ospeli_clinics_check_in', { appointmentId: id, undo: true }, 'clinic-receptionist');
  out('ospeli_clinics_check_in', u);
  const p = await row(run, sessionId, id);
  assert.deepEqual([p.checkIn.due, p.checkIn.lastCheckedMinutes, p.checkIn.mayUndo], [true, null, false]);
  const types = (await core.events({ subject: id })).map((e) => e.type).slice(-2);
  assert.deepEqual(types, ['clinics.checked-in-with', 'clinics.check-in-undone']);
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: id, undo: true }, 'clinic-receptionist'), code('conflict'), 'nothing left to undo');
});

test('the limit is the site\'s own: the outpatient manager sets it; the queue follows it', async () => {
  const { core, run, advance } = await site();
  const { sessionId, id } = await arriveOne(run);
  advance(45);
  assert.equal((await row(run, sessionId, id)).checkIn.due, true);
  const r = await run('ospeli_clinics_wait_limit_set', { minutes: 60 }, 'outpatient-manager');
  out('ospeli_clinics_wait_limit_set', r);
  assert.equal((await core.events({ type: 'clinics.wait-limit-set' })).at(-1).actorRole, 'outpatient-manager');
  const q = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  assert.equal(q.waitLimitMinutes, 60);
  assert.equal(q.patients.find((x) => x.appointmentId === id).checkIn.due, false, '45 min is under a 60 min limit');
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { minutes: 60 }, 'outpatient-manager'), code('conflict'), 'already 60');
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { minutes: 2 }, 'outpatient-manager'), code('invalid-input'));
  const s = await run('ospeli_clinics_day_summary', {}, 'outpatient-manager');
  assert.equal(s.picks.waitLimitMinutes, 60);
  assert.match(s.picks.waitLimitNote, /example setting, not a standard/i);
});
