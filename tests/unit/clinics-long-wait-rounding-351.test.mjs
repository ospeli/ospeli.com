// ospeli/ospeli#351 item 3 (P6's one rule, #329): the clinic queue's long-wait prompt is due when the
// minutes the queue row shows reach the limit. At 29 min 31 s the row reads "30 min", so at a 30 min
// limit "Check in with them" shows; at 29 min 29 s it reads "29 min" and does not. Off is never due.
// The row's figure is whole seconds between the taps (core/clinic-measures.js liveWaitSec), said in
// whole minutes (waitMinutesOf, minWords). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { minWords } from '../../web/app/core/durations.js';
import { liveWaitSec, waitMinutesOf } from '../../web/app/core/clinic-measures.js';
import { checkInPrompt } from '../../web/app/modules/clinics/logic.js';

const TUE = '2026-11-10T14:00:00.000Z'; // Tuesday 10:00 at the example site: clinics running
const SEC = 1e3;
const MIN = 60e3;

// The minutes the queue row shows for a patient waiting since arrivedMs, as the row works them out.
const rowMinutes = (arrivedMs, nowMs) => waitMinutesOf(liveWaitSec({ state: 'arrived', arrivedAt: new Date(arrivedMs).toISOString() }, nowMs));
const rowWords = (arrivedMs, nowMs) => minWords(liveWaitSec({ state: 'arrived', arrivedAt: new Date(arrivedMs).toISOString() }, nowMs));

test('#351 item 3: due when the row\'s minutes reach the limit, at the edges 29:29, 29:30, 29:31 and 30:00', () => {
  const arrived = Date.parse(TUE);
  const at = (m, s) => arrived + m * MIN + s * SEC;
  const cases = [
    { now: at(29, 29), words: '29 min', due: false },
    { now: at(29, 30), words: '30 min', due: true },
    { now: at(29, 31), words: '30 min', due: true },
    { now: at(30, 0), words: '30 min', due: true },
  ];
  for (const c of cases) {
    const p = checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: c.now, limit: 30, checks: [] });
    const label = `${(c.now - arrived) / SEC} s after arriving`;
    assert.equal(rowWords(arrived, c.now), c.words, `${label}: the row reads "${c.words}"`);
    assert.equal(p.waitMinutes, rowMinutes(arrived, c.now), `${label}: the prompt reads the row's minutes`);
    assert.equal(p.due, c.due, `${label}: ${c.due ? 'due' : 'not due'} at a 30 min limit`);
  }
});

test('#351 item 3: taps part-way through a second read as the row reads them (whole seconds between the taps)', () => {
  const arrived = Date.parse(TUE) + 700; // the Arrived tap at 10:00:00.7
  // 10:29:29.2: 1769 whole seconds on the row ("29 min"), though only 29 min 28.5 s of clock time.
  let p = checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: Date.parse(TUE) + 29 * MIN + 29 * SEC + 200, limit: 30, checks: [] });
  assert.deepEqual([p.waitMinutes, p.due], [29, false]);
  // 10:29:30.1: 1770 whole seconds ("30 min"), though only 29 min 29.4 s of clock time: due.
  p = checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: Date.parse(TUE) + 29 * MIN + 30 * SEC + 100, limit: 30, checks: [] });
  assert.equal(rowWords(arrived, Date.parse(TUE) + 29 * MIN + 30 * SEC + 100), '30 min');
  assert.deepEqual([p.waitMinutes, p.due], [30, true]);
});

test('#351 item 3: Off is never due, at the edges or long after; the wait still reads as the row', () => {
  const arrived = Date.parse(TUE);
  for (const s of [29 * 60 + 29, 29 * 60 + 30, 29 * 60 + 31, 30 * 60, 90 * 60]) {
    const p = checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: arrived + s * SEC, limit: null, checks: [] });
    assert.equal(p.due, false, `${s} s: Off is never due`);
    assert.equal(p.waitMinutes, rowMinutes(arrived, arrived + s * SEC));
  }
});

test('#351 item 3: after a check-in the prompt comes back when "Checked N min ago" reaches the limit (unchanged)', () => {
  const arrived = Date.parse(TUE);
  const checked = arrived + 45 * MIN;
  const p = (s) => checkInPrompt({ state: 'arrived', arrivedMs: arrived, nowMs: checked + s * SEC, limit: 30, checks: [checked] });
  assert.deepEqual([p(29 * 60 + 59).lastCheckedMinutes, p(29 * 60 + 59).due], [29, false]);
  assert.deepEqual([p(30 * 60).lastCheckedMinutes, p(30 * 60).due], [30, true]);
});

test('#351 item 3: on the queue, a row that reads "30 min" at a 30 min limit shows the prompt', async () => {
  let t = Date.parse(TUE); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end: TUE, modules: true });
  ticking = true;
  const run = (name, input) => runCommand(core, name, input, { type: 'human', role: 'clinic-receptionist' });
  const q0 = await run('ospeli_clinics_queue', {});
  const booked = q0.patients.find((x) => x.state === 'booked');
  assert.ok(booked, 'a booked patient in the clinic running now');
  await run('ospeli_slots_step', { appointmentId: booked.appointmentId, step: 'arrived' });
  t += 29 * MIN + 30 * SEC; // the queue is read a moment past 29 min 30 s after the Arrived tap
  const q = await run('ospeli_clinics_queue', { sessionId: q0.sessionId });
  assert.equal(q.waitLimitMinutes, 30);
  const p = q.patients.find((x) => x.appointmentId === booked.appointmentId);
  assert.ok(p.waitSec >= 29 * 60 + 30 && p.waitSec < 30 * 60, `waited ${p.waitSec} s: under 30 minutes of clock time`);
  assert.equal(minWords(p.waitSec), '30 min', 'the row reads "30 min"');
  assert.equal(p.checkIn.due, true, 'and shows "Check in with them"');
});
