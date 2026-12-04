// Security and audit, 3 Dec (night 10): the second half of ospeli/ospeli#174, tried in a real
// browser. While one tab imports a file (which replaces the event log and the audit trail), a second
// tab of the same app keeps making changes. Before #174 was fixed a change from the second tab could
// land on top of the replaced trail and the trail then failed its own check. The unit tests cover the
// storage write being all-or-nothing; this covers the two tabs, which only a browser has.
// After every round, in both tabs: the trail passes its self-check, and each tab's next change is saved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('#174: an import in one tab while another tab keeps writing leaves a trail that passes its check, every round', async () => {
  const { context, page, errors } = await openPage(env, { clock: '2026-11-10T14:00:00Z' });
  const other = await context.newPage();
  await other.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await other.goto(env.appUrl);
  await other.waitForSelector('html[data-ready="true"]');
  const file = await page.evaluate(async () => JSON.stringify(await window.ospeli.core.exportData()));
  for (let round = 1; round <= 4; round += 1) {
    // The second tab: one change after another (each writes the trail), with no pause, until told to stop.
    const writing = other.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core;
      window.__stop = false;
      let done = 0; let refused = 0;
      while (!window.__stop && done + refused < 400) {
        try { await runCommand(core, 'ospeli_agents_set_access', { allowed: (done + refused) % 2 === 0 }, { type: 'human', role: 'coo' }); done += 1; } catch { refused += 1; }
      }
      return { done, refused };
    });
    await page.waitForTimeout(30 * round);
    await page.evaluate(async (text) => { await window.ospeli.core.importData(JSON.parse(text), 'coo'); }, file);
    await other.evaluate(() => { window.__stop = true; });
    const wrote = await writing;
    assert.ok(wrote.done + wrote.refused > 0, 'the second tab was writing during the import');
    for (const [name, tab] of [['importing tab', page], ['second tab', other]]) {
      const check = await tab.evaluate(async () => window.ospeli.core.verifyAudit());
      assert.equal(check.ok, true, `round ${round}, ${name}: the trail fails its own check after the import: ${JSON.stringify(check)}`);
      // And the tab still works: its next change is saved and the trail still holds.
      const next = await tab.evaluate(async () => {
        const { runCommand } = await import('./core/commands.js');
        await runCommand(window.ospeli.core, 'ospeli_agents_set_access', { allowed: false }, { type: 'human', role: 'coo' });
        return window.ospeli.core.verifyAudit();
      });
      assert.equal(next.ok, true, `round ${round}, ${name}: the trail fails after the next change: ${JSON.stringify(next)}`);
    }
  }
  assert.deepEqual(errors, []);
  await context.close();
});
