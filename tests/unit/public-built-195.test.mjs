// Issue #195 point 6 (Critic, 27 and 28 Nov): the texts machines read first said "Built" for eleven
// modules while eight of them are first versions not yet checked (docs/MODULE-STATUS.md in the
// planning repo). They now say "in the app", and that eight are first versions, as overview.html does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');

for (const file of ['llms.txt', 'agents.md']) {
  test(`#195: ${file} does not call all eleven modules built`, () => {
    const text = read(file);
    assert.doesNotMatch(text, /Built today|Built modules/);
    assert.match(text, /In the app today/);
  });
}
// #315 (4 Dec): fourteen modules in the app, seven of them in review (no verdict yet); the built ones come first.
// Fifteen and eight with public health operations (ospeli/ospeli#270, 5 Dec).
// Sixteen and nine with performance reporting (ospeli/ospeli#262, 5 Dec).
// 25 Dec 2026: the public word for these is "early version" (30 reviews), the same on every page.
test('#195, #315: llms.txt\'s app link says seven of the modules are early versions', () => {
  assert.match(read('llms.txt'), /Modules in the app \(seven of them early versions\): \[process maps/);
  assert.match(read('llms.txt'), /; early versions, still being checked: \[cleaning and transport\]/);
});
