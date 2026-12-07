// ospeli/ospeli#394 (pilot blocker, founder decision 6 Dec 2026, row 9): the long-wait prompt of P9
// (#339) can be switched Off for a site. The Outpatient manager chooses Off beside the minute picks
// (ospeli_clinics_wait_limit_set with { off: true }); with Off, no patient shows "Check in with them"
// at any wait, and nothing derived from the limit says a prompt is due. The choice is in the log with
// the role and the time. A site set up as its own site (not an example) starts Off; the example sites
// keep their 30 minute example. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { checkInPrompt, waitLimitOf, defaultWaitLimit, isOwnSite, waitLimitWords, WAIT_LIMIT_MINUTES } from '../../web/app/modules/clinics/logic.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site({ example = 'polyclinic', own = null } = {}) {
  let t = Date.parse(TUE); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end: TUE, modules: true, example });
  if (own) await own(core);
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
async function arriveOne(run) {
  const q = await run('ospeli_clinics_queue', {}, 'clinic-receptionist');
  const p = q.patients.find((x) => x.state === 'booked');
  assert.ok(p, 'a booked patient in the clinic running now');
  await run('ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived' }, 'clinic-receptionist');
  return { sessionId: q.sessionId, id: p.appointmentId };
}

test('the default (#394): the example sites keep 30 minutes; a site set up as its own starts Off', () => {
  assert.equal(defaultWaitLimit({ ownSite: false }), WAIT_LIMIT_MINUTES);
  assert.equal(defaultWaitLimit(), 30, 'nothing known: the example setting');
  assert.equal(defaultWaitLimit({ ownSite: true }), null, 'own site: Off');
  // What marks "own site, not the example": either P23 marker (setup-wizard: generator.example 'own';
  // setup-10: the 'own-site' meta). An example site, or nothing, is not.
  assert.equal(isOwnSite({ generator: { example: 'hospital' } }), false);
  assert.equal(isOwnSite({ generator: { example: 'polyclinic' } }), false);
  assert.equal(isOwnSite({}), false);
  assert.equal(isOwnSite({ generator: { example: 'own' } }), true);
  assert.equal(isOwnSite({ ownSite: { shape: 'polyclinic', name: 'Main site' } }), true);
  // The log over the default; old { minutes } entries still read; { off: true } is Off.
  assert.equal(waitLimitOf([], null), null);
  assert.equal(waitLimitOf([]), 30);
  assert.equal(waitLimitOf([{ type: 'clinics.wait-limit-set', data: { minutes: 45 } }], null), 45);
  assert.equal(waitLimitOf([{ type: 'clinics.wait-limit-set', data: { minutes: 45 } }, { type: 'clinics.wait-limit-set', data: { off: true } }]), null);
  assert.equal(waitLimitOf([{ type: 'clinics.wait-limit-set', data: { off: true } }, { type: 'clinics.wait-limit-set', data: { minutes: 30 } }]), 30);
  assert.equal(waitLimitOf([{ type: 'clinics.wait-limit-set', data: { off: 'yes' } }]), 30, 'a malformed entry is ignored');
  // Off: never due, at any wait.
  const arrived = Date.parse(TUE);
  for (const m of [0, 30, 90, 600, 6000]) assert.equal(checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: arrived + m * MIN, limit: null, checks: [] }).due, false, `${m} min`);
  assert.equal(waitLimitWords(null), 'Long-wait check-in: Off');
  assert.equal(waitLimitWords(45), 'Long-wait check-in: 45 min');
});

test('done_when (#394): the Outpatient manager picks Off; no patient is due at any wait; the choice is in the log; 30 brings it back', async () => {
  const { core, run, advance } = await site();
  const { sessionId, id } = await arriveOne(run);
  advance(45);
  assert.equal((await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist')).patients.find((x) => x.appointmentId === id).checkIn.due, true, 'the example starts at 30');
  const r = await run('ospeli_clinics_wait_limit_set', { off: true }, 'outpatient-manager');
  out('ospeli_clinics_wait_limit_set', r);
  assert.deepEqual([r.status, r.off, r.minutes], ['done', true, null]);
  const e = (await core.events({ type: 'clinics.wait-limit-set' })).at(-1);
  assert.equal(e.actorRole, 'outpatient-manager');
  assert.ok(e.at, 'with the time');
  assert.deepEqual(e.data, { off: true });
  advance(600); // ten hours later
  const q = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  out('ospeli_clinics_queue', q);
  assert.equal(q.waitLimitMinutes, null);
  assert.equal(q.waitLimitOff, true);
  assert.equal(q.waitLimitWords, 'Long-wait check-in: Off');
  assert.ok(q.patients.every((p) => p.checkIn.due === false), 'nobody is due with Off');
  const s = await run('ospeli_clinics_day_summary', {}, 'outpatient-manager');
  out('ospeli_clinics_day_summary', s);
  assert.equal(s.picks.waitLimitMinutes, null);
  assert.equal(s.picks.waitLimitOff, true);
  assert.doesNotMatch(s.picks.waitLimitNote, /null|NaN|undefined/);
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { off: true }, 'outpatient-manager'), code('conflict'), 'already Off');
  await run('ospeli_clinics_wait_limit_set', { minutes: 30 }, 'outpatient-manager');
  const back = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  assert.equal(back.waitLimitMinutes, 30);
  assert.equal(back.waitLimitOff, false);
  assert.equal(back.patients.find((x) => x.appointmentId === id).checkIn.due, true, 'switching back to 30 brings the prompt back');
});

