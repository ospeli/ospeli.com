import { test } from 'node:test';
import { startApp, openPage, setRole, readyBeds } from './helpers.mjs';
test('shots', async () => {
  const env = await startApp();
  const say = (name, b) => { const s = b.toString('base64'); console.log(`SHOT ${name} START`); for (let i = 0; i < s.length; i += 3000) console.log(`SHOT ${name} ${s.slice(i, i + 3000)}`); console.log(`SHOT ${name} END`); };
  for (const [w, h] of [[360, 780], [390, 844], [1280, 900]]) {
    const { page, context } = await openPage(env, { clock: '2026-11-09T14:00:00Z', width: w, height: h, path: '#/beds' });
    await setRole(page, 'bed-manager'); await page.reload(); await page.waitForSelector('[data-test="ahead-big"]'); await page.waitForTimeout(800);
    say(`page-${w}`, await page.screenshot({ type: 'jpeg', quality: 80 }));
    await page.addStyleTag({ content: '.dock, .topbar, #ribbon { visibility: hidden !important; }' });
    const card = async (name) => say(`${name}-${w}`, await page.locator('[data-test="ahead"]').screenshot({ type: 'jpeg', quality: 80 }));
    await card('short');
    await page.locator('[data-test="ahead-more-done"]').click(); await page.waitForTimeout(200); await card('form');
    await page.locator('.ahead-tick').nth(1).click(); await page.locator('[data-test="ahead-save"]').click(); await page.waitForSelector('[data-test="ahead-done"]');
    await readyBeds(page, 14); await page.waitForTimeout(600);
    await page.locator('[data-test="cover-checked"]').click(); await page.waitForTimeout(600);
    await page.locator('details:has([data-test="ahead-how-body"]) > summary').click(); await card('spare');
    await context.close();
  }
  await env.close();
});
