// Diagnostics (#235, from #161 A5 Adoption 8): on a 390 px phone the diagnostics manager's equipment
// status starts far below the first screen. A "Jump to equipment" link in the first screen (44 px
// tall, 15 px text) takes them there in one tap and moves focus to the equipment heading. Other
// roles' pages, where equipment already sits near the top or is the whole page, get no link.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, assertShownInView, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.dx');
    if (location.hash === '#/diagnostics') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/diagnostics';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.dx'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('.page-head'); }, role, { timeout: 20000 });
}

for (const width of [360, 390]) {
  test(`the diagnostics manager at ${width} px: "Jump to equipment" is in the first screen and one tap brings the equipment heading into view with focus`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: true, clock: CLOCK, path: '#/diagnostics' });
    await asRole(page, 'diagnostics-manager');
    await page.waitForSelector('#dx-eq-h');
    const before = await page.evaluate(() => document.getElementById('dx-eq-h').getBoundingClientRect().top);
    assert.ok(before > 844, `the equipment heading starts below the first screen (${Math.round(before)} px), so the link is needed`);

    const link = page.getByRole('link', { name: 'Jump to equipment' });
    assert.equal(await link.count(), 1, 'one "Jump to equipment" link');
    const box = await link.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, font: parseFloat(getComputedStyle(el).fontSize) }; });
    assert.ok(box.top >= 0, `the link is in the first screen (top ${Math.round(box.top)}, bottom ${Math.round(box.bottom)})`);
    assertFitsFirstScreen(box.bottom, 844, `the link is in the first screen (top ${Math.round(box.top)}, bottom ${Math.round(box.bottom)})`);
    assert.ok(box.height >= 44, `the link is at least 44 px tall (${box.height})`);
    assert.ok(box.font >= 15, `the link text is at least 15 px (${box.font})`);

    await link.tap();
    await page.waitForFunction(() => document.activeElement?.id === 'dx-eq-h', null, { timeout: 5000 });
    const after = await page.evaluate(() => ({ hash: location.hash }));
    await assertShownInView(page.locator('#dx-eq-h'), 'the equipment heading, in view after the tap');
    assert.equal(after.hash, '#/diagnostics', 'the page does not change');
    assert.equal(await page.evaluate(() => document.querySelector('.dx')?.dataset.role), 'diagnostics-manager');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('roles whose page starts with equipment, or has it near the top, get no jump link', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/diagnostics' });
  for (const role of ['radiographer', 'unit-clerk']) {
    await asRole(page, role);
    assert.equal(await page.getByRole('link', { name: 'Jump to equipment' }).count(), 0, `${role}: no jump link`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

// The desktop layout stays as it was (the rule: desktop changes only when the issue is about it):
// at 1280 px the manager's page has no jump link; it is a phone aid only (Fixer, 4 Dec).
test('the diagnostics manager at 1280 px: no jump link, the desktop page is unchanged', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK, path: '#/diagnostics' });
  await asRole(page, 'diagnostics-manager');
  await page.waitForSelector('#dx-eq-h');
  assert.equal(await page.getByRole('link', { name: 'Jump to equipment' }).count(), 0, 'no jump link at 1280 px');
  assert.deepEqual(errors, []);
  await context.close();
});
