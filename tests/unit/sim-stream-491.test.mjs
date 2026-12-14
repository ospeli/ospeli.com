// #491 items 6 and 7: the busy clinic's visits have a long tail and a booked patient whose slot has
// come is called before an earlier walk-in; the week's middle wait is shown with the days' range.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayStream, seedFor, BUSY, DEFAULTS } from '../../tools/sim-clinic/stream.mjs';
import { weekWords } from '../../tools/sim-clinic/clinic.mjs';

const mornings = (opts) => { const out = []; for (let seed = 1; seed <= 20; seed += 1) for (let d = 0; d < 5; d += 1) out.push(dayStream(seedFor(seed, 0, d, 0), opts)); return out; };
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

test('busy visits have a long tail: some run past the longest of the even spread, the middle stays near the short end', () => {
  const v = mornings(BUSY).flat().filter((p) => p.called != null).map((p) => p.finished - p.called).sort((a, b) => a - b);
  assert.ok(v.some((x) => x > BUSY.seeMinutes[1]), 'no visit past 24 min');
  assert.ok(v.every((x) => x >= BUSY.seeMinutes[0] && x <= 3 * BUSY.seeMinutes[1]));
  assert.ok(v[Math.floor(v.length / 2)] < (BUSY.seeMinutes[0] + BUSY.seeMinutes[1]) / 2, 'the middle visit is below the middle of the range');
});

test('busy: a booked patient whose slot has come is called before a walk-in who came earlier, at least once', () => {
  let jumped = 0;
  for (const s of mornings(BUSY)) {
    for (const b of s.filter((p) => p.kind === 'booked' && p.called != null)) {
      if (s.some((w) => w.kind === 'walk-in' && w.called != null && w.arrive < b.arrive && w.called > b.called)) { jumped += 1; assert.ok(toMin(b.slot) <= b.called, 'called no earlier than the slot when jumping the queue'); }
    }
  }
  assert.ok(jumped > 0);
});

test('busy: nobody is called before arriving, two patients never overlap, and every leaver left within patience', () => {
  for (const s of mornings(BUSY)) {
    const called = s.filter((p) => p.called != null).sort((a, b) => a.called - b.called);
    for (let i = 0; i < called.length; i += 1) {
      assert.ok(called[i].called >= called[i].arrive);
      if (i) assert.ok(called[i].called >= called[i - 1].finished, 'one clinician');
    }
    for (const p of s.filter((x) => x.outcome === 'left')) assert.ok(p.left >= p.arrive && p.left <= p.arrive + 20);
  }
});

test('the quiet clinic is the same stream as before (no long tail, first come first called)', () => {
  assert.equal(DEFAULTS.longTail, undefined); assert.equal(DEFAULTS.bookedFirst, undefined);
  for (const s of mornings({})) {
    const called = s.filter((p) => p.called != null).sort((a, b) => a.called - b.called);
    for (let i = 1; i < called.length; i += 1) assert.ok(called[i].arrive >= called[i - 1].arrive);
  }
});

test("the week's file gives the days' range beside the week's middle wait", () => {
  const blank = { seen: 0, missed: 0, left: 0, openAtClose: 0, medianWaitMin: 5, patients: 0, walkIns: 0 };
  const day = (w) => ({ day: 'Mon', date: '', site: 'Main', happened: { ...blank, medianWaitMin: w }, tapped: { ...blank, medianWaitMin: w }, app: blank });
  const r = { week: 0, seed: 1, busy: false, tapModel: null, happened: blank, tapped: blank, app: blank, gap: { medianWaitMin: 0 }, days: [day(1), day(17), day(null)], combine: [], stuck: [], events: [] };
  assert.match(weekWords(r), /ranged from 1 to 17 min/);
});
