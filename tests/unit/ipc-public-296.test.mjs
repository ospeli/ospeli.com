// #296, lane C run 6 Critic blockers 1 and 2 (module/infection-prevention): the public overview called
// Infection prevention "Built" with no "in review" while the area page says "In review", and the module
// was on no Journey chip, so it was reached only by role.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOURNEY, KEEPS_RUNNING, SEE_AND_IMPROVE, CHIP_NAMES } from '../../web/app/modules/departments.js';

const overview = readFileSync(new URL('../../web/overview.html', import.meta.url), 'utf8');

test('#296 Critic 1: the overview card says Infection prevention is a first version in review', () => {
  const card = overview.split('\n').find((l) => l.includes('<h3>Infection prevention</h3>'));
  assert.ok(card, 'the overview has an Infection prevention card');
  assert.match(card, /<p>A first version, in review: /);
});

test('#296 Critic 1: the roadmap lists infection prevention with the modules in review, not with the built ones', () => {
  const now = overview.split('\n').find((l) => l.includes('November 2026 · now'));
  assert.ok(now);
  const [built, review] = now.split(/, with /);
  assert.doesNotMatch(built, /infection prevention/i, 'not in the built list');
  assert.match(review, /infection prevention/i, 'in the in-review list');
});

test('#296 Critic 2: Infection prevention has one chip on the Journey page, under what keeps the hospital running', () => {
  const all = [...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE];
  assert.equal(all.filter((m) => m === 'ipc').length, 1);
  assert.ok(KEEPS_RUNNING.includes('ipc'));
  assert.equal(CHIP_NAMES.ipc, 'Infection prevention');
});
