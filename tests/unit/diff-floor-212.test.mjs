// Audit 30 Nov: diffWords (before and after a change) says "shorter" when the after side is only a
// floor (the walk was paused during that wait: "at least"), so its true time may be longer than the
// before side. Synthetic seconds only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffWords, sideWords } from '../../web/app/modules/result-data.js';

test('after side "at least 5 min" against before "10 min" is not called shorter', () => {
  const before = { n: 1, min: 600, max: 600 };
  const after = { n: 1, min: 300, max: 300, maxAtLeast: true };
  assert.equal(sideWords(after), 'at least 5 min', 'setup: the after cell says at least');
  const d = diffWords(before, after);
  assert.notEqual(d.dir, 'shorter', `diff says "${d.text}" though the after wait may be longer than 10 min`);
});

test('ranges: after side whose high end is a floor is not called shorter either', () => {
  const before = { n: 2, min: 900, max: 1200 };
  const after = { n: 2, min: 120, max: 300, maxAtLeast: true };
  const d = diffWords(before, after);
  assert.notEqual(d.dir, 'shorter', `diff says "${d.text}"`);
});

test('before side a floor and after longer is not called longer', () => {
  const before = { n: 1, min: 300, max: 300, maxAtLeast: true };
  const after = { n: 1, min: 600, max: 600 };
  const d = diffWords(before, after);
  assert.notEqual(d.dir, 'longer', `diff says "${d.text}" though the before wait may have been longer`);
});

// ospeli/ospeli#212, crew: the exact words, and the cases the audit tests leave out.
const one = (s, floor = false) => ({ n: 1, min: s, max: s, ...(floor ? { maxAtLeast: true } : {}) });

test('#212: a floor on the side that would be shorter says "cannot tell", in the page\'s words', () => {
  assert.deepEqual(diffWords(one(600), one(300, true)), { dir: 'unclear', text: 'cannot tell: part of the wait was not seen (1 walk before, 1 walk after)' });
  // The mirror: before was paused, after looks longer.
  assert.deepEqual(diffWords(one(300, true), one(600)), { dir: 'unclear', text: 'cannot tell: part of the wait was not seen (1 walk before, 1 walk after)' });
});

test('#212: a floor on the side that is already longer keeps the direction, said "at least"', () => {
  assert.deepEqual(diffWords(one(600), one(900, true)), { dir: 'longer', text: 'longer by at least 5 min · partly not seen (1 walk before, 1 walk after)' });
  assert.deepEqual(diffWords(one(780, true), one(300)), { dir: 'shorter', text: 'shorter by at least 8 min · partly not seen (1 walk before, 1 walk after)' });
});

test('#212: both sides floors, or a floor that shows the same minutes, never names a direction', () => {
  for (const [b, a] of [[one(600, true), one(300, true)], [one(300, true), one(900, true)], [one(600, true), one(600, true)], [one(600), one(620, true)], [one(620, true), one(600)]]) {
    assert.equal(diffWords(b, a).dir, 'unclear', `${JSON.stringify([b, a])}: "${diffWords(b, a).text}"`);
  }
  // A floor whose gap rounds to under a minute is not "longer by at least 0 min".
  assert.equal(diffWords(one(70), one(100, true)).dir, 'unclear');
});

test('#212: ranges read the same way; "partly not seen" (another walk paused) counts as a floor too', () => {
  const sp = (min, max, x = {}) => ({ n: 2, min, max, ...x });
  assert.deepEqual(diffWords(sp(900, 1200), sp(120, 300, { maxAtLeast: true })), { dir: 'unclear', text: 'cannot tell: part of the wait was not seen' });
  assert.deepEqual(diffWords(sp(900, 1200), sp(120, 300, { partly: true })), { dir: 'unclear', text: 'cannot tell: part of the wait was not seen' });
  assert.deepEqual(diffWords(sp(120, 300, { maxAtLeast: true }), sp(900, 1200)), { dir: 'unclear', text: 'cannot tell: part of the wait was not seen' });
  assert.deepEqual(diffWords(sp(120, 300), sp(600, 900, { maxAtLeast: true })), { dir: 'longer', text: 'longer by at least 5 min · partly not seen' });
  assert.deepEqual(diffWords(sp(600, 780, { partly: true }), sp(120, 240)), { dir: 'shorter', text: 'shorter by at least 6 min · partly not seen' });
  assert.deepEqual(diffWords(sp(600, 780, { partly: true }), sp(120, 240, { maxAtLeast: true })).dir, 'unclear');
  // Overlapping ranges still say so; no direction there either.
  assert.equal(diffWords(sp(600, 780), sp(700, 900, { maxAtLeast: true })).dir, 'overlap');
  // Unchanged without any floor.
  assert.deepEqual(diffWords(sp(600, 780), sp(120, 240)), { dir: 'shorter', text: 'shorter by 6 to 11 min' });
});

test('#212: the totals rows name their own time', () => {
  assert.equal(diffWords(one(600), one(300, true), 'the hands-on time').text, 'cannot tell: part of the hands-on time was not seen (1 walk before, 1 walk after)');
});
