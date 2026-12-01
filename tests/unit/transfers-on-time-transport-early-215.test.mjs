// Issue #215: on-time pickup counted a vehicle that arrived 16 minutes early as not on time because
// "Mark delayed" (a transport reason) was tapped before it arrived. On time is decided from the
// arrival time alone; a journey with a transport reason and no arrival stays not on time; journeys
// delayed for a transport reason that still arrived on time are shown as a count beside the figure,
// and the agent-readable board gives the same. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { deriveTransfers, onTimePickup } from '../../web/app/modules/transfers/logic.js';

const at = (hm) => `2026-11-06T${hm}:00.000Z`;
const e = (type, subject, t, data = null, actorRole = 'driver') => ({ type, subject, actorRole, at: t, data });
const booked = (id, when) => e('transfers.requested', id, at('08:00'), { type: 'discharge', fromPlace: 'ward-a1', toOutside: 'home', needed: 'booked', bookedFor: at(when), mobility: 'walks', escort: 'none', equipment: ['none'] }, 'ward-nurse');
const go = (id, times) => [e('transfers.assigned', id, times[0], { vehicle: 'v1' }, 'transport-coordinator'),
  ...['arrived-pickup', 'departed'].slice(0, times.length - 1).map((s, i) => e(`transfers.${s}`, id, times[i + 1], { vehicle: 'v1' }))];
const delayed = (id, t, reason) => e('transfers.delayed', id, t, { reason }, 'transport-coordinator');
const PERIOD = { since: at('08:00'), until: at('20:00') };

test('#215: a booked journey delayed for "no vehicle" whose vehicle arrives 16 min before the booked time is on time in both figures', () => {
  const ev = [booked('trf-00001', '13:00'), ...go('trf-00001', [at('12:28')]), delayed('trf-00001', at('12:33'), 'no-vehicle'),
    e('transfers.arrived-pickup', 'trf-00001', at('12:44'), { vehicle: 'v1' })];
  const o = onTimePickup(deriveTransfers(ev), PERIOD);
  assert.deepEqual([o.value, o.numerator, o.denominator], [100, 1, 1], 'leaving out requester-side reasons');
  assert.deepEqual([o.allDue.value, o.allDue.numerator, o.allDue.denominator], [100, 1, 1], 'out of all booked journeys due');
  assert.deepEqual([o.transportSide, o.transportOnTime], [1, 1], 'counted beside the figure: 1 delayed for a transport reason, arrived on time');
});

test('#215: a transport reason with the vehicle arriving after the window, or not arriving, is still not on time', () => {
  const ev = [
    booked('trf-00002', '10:00'), delayed('trf-00002', at('09:30'), 'vehicle-fault'), ...go('trf-00002', [at('09:00'), at('10:20')]), // 20 min late
    booked('trf-00003', '11:00'), delayed('trf-00003', at('10:30'), 'no-crew'), // never arrived, window closed
    booked('trf-00004', '12:00'), e('transfers.cancelled', 'trf-00004', at('11:00'), { reason: 'no-vehicle' }, 'transport-coordinator'), // cancelled for a transport reason
    booked('trf-00005', '19:55'), delayed('trf-00005', at('19:30'), 'no-escort'), // no arrival, window still open: not on time, not pending
  ];
  const o = onTimePickup(deriveTransfers(ev), PERIOD);
  assert.deepEqual([o.numerator, o.denominator, o.pending, o.transportSide, o.transportOnTime], [0, 4, 0, 4, 0]);
  assert.deepEqual([o.allDue.numerator, o.allDue.denominator, o.allDue.pending], [0, 4, 0]);
});

test('#215: the agent-readable board gives the count beside the figure, on the KPI and on both figures', async () => {
  const END = '2026-11-06T18:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const b = await runCommand(core, 'ospeli_transfers_board', {}, { type: 'human', role: 'transport-coordinator' });
  assert.deepEqual(validate(commandByName('ospeli_transfers_board').output, b), []);
  const k = b.kpis.find((x) => x.id === 'on-time-pickup');
  assert.equal(typeof k.transportOnTime, 'number', 'the KPI carries transportOnTime');
  for (const f of k.figures) assert.equal(f.transportOnTime, k.transportOnTime, `${f.id}: the count beside it`);
  assert.match(k.outOf, /arrival time alone/i);
  assert.doesNotMatch(k.outOf, /vehicle fault, other\) counts as not on time/, 'a transport reason alone no longer makes a journey late');
});
