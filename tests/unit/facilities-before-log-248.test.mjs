// ospeli/ospeli#248 item 2 (Critic, 4 Dec): "Generator on-load tests done by due date" read 75%,
// 3 of 4, and the one miss was a 4-week block of which 23 of 28 days were before the first check in
// the log. The weekly generator measure did the same with the week the log began in. Both now leave
// out a period with no test that BEGAN before the first check in the log (it was only partly
// watched), and say how many they left out (period.beforeLog). A period that began before the log
// and has a test inside it still counts as done: that test was seen. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { plannedChecksDone, slotBounds } from '../../web/app/modules/facilities/logic.js';

const DAY = 86400000;

test('#248: a weekly period with no test that began before the first check in the log is left out, and counted apart', () => {
  const targets = [{ checkKind: 'generator-test', targetId: 'g1', everyDays: 7 }, { checkKind: 'generator-test', targetId: 'g2', everyDays: 7 }];
  // Week k0: the log begins mid-week with g2's test; g1 has none that week (only partly watched).
  const k0 = 3000;
  const w0 = slotBounds(k0, 7, 0);
  const first = w0.start + 2 * DAY;
  const at = (t) => new Date(t).toISOString();
  const checks = [
    { checkKind: 'generator-test', targetId: 'g2', at: at(first), result: 'pass' },
    { checkKind: 'generator-test', targetId: 'g1', at: at(slotBounds(k0 + 1, 7, 0).start + DAY), result: 'pass' },
    { checkKind: 'generator-test', targetId: 'g2', at: at(slotBounds(k0 + 1, 7, 0).start + DAY), result: 'pass' },
  ];
  const until = at(slotBounds(k0 + 2, 7, 0).start + DAY);
  const k = plannedChecksDone(checks, { since: at(first), until, targets, checkKind: 'generator-test', logStart: at(first) });
  assert.deepEqual([k.numerator, k.denominator], [3, 3], 'g2 week 0 (seen), g1 and g2 week 1');
  assert.equal(k.beforeLog, 1, 'g1 week 0 began before the log: left out, counted apart');
  assert.deepEqual(k.missed, []);
  // Without a log start the old count stands (a caller that gives none keeps today's rule).
  const old = plannedChecksDone(checks, { since: at(first), until, targets, checkKind: 'generator-test' });
  assert.deepEqual([old.numerator, old.denominator, old.beforeLog], [3, 4, 0]);
});

test('#248: the Critic\'s clock: the on-load measure has no miss from a block that began before the log, and says one was left out', async () => {
  const end = '2026-12-04T09:40:00.000Z';
  let t = Date.parse(end);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end });
  const o = await runCommand(core, 'ospeli_facilities_overview', {}, { type: 'human', role: 'facilities-manager' });
  assert.deepEqual(validate(commandByName('ospeli_facilities_overview').output, o), []);
  for (const id of ['generator-load-test-compliance', 'generator-test-compliance']) {
    const k = o.kpis.find((x) => x.id === id);
    const logStart = Date.parse(k.period.since);
    for (const m of k.missed) assert.ok(Date.parse(m.start) >= logStart, `${id}: no missed period that began before the log (${m.start} < ${k.period.since})`);
    assert.equal(typeof k.period.beforeLog, 'number', `${id}: says how many periods began before the log`);
  }
  const load = o.kpis.find((x) => x.id === 'generator-load-test-compliance');
  assert.ok(load.period.beforeLog >= 1, `the on-load block of 12 Oct to 8 Nov is left out (${load.period.beforeLog})`);
  assert.equal(load.numerator, load.denominator, `every on-load block the log covers was done (${load.numerator} of ${load.denominator})`);
});
