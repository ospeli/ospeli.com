// SIM-1 layer 1, stage 1 (founder decision 12 Dec 2026: real pilot on hold, simulated clinic weeks
// instead). The clinic machine in tools/sim-clinic: a seeded made-up patient stream, tapped on synthetic
// phones running the app's own core, combined on the lead's phone, compared with what was tapped (#488).
// Same seed, same result; the mix the decision asks for (morning rush, about 20% walk-ins, about 10%
// no-shows, some who leave before being called) is there; and on a plain week the lead's numbers
// equal what was tapped. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayStream, tappedOf, seedFor, rng } from '../../tools/sim-clinic/stream.mjs';
import { runWeek, weekWords } from '../../tools/sim-clinic/clinic.mjs';

test('sim-clinic: the same seed gives the same stream; another seed another', () => {
  assert.deepEqual(dayStream(42), dayStream(42));
  assert.notDeepEqual(dayStream(42), dayStream(43));
  const a = rng(7); const b = rng(7);
  for (let i = 0; i < 50; i += 1) assert.equal(a(), b());
  assert.notEqual(seedFor(1, 1, 0, 1), seedFor(1, 1, 0, 2));
  assert.notEqual(seedFor(1, 1, 0, 1), seedFor(1, 2, 0, 1));
});

test('sim-clinic: over many mornings the mix is the one asked for', () => {
  const all = [];
  for (let s = 1; s <= 200; s += 1) all.push(...dayStream(seedFor(9, 1, s % 5, s)));
  const t = tappedOf(all, new Map());
  const booked = t.patients - t.walkIns;
  const share = (n, d) => n / d;
  assert.ok(share(t.walkIns, t.patients) > 0.15 && share(t.walkIns, t.patients) < 0.25, `walk-ins ${t.walkIns}/${t.patients}`);
  assert.ok(share(t.missed, booked) > 0.06 && share(t.missed, booked) < 0.14, `no-shows ${t.missed}/${booked}`);
  assert.ok(t.left > 0, 'some leave before being called');
  assert.ok(t.openAtClose > 0, 'some rows are left open');
  // The morning rush: more walk-ins before 09:30 than after.
  const w = all.filter((p) => p.kind === 'walk-in');
  assert.ok(w.filter((p) => p.arrive < 570).length > w.filter((p) => p.arrive >= 570).length);
  // Every patient who was seen was called after arriving, and finished after being called.
  for (const p of all.filter((x) => x.outcome === 'seen')) assert.ok(p.arrive <= p.called && p.called < p.finished);
  for (const p of all.filter((x) => x.outcome === 'no-show')) assert.equal(p.arrive, null);
});

test('sim-clinic: one plain week on the app\'s own code: every tap taken, both weekly files added, the lead\'s numbers equal what was tapped, and the same seed writes the same results file', { timeout: 120000 }, async () => {
  const r = await runWeek({ seed: 1, week: 1 });
  assert.deepEqual(r.stuck, [], 'no desk got stuck on a plain week');
  assert.ok(r.combine.every((c) => c.ok), JSON.stringify(r.combine));
  for (const k of ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin']) assert.equal(r.app[k], r.tapped[k], k);
  assert.ok(r.tapped.left > 0 && r.tapped.missed > 0 && r.tapped.openAtClose > 0, 'the week has each kind of patient');
  const again = await runWeek({ seed: 1, week: 1 });
  assert.equal(weekWords(again), weekWords(r));
  assert.match(weekWords(r), /^# SIM-1 week 1 \(seed 1\)/);
  assert.doesNotMatch(weekWords(r), /\*\*no\*\*/);
});
