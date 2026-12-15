// ospeli/ospeli#158 point 1, tried in a real browser: a repeat walk is finished in one tab while a
// second tab of the same app keeps changing a step's role on the same map. Before the fix the
// finish read the maps, added its walk and wrote every map back, so a role change saved by the
// other tab in between was lost (or the walk was), though both tabs were told "done".
// The unit test (tests/unit/walks-repeat-158.test.mjs) covers the memory adapter; this covers
// IndexedDB and two tabs, which only a browser has. Synthetic taps only.
// After every round: the map holds every walk, and its revision counts every change both tabs saved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const run = (tab, name, input = {}) => tab.evaluate(async ([n, i]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'ops-manager' });
}, [name, input]);

test('#158: a repeat walk finished in one tab while another tab changes the same map keeps both, every round', async () => {
  const { context, page, errors } = await openPage(env, { clock: '2026-11-16T09:00:00Z', timezoneId: 'UTC' });
  const step = async () => {
    await page.clock.fastForward(60000); await run(page, 'ospeli_walks_step_start');
    await page.clock.fastForward(60000); await run(page, 'ospeli_walks_step_done');
  };
  await run(page, 'ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true });
  for (const [name, role] of [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']]) {
    await step(); await run(page, 'ospeli_walks_step_name', { name, role });
  }
  const { mapId } = await run(page, 'ospeli_walks_finish');
  const other = await context.newPage();
  await other.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await other.goto(env.appUrl);
  await other.waitForSelector('html[data-ready="true"]');
  const stepId = (await run(page, 'ospeli_maps_get', { mapId })).today.steps[1].id;
  for (let round = 1; round <= 5; round += 1) {
    await page.clock.fastForward(24 * 3600 * 1000);
    await run(page, 'ospeli_walks_start', { mapId, guidanceSeen: true });
    for (let i = 0; i < 3; i++) await step();
    const rev0 = (await run(page, 'ospeli_maps_get', { mapId })).revision;
    // The second tab: one role change after another, with no pause, until told to stop.
    const writing = other.evaluate(async ([id, sid]) => {
      const { runCommand } = await import('./core/commands.js');
      window.__stop = false;
      let done = 0; let refused = 0;
      while (!window.__stop && done + refused < 400) {
        try { await runCommand(window.ospeli.core, 'ospeli_maps_step_update', { mapId: id, version: 'today', stepId: sid, role: `Role ${done + refused}` }, { type: 'human', role: 'ops-manager' }); done += 1; } catch { refused += 1; }
      }
      return { done, refused };
    }, [mapId, stepId]);
    await page.waitForTimeout(20 * round);
    const fin = await run(page, 'ospeli_walks_finish');
    await other.evaluate(() => { window.__stop = true; });
    const wrote = await writing;
    assert.equal(fin.status, 'done');
    assert.ok(wrote.done > 0, 'the second tab was writing during the finish');
    for (const [name, tab] of [['finishing tab', page], ['second tab', other]]) {
      const m = await run(tab, 'ospeli_maps_get', { mapId });
      assert.equal(m.range.count, round + 1, `round ${round}, ${name}: the map holds ${m.range.count} walks, not ${round + 1}: the finish was overwritten`);
      assert.equal(m.revision, rev0 + wrote.done + 1, `round ${round}, ${name}: ${wrote.done} role changes and one finish were saved as "done", but the revision went from ${rev0} to ${m.revision}: a write was lost`);
      assert.equal(m.today.steps[1].role, `Role ${wrote.done + wrote.refused - 1}`, `round ${round}, ${name}: the role is not the second tab's last change`);
    }
  }
  assert.deepEqual(errors, []);
  await context.close();
});
