// ospeli/ospeli#481 item 1 (Critic, 12 Dec): the before-and-after table did not keep the rounding rule
// printed on the same page (#430: minutes and seconds under 10 minutes, whole minutes from 10).
// Waits of 5 min 30 s and 6 min 40 s read "6 to 7 min"; 9 min 59 s read "10 min"; 20 to 30 s read
// "under 1 min". Each cell now says its range by the one rule (core/durations.js stepTime).
// Synthetic numbers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sideWords } from '../../web/app/modules/result-data.js';
import { stepTime } from '../../web/app/core/durations.js';
import { spanOf } from '../../web/app/modules/result-words.js';

const span = (...secs) => spanOf(secs.map((s) => [s, false]));
const WHOLE_UNDER_10 = /(^|\s)[1-9] (to \d+ )?min(?! \d+ s)|under 1 min/;

test('a range under 10 minutes is in minutes and seconds, not whole minutes', () => {
  assert.equal(sideWords(span(330, 400)), '5 min 30 s to 6 min 40 s');
  assert.doesNotMatch(sideWords(span(330, 400)), /6 to 7 min/);
});

test('9 min 59 s is said as 9 min 59 s, not 10 min', () => {
  assert.equal(sideWords(span(599)), '9 min 59 s');
  assert.equal(sideWords(span(599, 720)), '9 min 59 s to 12 min');
});

test('a range under a minute is in seconds, not "under 1 min"', () => {
  assert.equal(sideWords(span(20, 30)), '20 s to 30 s');
  assert.doesNotMatch(sideWords(span(20, 30)), WHOLE_UNDER_10);
});

test('from 10 minutes the table stays in whole minutes', () => {
  assert.equal(sideWords(span(10 * 60 + 20, 13 * 60 + 10)), '10 to 13 min');
  assert.equal(sideWords(span(27 * 60 + 5, 27 * 60 + 25)), '27 min');
});

test('each end matches the one rule a walk\'s own line uses', () => {
  for (const [lo, hi] of [[45, 97], [61, 599], [125, 900], [3, 59]]) {
    assert.equal(sideWords(span(lo, hi)), `${stepTime(lo)} to ${stepTime(hi)}`.replace(/^(\d+) min to (\d+ min)$/, '$1 to $2'));
  }
});

test('an "at least" end and the counts keep their words', () => {
  const sp = spanOf([[200, false], [380, true]]);
  assert.equal(sideWords(sp), '3 min 20 s to at least 6 min 20 s');
  assert.equal(sideWords(span(330, 400), 3), '5 min 30 s to 6 min 40 s (on 2 of 3 walks)');
});

test('the monthly report keeps its whole minutes (it prints no rounding rule and stays one A4 page)', () => {
  assert.equal(sideWords(span(330, 400), null, { whole: true }), '6 to 7 min');
  assert.equal(sideWords(span(20, 30), null, { whole: true }), 'under 1 min');
  assert.equal(sideWords(span(30, 150), null, { whole: true }), 'up to 3 min');
});