test('attack (#394): only the Outpatient manager, never an agent; junk refused, nothing written', async () => {
  const { core, run } = await site();
  const before = (await core.events({ type: 'clinics.wait-limit-set' })).length;
  for (const role of ['clinic-receptionist', 'clinic-nurse', 'booking-clerk', 'ops-manager']) {
    await assert.rejects(run('ospeli_clinics_wait_limit_set', { off: true }, role), code('forbidden'), `${role} may not switch it off`);
  }
  await assert.rejects(run('ospeli_clinics_wait_limit_set', { off: true }, { type: 'agent', role: 'outpatient-manager', agent: 'clinic-bot' }), (e) => e instanceof CommandError);
  const junk = [{}, { off: false }, { off: 'true' }, { off: 1 }, { off: null }, { minutes: 'off' }, { minutes: null }, { minutes: 0 }, { minutes: 2.5 },
    { minutes: 30, off: true }, { minutes: -30 }, { minutes: 9999 }, { off: true, extra: 1 }, { minutes: '30' }];
  for (const input of junk) await assert.rejects(run('ospeli_clinics_wait_limit_set', input, 'outpatient-manager'), code('invalid-input'), JSON.stringify(input));
  assert.equal((await core.events({ type: 'clinics.wait-limit-set' })).length, before, 'nothing written');
});

test('own site (#394): a site set up as its own (a P23 marker) starts Off; the example keeps 30', async () => {
  for (const mark of [(c) => c.setMeta('generator', { example: 'own', hospital: 'Main site' }), (c) => c.setMeta('own-site', { shape: 'polyclinic', name: 'Main site' })]) {
    const { run, advance } = await site({ own: mark });
    const { sessionId } = await arriveOne(run);
    advance(120);
    const q = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
    assert.equal(q.waitLimitOff, true);
    assert.ok(q.patients.every((p) => p.checkIn.due === false));
    await assert.rejects(run('ospeli_clinics_wait_limit_set', { off: true }, 'outpatient-manager'), code('conflict'), 'already Off');
    await run('ospeli_clinics_wait_limit_set', { minutes: 30 }, 'outpatient-manager');
    assert.equal((await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist')).waitLimitMinutes, 30, 'the site may switch it on');
  }
  const { run } = await site();
  assert.equal((await run('ospeli_clinics_queue', {}, 'clinic-receptionist')).waitLimitMinutes, 30, 'the example keeps 30');
});

test('#394: with the prompt Off, a check-in is refused in plain words (nothing written); the undo of an earlier check-in stays allowed', async () => {
  const { core, run, advance } = await site();
  const { id } = await arriveOne(run);
  advance(45);
  await run('ospeli_clinics_check_in', { appointmentId: id }, 'clinic-receptionist'); // at 30 min, before Off
  await run('ospeli_clinics_wait_limit_set', { off: true }, 'outpatient-manager');
  advance(60);
  const before = (await core.events({ type: 'clinics.checked-in-with' })).length;
  await assert.rejects(run('ospeli_clinics_check_in', { appointmentId: id }, 'clinic-receptionist'),
    (e) => code('conflict')(e) && /Off/.test(e.message) && !/null|undefined|NaN/.test(e.message), 'refused in plain words');
  assert.equal((await core.events({ type: 'clinics.checked-in-with' })).length, before, 'nothing written');
  assert.ok((await core.events()).filter((e) => e.type === 'clinics.checked-in-with').every((e) => e.data.limitMinutes != null), 'no check-in recorded with no limit');
  const u = await run('ospeli_clinics_check_in', { appointmentId: id, undo: true }, 'clinic-receptionist');
  assert.equal(u.status, 'done', 'the undo of the earlier check-in is still allowed');
});
