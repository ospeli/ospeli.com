// Issue ospeli/ospeli#248 item 3: one tap on "Issue all … as picked" issued every line at once and
// there was no way on the screen to take a wrong issue back. The result line now has an Undo for a
// few minutes (ospeli_stock_issue_undo, people only): the request is back in the list and the
// stock is back in the store; the issue and the undo both stay in the log. Gone after the time.
// At 360, 390 and 1280 px, with a pinned clock. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const cmd = (page, name, input) => page.evaluate(async ([n, i]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'storekeeper' });
}, [name, input]);

async function asStorekeeper(page) {
  await setRole(page, 'storekeeper');
  await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'storekeeper');
  await page.evaluate(() => { location.hash = '#/stores/requests'; });
  await page.waitForFunction(() => document.querySelector('.sto')?.dataset.screen === 'requests' && document.querySelector('.sto')?.dataset.role === 'storekeeper' && document.querySelector('[data-test="first-request"]'), null, { timeout: 20000 });
}
const supplierHolds = async (page, id) => {
  const r = (await cmd(page, 'ospeli_stock_requests', { state: 'all', limit: 200 })).requests.find((q) => q.id === id);
  return { state: r.state, issued: r.lines.map((l) => l.issued), store: r.lines.map((l) => l.usableAtSupplier) };
};

for (const width of [360, 390, 1280]) {
  test(`${width} px: an issue tapped by mistake can be undone from the result line, for a few minutes only`, async () => {
    const touch = width < 500;
    const { context, page, errors } = await openPage(env, { width, height: 844, touch, clock: CLOCK, path: '#/stores/requests' });
    await asStorekeeper(page);
    const press = (l) => (touch ? l.tap() : l.click());
    const first = page.locator('[data-test="first-request"]');
    const id = await first.getAttribute('data-request');
    const before = await supplierHolds(page, id);
    await press(first.locator('[data-test="issue"]'));
    const result = page.locator('[data-test="issue-result"]');
    await result.waitFor();
    assert.match(await result.textContent(), new RegExp(`Request ${Number(id.slice(4))} to `));
    const undo = result.locator('[data-test="issue-undo"]');
    await undo.waitFor();
    assert.equal(await undo.getAttribute('data-cmd'), 'ospeli_stock_issue_undo');
    // Not tappable for the first moment, so a second tap to "check it worked" never undoes it.
    assert.equal(await undo.isDisabled(), true, 'locked for a moment after the issue');
    await page.clock.fastForward(3e3);
    await page.waitForFunction(() => { const b = document.querySelector('[data-test="issue-undo"]'); return b && !b.disabled; });
    const box = await undo.boundingBox();
    assert.ok(box.height >= 44, `Undo is ${Math.round(box.height)} px tall`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    await press(undo);
    await page.waitForFunction((n) => new RegExp(`Undone: Request ${n} is back in the list`).test(document.querySelector('[data-test="issue-result"]')?.textContent || ''), Number(id.slice(4)));
    await page.waitForSelector(`[data-request="${id}"] [data-test="issue"]`);
    assert.equal(await page.evaluate(async (r) => (await window.ospeli.core.events({ subject: r })).at(-1).type, id), 'stock.issue-undone');
    assert.deepEqual(await supplierHolds(page, id), before, 'the request and the store are as they were before the issue');

    // Issued again and left: after the few minutes the Undo is gone and the issue stands.
    await page.clock.fastForward(3e3);
    await press(page.locator(`[data-request="${id}"] [data-test="issue"]`));
    await page.waitForFunction(() => document.querySelector('[data-test="issue-undo"]'));
    await page.clock.fastForward(5 * 60e3 + 2e3);
    await page.waitForFunction(() => document.querySelector('[data-test="issue-result"]') && !document.querySelector('[data-test="issue-undo"]'));
    assert.equal(await page.evaluate(async (r) => (await window.ospeli.core.events({ subject: r })).at(-1).type, id), 'stock.issued');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
