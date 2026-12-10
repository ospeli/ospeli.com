// ospeli/ospeli#406 on the Data page: a site's own backup opened on a phone that holds the example is
// not imported until the person chooses "Replace the example with this backup" (founder decision,
// 7 Dec 2026, item 2). "Keep the example" changes nothing. The buttons are 44 px tall and the words
// 15 px or more, at 360, 390 and 1280 px. The backup is made in Node from a made-up own set-up
// (made-up site names, patient codes only). Synthetic data only.
process.env.TZ = 'UTC';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { OWN_ON_EXAMPLE } from '../../web/app/core/own-backup.js';

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let env; let file; let ownFile;
before(async () => {
  env = await startApp();
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-11-10T07:00:00.000Z') });
  await writeOwnSetup(core, ownDefaults(), { run: (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' }) });
  await core.recordExport('outpatient-manager');
  ownFile = await core.exportData();
  file = path.join(os.tmpdir(), `${Date.now()}-own-backup-406.json`);
  await writeFile(file, JSON.stringify(ownFile));
});
after(async () => { await env.close(); });

const said = (page) => page.textContent('[data-test="import-status"]');

for (const width of [360, 390, 1280]) {
  test(`#406 at ${width} px: an own backup on the example phone waits for the person's choice; Keep changes nothing, Replace imports it`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width, example: 'polyclinic' });
    await page.waitForSelector('[data-test="audit-status"]');
    const count = () => page.evaluate(async () => (await window.ospeli.core.events()).length);
    const before = await count();
    await page.setInputFiles('#import-file', file);
    await page.waitForSelector('[data-test="import-replace-box"]:not([hidden])');
    assert.equal(await said(page), OWN_ON_EXAMPLE);
    assert.equal(await count(), before, 'nothing imported before the choice');
    for (const sel of ['import-replace-example', 'import-keep-example']) {
      const box = await page.locator(`[data-test="${sel}"]`).boundingBox();
      assert.ok(box.height >= 44, `${sel}: ${box.height} px tall`);
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${sel} inside the screen`);
    }
    const sizes = await page.$$eval('[data-test="import-replace-box"] p, [data-test="import-status"]', (els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
    assert.ok(sizes.every((s) => s >= 15), `text sizes ${sizes}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
    if (SHOTS) await page.locator('[data-test="import-replace-box"]').locator('xpath=..').screenshot({ path: `${SHOTS}/own-restore-choice-${width}.png` });
    // Keep the example: nothing changes.
    await page.click('[data-test="import-keep-example"]');
    assert.equal(await said(page), 'The example was kept. Nothing was changed.');
    assert.equal(await count(), before);
    // Again, and Replace: imported, the site's own set-up is back, no longer marked synthetic.
    await page.setInputFiles('#import-file', file);
    await page.waitForSelector('[data-test="import-replace-box"]:not([hidden])');
    await page.click('[data-test="import-replace-example"]');
    await page.waitForFunction(() => /^Imported /.test(document.querySelector('[data-test="import-status"]').textContent));
    assert.equal(await said(page), `Imported ${ownFile.entities.length} records and ${ownFile.events.length} events. Your site's own set-up is back.`);
    assert.equal(await page.evaluate(async () => (await window.ospeli.core.getMeta('synthetic')) === true), false);
    assert.deepEqual(await page.evaluate(async () => (await window.ospeli.core.getMeta('own-site')).sites), ['Main site', 'Second site']);
    assert.equal(await page.isHidden('[data-test="import-replace-box"]'), true);
    if (SHOTS) await page.locator('[data-test="import-status"]').locator('xpath=..').screenshot({ path: `${SHOTS}/own-restore-imported-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
