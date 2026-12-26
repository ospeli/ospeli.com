// ospeli/ospeli#452 (lane B drill B46, 9 Dec), the done_when's second option: walks and maps are kept
// out of the JSON export (they live in the settings store; the walks file and each map's Download CSV
// carry them), so every place that tells a person to export first says so. Checked here at 390x844
// on a polyclinic phone with walks: the Data page's Export card, the "Reset device data" question
// (nothing deleted: dismissed), and the own set-up's "This removes…" confirm (nothing replaced: kept).
// The exact-words check on the example set-up confirm is in welcome-setup.test.mjs. Made-up data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const WORDS = 'Walks are not in this export; use the walks file or Download CSV.';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const walks = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).length);

test('#452: the export card, the reset question and the own set-up confirm all say walks are not in the export', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T09:00:00.000Z', example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const me = { type: 'human', role: 'clinic-receptionist' };
      await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true, title: 'Morning clinic visit', department: 'outpatients' }, me);
      await runCommand(window.ospeli.core, 'ospeli_walks_step_start', {}, me);
    });
    const held = await walks(page); // the example's walks and this one
    assert.ok(held >= 1);

    // 1. The Data page's Export card.
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('#main [data-test="export-what"]');
    const card = (await page.textContent('#main [data-test="export-what"]')).replace(/\s+/g, ' ');
    assert.ok(card.includes('Walks are not in it. Save both: the weekly file for walks, the export for the rest.'), `export card: ${card}`);
    assert.doesNotMatch(await page.textContent('#main'), /only backup|only copy off/, 'the page never says one file is the only backup');
    assert.doesNotMatch(card, /Download everything/, 'the export is not everything');

    // 2. The reset question (dismissed: nothing is deleted).
    const asked = [];
    page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
    await read(page);
    await page.getByRole('button', { name: 'Reset device data' }).click();
    await page.waitForTimeout(300);
    assert.equal(asked.length, 1, 'the reset asks first');
    assert.match(asked[0], /Export first if you want to keep your data\./);
    assert.ok(asked[0].includes(WORDS), `reset question: ${asked[0]}`);
    assert.equal(await walks(page), held, 'dismissed: the walks are still here');

    // 3. The own set-up's confirm (kept: nothing is replaced).
    await page.evaluate(() => { location.hash = '#/welcome/own'; });
    await page.waitForSelector('#main [data-test="own-next"]');
    for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
    await page.waitForSelector('#main [data-test="own-confirm"]:not([hidden])');
    const own = (await page.textContent('#main [data-test="own-confirm"]')).replace(/\s+/g, ' ');
    assert.match(own, /This removes \d+ walks?.* from this phone\. To keep them, export first under Me, Data and audit\./);
    assert.ok(own.includes(WORDS), `own set-up confirm: ${own}`);
    await read(page); await page.locator('#main [data-test="own-keep"]').tap();
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
    assert.equal(await walks(page), held, 'kept: the walks are still here');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
