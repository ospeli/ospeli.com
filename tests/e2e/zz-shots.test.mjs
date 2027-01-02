import { test } from 'node:test';
import { startApp, openPage, setRole, readyBeds } from './helpers.mjs';
test('shots', async () => {
  const env = await startApp();
  const out = async (page, name, opts) => { const b = await page.screenshot({ type: 'jpeg', quality: 62, ...opts }); const s = b.toString('base64'); console.log(`SHOT ${name} START`); for (let i = 0; i < s.length; i += 3000) console.log(`SHOT ${name} ${s.slice(i, i + 3000)}`); console.log(`SHOT ${name} END`); };
  for (const [w, h] of [[360, 640], [390, 844], [1280, 860]]) {
    const { page, context } = await openPage(env, { clock: '2026-11-09T14:00:00Z', width: w, height: h, path: '#/beds' });
    await setRole(page, 'bed-manager'); await page.reload(); await page.waitForSelector('[data-test="ahead-big"]'); await page.waitForTimeout(800);
    await out(page, `short-${w}`, { fullPage: w !== 360 });
    if (w !== 360) {
      await page.locator('details:has([data-test="ahead-log"]) > summary').click(); await page.waitForSelector('[data-test="ahead-score"]');
      await page.locator('[data-test="ahead"]').screenshot({ type: 'jpeg', quality: 62 }).then((b) => { const s = b.toString('base64'); console.log(`SHOT log-${w} START`); for (let i = 0; i < s.length; i += 3000) console.log(`SHOT log-${w} ${s.slice(i, i + 3000)}`); console.log(`SHOT log-${w} END`); });
      await page.locator('details:has([data-test="ahead-log"]) > summary').click();
      await readyBeds(page, 14); await page.waitForTimeout(800);
      await page.locator('[data-test="ahead"]').screenshot({ type: 'jpeg', quality: 62 }).then((b) => { const s = b.toString('base64'); console.log(`SHOT upto-${w} START`); for (let i = 0; i < s.length; i += 3000) console.log(`SHOT upto-${w} ${s.slice(i, i + 3000)}`); console.log(`SHOT upto-${w} END`); });
      await page.locator('.bed.st-occupied').first().click(); await page.waitForTimeout(300); await out(page, `bed-${w}`);
      await page.locator('dialog[open] .btn', { hasText: 'Close' }).click();
      await page.locator('[data-test="add-patient"]').click(); await page.waitForTimeout(300); await out(page, `add-${w}`);
    }
    await context.close();
  }
  await env.close();
});
