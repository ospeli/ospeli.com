// #499: the walk timer read 1:39 for a 100 s wait after a paused reload, because the phone's clock was
// compared with the core's "now" only after a slow storage check, and that delay became a clock offset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockOffsetMs } from '../../web/app/core/walk.js';

const at = Date.parse('2026-11-19T09:06:40.000Z');
const iso = new Date(at).toISOString();

test('same clock, slow answer: no offset, however long the answer took', () => {
  assert.equal(clockOffsetMs(at - 5, at + 900, iso), 0);
  assert.equal(clockOffsetMs(at, at + 3000, new Date(at + 1500).toISOString()), 0);
  assert.equal(clockOffsetMs(at, at, iso), 0);
});

test('a site server out by whole seconds keeps its difference, to the second', () => {
  assert.equal(clockOffsetMs(at + 7000, at + 7100, iso), 7000);
  assert.equal(clockOffsetMs(at - 12_400, at - 12_300, iso), -12_000);
});

test('a missing or broken time gives no offset', () => {
  assert.equal(clockOffsetMs(at, at + 10, undefined), 0);
  assert.equal(clockOffsetMs(at, at + 10, 'not a time'), 0);
});
