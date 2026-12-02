// Issue #140, part 1 (Critic, 1 Dec): "Generator tests carried out on time, last 30 days" counted
// two weeks as missed that ended before the first check in this device's log, so it read 70%, 7 of
// 10, where the log shows 7 of 8 weeks done. The on-load measure beside it already starts at the
// first check in the log; this measure now uses the same start, and says so. A site with no check
// recorded at all still counts every week in the window as missed (it is not hidden as "nothing
// due"). Example hospital, synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { KPIS } from '../../web/app/modules/facilities/commands.js';
import { plannedChecksDone, measureStart } from '../../web/app/modules/facilities/logic.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const END = '2026-12-01T09:40:00.000Z'; // 05:40 at the example site (UTC-4), the Critic's clock
const PERSON = { type: 'human', role: 'facilities-manager' };

async function hospital(end = END) {
  let t = Date.parse(end);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end });
  return core;
}
const gen = (o) => o.kpis.find((k) => k.id === 'generator-test-compliance');

test('#140: weeks that ended before the first check in the log are not counted as missed (7 of 8, not 7 of 10)', async () => {
  const core = await hospital();
  const o = await runCommand(core, 'ospeli_facilities_overview', {}, PERSON);
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, o), []);
  const k = gen(o);
  const load = o.kpis.find((x) => x.id === 'generator-load-test-compliance');
  assert.equal(load.period.startsText, 'Mon 2 Nov', 'the log begins on Mon 2 Nov (the on-load measure says so)');
  assert.deepEqual([k.numerator, k.denominator], [7, 8]);
  assert.equal(Math.round(k.value), 88);
  assert.ok(k.missed.every((m) => Date.parse(m.due) > Date.parse(load.period.since)), `no week missed before the log began: ${JSON.stringify(k.missed)}`);
  assert.equal(k.period.since, load.period.since, 'both generator measures start at the same moment');
  assert.equal(k.period.startsText, 'Mon 2 Nov', 'the period says where it starts');
  assert.equal(k.period.days, 30, 'the window asked for is still 30 days');
  // The agent read is the same command, so it gives the same figure.
  const a = gen(await runCommand(core, 'ospeli_facilities_overview', { days: 30 }, PERSON));
  assert.deepEqual([a.numerator, a.denominator], [7, 8]);
});

test('#140: once the log is older than the window, the window alone decides (no startsText)', async () => {
  const core = await hospital();
  const k = gen(await runCommand(core, 'ospeli_facilities_overview', { days: 7 }, PERSON));
  assert.equal(k.period.startsText, undefined);
  assert.equal(Date.parse(k.period.until) - Date.parse(k.period.since), 7 * 86400000);
});

test('#140: a site with generators and no check recorded at all still shows every week in the window as missed', () => {
  // The example hospital's two generators, weekly, and no check recorded at all.
  const targets = [{ checkKind: 'generator-test', targetId: 'g1', everyDays: 7 }, { checkKind: 'generator-test', targetId: 'g2', everyDays: 7 }];
  const until = Date.parse(END); const since = until - 30 * 86400000;
  assert.equal(measureStart([], since), since, 'no check in the log: the window alone decides');
  const k = plannedChecksDone([], { since: new Date(measureStart([], since)).toISOString(), until: END, targets, checkKind: 'generator-test' });
  assert.equal(k.numerator, 0);
  assert.ok(k.denominator >= 8, `every week in the 30 days is due for each generator: ${k.denominator}`);
  assert.equal(k.value, 0);
  // With a check in the log, the measure starts at the first one, never before the window.
  const first = { checkKind: 'fuel-level', targetId: 'g1', at: new Date(until - 3 * 86400000).toISOString() };
  assert.equal(measureStart([first], since), until - 3 * 86400000);
  assert.equal(measureStart([{ ...first, at: new Date(since - 86400000).toISOString() }], since), since);
});

test('#140: the definition says where the measure starts, and the B2 area page carries the same words', () => {
  const k = KPIS.find((x) => x.id === 'generator-test-compliance');
  assert.match(k.leavesOut, /before the first check in this device's log/);
  const areas = JSON.parse(read('web/areas/areas.json'));
  const page = areas.find((a) => a.id === 'B2').kpis.find((x) => x.name === k.name);
  assert.match(page.exclusions, /before the first check in this device's log/);
  assert.match(read('web/areas/facilities-utilities/index.html'), /before the first check in this device&#x27;s log|before the first check in this device's log/);
});
