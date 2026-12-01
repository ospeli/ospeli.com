// ospeli/ospeli#192 point 4: a step done 21 times on a walk read "21th". Each time is named in
// plain English ordinals: 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 22nd, 23rd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellWords } from '../../web/app/modules/result-data.js';

test('a step done many times on a walk names each time with the right ordinal', () => {
  const once = { waitSec: 60, workSec: 60, waitNotSeenSec: 0, workNotSeenSec: 0 };
  const words = cellWords({ status: 'timed', times: 24, each: Array.from({ length: 24 }, () => ({ ...once })) });
  const said = words.split('; ').map((p) => p.split(':')[0]);
  assert.deepEqual([said[0], said[1], said[2], said[3], said[10], said[11], said[12], said[20], said[21], said[22], said[23]],
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '24th']);
});
