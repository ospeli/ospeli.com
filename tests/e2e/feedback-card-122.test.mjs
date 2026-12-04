// Issue #122: a patient holding the feedback card must not reach the staff screens with ordinary
// taps. "Yes, staff screen" now needs a press and hold of two seconds, with a visible count; a tap,
// or letting go early, leaves the card open.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function openCard(width) {
  const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: '2026-11-10T14:00:00Z' });
  await setRole(page, 'receptionist');
  await page.evaluate(() => { location.hash = '#/feedback/quick'; });
  // The receptionist's own page (#/feedback) is already the quick screen, with its own "Hand over"
  // button. Wait until the shell has put #/feedback/quick in place (#133): on a busy machine the
  // test tapped the old page's button, its card opened, and then the new page replaced it with a
  // closed card, so the next wait or tap on the card timed out.
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/feedback/quick');
  await page.waitForSelector('[data-test="hand-over"]');
  await page.locator('[data-test="hand-over"]').click();
  await page.waitForFunction(() => document.querySelector('dialog[data-test="card"]').open);
  return { context, page, errors, dlg: page.locator('dialog[data-test="card"]') };
}
const isOpen = (page) => page.evaluate(() => document.querySelector('dialog[data-test="card"]').open);

for (const width of [360, 390, 1280]) {
  test(`${width} px: two ordinary taps do not leave the card; a two-second hold does (#122)`, async () => {
    const { context, page, errors, dlg } = await openCard(width);
    await dlg.locator('[data-test="card-exit"]').click();
    const yes = dlg.locator('[data-test="card-exit-yes"]');
    assert.match(await yes.textContent(), /hold/i, 'the button says to hold it');
    assert.ok((await yes.boundingBox()).height >= 44);
    await yes.click();
    await page.waitForTimeout(2500);
    assert.equal(await isOpen(page), true, 'a tap leaves the card open');
    assert.match(await dlg.locator('[data-test="card-hold-note"]').textContent(), /2 seconds/);
    // Let go after one second: still on the card.
    await yes.dispatchEvent('pointerdown');
    await page.waitForTimeout(1000);
    assert.match(await dlg.locator('[data-test="card-hold-note"]').textContent(), /Keep holding/);
    await yes.dispatchEvent('pointerup');
    await page.waitForTimeout(1500);
    assert.equal(await isOpen(page), true, 'letting go early leaves the card open');
    // A full hold returns to the staff screen.
    await yes.dispatchEvent('pointerdown');
    await page.waitForTimeout(2300);
    await page.waitForFunction(() => !document.querySelector('dialog[data-test="card"]').open);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('keyboard: holding Enter for two seconds returns to staff; a short press does not (#122)', async () => {
  const { context, page, errors, dlg } = await openCard(1280);
  await dlg.locator('[data-test="card-exit"]').click();
  await dlg.locator('[data-test="card-exit-yes"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  assert.equal(await isOpen(page), true);
  // Hold Enter down until the card has closed, then let go (#133: letting go at a fixed 2.3 s of real
  // time failed about 1 run in 3 on a busy machine, where the page's 2-second timer ran late and the
  // key-up came first). Still proven: the card is open one second into the hold, and it closes only
  // after 2 seconds of the page's own time.
  const t0 = await page.evaluate(() => Date.now());
  await page.keyboard.down('Enter');
  await page.waitForTimeout(1000);
  assert.equal(await isOpen(page), true, 'one second into the hold the card is still open');
  assert.match(await dlg.locator('[data-test="card-hold-note"]').textContent(), /Keep holding/);
  await page.waitForFunction(() => !document.querySelector('dialog[data-test="card"]').open, null, { timeout: 15000 });
  const held = (await page.evaluate(() => Date.now())) - t0;
  await page.keyboard.up('Enter');
  assert.ok(held >= 2000, `the card closed after ${held} ms of holding, not before 2 s`);
  assert.deepEqual(errors, []);
  await context.close();
});

// Still open after the hold (28 Nov): reloading the page (pull down to refresh on a phone, the
// browser's reload button, F5) drew the staff screen again with the card gone. A card handed over
// stays handed over across a reload until a member of staff holds the button.
for (const width of [360, 390, 1280]) {
  test(`${width} px: reloading the page does not drop the patient on the staff screen (#122)`, async () => {
    const { context, page, errors, dlg } = await openCard(width);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await page.waitForSelector('[data-test="hand-over"]');
    await page.waitForFunction(() => document.querySelector('dialog[data-test="card"]')?.open, null, { timeout: 5000 }).catch(() => {});
    const staffScreen = await page.evaluate(() => { const b = document.querySelector('[data-test="hand-over"]'); const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + 5, r.y + 5) === b; });
    assert.deepEqual({ cardOpen: await isOpen(page), staffScreenReachable: staffScreen }, { cardOpen: true, staffScreenReachable: false }, 'after a reload the card is still open');
    // The way back is unchanged: a full hold returns to staff, and a reload after that stays on the staff screen.
    await dlg.locator('[data-test="card-exit"]').click();
    const yes = dlg.locator('[data-test="card-exit-yes"]');
    await yes.dispatchEvent('pointerdown');
    await page.waitForTimeout(2300);
    await page.waitForFunction(() => !document.querySelector('dialog[data-test="card"]').open);
    await page.reload();
    await page.waitForSelector('[data-test="hand-over"]');
    await page.waitForTimeout(500);
    assert.equal(await isOpen(page), false, 'once staff have the device back, a reload stays on the staff screen');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
