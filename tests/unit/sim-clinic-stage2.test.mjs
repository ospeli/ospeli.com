// SIM-1 layer 1, stage 2 (founder decision 12 Dec 2026, ospeli/ospeli
// docs/decisions/2026-12-12-pilot-on-hold-simulated-clinic.md): the weeks' planned events on the
// clinic machine. One desk phone set up differently (a 30 min limit, the others Off), the lost phone
// in week 2 (a new phone takes back the backup saved at Tuesday's close, then works Wed to Fri), the
// late combine and one weekly file added twice in week 3. Each week, every tap is taken and the
// lead's numbers still equal what was tapped: so the restored phone kept Monday and Tuesday, the late file
// counts in its own week, and the second copy counts nothing. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWeek, weekWords, planFor } from '../../tools/sim-clinic/clinic.mjs';

const KEYS = ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin'];

test('sim-clinic stage 2: the plan puts the lost phone in week 2 and the late combine in week 3', () => {
  assert.equal(planFor(1).lostPhone, undefined);
  assert.deepEqual(planFor(2).lostPhone, { site: 2, day: 2 });
  assert.ok(planFor(3).lateFile && planFor(3).fileTwice);
  for (const w of [0, 1, 2, 3]) assert.equal(planFor(w).differentSetup.waitLimit, 30);
});

test('sim-clinic stage 2: week 2, the lost phone: the new phone takes back Tuesday\'s backup, and the lead\'s week equals what was tapped', { timeout: 120000 }, async () => {
  const r = await runWeek({ seed: 1, week: 2, plan: planFor(2) });
  assert.deepEqual(r.stuck, []);
  assert.ok(r.combine.every((c) => c.ok), JSON.stringify(r.combine));
  assert.ok(r.events.some((e) => /lost before clinic; a new phone took back the backup saved Tue 16:30\.$/.test(e)), r.events.join(' | '));
  for (const k of KEYS) assert.equal(r.app[k], r.tapped[k], k);
  // The second site's file holds its whole week (Mon and Tue came back with the backup).
  const second = r.combine.find((c) => c.site === 'Second site');
  assert.match(second.words, /[1-9]\d* new clinic taps, 0 already here/);
});

test('sim-clinic stage 2: week 3, a late file and a file added twice: nothing counted twice, the late file counted, same seed same words', { timeout: 120000 }, async () => {
  const r = await runWeek({ seed: 1, week: 3, plan: planFor(3) });
  assert.deepEqual(r.stuck, []);
  assert.ok(r.combine.every((c) => c.ok), JSON.stringify(r.combine));
  assert.match(r.combine.find((c) => /same file again/.test(c.site)).words, /\b0 new clinic taps\b/);
  assert.ok(r.combine.some((c) => /late, next Monday/.test(c.site)));
  for (const k of KEYS) assert.equal(r.app[k], r.tapped[k], k);
  const again = await runWeek({ seed: 1, week: 3, plan: planFor(3) });
  assert.equal(weekWords(again), weekWords(r));
  assert.match(weekWords(r), /## What happened this week/);
  assert.doesNotMatch(weekWords(r), /\*\*no\*\*/);
});
