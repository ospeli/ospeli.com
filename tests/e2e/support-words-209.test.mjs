// Issue #209 (Expert panel, 29 Nov), items 1 and 2, the words only.
// Item 2: a patient move names a place, not a person, so the porter's job card says Ospeli does not
// know who the patient is and to check with the ward. Item 1: the audit is a check by eye, so the
// measure says so, and each audit says how many of the items were checked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const CHECK = 'Ospeli does not know who the patient is. Check with the ward or department who is going and what they need for the move.';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function asRole(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { location.hash = `#/support/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.sup'); return x && x.dataset.role === r && x.dataset.screen === s; }, [role, screen]);
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width} px: a patient move's job card says to check who is going, before and after "On my way" (#209 item 2)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 500, clock: CLOCK });
    await asRole(page, 'porter', 'jobs');
    await page.locator('[data-test="next-job"]').waitFor();
    // The first job is not a patient move: no check line on it.
    assert.doesNotMatch(await page.locator('[data-test="next-job"]').textContent(), /Patient move/);
    assert.equal(await page.locator('[data-test="next-job"] [data-test="move-check"]').count(), 0);
    // Take a waiting patient move instead.
    const row = page.locator('.sup-row', { hasText: 'Patient move' }).first();
    const id = await row.getAttribute('data-task');
    await row.locator('[data-test="take-instead"]').click();
    await page.locator('[data-test="confirm-take"] button[data-cmd="ospeli_tasks_start"]').click();
    await page.waitForSelector(`[data-test="next-job"][data-mode="mine"][data-task="${id}"]`);
    const line = page.locator('[data-test="next-job"] [data-test="move-check"]');
    assert.equal((await line.textContent()).trim(), CHECK);
    assert.ok(parseFloat(await line.evaluate((n) => getComputedStyle(n).fontSize)) >= 15);
    if (width < 500) {
      const box = await page.locator('[data-test="main-action"]').boundingBox();
      assert.ok(box.height >= 44);
    }
    assert.ok(await noSideways(page) <= 0);
    // Nothing about a patient was stored with the start.
    const ev = await page.evaluate(async (t) => (await window.ospeli.core.events({ subject: t, type: 'task.started' })).at(-1), id);
    assert.equal(JSON.stringify(ev.data).includes('patient'), false);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width} px: the cleaning audit says it is a check by eye and how many items each audit checked (#209 item 1)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 500, clock: CLOCK });
    await asRole(page, 'support-supervisor', 'audit');
    await page.waitForSelector('[data-test="aud-areas"]');
    assert.equal((await page.locator('[data-test="aud-by-eye"]').textContent()).trim(), 'A check by eye shows what looks clean. It does not show that a surface is free of germs.');
    await page.locator('[data-test="aud-areas"] summary').first().click();
    const checked = await page.locator('[data-test="aud-checked"]').first().textContent();
    assert.match(checked, /^ \(\d+ passed; \d+ of 10 items checked\)$/);
    assert.ok(await noSideways(page) <= 0);
    // The measure on the board carries the new name and the same caution.
    await asRole(page, 'support-supervisor', 'board');
    const kpi = page.locator('[data-kpi="cleanliness-audit-score"]');
    await kpi.waitFor();
    assert.match(await kpi.textContent(), /Cleaning audit by eye: items passed/);
    assert.doesNotMatch(await kpi.textContent(), /Cleanliness audit score/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
