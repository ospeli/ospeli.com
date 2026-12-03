// Issue #152 (Expert panel, 20 Nov), transfers points 4 and 5.
// 4. Time on the vehicle (departed from pickup -> arrived at destination) is recorded and was not
//    shown. It is a fifth measure: median and 90th percentile (nearest rank), no target, journeys that
//    arrived at their destination in the period. The board read, the screen and the B5 area page
//    carry it with the same words.
// 5. The module says how strong the basis for its shape is: weak to moderate, citing the one
//    systematic review the panel named (Hains 2011, PMID 21123188, checked on PubMed 3 Dec 2026).
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { KPIS } from '../../web/app/modules/transfers/commands.js';
import { deriveTransfers, vehicleTime, MODULE_EVIDENCE } from '../../web/app/modules/transfers/logic.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const B5 = JSON.parse(read('web/areas/areas.json')).find((a) => a.id === 'B5');

const at = (hm) => `2026-11-06T${hm}:00.000Z`;
const e = (type, subject, t, data = null, actorRole = 'driver') => ({ type, subject, actorRole, at: t, data });
const ask = (id) => e('transfers.requested', id, at('08:00'), { type: 'between-sites', fromPlace: 'ward-a1', toSite: 'site-north', needed: 'asap', mobility: 'walks', escort: 'none', equipment: ['none'] }, 'ward-nurse');
// assigned, arrived at pickup, departed, arrived at destination (as many as given)
const steps = (id, times) => [e('transfers.assigned', id, times[0], { vehicle: 'v1' }, 'transport-coordinator'),
  ...['arrived-pickup', 'departed', 'arrived-destination'].slice(0, times.length - 1).map((s, i) => e(`transfers.${s}`, id, times[i + 1], { vehicle: 'v1' }))];

test('#152 point 4: time on the vehicle, hand-checked: departed to arrived at destination, median 20 and 90th percentile 50 minutes', () => {
  const ev = [
    ask('trf-00001'), ...steps('trf-00001', [at('08:05'), at('08:20'), at('08:30'), at('08:40')]), // 10 min
    ask('trf-00002'), ...steps('trf-00002', [at('09:00'), at('09:10'), at('09:15'), at('09:35')]), // 20 min
    ask('trf-00003'), ...steps('trf-00003', [at('10:00'), at('10:10'), at('10:20'), at('11:10')]), // 50 min
    ask('trf-00004'), ...steps('trf-00004', [at('11:00'), at('11:10'), at('11:20')]), // on the road: not counted
    ask('trf-00005'), ...steps('trf-00005', [at('06:00'), at('06:10'), at('06:20'), at('07:00')]), // arrived before the period: not counted
  ];
  const r = vehicleTime(deriveTransfers(ev), { since: at('08:00'), until: at('20:00') });
  assert.deepEqual([r.value, r.p90, r.n, r.denominator], [20, 50, 3, 3]);
});

test('#152 point 4: time on the vehicle is a measure with a definition, a source and no target', () => {
  const k = KPIS.find((x) => x.id === 'vehicle-time');
  assert.ok(k, 'the pack has a vehicle-time measure');
  assert.equal(k.name, 'Time on the vehicle');
  assert.equal(k.target, null);
  assert.match(k.definition, /departing from pickup to arriving at the destination/);
  assert.match(k.source, /^local definition/);
  assert.equal(KPIS.at(-1).id, 'fleet-availability', 'the journey times come first, fleet availability last');
});

test('#152 point 4: the board read gives time on the vehicle on the example hospital, and its answer matches the schema', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-06T18:00:00.000Z') });
  await loadHospital(core, { end: '2026-11-06T18:00:00.000Z' });
  const b = await runCommand(core, 'ospeli_transfers_board', {}, { type: 'human', role: 'transport-coordinator' });
  assert.deepEqual(validate(commandByName('ospeli_transfers_board').output, b), []);
  const k = b.kpis.find((x) => x.id === 'vehicle-time');
  assert.ok(k && k.n > 10 && k.value > 0 && k.p90 >= k.value, 'thirty days of journeys give a median and a 90th percentile');
});

test('#152 point 4: the B5 area page lists time on the vehicle in the app\'s words', () => {
  const k = KPIS.find((x) => x.id === 'vehicle-time');
  const p = B5.kpis.find((x) => x.name === 'Time on the vehicle');
  assert.ok(p, 'areas.json B5 lists it');
  assert.deepEqual([p.definition, p.numerator, p.denominator, p.exclusions], [k.definition, k.counts, k.outOf, k.leavesOut]);
  assert.ok(read('web/areas/patient-transport/index.html').includes('Time on the vehicle'), 'the built page carries it');
});

test('#152 point 5: the module says its evidence is weak to moderate and cites the review it rests on', () => {
  assert.match(MODULE_EVIDENCE, /^Evidence for the module's shape: weak to moderate\./);
  assert.match(MODULE_EVIDENCE, /Hains 2011, PMID 21123188/);
  assert.match(MODULE_EVIDENCE, /outcomes were measured in one study/);
  assert.doesNotMatch(MODULE_EVIDENCE, /improve|reduce|proven|shows that Ospeli/i, 'no claimed benefit');
});
