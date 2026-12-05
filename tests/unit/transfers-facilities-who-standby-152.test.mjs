// Issue #152, swarm 4 Dec run 6. Transfers point 1: beside the count left out of on-time pickup, say
// which role recorded the requester's reason that left each journey out (the side being measured
// records most of them). Facilities point 1: when a power outage ends, one optional pick says whether
// the standby supply carried the load, and the power hours are split into on standby, partly, no
// supply and not said. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { KPIS as TRF } from '../../web/app/modules/transfers/commands.js';
import { KPIS as FAC } from '../../web/app/modules/facilities/commands.js';
import { deriveTransfers, onTimePickup } from '../../web/app/modules/transfers/logic.js';
import { deriveOutages, outageHours } from '../../web/app/modules/facilities/logic.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const AREAS = JSON.parse(read('web/areas/areas.json'));
const area = (id) => AREAS.find((a) => a.id === id);

// ---- transfers ----
const at = (hm) => `2026-11-06T${hm}:00.000Z`;
const e = (type, subject, t, data = null, actorRole = 'driver') => ({ type, subject, actorRole, at: t, data });
const booked = (id, when) => e('transfers.requested', id, at('08:00'), { type: 'discharge', fromPlace: 'ward-a1', toOutside: 'home', needed: 'booked', bookedFor: at(when), mobility: 'walks', escort: 'none', equipment: ['none'] }, 'ward-nurse');
const go = (id, times) => [e('transfers.assigned', id, times[0], { vehicle: 'v1' }, 'transport-coordinator'),
  ...['arrived-pickup', 'departed'].slice(0, times.length - 1).map((s, i) => e(`transfers.${s}`, id, times[i + 1], { vehicle: 'v1' }))];
const PERIOD = { since: at('08:00'), until: at('20:00') };

test('#152 transfers 1: beside the count left out, the role that recorded each requester\'s reason (hand-checked: transport coordinator 3, ward nurse 1)', () => {
  const ev = [
    booked('trf-00001', '10:00'), ...go('trf-00001', [at('09:00'), at('10:10'), at('10:30')]), // on time, no reason
    booked('trf-00005', '14:00'), e('transfers.delayed', 'trf-00005', at('13:30'), { reason: 'patient-not-ready' }, 'transport-coordinator'),
    booked('trf-00008', '15:00'), e('transfers.cancelled', 'trf-00008', at('14:00'), { reason: 'not-needed' }, 'ward-nurse'),
    booked('trf-00009', '16:00'), e('transfers.delayed', 'trf-00009', at('15:30'), { reason: 'patient-not-ready' }, 'transport-coordinator'), ...go('trf-00009', [at('15:00'), at('16:05')]),
    // A transport reason first, then a requester's reason recorded by the coordinator, then a ward
    // cancellation for the requester: the first requester-side reason is the one that left it out.
    booked('trf-00010', '17:00'), e('transfers.delayed', 'trf-00010', at('16:00'), { reason: 'no-vehicle' }, 'transport-coordinator'),
    e('transfers.delayed', 'trf-00010', at('16:10'), { reason: 'paperwork-not-ready' }, 'transport-coordinator'),
    e('transfers.cancelled', 'trf-00010', at('16:20'), { reason: 'not-needed' }, 'ward-nurse'),
    // A requester's reason recorded after the vehicle arrived explains nothing about pickup: not counted.
    booked('trf-00011', '18:00'), ...go('trf-00011', [at('17:00'), at('17:55')]), e('transfers.delayed', 'trf-00011', at('18:05'), { reason: 'patient-not-ready' }, 'transport-coordinator'),
  ];
  const o = onTimePickup(deriveTransfers(ev), PERIOD);
  assert.equal(o.leftOut, 4);
  assert.deepEqual(o.leftOutBy, [{ role: 'transport-coordinator', count: 3 }, { role: 'ward-nurse', count: 1 }]);
  assert.equal(o.leftOutBy.reduce((n, r) => n + r.count, 0), o.leftOut, 'the roles add up to the count left out');
  assert.deepEqual(onTimePickup(new Map(), PERIOD).leftOutBy, []);
});

test('#152 transfers 1: the definition says who records the reasons, and the B5 area page carries the same words', () => {
  const k = TRF.find((x) => x.id === 'on-time-pickup');
  assert.match(k.definition, /the role that recorded the reason is shown beside the count/i);
  assert.match(k.definition, /delay reasons are recorded by the transport coordinator, the service being measured/i);
  assert.equal(area('B5').kpis.find((x) => x.name === k.name).definition, k.definition);
  assert.match(read('web/areas/patient-transport/index.html'), /the role that recorded the reason is shown beside the count/);
});

test('#152 transfers 1: the board gives, beside both figures, the roles that recorded the reasons left out', async () => {
  const END = '2026-11-06T18:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const b = await runCommand(core, 'ospeli_transfers_board', {}, { type: 'human', role: 'transport-coordinator' });
  assert.deepEqual(validate(commandByName('ospeli_transfers_board').output, b), []);
  const k = b.kpis.find((x) => x.id === 'on-time-pickup');
  assert.ok(Array.isArray(k.leftOutBy), 'leftOutBy on the measure');
  assert.equal(k.leftOutBy.reduce((n, r) => n + r.count, 0), k.leftOut);
  for (const r of k.leftOutBy) assert.ok(typeof r.roleName === 'string' && r.roleName.length > 0, 'a role name, never a person');
  for (const f of k.figures) assert.deepEqual(f.leftOutBy, k.leftOutBy, `${f.id}: who recorded them, beside it`);
});

