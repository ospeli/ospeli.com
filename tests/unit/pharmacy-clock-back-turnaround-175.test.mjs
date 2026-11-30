// #175 leftover (fixer, 25 Nov): "Time by stage" leaves out a pair whose later step was recorded
// before the earlier one (a device clock set back), but the discharge turnaround (raised to ready)
// and the collection wait (ready to collected) still took such a pair in as a time below zero.
// The same floor applies: the pair is left out, counted as clockBack, and the definition says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, bedWithPatient } from './rev-a-helper.mjs';
import { deriveRequests, dischargeTurnaround, collectionWait } from '../../web/app/modules/pharmacy/logic.js';
import { KPIS } from '../../web/app/modules/pharmacy/commands.js';

const PERIOD = { since: '2026-11-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z' };

async function readyDischarge(run, advance, back) {
  const bedId = await bedWithPatient(run, 'ward-b2');
  const { requestId } = await run('ospeli_pharmacy_request_raise', { wardId: 'ward-b2', bedId, kind: 'discharge', priority: 'routine', planned: 'this-afternoon', items: 3 }, 'ward-nurse');
  advance(back.raise ?? 5);
  await run('ospeli_pharmacy_request_step', { requestId, step: 'start' }, 'pharmacy-technician');
  advance(5);
  await run('ospeli_pharmacy_request_check', { requestId }, 'pharmacist');
  advance(back.ready ?? 5);
  await run('ospeli_pharmacy_request_step', { requestId, step: 'ready' }, 'pharmacy-technician');
  return requestId;
}

test('a discharge made ready after the clock was set back is left out of the turnaround and counted, never below zero', async () => {
  const { core, run, advance } = await site();
  const requestId = await readyDischarge(run, advance, { raise: -120 }); // the clock is corrected back by two hours
  const only = new Map([[requestId, deriveRequests(await core.events()).get(requestId)]]);
  const turn = dischargeTurnaround(only, PERIOD);
  assert.equal(turn.n === 0 || turn.value >= 0, true, `turnaround is ${turn.value} min (n ${turn.n})`);
  assert.equal(turn.outsideWorkDay.n === 0 || turn.outsideWorkDay.value >= 0, true, `outside the working day: ${turn.outsideWorkDay.value} min`);
  for (const p of turn.byPlanned) assert.equal(p.n === 0 || p.value >= 0, true, `${p.id}: ${p.value} min`);
  for (const w of turn.byWard) assert.equal(w.value >= 0, true, `${w.wardId}: ${w.value} min`);
  assert.equal(turn.clockBack, 1);
  assert.equal(turn.all, 0);
});

test('a collection recorded after the clock was set back is left out of the collection wait and counted, never below zero', async () => {
  const { core, run, advance } = await site();
  const requestId = await readyDischarge(run, advance, {});
  advance(-60);
  await run('ospeli_pharmacy_request_collect', { requestId }, 'pharmacy-technician');
  const only = new Map([[requestId, deriveRequests(await core.events()).get(requestId)]]);
  const coll = collectionWait(only, PERIOD);
  assert.equal(coll.n === 0 || coll.value >= 0, true, `collection wait is ${coll.value} min (n ${coll.n})`);
  assert.equal(coll.clockBack, 1);
});

test('an ordinary pair is still counted and no clockBack is reported', async () => {
  const { core, run, advance } = await site();
  const requestId = await readyDischarge(run, advance, {});
  advance(10);
  await run('ospeli_pharmacy_request_collect', { requestId }, 'pharmacy-technician');
  const only = new Map([[requestId, deriveRequests(await core.events()).get(requestId)]]);
  const turn = dischargeTurnaround(only, PERIOD);
  const coll = collectionWait(only, PERIOD);
  assert.equal(turn.all, 1);
  assert.equal(turn.clockBack, undefined);
  assert.equal(coll.n, 1);
  assert.equal(coll.value, 10);
  assert.equal(coll.clockBack, undefined);
});

test('both definitions say a pair recorded with the clock set back is left out', () => {
  for (const id of ['discharge-turnaround', 'collection-wait']) {
    const k = KPIS.find((x) => x.id === id);
    assert.match(k.leavesOut, /clock set back/, id);
  }
});
