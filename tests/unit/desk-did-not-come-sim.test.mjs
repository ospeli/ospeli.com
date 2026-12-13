// SIM-1 layer 2 week 1, item 1 (docs/pilot/sim/layer2-week-1.md): on a site's own set-up a booked
// patient who never came had no row, so the desk could not record a no-show. ospeli_clinics_add_here
// with didNotCome (ospeli_slots_book missedNow underneath) books the time and records it missed at the
// tap, from the booked time plus the grace. Refused before that, on another day, without a time, and
// to an agent (a missed patient is something a person saw: witness rule #227). Made-up site (the own
// set-up defaults), patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { CODE_KIND } from '../../web/app/modules/clinics/logic.js';

const TUE = '2026-11-10';
const at = (hhmm) => Date.parse(`${TUE}T${hhmm}:00.000Z`);

async function phone(start) {
  const clock = { t: start };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { offsetMinutes: 0, run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  return { core, clock, as, sessionId };
}

test('SIM-1 item 1: the desk records a booked patient who did not come; the queue counts 1 missed', async () => {
  const p = await phone(at('09:00'));
  const desk = p.as('clinic-receptionist');
  const r = await desk('ospeli_clinics_add_here', { sessionId: p.sessionId, slotTime: '08:00', didNotCome: true });
  assert.equal(r.status, 'done');
  assert.equal(r.didNotCome, true);
  assert.match(r.label, /^Patient P\d+$/);
  const evs = await p.core.events({ type: ['appointment.booked', 'appointment.arrived', 'appointment.no-show'] });
  assert.deepEqual(evs.map((e) => e.type), ['appointment.booked', 'appointment.no-show']);
  assert.equal(evs[1].data.reason, 'Did not arrive');
  assert.equal(evs[1].actorRole, 'clinic-receptionist');
  const q = await desk('ospeli_clinics_queue', { sessionId: p.sessionId });
  const pt = q.patients.find((x) => x.appointmentId === r.appointmentId);
  assert.ok(pt, 'on the queue');
  assert.equal(pt.state, 'no-show');
});

test('SIM-1 item 1: refused before the booked time plus the grace, without a time, and to an agent; nothing written', async () => {
  const p = await phone(at('08:10'));
  const desk = p.as('clinic-receptionist');
  await assert.rejects(desk('ospeli_clinics_add_here', { sessionId: p.sessionId, slotTime: '08:00', didNotCome: true }), (e) => e.code === 'conflict' && /from 08:15 for 08:00/.test(e.message));
  await assert.rejects(desk('ospeli_clinics_add_here', { sessionId: p.sessionId, didNotCome: true }), (e) => e.code === 'invalid-input');
  p.clock.t = at('09:00');
  const { code } = await runCommand(p.core, 'ospeli_codes_open', { kind: CODE_KIND, service: 'general-medicine', source: 'referral', hereNow: true }, { type: 'human', role: 'clinic-receptionist' });
  assert.ok(code, 'a code to book');
  // An agent's call is refused at the command's own check (precheck and run), whatever its access.
  const book = commandByName('ospeli_slots_book');
  const input = { sessionId: p.sessionId, code, slotType: 'new', bookedFrom: 'referral', slotTime: '08:00', missedNow: true, missedReason: 'Did not arrive' };
  const agent = { type: 'agent', agent: 'demo-agent', role: 'clinic-receptionist' };
  await assert.rejects(book.precheck(p.core, input, { actor: agent }), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true, 'an agent cannot record a missed patient');
  await assert.rejects(book.run(p.core, input, { actor: agent }), (e) => e.code === 'forbidden' && e.detail?.peopleOnly === true);
  assert.equal((await p.core.events({ type: 'appointment.no-show' })).length, 0, 'no missed appointment written');
  await assert.rejects(desk('ospeli_slots_book', { sessionId: p.sessionId, code, slotType: 'new', bookedFrom: 'referral', slotTime: '08:20', missedNow: true }), (e) => e.code === 'invalid-input');
});
