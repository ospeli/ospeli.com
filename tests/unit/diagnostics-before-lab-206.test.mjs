// Expert panel, 29 Nov (ospeli/ospeli#206 items 1 and 2). (1) Beside the in-lab turnaround, the two
// steps before the lab from times already stored: request to collected, collected to received at lab,
// median and the 90th percentile with n, urgent and routine apart, no target; records with no
// collection time left out and counted. (2) The rejection rate in two parts, sample quality and
// labelling or request, from the same picks, with the total kept. Numbers checked by hand.
// Times are UTC. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRequests, beforeLab, rejectionRate, REJECT_REASONS, REJECT_GROUP, REJECT_GROUPS } from '../../web/app/modules/diagnostics/logic.js';
import { site } from './sec-diagnostics-helper.mjs';

const ev = (type, subject, at, data = null, actorRole = 'lab-reception') => ({ type, subject, at: `2026-11-03T${at}:00.000Z`, data, actorRole });
const made = (id, at, urgency = 'routine', sourceId = 'ward-a1') => ev('diagnostics.request-made', id, at, { sourceId, testGroup: 'chemistry', urgency }, 'unit-clerk');
const coll = (id, at) => ev('diagnostics.specimen-collected', id, at, null, 'ward-nurse');
const recv = (id, at) => ev('diagnostics.specimen-received', id, at);
const rej = (id, at, reason, role = 'lab-reception') => ev('diagnostics.specimen-rejected', id, at, { reason }, role);
const DAYWIN = { since: '2026-11-03T00:00:00.000Z', until: '2026-11-04T00:00:00.000Z' };

const LOG = [
  made('dx-00001', '08:00'), coll('dx-00001', '08:10'), recv('dx-00001', '08:40'),            // 10, 30
  made('dx-00002', '08:00'), coll('dx-00002', '08:20'), recv('dx-00002', '09:20'),            // 20, 60
  made('dx-00003', '08:00'), coll('dx-00003', '09:00'), recv('dx-00003', '09:30'),            // 60, 30
  made('dx-00004', '08:00', 'urgent'), coll('dx-00004', '08:05'), recv('dx-00004', '08:15'),  // urgent 5, 10
  made('dx-00005', '08:00'), recv('dx-00005', '08:50'),                                       // no collection time: left out, counted
  made('dx-00006', '08:00'), coll('dx-00006', '08:10'), recv('dx-00006', '08:30'), rej('dx-00006', '09:00', 'clotted', 'lab-scientist'), // received then rejected: 10, 20
  made('dx-00007', '08:00'), coll('dx-00007', '08:10'), rej('dx-00007', '08:40', 'unlabelled'), // rejected at reception: never received, not in the legs
  made('dx-00008', '08:00'), coll('dx-00008', '08:10'),                                       // on the way: not received, not in the legs
];

test('#206.1: request to collected and collected to received at lab, urgent and routine apart, by hand', () => {
  const r = deriveRequests(LOG);
  const b = beforeLab(r, DAYWIN);
  // Routine received with a collection time: 1, 2, 3, 6. Request to collected 10 20 60 10 -> sorted 10 10 20 60, median 15, nearest-rank 90th = rank 4 = 60.
  assert.deepEqual(b.routine.requestToCollected, { median: 15, p90: 60, n: 4 });
  // Collected to received 30 60 30 20 -> 20 30 30 60, median 30, 90th 60.
  assert.deepEqual(b.routine.collectedToReceived, { median: 30, p90: 60, n: 4 });
  assert.deepEqual(b.urgent.requestToCollected, { median: 5, p90: 5, n: 1 });
  assert.deepEqual(b.urgent.collectedToReceived, { median: 10, p90: 10, n: 1 });
  assert.equal(b.noCollection, 1, 'dx-00005 is left out and counted');
  assert.equal(b.outOfOrder, 0);
  assert.equal(b.target, null, 'no target');
});

