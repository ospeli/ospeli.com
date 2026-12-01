// Issue #152, transfers point 1 (first half) and facilities point 3. On-time pickup is shown as two
// figures side by side, so the service being measured cannot move the headline by picking a reason:
// on time out of all booked journeys due, and on time leaving out requester-side reasons, with the
// count left out beside both. Facilities says plainly beside its generator measures and its fuel and
// water levels that the evidence is weak (only the sources the issue names). The B5 and B2 area
// pages say the same. Synthetic data only.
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

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const AREAS = JSON.parse(read('web/areas/areas.json'));
const area = (id) => AREAS.find((a) => a.id === id);

const at = (hm) => `2026-11-06T${hm}:00.000Z`;
const e = (type, subject, t, data = null, actorRole = 'driver') => ({ type, subject, actorRole, at: t, data });
const booked = (id, when) => e('transfers.requested', id, at('08:00'), { type: 'discharge', fromPlace: 'ward-a1', toOutside: 'home', needed: 'booked', bookedFor: at(when), mobility: 'walks', escort: 'none', equipment: ['none'] }, 'ward-nurse');
const go = (id, times) => [e('transfers.assigned', id, times[0], { vehicle: 'v1' }, 'transport-coordinator'),
  ...['arrived-pickup', 'departed'].slice(0, times.length - 1).map((s, i) => e(`transfers.${s}`, id, times[i + 1], { vehicle: 'v1' }))];
const PERIOD = { since: at('08:00'), until: at('20:00') };

test('#152 transfers 1: on-time pickup gives both figures, hand-checked: 3 of 7 booked journeys due, and 2 of 4 leaving out 3 for a requester\'s reason', () => {
  const ev = [
    booked('trf-00001', '10:00'), ...go('trf-00001', [at('09:00'), at('10:10'), at('10:30')]), // on time
    booked('trf-00002', '11:00'), ...go('trf-00002', [at('10:00'), at('10:40'), at('10:55')]), // on time
    booked('trf-00003', '12:00'), ...go('trf-00003', [at('11:00'), at('12:20'), at('12:25')]), // late
    booked('trf-00004', '13:00'), e('transfers.delayed', 'trf-00004', at('12:30'), { reason: 'no-vehicle' }, 'transport-coordinator'), ...go('trf-00004', [at('12:40'), at('13:20')]), // transport, arrived 20 min after: not on time in both (#215: arrival alone decides)
    booked('trf-00005', '14:00'), e('transfers.delayed', 'trf-00005', at('13:30'), { reason: 'patient-not-ready' }, 'transport-coordinator'), // requester, never arrived: late in the first figure
    booked('trf-00006', '19:55'), // window open: pending in both
    booked('trf-00008', '15:00'), e('transfers.cancelled', 'trf-00008', at('14:00'), { reason: 'not-needed' }, 'ward-nurse'), // requester, cancelled: not on time in the first figure
    booked('trf-00009', '16:00'), e('transfers.delayed', 'trf-00009', at('15:30'), { reason: 'patient-not-ready' }, 'transport-coordinator'), ...go('trf-00009', [at('15:00'), at('16:05')]), // requester, but the vehicle was there on time
  ];
  const o = onTimePickup(deriveTransfers(ev), PERIOD);
  // The figure as before is unchanged.
  assert.deepEqual([o.value, o.numerator, o.denominator, o.leftOut, o.pending], [50, 2, 4, 3, 1]);
  assert.ok(o.allDue, 'the figure out of all booked journeys due');
  assert.deepEqual([o.allDue.numerator, o.allDue.denominator, o.allDue.pending, o.allDue.requesterReason], [3, 7, 1, 3]);
  assert.equal(Math.round(o.allDue.value * 10) / 10, 42.9);
  // Nothing left out: both figures agree.
  const plain = onTimePickup(deriveTransfers(ev.filter((x) => !['trf-00005', 'trf-00008', 'trf-00009'].includes(x.subject))), PERIOD);
  assert.deepEqual([plain.allDue.numerator, plain.allDue.denominator, plain.numerator, plain.denominator, plain.leftOut], [2, 4, 2, 4, 0]);
  assert.equal(onTimePickup(new Map(), PERIOD).allDue.value, null);
});

test('#152 transfers 1: the definition names both figures, and the B5 area page carries the same words', () => {
  const k = TRF.find((x) => x.id === 'on-time-pickup');
  assert.match(k.definition, /on time out of all booked journeys due/i);
  assert.match(k.definition, /on time leaving out requester-side reasons/i);
  const page = area('B5').kpis.find((x) => x.name === k.name);
  assert.equal(page.definition, k.definition);
  assert.match(page.statistic, /two figures side by side/i);
});

test('#152 transfers 1: the agent-readable board gives both figures with the count left out beside both', async () => {
  const END = '2026-11-06T18:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const b = await runCommand(core, 'ospeli_transfers_board', {}, { type: 'human', role: 'transport-coordinator' });
  assert.deepEqual(validate(commandByName('ospeli_transfers_board').output, b), []);
  const k = b.kpis.find((x) => x.id === 'on-time-pickup');
  assert.ok(Array.isArray(k.figures) && k.figures.length === 2, 'two figures');
  const [all, adj] = k.figures;
  assert.equal(all.name, 'On time out of all booked journeys due');
  assert.equal(adj.name, 'On time leaving out requester-side reasons');
  assert.deepEqual([adj.value, adj.numerator, adj.denominator], [k.value, k.numerator, k.denominator], 'the second is the measure as before');
  for (const f of k.figures) assert.equal(f.leftOut, k.leftOut, `${f.id}: the count left out beside it`);
  assert.equal(all.denominator, adj.denominator + k.leftOut - (all.pending - adj.pending));
});

const GEN_IDS = ['generator-test-compliance', 'generator-load-test-compliance'];

test('#152 facilities 3: the generator measures say the evidence is weak, name only what the issue found, and claim no safety benefit', () => {
  for (const id of GEN_IDS) {
    const k = FAC.find((x) => x.id === id);
    assert.match(k.evidence || '', /^Evidence: weak\./, `${id}: evidence rated weak`);
    assert.match(k.evidence, /No study of routine generator testing, or of how often standby power fails, was found/);
    assert.match(k.evidence, /trade article and case reports/);
    assert.match(k.evidence, /does not show that testing makes a site safer/);
    assert.doesNotMatch(k.evidence, /PMID (?!1597040)/, 'no source the issue does not name');
  }
  const page = area('B2').kpis.find((x) => x.name === 'Generator tests carried out on time');
  assert.match(page.source, /Evidence: weak\./, 'the B2 area page says the same');
  assert.match(read('web/areas/facilities-utilities/index.html'), /Evidence: weak\./);
});

test('#152 facilities 3: the overview carries the evidence beside the measures and the levels', async () => {
  const END = '2026-11-06T18:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const o = await runCommand(core, 'ospeli_facilities_overview', {}, { type: 'human', role: 'facilities-manager' });
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, o), []);
  for (const id of GEN_IDS) assert.match(o.kpis.find((k) => k.id === id)?.evidence || '', /^Evidence: weak\./, id);
  assert.match(o.levels.evidence || '', /^Evidence: weak\. No study on stored water levels was found/);
  assert.match(o.levels.evidence, /example setting, not a standard/);
});
