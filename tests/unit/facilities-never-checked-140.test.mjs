// Issue #140, part 1 (the schedule rows): a scheduled check that was never recorded was never shown
// as missed, because a row counted missed periods only after a last check. The rows now start where
// the measures beside them start: at the first check in this device's log (a period with no check that
// began before it is left out, #248), and with no check in the log at all, at the start of the
// measure's window (the whole window counts, as "Generator tests carried out on time" already says).
// So the row, Needs attention and the measure agree, and a site that started this week has nothing
// missed from before. Synthetic site, no real data; the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';
import { checkStatus } from '../../web/app/modules/facilities/logic.js';

const END = '2026-11-19T14:00:00.000Z'; // a Thursday
const DAY = 864e5;
const PERSON = { type: 'human', role: 'facilities-manager' };

async function site() {
  const clock = { t: Date.parse(END) };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  return { core, clock };
}
const overview = (core, input = {}) => runCommand(core, 'ospeli_facilities_overview', input, PERSON);
const genKpi = (o) => o.kpis.find((k) => k.id === 'generator-test-compliance');

test('#140 (audit): a generator with no test for 60 days is in Needs attention, as the measure beside it says', async () => {
  const { core, clock } = await site();
  clock.t += 60 * DAY;
  const ov = await overview(core);
  const gen = genKpi(ov);
  assert.ok(gen.missed.length > 0 && gen.value === 0, 'the measure counts every generator test week of the last 30 days as missed');
  const rows = ov.checks.filter((c) => c.checkKind === 'generator-test');
  assert.deepEqual(rows.map((c) => c.status), rows.map(() => 'overdue'), 'the measure says every week was missed, so each generator test row is overdue');
  assert.ok(ov.attention.overdue.some((c) => c.checkKind === 'generator-test'), 'and Needs attention lists it');
  for (const r of rows) {
    assert.match(r.overdueText, /^Missed: no check since the start; due by the end of /);
    // The row's missed weeks are the measure's missed weeks for that generator.
    assert.equal(r.missedPeriods, gen.missed.filter((m) => m.targetId === r.targetId).length, `${r.targetId}: row and measure count the same missed weeks`);
  }
  // The on-load measure with no check at all counts nothing as due, so its rows are not overdue either.
  assert.ok(ov.checks.filter((c) => c.checkKind === 'generator-load-test').every((c) => c.status !== 'overdue'));
});

test('#140: a site that started recording checks this week has nothing missed from before', async () => {
  const { core, clock } = await site();
  clock.t = Date.parse('2026-11-24T14:00:00.000Z'); // Tuesday of the next week: the first check
  const first = clock.t;
  await runCommand(core, 'ospeli_facilities_check_record', { checkKind: 'generator-test', assetId: 'asset-generator-1', result: 'pass', runMinutes: 30, load: 'on-load' }, PERSON);
  clock.t = Date.parse('2026-11-27T14:00:00.000Z'); // Friday, same week
  const ov = await overview(core);
  const weekly = ov.checks.filter((c) => c.everyDays >= 7);
  assert.ok(weekly.every((c) => c.status !== 'overdue'), `no weekly check is missed in the week the site started: ${JSON.stringify(weekly.filter((c) => c.status === 'overdue').map((c) => [c.checkKind, c.targetId]))}`);
  for (const r of ov.checks.filter((c) => c.status === 'overdue')) {
    // Only whole periods that began after the first check can be missed (the daily gas check here).
    assert.equal(r.everyDays, 1);
    assert.ok(Date.parse(r.overdueSince) - DAY >= first, `${r.checkKind}: nothing missed from before the first check`);
  }
  assert.deepEqual(genKpi(ov).missed, [], 'and the measure has nothing missed either');

  // Two weeks on, generator 2 (never tested) misses the whole week after the start: the row says so,
  // and the measure lists the same week.
  clock.t = Date.parse('2026-12-08T14:00:00.000Z');
  const later = await overview(core);
  const g2 = later.checks.find((c) => c.checkKind === 'generator-test' && c.targetId === 'asset-generator-2');
  assert.equal(g2.status, 'overdue');
  assert.equal(g2.missedPeriods, 1);
  assert.match(g2.overdueText, /^Missed: no check since the start; due by the end of Sun 6 Dec$/);
  assert.ok(later.attention.overdue.some((c) => c.targetId === 'asset-generator-2' && c.checkKind === 'generator-test'));
  const miss = genKpi(later).missed.filter((m) => m.targetId === 'asset-generator-2');
  assert.deepEqual(miss.map((m) => m.due), [g2.overdueSince], 'the measure misses the same week the row does');
});

test('#140: checkStatus counts a never-checked target from the log start, or the window when the log is empty', () => {
  const tg = [{ checkKind: 'generator-test', targetId: 'g1', everyDays: 7 }];
  const now = '2026-12-08T12:00:00Z'; // Tuesday
  // Without a start (old callers), unchanged: never checked is "due".
  assert.equal(checkStatus([], tg, { now })[0].status, 'due');
  // Log began Wed 25 Nov: the week Mon 23 Nov began before it and is left out; Mon 30 Nov is missed.
  const a = checkStatus([], tg, { now, logStart: '2026-11-25T09:00:00Z', since: () => Date.parse('2026-11-08T12:00:00Z') })[0];
  assert.deepEqual([a.status, a.missedPeriods, a.overdueSince], ['overdue', 1, '2026-12-07T00:00:00.000Z']);
  // A log that began on a Monday at midnight: that week counts.
  const b = checkStatus([], tg, { now, logStart: '2026-11-23T00:00:00Z' })[0];
  assert.deepEqual([b.missedPeriods, b.overdueSince], [2, '2026-11-30T00:00:00.000Z']);
  // Empty log: every week settled inside the window counts, as in the measure.
  const c = checkStatus([], tg, { now, since: () => Date.parse('2026-11-08T12:00:00Z') })[0];
  assert.deepEqual([c.status, c.missedPeriods, c.overdueSince], ['overdue', 5, '2026-11-09T00:00:00.000Z']);
  // A target with a check keeps the rule it had: missed since its last check.
  const d = checkStatus([{ checkKind: 'generator-test', targetId: 'g1', at: '2026-11-17T10:00:00Z' }], tg, { now, logStart: '2026-11-17T10:00:00Z' })[0];
  assert.deepEqual([d.status, d.missedPeriods], ['overdue', 2]);
});
