// ospeli/ospeli#394 done_when 2 (founder decision 6 Dec 2026, row 9): a site set up as its own site
// (P23, core/own-setup.js) starts with the long-wait prompt Off. The set-up offers Off first, beside
// the minutes, and finishing it writes the choice into the shared event log through
// ospeli_clinics_wait_limit_set ({ off: true } or { minutes }), so every phone reading the same log
// agrees; the phone's own-site default is only a fallback. A 30 pick is written too. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, ownProblem, writeOwnSetup, OWN_LIMIT_PICKS, OWN_LIMIT_OFF } from '../../web/app/core/own-setup.js';
import { waitLimitOf } from '../../web/app/modules/clinics/logic.js';

const NOW = '2026-11-10T10:00:00.000Z'; // a Tuesday, in opening hours (08:00 to 16:00, UTC)
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });

async function ownPhone(answers) {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const run = (name, input, role = 'outpatient-manager') => runCommand(core, name, input, human(role));
  await writeOwnSetup(core, answers, { run: (name, input) => run(name, input) });
  return { core, run, advance: (m) => { t += m * MIN; } };
}
// One patient booked into the clinic running now and marked Arrived, then `minutes` pass.
async function waitingFor(phone, minutes) {
  const { run, advance } = phone;
  const q = await run('ospeli_clinics_queue', {}, 'clinic-receptionist');
  const { sessionId, clinic } = q;
  const { code } = await run('ospeli_codes_open', { kind: 'outpatient-referral', service: clinic.service, source: 'referral', again: true }, 'booking-clerk');
  const { appointmentId } = await run('ospeli_slots_book', { sessionId, slotTime: '10:00', code, slotType: 'new', bookedFrom: 'referral' }, 'booking-clerk');
  await run('ospeli_slots_step', { appointmentId, step: 'arrived' }, 'clinic-receptionist');
  advance(minutes);
  const after = await run('ospeli_clinics_queue', { sessionId }, 'clinic-receptionist');
  return { q: after, p: after.patients.find((x) => x.appointmentId === appointmentId) };
}

test('#394 own set-up: Off is the default and the first pick, beside the minutes', () => {
  assert.equal(ownDefaults().waitLimit, OWN_LIMIT_OFF, 'starts Off');
  assert.equal(OWN_LIMIT_OFF, null, 'Off is null, never 0');
  assert.equal(OWN_LIMIT_PICKS[0], OWN_LIMIT_OFF, 'Off first');
  assert.deepEqual(OWN_LIMIT_PICKS.slice(1), [15, 20, 30, 45, 60, 90], 'then the minutes');
  assert.equal(ownProblem(ownDefaults()), null, 'Off needs nothing fixed');
  assert.equal(ownProblem({ ...ownDefaults(), waitLimit: 0 }), 'Choose when to check in with someone waiting.', '0 is not Off');
});

test('#394 done_when 2: own set-up with nothing changed in that step writes Off in the log; a patient waiting 100 min shows no "Check in with them"', async () => {
  const phone = await ownPhone(ownDefaults());
  const evs = await phone.core.events({ type: 'clinics.wait-limit-set' });
  assert.deepEqual(evs.map((e) => [e.actorRole, e.data]), [['outpatient-manager', { off: true }]], 'Off, in the shared log, as the clinic manager');
  assert.equal(waitLimitOf(evs, 30), null, 'a phone without the own-site marker reads Off too');
  const { q, p } = await waitingFor(phone, 100);
  assert.equal(q.waitLimitOff, true);
  assert.equal(p.state, 'arrived');
  assert.equal(p.checkIn.due, false, 'no "Check in with them" at 100 min');
});

test('#394: picking 30 in the set-up is written (not dropped as a default) and brings the prompt', async () => {
  const phone = await ownPhone({ ...ownDefaults(), waitLimit: 30 });
  const evs = await phone.core.events({ type: 'clinics.wait-limit-set' });
  assert.deepEqual(evs.map((e) => e.data), [{ minutes: 30 }], '30 is in the log');
  assert.equal(waitLimitOf(evs, null), 30, 'a phone that defaults Off reads 30 from the log');
  const { q, p } = await waitingFor(phone, 100);
  assert.equal(q.waitLimitMinutes, 30);
  assert.equal(p.checkIn.due, true, '"Check in with them" shows at 100 min');
});

test('#394: picking 45 is written as 45', async () => {
  const phone = await ownPhone({ ...ownDefaults(), waitLimit: 45 });
  assert.deepEqual((await phone.core.events({ type: 'clinics.wait-limit-set' })).map((e) => e.data), [{ minutes: 45 }]);
});
