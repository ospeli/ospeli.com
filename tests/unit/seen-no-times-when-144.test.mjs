// ospeli/ospeli#144 (panel decision 28 Dec 2026, item 4): Clinic day's close-out offers "Seen, no times"
// only when ospeli_slots_step would take it, from the visit's booked time on. The day summary's open rows
// say so (mayNoTimes), as mayMarkMissed does for a missed appointment. A booking whose slot lies after the
// clinic's planned end (a hand-built record: the booking commands never place one there) is the case:
// before its time the tap would be refused, so it is not offered. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';

const END = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site (UTC-4)
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });

test('#144: the day summary offers "Seen, no times" on an open row only from its booked time, as the step command takes it', async () => {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: END, modules: true });
  const run = (name, input, role) => runCommand(core, name, input, human(role));
  const gm = async () => (await run('ospeli_clinics_day_summary', {}, 'outpatient-manager')).clinics.find((c) => c.service === 'general-medicine');
  const c0 = await gm();
  const { code } = await run('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'referral' }, 'booking-clerk');
  // A slot an hour after the planned end (12:30): a hand-built record.
  const late = '13:30';
  assert.ok(late > c0.end, `the slot ${late} is after the end ${c0.end}`);
  const id = 'apt-09999';
  await core.appendEvents([{ type: 'appointment.booked', subject: id, actorRole: 'booking-clerk', at: new Date(t).toISOString(),
    data: { sessionId: c0.sessionId, slotTime: late, code, slotType: 'new', bookedFrom: 'referral' } }], 'booking-clerk', 'synthetic booking after the end');
  t = Date.parse(END) + 3 * 60 * MIN; // 13:00 at the site: the clinic has ended, the late slot not come
  let c = await gm();
  assert.ok(c.ended);
  const row = () => c.open.find((a) => a.appointmentId === id);
  assert.equal(row().mayNoTimes, false, 'before the booked time: not offered');
  for (const a of c.open.filter((x) => x.appointmentId !== id)) assert.equal(a.mayNoTimes, true, `${a.appointmentId} (${a.slotTime}) is past its time`);
  await assert.rejects(run('ospeli_slots_step', { appointmentId: id, step: 'seen-no-times', expectedState: 'booked' }, 'outpatient-manager'),
    (e) => e instanceof CommandError && e.code === 'conflict' && /booked time/.test(e.message), 'the command refuses it then');
  t = Date.parse(END) + (3 * 60 + 30) * MIN; // 13:30 at the site: its booked time
  c = await gm();
  assert.equal(row().mayNoTimes, true, 'from the booked time: offered');
  assert.equal((await run('ospeli_slots_step', { appointmentId: id, step: 'seen-no-times', expectedState: 'booked' }, 'outpatient-manager')).state, 'finished');
});
