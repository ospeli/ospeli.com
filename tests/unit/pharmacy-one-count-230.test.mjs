// Issue ospeli/ospeli#230 (point 1): Now's pharmacy tiles and the Pharmacy module did not count from
// one source. The queue read and the overview each counted the open requests their own way, and the
// overview gave no stage for a held request, so Now read from the overview put every held one on the
// first tile. Here both reads come from one function (openCounts) and Now gives the same tiles from
// either. Which way a held request is shown (at its stage, or apart) is not decided here: both are
// given, and both add up to the same open total. Synthetic data only; the clock is pinned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site } from './sec-pharmacy-helper.mjs';
import { openCounts, deriveRequests, isOpen } from '../../web/app/modules/pharmacy/logic.js';
import { flowCounts } from '../../web/app/modules/home.js';
import { departmentById } from '../../web/app/modules/departments.js';

const TILES = ['received', 'prepared', 'checked', 'collected'];

test('#230: openCounts counts every open request once, held ones apart and by the stage they are held at', () => {
  const rq = (stage, held = false) => ({ stage, held });
  const x = openCounts([rq('raised'), rq('raised', true), rq('started', true), rq('checked'), rq('ready'), rq('collected'), rq('cancelled')]);
  assert.deepEqual(x.counts, { raised: 1, started: 0, checked: 1, ready: 1, 'on-hold': 2 });
  assert.deepEqual(x.heldByStage, { raised: 1, started: 1, checked: 0 });
  assert.equal(x.open, 5);
  assert.equal(Object.values(x.counts).reduce((n, v) => n + v, 0), x.open, 'the counts add up to the open total');
});

test('#230: the queue read, the overview and Now count the same open requests, held ones at their stage', async () => {
  const { core, run } = await site();
  // Hold requests at two stages, so the held ones are not all at the first stage.
  const q0 = await run('ospeli_pharmacy_queue_list', { limit: 500 }, 'pharmacy-technician');
  const raised = q0.requests.filter((r) => !r.held && r.stage === 'raised');
  const started = q0.requests.filter((r) => !r.held && r.stage === 'started');
  assert.ok(raised.length >= 1 && started.length >= 1, 'the example has requests raised and started');
  for (const r of [raised[0], started[0]]) {
    const out = await run('ospeli_pharmacy_request_step', { requestId: r.id, step: 'hold', reason: 'waiting-for-ward' }, 'pharmacy-technician');
    assert.equal(out.status, 'done', JSON.stringify(out));
  }

  const truth = openCounts([...deriveRequests(await core.events()).values()].filter(isOpen));
  assert.ok(truth.heldByStage.started >= 1, 'a request is held at Started');
  const q = await run('ospeli_pharmacy_queue_list', { format: 'short', limit: 500 }, 'pharmacy-technician');
  const o = await run('ospeli_pharmacy_overview', {}, 'pharmacy-technician');
  assert.deepEqual(q.counts, truth.counts, 'the queue read counts from openCounts');
  assert.deepEqual(o.counts, truth.counts, 'the overview counts the same');
  assert.deepEqual(q.heldByStage, truth.heldByStage, 'the queue read gives the held ones by stage');
  assert.deepEqual(o.heldByStage, truth.heldByStage, 'the overview gives the held ones by stage too');
  assert.equal(o.open, truth.open);

  // Now, from the queue read and from the overview alone (the queue read failing): the same tiles.
  const dept = departmentById('pharmacy');
  const viaQueue = await flowCounts((name, input) => run(name, input, 'pharmacy-technician'), dept);
  const viaOverview = await flowCounts((name, input) => {
    if (name === 'ospeli_pharmacy_queue_list') throw new Error('not readable');
    return run(name, input, 'pharmacy-technician');
  }, dept);
  const tiles = (f) => TILES.map((t) => [t, f.counts[t]?.n ?? 0, f.counts[t]?.also ?? null]);
  assert.deepEqual(tiles(viaOverview), tiles(viaQueue), 'Now shows the same tiles from either read');
  const total = (f) => TILES.reduce((n, t) => n + (f.counts[t]?.n || 0), 0);
  assert.equal(total(viaQueue), truth.open, 'Now\'s tiles add up to every open request');
  // Now's tile for a stage is the module's count for that stage plus the held ones at it.
  const stages = ['raised', 'started', 'checked', 'ready'];
  stages.forEach((s, i) => assert.equal(viaQueue.counts[TILES[i]].n, truth.counts[s] + (truth.heldByStage[s] || 0), `${TILES[i]} = ${s} + held at ${s}`));
  assert.equal(viaOverview.counts.prepared.also, `${truth.heldByStage.started} on hold`, 'from the overview, the one held at Started is on Started\'s tile, not the first');
});
