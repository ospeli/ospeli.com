// ospeli/ospeli#496 item 1 (SIM-1 layer 2 week 3): on the clinic measures, "Referral to first
// appointment ... Still waiting" counted the walk-ins who left before being seen as waiting referrals.
// A walk-in's referral exists only because the patient walked in; once they left unseen, with nothing
// else booked, nobody is waiting for a first appointment. A booked referral who left unseen is still
// waiting (they were referred), and a walk-in booked again stays counted. Example hospital: synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const human = (role) => ({ type: 'human', role });
async function site() {
  let t = Date.parse(TUE); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end: TUE, modules: true });
  ticking = true;
  return { core, run: (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who) };
}
const stillWaiting = async (run) => {
  const s = await run('ospeli_clinics_day_summary', { date: '2026-11-10' }, 'outpatient-manager');
  return s.kpis.find((k) => k.id === 'referral-to-first-appointment').waiting;
};
const appointmentOf = async (core, code) => (await core.events({ type: 'appointment.booked' })).find((e) => e.data?.code === code).subject;

test('#496 item 1: a walk-in who left before being seen is not "still waiting"; another walk-in and a booked referral who left still are', async () => {
  const { core, run } = await site();
  const r = await run('ospeli_slots_sessions', { sessionType: 'clinic', limit: 200 }, 'clinic-receptionist');
  const s = r.sessions.find((x) => x.date === r.from && x.state === 'planned' && x.slots.some((y) => !y.appointmentId));
  const free = s.slots.find((y) => !y.appointmentId).time;
  const before = await stillWaiting(run);

  const left = await run('ospeli_clinics_add_here', { sessionId: s.id }, 'clinic-receptionist');
  const stays = await run('ospeli_clinics_add_here', { sessionId: s.id }, 'clinic-receptionist');
  const referred = await run('ospeli_clinics_add_here', { sessionId: s.id, slotTime: free }, 'clinic-receptionist');
  assert.equal(await stillWaiting(run), before + 3, 'three new patients waiting to be seen');

  for (const c of [left.code, referred.code]) {
    await run('ospeli_slots_cancel', { appointmentId: await appointmentOf(core, c), by: 'patient', reason: 'Left before being seen' }, 'clinic-receptionist');
  }
  assert.equal(await stillWaiting(run), before + 2, 'the walk-in who left is not waiting; the other walk-in and the referred patient are');
  assert.ok(stays.code);
});
