// ospeli/ospeli#445 (Expert panel, 9 Dec): the before-and-after table said "shorter by" or "longer by"
// whenever two ranges did not overlap in whole minutes: with 1 walk a side and nothing changed, 94%
// of the time. Decision record 2026-12-09, points 2 and 3:
//   - under 5 walks on either side, no row gives a direction: "too few walks to compare", with how
//     many more each side needs;
//   - from 5 and 5, only the walk total (Start to finish) is read, with the end count (7 or more
//     walks outside the other side's range: a signal worth a closer look); other rows show ranges;
//   - hands-on time never reads shorter or longer.
// Made-up walks of a fictional imaging visit only; the random ones come from a fixed seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWalk, stepStart, stepDone, recordFromWalk, walkRanges } from '../../web/app/core/walk.js';
import { compareModel } from '../../web/app/modules/result-data.js';

const T0 = Date.parse('2026-11-17T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const LIST = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Scan', 'Imaging staff']];
const list = LIST.map(([name, role], i) => ({ id: `map-001-s${i + 1}`, name, role }));
// One walk a day: [wait, work] per list step, in seconds.
function walk(k, steps) {
  const w = newWalk({ id: `walk-${String(k + 1).padStart(3, '0')}`, title: 'Outpatient CT', at: at(k * 86400), role: 'ops-manager', plan: list.map(({ id, name, role }) => ({ id, name, role })), repeatOf: 'map-001', walkNo: 2 });
  let t = k * 86400;
  for (const [wait, work] of steps) { t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t)); }
  return recordFromWalk(w, { finishedAt: at(t), mapId: 'map-001' });
}
const model = (records, afterWalk) => compareModel({ list, records, rg: walkRanges(list, records), afterWalk });
const directional = (d) => ['shorter', 'longer', 'same'].includes(d.dir) || /\b(shorter|longer)\b/.test(d.text);
const allDiffs = (c) => [...c.rows.map((r) => r.diff), ...c.totals.map((t) => t.diff)];

test('2 walks before and 2 after, ranges far apart: no row and no total says shorter or longer; each says how many more walks', () => {
  const slow = [[60, 120], [900, 180], [1200, 600]]; const fast = [[60, 120], [120, 180], [200, 400]];
  const records = [walk(0, slow), walk(1, slow.map(([a, b]) => [a + 30, b + 20])), walk(2, fast), walk(3, fast.map(([a, b]) => [a + 10, b + 30]))];
  const c = model(records, 2);
  assert.equal(c.both, true);
  for (const d of allDiffs(c)) {
    assert.ok(!directional(d), `a direction on 2 and 2 walks: ${JSON.stringify(d)}`);
  }
  const total = c.totals.find((t) => t.label === 'Start to finish');
  assert.equal(total.diff.dir, 'too-few');
  assert.equal(total.diff.text, 'too few walks to compare');
  assert.equal(c.need, 'Too few walks to compare: 3 more before, 3 more after. From 5 walks on each side the walk total is read; until then no row gives a direction.');
  const scan = c.rows.find((r) => r.stepId === 'map-001-s3');
  assert.equal(scan.diff.dir, 'too-few');
});

test('5 walks before and 1 after: too few, and only the side short of walks is named', () => {
  const s = [[60, 120], [600, 180], [900, 600]];
  const records = [0, 1, 2, 3, 4].map((k) => walk(k, s.map(([a, b]) => [a + k * 7, b + k * 5]))).concat([walk(5, [[60, 120], [60, 180], [60, 300]])]);
  const c = model(records, 5);
  assert.equal(c.totals[0].diff.dir, 'too-few');
  assert.match(c.need, /^Too few walks to compare: 4 more after\. /);
});

test('6 and 6 walks clearly apart: the total reads a signal with the count; step rows and hands-on carry no direction', () => {
  const records = [];
  for (let k = 0; k < 12; k += 1) {
    const slow = k < 6;
    records.push(walk(k, [[60, 120], [slow ? 1500 + k * 20 : 300 + k * 20, 180 + (k % 3) * 40], [slow ? 900 : 200, 300 + (k % 4) * 60]]));
  }
  const c = model(records, 6);
  assert.equal(c.need, null, 'enough walks: no need line');
  const total = c.totals.find((t) => t.label === 'Start to finish');
  assert.equal(total.diff.dir, 'signal');
  assert.equal(total.diff.way, 'shorter');
  assert.match(total.diff.text, /^a signal worth a closer look: 12 of the 12 walks sit outside the other side's range; the walks after the change took less time$/);
  const handsOn = c.totals.find((t) => t.label === 'Hands-on in all');
  assert.ok(!directional(handsOn.diff), JSON.stringify(handsOn.diff));
  for (const r of c.rows) assert.ok(!directional(r.diff), `${r.name}: ${JSON.stringify(r.diff)}`);
});

// A seeded random wait, skewed, around the given seconds.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function signalRate(cut, runs = 300) {
  const r = rng(445); const draw = (sec) => { const z = Math.sqrt(-2 * Math.log(Math.max(r(), 1e-9))) * Math.cos(2 * Math.PI * r()); return Math.max(1, Math.round(sec * Math.exp(0.35 * z))); };
  let hit = 0;
  for (let t = 0; t < runs; t += 1) {
    const records = Array.from({ length: 12 }, (_, k) => { const f = k < 6 ? 1 : cut; return walk(k, [[60, 120], [draw(1200 * f), draw(300 * f)], [draw(600 * f), draw(300 * f)]]); });
    if (model(records, 6).totals[0].diff.dir === 'signal') hit += 1;
  }
  return hit / runs;
}

test('6 and 6 walks drawn from one spread: the total reads a signal in fewer than 8% of runs; halved after, in more than 70%', () => {
  const none = signalRate(1);
  assert.ok(none < 0.08, `signal with nothing changed in ${(none * 100).toFixed(1)}%`);
  const half = signalRate(0.5);
  assert.ok(half > 0.7, `signal with the after side halved in only ${(half * 100).toFixed(1)}%`);
});
