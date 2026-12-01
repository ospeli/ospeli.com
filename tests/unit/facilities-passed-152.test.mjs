// Issue #152, facilities point 2. "Generator tests carried out on time" counts a failed test as done,
// so the headline must not read as "the generators work": the tests that passed are their own figure
// beside it (passed + failed = done). The definition says so, and the B2 area page carries the same
// words. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { KPIS } from '../../web/app/modules/facilities/commands.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const IDS = ['generator-test-compliance', 'generator-load-test-compliance'];

test('#152 facilities 2: the generator measures give "passed" as its own figure beside the share done', async () => {
  const END = '2026-11-06T18:00:00.000Z';
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const o = await runCommand(core, 'ospeli_facilities_overview', {}, { type: 'human', role: 'facilities-manager' });
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, o), []);
  for (const id of IDS) {
    const k = o.kpis.find((x) => x.id === id);
    assert.equal(typeof k.passed, 'number', `${id}: passed is a figure`);
    assert.equal(k.passed + k.failed, k.numerator, `${id}: passed and failed add up to the tests done`);
  }
  assert.ok(o.kpis.find((x) => x.id === IDS[0]).failed > 0, 'the example hospital has a failed test, so passed differs from done');
});

test('#152 facilities 2: the definition names the passed figure, and the B2 area page carries the same words', () => {
  const k = KPIS.find((x) => x.id === 'generator-test-compliance');
  assert.equal(k.name, 'Generator tests carried out on time');
  assert.match(k.definition, /tests that passed are shown beside it as their own figure/);
  const areas = JSON.parse(read('web/areas/areas.json'));
  const page = areas.find((a) => a.id === 'B2').kpis.find((x) => x.name === k.name);
  assert.equal(page.definition, k.definition);
  assert.match(read('web/areas/facilities-utilities/index.html'), /tests that passed are shown beside it as their own figure/);
});