test('#206.1: a collection timed before its request (backdated) is left out and counted, never a negative time', () => {
  const r = deriveRequests([made('dx-00001', '08:30'), coll('dx-00001', '08:10'), recv('dx-00001', '08:40')]);
  const b = beforeLab(r, DAYWIN);
  assert.equal(b.routine.requestToCollected.n, 0);
  assert.deepEqual(b.routine.collectedToReceived, { median: 30, p90: 30, n: 1 });
  assert.equal(b.outOfOrder, 1);
});

test('#206.2: every rejection reason is marked with its group in the pick list data', () => {
  assert.deepEqual(Object.keys(REJECT_GROUPS), ['quality', 'labelling']);
  assert.deepEqual(REJECT_GROUPS, { quality: 'Sample quality', labelling: 'Labelling or request' });
  for (const k of Object.keys(REJECT_REASONS)) assert.ok(k === 'other' ? REJECT_GROUP[k] === null : Object.hasOwn(REJECT_GROUPS, REJECT_GROUP[k]), k);
  assert.deepEqual(Object.keys(REJECT_GROUP), Object.keys(REJECT_REASONS));
  assert.deepEqual(['unlabelled', 'label-mismatch', 'no-request', 'duplicate'].map((k) => REJECT_GROUP[k]), ['labelling', 'labelling', 'labelling', 'labelling']);
  assert.deepEqual(['too-little', 'clotted', 'haemolysed', 'wrong-container', 'leaked', 'too-old', 'not-sent-as-required'].map((k) => REJECT_GROUP[k]), Array(7).fill('quality'));
});

test('#206.2: the rejection rate in two parts over the same specimens; the parts and "Other" add up to the total', () => {
  const r = deriveRequests([...LOG, made('dx-00009', '08:00'), rej('dx-00009', '09:00', 'other'), made('dx-00010', '08:00'), rej('dx-00010', '09:00', 'duplicate')]);
  const all = rejectionRate(r, DAYWIN);
  const q = rejectionRate(r, { ...DAYWIN, group: 'quality' });
  const l = rejectionRate(r, { ...DAYWIN, group: 'labelling' });
  // Reached the lab: 1-7 and 9, 10 = 9 specimens. Rejected: 6 (clotted), 7 (unlabelled), 9 (other), 10 (duplicate).
  assert.deepEqual([all.numerator, all.denominator], [4, 9]);
  assert.deepEqual([q.numerator, q.denominator], [1, 9]);
  assert.deepEqual([l.numerator, l.denominator], [2, 9]);
  assert.equal(q.numerator + l.numerator + 1, all.numerator, 'plus one "Other"');
});

test('#206: the overview returns the steps before the lab and the rejection parts, on the example site', async () => {
  const { run } = await site();
  const ov = await run('ospeli_diagnostics_overview', {}, 'diagnostics-manager');
  const tat = ov.kpis.find((k) => k.id === 'lab-turnaround');
  const rj = ov.kpis.find((k) => k.id === 'specimen-rejection-rate');
  assert.equal(tat.inLabName, 'In the lab: received to result released');
  assert.deepEqual(tat.beforeLab.legs.map((x) => x.name), ['Request to collected', 'Collected to received at lab']);
  for (const leg of tat.beforeLab.legs) for (const u of ['urgent', 'routine']) assert.ok(leg[u].n > 0 && leg[u].median >= 0 && leg[u].p90 >= leg[u].median, `${leg.name} ${u}`);
  assert.ok(tat.beforeLab.noCollection > 0, 'the example site has specimens with no collection time, left out and counted');
  assert.equal(tat.beforeLab.targetText, undefined);
  assert.deepEqual(rj.byPart.map((g) => [g.group, g.name]), [['quality', 'Sample quality'], ['labelling', 'Labelling or request']]);
  assert.equal(rj.byPart.reduce((n, g) => n + g.rejected, 0) + rj.other, rj.numerator, 'the parts and "Other" make the total');
  for (const g of rj.byPart) assert.equal(g.reached, rj.denominator, 'same denominator');
  assert.ok(rj.byPart.every((g) => g.rejected > 0), 'the example site has both kinds (control)');
});
