// ospeli/ospeli#501 item 4, second part: a phone clock that goes back is written to the phone's log with
// the last tap on the phone, and a wait whose Arrived tap came before it and Call in after is counted on
// Clinic day (its minutes mix two clocks). Synthetic phone on a clock moved by hand; codes only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { CLOCK_JUMP_ACTION, clockJumpDetail, clockJumpsIn, crossesJump, clockCrossedWords } from '../../web/app/core/clock-jump.js';

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function clinic() {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const desk = as('clinic-receptionist');
  const sid = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  return { core, desk, sid, at: (hhmm) => { t = Date.parse(T(hhmm)); } };
}

test('#501 item 4: helpers read the log and place a jump between two taps', () => {
  const audit = [{ action: 'walks.exported', detail: {} }, { action: CLOCK_JUMP_ACTION, detail: clockJumpDetail(-60, 7) }, { action: CLOCK_JUMP_ACTION, detail: { minutes: -9 } }];
  assert.deepEqual(clockJumpsIn(audit), [7]);
  assert.equal(crossesJump(5, 9, [7]), true);
  assert.equal(crossesJump(7, 9, [7]), true, 'Arrived was the last tap before the jump');
  assert.equal(crossesJump(8, 9, [7]), false, 'both taps after the jump');
  assert.equal(crossesJump(3, 7, [7]), false, 'both taps before the jump');
  assert.equal(crossesJump(undefined, 9, [7]), false);
  assert.deepEqual(clockJumpDetail(-12, null), { minutes: -12, eventSeq: 0 });
  assert.equal(clockCrossedWords(1, 4), "1 of 4 waits ran across this phone's clock going back, so it may be wrong.");
  assert.equal(clockCrossedWords(2, 2), "2 of 2 waits ran across this phone's clock going back, so they may be wrong.");
});

test('#501 item 4: a wait across a logged clock jump is counted; one before it and one after it are not', async () => {
  const { core, desk, sid, at } = await clinic();
  at('09:00'); const a = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:02'); const b = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('09:10'); await desk('ospeli_slots_step', { appointmentId: b, step: 'called' });
  // The desk puts the phone's clock back an hour; the phone writes it to its log.
  await core.recordAs({ type: 'human', role: 'clinic-receptionist' }, CLOCK_JUMP_ACTION, null, clockJumpDetail(-60, core.lastEvent.seq));
  at('08:20'); const c = (await desk('ospeli_clinics_add_here', { sessionId: sid })).appointmentId;
  at('08:25'); await desk('ospeli_slots_step', { appointmentId: a, step: 'called' });
  at('08:30'); await desk('ospeli_slots_step', { appointmentId: c, step: 'called' });
  const jumps = clockJumpsIn(await core.auditLog());
  assert.equal(jumps.length, 1);
  const opts = { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: await core.listEntities() };
  const m = clinicMeasures(await core.events(), { ...opts, clockJumps: jumps });
  assert.equal(m.both.seen, 3);
  assert.equal(m.both.clockCrossed, 1, 'only a: Arrived before the jump, Call in after');
  assert.equal(clinicMeasures(await core.events(), opts).both.clockCrossed, 0, 'no jumps given, none counted');
  // Clinic day's measures read the phone's own log.
  const q = await runCommand(core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
  const site = q.siteMeasures.sites.find((s) => s.seen);
  assert.equal(site.clockCrossed, 1);
  // An Arrived tap copied in from another phone's file keeps that phone's order, so it is not compared.
  const ev = (await core.events()).map((e) => (e.subject === a && e.type === 'appointment.arrived' ? { ...e, data: { ...(e.data || {}), pool: 'ab12cd34' } } : e));
  assert.equal(clinicMeasures(ev, { ...opts, clockJumps: jumps }).both.clockCrossed, 0);
});
