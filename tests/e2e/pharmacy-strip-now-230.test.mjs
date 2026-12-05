// Issue ospeli/ospeli#230 (the audit's "7 on Now, 6 in the module"): on the example data a request is
// on hold, and the dispensing queue's count strip (To start, In progress, Ready) left it out, so the
// strip said 6 while Now's pharmacy tiles said 7. The strip now has an On hold count, as the
// Turnaround screen has, and adds up to the same total as Now. Checked at 360, 390 and 1280 px wide:
// every count is on screen, at least 15 px, and the page does not scroll sideways.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';

for (const width of [360, 390, 1280]) {
  test(`#230 at ${width} px: the dispensing queue's count strip adds up to Now's pharmacy tiles, the held request included`, { timeout: 120000 }, async () => {
    const { page, context, errors } = await openPage(env, { width, height: 900, clock: CLOCK, department: 'pharmacy' });
    await page.waitForSelector('#main .flow-tile .flow-n');
    await waitUntil(page, () => document.querySelectorAll('#main .flow-tile .flow-n').length === 4);
    const now = await page.evaluate(() => [...document.querySelectorAll('#main .flow-tile .flow-n')].reduce((n, el) => n + Number(el.textContent), 0));
    const held = await page.evaluate(async () => {
      const { deriveRequests, isOpen } = await import('./modules/pharmacy/logic.js');
      return [...deriveRequests(await window.ospeli.core.events()).values()].filter((r) => isOpen(r) && r.held).length;
    });
    assert.ok(held >= 1, `the example has a request on hold (${held})`);

    await page.goto(`${env.appUrl}#/pharmacy`);
    await page.waitForSelector('[data-test="counts"] .stat b');
    const stats = await page.evaluate(() => [...document.querySelectorAll('[data-test="counts"] .stat')].map((s) => {
      const r = s.getBoundingClientRect();
      return { id: s.dataset.count, n: Number(s.querySelector('b').textContent), label: s.querySelector('span').textContent,
        px: parseFloat(getComputedStyle(s.querySelector('span')).fontSize), left: r.left, right: r.right };
    }));
    assert.deepEqual(stats.map((s) => s.id), ['to-start', 'in-progress', 'ready', 'on-hold']);
    assert.equal(stats.find((s) => s.id === 'on-hold').n, held, 'the strip counts the held requests');
    assert.equal(stats.reduce((n, s) => n + s.n, 0), now, `the strip adds up to Now's tiles (${now})`);
    for (const s of stats) {
      assert.ok(s.px >= 15, `${s.label}: text at least 15 px (${s.px})`);
      assert.ok(s.left >= 0 && s.right <= width, `${s.label}: on screen (${s.left} to ${s.right})`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
