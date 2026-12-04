// ospeli/ospeli#243 (item 6 of #207): the pharmacy manager's by-ward lines say how many of each
// ward's requests in the period were marked urgent (the ward's call), the share only from 10
// requests. Checked against the overview read at 390 and 1280 px. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { urgentText } from '../../web/app/modules/pharmacy/logic.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const flat = (s) => s.replace(/\s+/g, ' ').trim();

for (const [width, height, touch] of [[390, 844, true], [1280, 800, false]]) {
  test(`${width} px: each ward on the manager's Turnaround says how many requests were marked urgent`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, path: '#/pharmacy' });
    await setRole(page, 'pharmacy-manager');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'pharmacy-manager');
    await page.evaluate(() => { location.hash = '#/pharmacy/summary'; });
    await page.waitForSelector('.mod-pharmacy[data-screen="summary"] [data-test="by-ward"] li');
    const ov = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, 'ospeli_pharmacy_overview', {}, { type: 'human', role: 'pharmacy-manager' });
    });
    assert.ok(ov.byWard.some((w) => w.urgent && w.urgent.urgent > 0), 'the example history has urgent requests');
    for (const w of ov.byWard) {
      const line = page.locator(`[data-test="by-ward"] [data-ward="${w.wardId}"] [data-test="urgent-share"]`);
      assert.equal(flat(await line.textContent()), `Marked urgent (ward's call): ${urgentText(w.urgent)}, last ${ov.kpis[0].period.days} days`);
      if (w.urgent.n < 10) assert.doesNotMatch(await line.textContent(), /%/, 'under 10 requests: count only');
      const fs = await line.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(fs >= 15, `text ${fs}px`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
