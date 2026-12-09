// ospeli/ospeli#446 (Expert panel, 9 Dec): the dated walk chart said "A real change" in 12 to 28% of
// charts where nothing changed (a frozen 6-walk middle line and a fixed run of 6, plus a trend rule).
// The chart now uses the end count the before-and-after table uses (decision record 2026-12-09,
// points 3 and 4): under 5 walks a side, "Too few walks to compare"; from 5 and 5, 7 or more walks
// outside the other side's range reads "A signal worth a closer look", with the count said. No
// trend rule; never the words "real change". Made-up numbers only, from a fixed seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = await import('../../web/app/modules/result-run.js');
const { runChart, runWords } = run;
const here = dirname(fileURLToPath(import.meta.url));
const DAY = 86400000; const T0 = Date.parse('2026-11-02T09:00:00Z');

// A seeded random number (mulberry32) and a skewed wait around 40 min, as the panel's scripts draw.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function drawer(seed) { const r = rng(seed); return (scale) => { const u = Math.max(r(), 1e-9); const v = r(); const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); return Math.round(40 * 60 * scale * Math.exp(0.35 * z)); }; }
const series = (vals) => vals.map((sec, i) => ({ at: new Date(T0 + i * DAY).toISOString(), sec }));
const markAfter = (k) => new Date(T0 + (k - 1) * DAY + DAY / 2).toISOString();

function rate(b, a, cut, seed = 446) {
  const draw = drawer(seed); let hit = 0; const N = 1000;
  for (let t = 0; t < N; t += 1) {
    const vals = [...Array.from({ length: b }, () => draw(1)), ...Array.from({ length: a }, () => draw(cut))];
    // Any verdict that says the walks moved counts (today's 'signal'; before #446, 'shift' or 'trend').
    if (['signal', 'shift', 'trend'].includes(runChart(series(vals), markAfter(b)).verdict)) hit += 1;
  }
  return hit / N;
}

for (const [b, a] of [[6, 6], [6, 10], [10, 10]]) {
  test(`${b} walks before and ${a} after, nothing changed: "signal" in fewer than 8% of 1,000 charts`, () => {
    const r = rate(b, a, 1);
    assert.ok(r < 0.08, `signal in ${(r * 100).toFixed(1)}% of charts with nothing changed`);
  });
}

test('10 and 10 walks with the after side halved: "signal" in more than 70% of 1,000 charts', () => {
  const r = rate(10, 10, 0.5);
  assert.ok(r > 0.7, `signal in only ${(r * 100).toFixed(1)}%`);
});

test('the verdict is one of signal, no-signal, too-few (or no mark, no walk before); never shift or trend', () => {
  const draw = drawer(7);
  const seen = new Set();
  for (let t = 0; t < 300; t += 1) {
    const b = 1 + (t % 9); const a = 1 + ((t * 7) % 11);
    seen.add(runChart(series(Array.from({ length: b + a }, () => draw(1))), markAfter(b)).verdict);
  }
  for (const v of seen) assert.ok(['signal', 'no-signal', 'too-few'].includes(v), v);
  assert.equal(runChart(series([1, 2, 3]), null).verdict, 'no-mark');
});

test('5 walks rising each time after the mark is no longer a verdict of its own (the trend rule is gone)', () => {
  const c = runChart(series([1800, 1860, 1790, 1830, 1810, 1820, 1840, 1900, 1960, 2020, 2080]), markAfter(6));
  assert.notEqual(c.verdict, 'trend');
  assert.doesNotMatch(runWords(c), /real change|each time/i);
});

test('under 5 walks a side: too few, and the words say how many more each side needs', () => {
  const c = runChart(series([2400, 2460, 2520, 1200, 1260]), markAfter(3));
  assert.equal(c.verdict, 'too-few');
  assert.deepEqual(c.run, []);
  assert.match(runWords(c), /^Too few walks to compare: 2 more before the mark and 3 more after it\./);
  const one = runChart(series([2400, 2460, 2520, 2580, 2640, 1200, 1260, 1230, 1250]), markAfter(5));
  assert.match(runWords(one), /^Too few walks to compare: 1 more after the mark\./);
});

test('from 5 and 5: 7 or more walks outside the other side\'s range is a signal, said with the count; fewer is no clear difference', () => {
  // Every after walk is shorter than every before walk: 5 + 5 = 10 of 10 outside.
  const apart = runChart(series([2400, 2460, 2520, 2580, 2640, 1200, 1260, 1230, 1250, 1290]), markAfter(5));
  assert.equal(apart.verdict, 'signal');
  assert.equal(apart.count, 10);
  assert.equal(apart.dir, 'down');
  assert.equal(apart.run.length, 10);
  assert.match(runWords(apart), /^A signal worth a closer look: 10 of the 10 walks sit outside the other side's range; the walks after the mark took less time\. It does not say the change worked/);
  // 3 + 3 outside: no clear difference, and the words say what a signal needs.
  const near = runChart(series([2400, 2460, 2520, 2000, 2100, 1900, 1950, 1980, 2050, 2600]), markAfter(5));
  assert.equal(near.verdict, 'no-signal');
  assert.match(runWords(near), /^No clear difference/);
  assert.match(runWords(near), /a signal needs 7/);
});

test('the chart\'s data carries the counts and the caution text beside the verdict', () => {
  const c = runChart(series([2400, 2460, 2520, 2580, 2640, 1200, 1260, 1230, 1250, 1290]), markAfter(5));
  assert.equal(typeof c.caution, 'string');
  assert.match(c.caution, /does not say the change worked/);
  assert.equal(c.before, 5); assert.equal(c.after, 5);
});

test('no string "real change" is left in web/app', () => {
  const root = join(here, '../../web/app');
  const hits = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== 'vendor') walk(p); } else if (/\.(js|mjs|html|json|css)$/.test(f) && /real change/i.test(readFileSync(p, 'utf8'))) hits.push(p.slice(root.length + 1)); } };
  walk(root);
  assert.deepEqual(hits, []);
});