// ---- facilities ----
const END = '2026-11-19T14:00:00.000Z';
async function site() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadHospital(core, { end: END, modules: false });
  const run = (name, input, role = 'estates-tech') => runCommand(core, name, input, { type: 'human', role });
  return { core, run, later: (min) => { t += min * 60e3; } };
}

test('#152 facilities 1: ending a power outage takes one pick, did the standby supply carry the load; other utilities refuse it', async () => {
  const { core, run } = await site();
  const p = await run('ospeli_facilities_outage_start', { utility: 'power', placeId: 'bld-main-a', cause: 'outside-supply', startedMinutesAgo: 30 });
  const done = await run('ospeli_facilities_outage_end', { outageId: p.outageId, standby: 'partly' });
  assert.equal(done.status, 'done');
  const ended = (await core.events()).filter((x) => x.type === 'facilities.outage-ended').at(-1);
  assert.equal(ended.data.standby, 'partly');
  assert.equal(deriveOutages(await core.events()).get(p.outageId).standby, 'partly');
  const w = await run('ospeli_facilities_outage_start', { utility: 'water', placeId: 'bld-main-a', cause: 'not-known' });
  await assert.rejects(run('ospeli_facilities_outage_end', { outageId: w.outageId, standby: 'yes' }), /standby.*power/i);
  await assert.rejects(run('ospeli_facilities_outage_end', { outageId: w.outageId, standby: 'maybe' }));
  assert.equal((await run('ospeli_facilities_outage_end', { outageId: w.outageId })).status, 'done', 'still optional: ending without the pick works');
});

test('#152 facilities 1: power hours split into on standby, partly, no supply and not said (hand-checked 30 + 20 + 15 + 10 + 5 min)', () => {
  const s = (id, startHm, mins, standby) => [
    { type: 'facilities.outage-started', subject: id, actorRole: 'estates-tech', at: `2026-11-10T${startHm}:00.000Z`, data: { utility: 'power', placeId: 'bld-main-a', cause: 'outside-supply' } },
    { type: 'facilities.outage-ended', subject: id, actorRole: 'estates-tech', at: new Date(Date.parse(`2026-11-10T${startHm}:00.000Z`) + mins * 60e3).toISOString(), data: standby ? { standby } : {} },
  ];
  const ev = [...s('out-00001', '08:00', 30, 'yes'), ...s('out-00002', '09:00', 20, 'partly'), ...s('out-00003', '10:00', 15, 'no'), ...s('out-00004', '11:00', 10, 'none-here'), ...s('out-00005', '12:00', 5, null),
    { type: 'facilities.outage-ended', subject: 'out-00099', actorRole: 'estates-tech', at: '2026-11-10T13:00:00.000Z', data: { standby: 'yes' } }];
  const h = outageHours(deriveOutages(ev), { since: '2026-11-01T00:00:00.000Z', until: '2026-11-19T00:00:00.000Z' });
  const power = h.byUtility.find((r) => r.id === 'power');
  assert.equal(Math.round(power.hours * 60), 80);
  const m = Object.fromEntries(Object.entries(power.standby).map(([k, v]) => [k, Math.round(v * 60)]));
  assert.deepEqual(m, { carried: 30, partly: 20, noSupply: 25, notSaid: 5 });
});

test('#152 facilities 1: the overview splits power minutes by standby, the parts add up, and the definition and B2 page say so', async () => {
  const { run, later } = await site();
  for (const [mins, standby] of [[30, 'yes'], [15, 'no'], [60, null]]) {
    const o = await run('ospeli_facilities_outage_start', { utility: 'power', placeId: 'bld-main-a', cause: 'outside-supply', startedMinutesAgo: mins });
    await run('ospeli_facilities_outage_end', { outageId: o.outageId, ...(standby ? { standby } : {}) });
    later(60);
  }
  const ov = await run('ospeli_facilities_overview', {}, 'facilities-manager');
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, ov), []);
  const power = ov.kpis.find((x) => x.id === 'utility-outage-hours').breakdown.find((b) => b.id === 'power');
  assert.ok(power.standby, 'power carries the standby split');
  const s = power.standby;
  assert.equal(s.carriedMinutes + s.partlyMinutes + s.noSupplyMinutes + s.notSaidMinutes, power.minutes, 'the parts add up to the power minutes');
  assert.ok(Math.abs(s.carriedMinutes - 30) <= 1 && Math.abs(s.noSupplyMinutes - 15) <= 1 && Math.abs(s.notSaidMinutes - power.minutes + 45) <= 2, JSON.stringify(s));
  const k = FAC.find((x) => x.id === 'utility-outage-hours');
  assert.match(k.definition, /standby supply carried the load/i);
  assert.match(k.definition, /hours with no supply are shown apart from hours on standby/i);
  assert.equal(area('B2').kpis.find((x) => x.name === k.name).definition, k.definition);
  assert.match(read('web/areas/facilities-utilities/index.html'), /hours with no supply are shown apart from hours on standby/);
});
