// Issue ospeli/ospeli#233 (from #161, A5 Adoption): the on-screen Undo after Received lasted 10 s,
// while the command allows an undo for 5 minutes. After the row's own Undo has gone, the specimen is
// on a "Just received (last 5 minutes)" list at specimen reception, with Undo. The command's
// 5-minute rule is unchanged. At 360, 390 and 1280 px, with a pinned clock. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { UNDO_MINUTES } from '../../web/app/modules/diagnostics/logic.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
async function asReception(page) {
  await setRole(page, 'lab-reception');
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'lab-reception');
  await page.evaluate(() => { const x = document.querySelector('.dx'); if (x) x.dataset.stale = 'true'; if (location.hash !== '#/diagnostics') location.hash = '#/diagnostics'; else if (x) delete x.dataset.stale; });
  await page.waitForFunction(() => { const x = document.querySelector('.dx'); return x && !x.dataset.stale && x.dataset.role === 'lab-reception' && x.querySelector('[data-test="reception-row"]'); }, null, { timeout: 20000 });
}

test('the command still allows an undo for 5 minutes only', () => {
  assert.equal(UNDO_MINUTES, 5);
});

for (const width of [360, 390, 1280]) {
  test(`${width} px: 31 s after Received, the specimen can still be undone on screen`, async () => {
    const touch = width < 500;
    const { context, page, errors } = await openPage(env, { width, height: 844, touch, clock: CLOCK, path: '#/diagnostics' });
    await asReception(page);
    const first = page.locator('[data-test="block"] [data-test="reception-row"]').first();
    const id = await first.getAttribute('data-request');
    const press = (l) => (touch ? l.tap() : l.click());
    await press(first.locator('[data-test="receive"]'));
    await page.waitForSelector(`[data-test="done-row"][data-request="${id}"]`);

    await page.clock.fastForward(31e3);
    await page.waitForFunction((rid) => !document.querySelector(`[data-test="done-row"][data-request="${rid}"]`), id);
    const list = page.locator('[data-test="just-received"]');
    await list.waitFor();
    assert.match(await list.locator('summary').textContent(), /Just received \(last 5 minutes\)/);
    if (!(await list.evaluate((d) => d.open))) await press(list.locator('summary'));
    const row = list.locator(`[data-test="recent-row"][data-request="${id}"]`);
    assert.match(await row.textContent(), /Received at lab/);
    const undo = row.locator('[data-test="recent-undo"]');
    const box = await undo.boundingBox();
    assert.ok(box.height >= 44, `Undo is ${Math.round(box.height)} px tall`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    await undo.scrollIntoViewIfNeeded();
    await press(undo);
    await page.waitForFunction(() => /Undone: .* is back in the list/.test(document.querySelector('[data-test="saved"]')?.textContent || ''));
    await page.waitForSelector(`[data-test="reception-row"][data-request="${id}"] [data-test="receive"]`);
    assert.equal(await page.evaluate(async (rid) => (await window.ospeli.core.events({ subject: rid })).at(-1).type, id), 'diagnostics.specimen-undone');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
