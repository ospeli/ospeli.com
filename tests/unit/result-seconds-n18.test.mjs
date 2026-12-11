// Crew night 18, result-words.js: under a minute, a time on the Result is said in seconds where the
// walks timed it in seconds, never "under 1 min".
//   (a) A long wait the walk was paused during for less than a minute: "40 s more of it not seen",
//       by the one rule for a wait (#228), not "under 1 min more of it not seen".
//   (b) A range over two or more walks: "20 s to 45 s", not "under 1 min on both walks". Times of a
//       minute or more stay in whole minutes (#189, #218), so "41 to 58 min" is unchanged.
// Synthetic figures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { longestOneWalk, notSeenPart, rangeWords, spanOf } from '../../web/app/modules/result-words.js';

test('(a) the unseen part of a long wait is said by the one rule for a wait', () => {
  const x = { id: 's5', name: 'Scan', wait: 600, waitNotSeenSec: 40 };
  assert.equal(notSeenPart(x), ' (40 s more of it not seen)');
  assert.equal(longestOneWalk([x]).text, 'at least 10 min before “Scan” (40 s more of it not seen)');
  assert.equal(notSeenPart({ ...x, waitNotSeenSec: 130 }), ' (2 min 10 s more of it not seen)');
  assert.equal(notSeenPart({ ...x, waitNotSeenSec: 900 }), ' (15 min more of it not seen)');
  assert.doesNotMatch(longestOneWalk([x]).text, /under 1 min/);
});

test('(b) a range over two or more walks timed in seconds says the seconds', () => {
  assert.equal(rangeWords({ n: 2, min: 20, max: 45 }), '20 s to 45 s');
  assert.equal(rangeWords({ n: 2, min: 30, max: 59 }), '30 s to 59 s');
  assert.equal(rangeWords({ n: 3, min: 20, max: 200 }), '20 s to 3 min 20 s');
  assert.equal(rangeWords(spanOf([[25, false], [25, false]])), '25 s (the same on both walks)');
  assert.equal(rangeWords({ n: 2, min: 40, max: 200, partly: true }), '40 s to 3 min 20 s · partly not seen');
  // A paused walk under a minute: the least it can have been, in seconds.
  assert.equal(rangeWords({ n: 2, min: 20, max: 45, maxAtLeast: true }), '20 s to 45 s · partly not seen');
  for (const r of [{ n: 2, min: 20, max: 45 }, { n: 2, min: 5, max: 59 }, { n: 4, min: 1, max: 30, partly: true }]) assert.doesNotMatch(rangeWords(r), /under 1 min/);
});

test('(b) times of 10 minutes or more stay in whole minutes (#189, #218); under 10 minutes, minutes and seconds (#430)', () => {
  assert.equal(rangeWords({ n: 3, min: 41 * 60, max: 58 * 60 }), '41 to 58 min');
  assert.equal(rangeWords({ n: 2, min: 90, max: 142 }), '1 min 30 s to 2 min 22 s');
  assert.equal(rangeWords({ n: 2, min: 54 * 60, max: 68 * 60 }), '54 min to 1 h 8 min');
  assert.equal(rangeWords({ n: 2, min: 3150, max: 3200 }), '53 min (the same on both walks)');
});
