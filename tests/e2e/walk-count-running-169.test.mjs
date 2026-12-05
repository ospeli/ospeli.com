// Walk mode after the Builder's night 1 (ospeli/ospeli#169), points 4 and 9:
//   4. While a step runs, the count beside the whole-walk clock counts it: "2 steps (1 running)",
//      never "1 step saved" beside "Step 1 saved as ..." while step 2 is on the clock.
//   9. In More options, "never a name" is a hint under the role box, not part of its label.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
const meta = (page) => page.evaluate(() => document.querySelector('.walk-meta').textContent);

for (const width of [360, 390, 1280]) {
  test(`${width} px: the count says a running step is running, and the role box's label holds no rule`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, path: '#/process', touch: width < 1000 });
    await page.waitForSelector('[data-test="walk-card"]');
    await page.locator('[data-test="walk-start"]').first().click();
    await page.waitForSelector('[data-test="walk-before"]');
    await page.click('[data-test="walk-before-ok"]');
    await state(page, 'waiting');

    // Step 1 runs: one step, running, none saved yet.
    await page.waitForTimeout(1100);
    await page.click('[data-test="walk-main"]');
    await state(page, 'step');
    assert.match(await meta(page), / · 1 step \(running\)$/);

    // Step 1 done; the sheet opens. Point 9: More options shows the role box with a plain label and the rule as a hint.
    await page.waitForTimeout(1100);
    await page.click('[data-test="walk-main"]');
    await page.waitForSelector('[data-test="walk-sheet"]');
    await page.click('[data-test="walk-more"]');
    await page.waitForSelector('#wk-role');
    const role = await page.evaluate(() => {
      const input = document.querySelector('#wk-role'); const label = document.querySelector('label[for="wk-role"]');
      const hint = document.getElementById(input.getAttribute('aria-describedby') || '');
      return { label: label.textContent, hint: hint ? hint.textContent : null, px: hint ? parseFloat(getComputedStyle(hint).fontSize) : 0 };
    });
    assert.equal(role.label, 'Which role did it?');
    assert.equal(role.hint, 'A role, never a name.');
    assert.ok(role.px >= 15, `hint text ${role.px}px`);
    await page.click('[data-test="walk-more"]');
    await page.click('[data-chip="name"]:text-is("Checked in at reception")');
    await page.click('[data-chip="role"]:text-is("Reception")');
    await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
    assert.match(await meta(page), / · 1 step saved$/, 'waiting: the saved count alone');

    // Carry on: step 2 starts. Two steps, one of them running.
    await page.waitForTimeout(1100);
    await page.click('[data-test="walk-main"]');
    await state(page, 'step');
    assert.match(await meta(page), / · 2 steps \(1 running\)$/);

    // Paused while step 2 runs: the step is still under way.
    await page.click('[data-test="walk-pause"]');
    await state(page, 'paused');
    assert.match(await meta(page), / · 2 steps \(1 running\)$/);

    assert.deepEqual(errors, []);
    await context.close();
  });
}
