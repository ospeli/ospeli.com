// ospeli/ospeli#165, and the red full run of batch 29 (16 Dec): the rule that keeps buttons clear of
// the phone dock took the bed board 440 px down, past its own heading. The move is the smallest that
// works and never more than MOST px; where no such move exists the page stays at its top.
// Numbers are a 390 by 800 phone: the dock bar from y 720, the raised Walk button from y 705.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearBy, MOST } from '../../web/app/modules/dock-clear.js';

const box = (top, height, left = 16, right = 374) => ({ left, right, top, bottom: top + height });
const dock = box(720, 68, 12, 378);
const parts = [dock, box(705, 76, 157, 233)];
const move = (boxes) => clearBy(boxes, dock, parts, 800);

test('nothing under the dock: the page is not moved', () => {
  assert.equal(move([box(300, 56), box(600, 56)]), 0);
});

test('a main button with its centre under the dock ends wholly above it, and no further', () => {
  // y 700 to 764: 59 px puts its foot on the raised Walk button's top edge.
  assert.equal(move([box(700, 64)]), 59);
});

test('two stacked buttons both end clear', () => {
  const by = move([box(690, 56), box(754, 56)]);
  assert.ok(by > 0 && by <= MOST);
  for (const b of [box(690, 56), box(754, 56)]) {
    const y = (b.top + b.bottom) / 2 - by;
    assert.ok(b.top - by > dock.top - 12 || y < 705, `centre ${y} is above the dock, or the button hardly shows`);
  }
});

test('a button that hardly shows above the dock is left under it', () => {
  assert.equal(move([box(712, 64)]), 0);
});

test('a long list of close rows: never more than MOST px, and 0 when no such move clears it', () => {
  const rows = (step, height) => Array.from({ length: 60 }, (_, i) => box(200 + i * step, height));
  const by = move(rows(110, 104));
  assert.ok(by <= MOST, `${by} px`);
  // Three columns out of step: whichever way the page moves, one of them is at the dock's edge.
  const column = (i) => Array.from({ length: 80 }, (_, n) => box(200 + i * 16 + n * 48, 46 + 16, 16 + i * 120, 130 + i * 120));
  const wall = [box(705, 68, 12, 378)];
  assert.equal(clearBy([...column(0), ...column(1), ...column(2)], wall[0], wall, 800), 0, 'no move clears it, so the page stays at its top');
});
