// #501 item 4: a phone clock put back by 5 min or more is reported once; a jump forward (or a phone
// that slept) is followed in silence. Synthetic clocks only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockJumpWatch, clockJumpWords, CLOCK_JUMP_MIN } from '../../web/app/core/clock-jump.js';

function clocks() { const c = { wall: 1_000_000_000_000, steady: 0 }; return { c, watch: clockJumpWatch(() => c.wall, () => c.steady) }; }
const pass = (c, ms) => { c.wall += ms; c.steady += ms; };

test('time passing as it should is never a jump', () => {
  const { c, watch } = clocks();
  for (let i = 0; i < 100; i += 1) { pass(c, 20e3); assert.equal(watch(), 0); }
});

test('a clock put back an hour is reported once, in whole minutes', () => {
  const { c, watch } = clocks();
  pass(c, 20e3); c.wall -= 60 * 60e3;
  assert.equal(watch(), -60);
  pass(c, 20e3); assert.equal(watch(), 0, 'once per jump');
  assert.match(clockJumpWords(-60, '09:12'), /went back 60 min at about 09:12\. Tell the site lead/);
});

test('under 5 minutes back is not reported; forward, or a phone asleep, is followed in silence', () => {
  const { c, watch } = clocks();
  c.wall -= (CLOCK_JUMP_MIN * 60e3) - 1; assert.equal(watch(), 0);
  const { c: d, watch: w } = clocks();
  d.wall += 60 * 60e3; assert.equal(w(), 0, 'forward: said nothing');
  d.wall -= 10 * 60e3; assert.equal(w(), -10, 'then back from the new base');
});
