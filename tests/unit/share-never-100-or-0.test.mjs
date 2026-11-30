// Audit 30 Nov (fixed the same night): the one-walk waiting share is worked out from the whole minutes shown (process.js
// waitShare -> result-words.js shareOfShown). Rounding both sides can read 100% for a walk with
// hands-on time, and 0% for a walk with a wait. Synthetic seconds only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareOfShown, minWords } from '../../web/app/modules/result-words.js';

test('a walk with 20 s hands-on is not "100% waiting"', () => {
  const wait = 3030; const work = 20; // 50 min 30 s waiting, 20 s hands-on
  assert.equal(minWords(work), 'under 1 min', 'setup: hands-on is shown beside the share');
  assert.ok(shareOfShown(wait, wait + work) < 100, `share reads ${shareOfShown(wait, wait + work)}% with ${work} s hands-on`);
});

test('a walk with a 25 s wait is not "0% waiting"', () => {
  const wait = 25; const work = 1175;
  assert.ok(shareOfShown(wait, wait + work) > 0, `share reads ${shareOfShown(wait, wait + work)}% with a ${wait} s wait`);
});

test('a true 100%, a true 0% and an ordinary share are unchanged', () => {
  assert.equal(shareOfShown(600, 600), 100);
  assert.equal(shareOfShown(0, 600), 0);
  assert.equal(shareOfShown(660, 840), 79, '11 of 14 min, as shown');
  assert.equal(shareOfShown(10, 20), null, 'a whole under a minute has no share');
});
