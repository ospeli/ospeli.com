// ospeli/ospeli#434 (Critic, 8 Dec; still failing 12 Dec): one tap on "Report fault" on an untouched form
// opened a real work order for the first asset and the first fault in each list. What and Fault now start
// on "Choose…" and "Report fault" stays inactive, with the reason in words, until both are picked.
// Where is still pre-filled on purpose (#29: the nurse's own ward first). Undo and an "opened by mistake"
// close are stored-state changes and stay open on the issue.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const events = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);

for (const width of [360, 390, 1280]) {
  test(`#434: an untouched Report fault form saves nothing, and says what to choose (${width}px)`, async () => {
    const touch = width < 641;
    const { context, page, errors } = await openPage(env, { width, height: touch ? 780 : 860, touch, path: '#/engineering', clock: '2026-11-10T10:00:00Z' });
    await setRole(page, 'estates-tech');
    await page.waitForSelector('[data-test="report-form"]');
    await page.waitForSelector('[data-test="wo-open"] b');
    assert.equal(await page.inputValue('[data-test="f-asset"]'), '', 'What starts on Choose…');
    assert.equal(await page.inputValue('[data-test="f-fault"]'), '', 'Fault starts on Choose…');
    const btn = page.locator('[data-cmd="ospeli_workorders_report_fault"]');
    assert.equal(await btn.isDisabled(), true, 'Report fault is inactive until both are picked');
    assert.match(await page.locator('[data-test="report-why"]').textContent(), /Choose what is broken/);
    const before = await events(page);
    const openBefore = await page.locator('[data-test="wo-open"] b').textContent();
    await btn.click({ force: true });
    await page.locator('[data-test="report-form"]').evaluate((f) => f.requestSubmit());
    await page.waitForTimeout(300);
    assert.equal(await events(page), before, 'no event was written');
    assert.equal(await page.locator('[data-test="wo-open"] b').textContent(), openBefore, 'no work order was opened');

    // Picking What asks for the fault; picking the fault makes the button live. Still three taps.
    const firstAsset = await page.locator('[data-test="f-asset"] option:not([value=""])').first().getAttribute('value');
    await page.selectOption('[data-test="f-asset"]', firstAsset);
    assert.equal(await btn.isDisabled(), true);
    assert.match(await page.locator('[data-test="report-why"]').textContent(), /Choose the fault/);
    const firstFault = await page.locator('[data-test="f-fault"] option:not([value=""])').first().getAttribute('value');
    await page.selectOption('[data-test="f-fault"]', firstFault);
    assert.equal(await btn.isDisabled(), false);
    assert.equal((await page.locator('[data-test="report-why"]').textContent()).trim(), '');
    const bh = await btn.evaluate((b) => b.getBoundingClientRect().height);
    if (touch) assert.ok(bh >= 44, `button ${bh}px`);
    await btn.click();
    await page.waitForFunction(() => /^Reported: WO-\d{5}/.test(document.querySelector('[data-test="report-status"]').textContent));
    assert.equal(await events(page), before + 1, 'one event once both are chosen');
    // Changing What again clears the fault: a fault from another asset is never carried over.
    const other = await page.locator('[data-test="f-asset"] option:not([value=""])').nth(1).getAttribute('value');
    if (other) {
      await page.selectOption('[data-test="f-asset"]', other);
      assert.equal(await page.inputValue('[data-test="f-fault"]'), '');
      assert.equal(await btn.isDisabled(), true);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
