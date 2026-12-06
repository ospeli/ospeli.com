// ospeli/ospeli#216 point 2 (Critic, 1 Dec): after a reading was saved there was no Undo, so a fuel
// level saved at 60 % by a slip stayed the newest reading until someone logged another. The Saved
// card now has Undo for a few minutes (ospeli_facilities_check_undo, people only), locked for the
// first moment like the job screens. The newest reading goes back to the one before; the check and
// the undo both stay in the log. Also with no network: opened offline, saved, undone, opened again.
// The facilities assistant on a 390 px phone (and 360 and 1280 px), pinned clock. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
const GEN = 'asset-generator-1';
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const fuelNow = async (page) => (await cmd(page, 'ospeli_facilities_overview', {}, 'facilities-manager')).readings.find((r) => r.checkKind === 'fuel-level' && r.targetId === GEN);
const lastCheckEvent = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('facilities.check-')).at(-1));
async function asAssistant(page) {
  await setRole(page, 'facilities-assistant');
  await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'facilities-assistant');
  await page.evaluate(() => { const x = document.querySelector('.fac'); if (x) x.dataset.stale = 'true'; location.hash = '#/today'; setTimeout(() => { location.hash = '#/facilities'; }, 0); });
  await page.waitForFunction(() => { const x = document.querySelector('.fac'); return x && !x.dataset.stale && x.dataset.role === 'facilities-assistant' && x.querySelector('[data-tile="fuel-level"]'); });
}
async function saveFuel(page, press, pct) {
  await press(page.locator('[data-tile="fuel-level"]'));
  await press(page.locator(`[data-test="target"] [data-value="${GEN}"]`));
  await press(page.locator(`[data-test="level"] [data-value="${pct}"]`));
  await press(page.locator('[data-test="save"]'));
  await page.waitForFunction((p) => new RegExp(`Saved: Fuel level, Standby generator 1: ${p} %`).test(document.querySelector('[data-test="saved"]')?.textContent || ''), pct);
}

for (const width of [360, 390, 1280]) {
  test(`${width} px: a fuel level saved by a slip is undone from the Saved card, for a few minutes only`, async () => {
    const touch = width < 500;
    const { context, page, errors } = await openPage(env, { width, height: 844, touch, clock: CLOCK, path: '#/facilities' });
    const press = async (l) => { await l.scrollIntoViewIfNeeded(); return touch ? l.tap() : l.click(); };
    await asAssistant(page);
    const before = await fuelNow(page);
    await saveFuel(page, press, 60);
    assert.equal((await fuelNow(page)).levelPct, 60, 'the slip is the newest reading');
    const undo = page.locator('[data-test="saved"] [data-test="check-undo"]');
    await undo.waitFor();
    assert.equal(await undo.getAttribute('data-cmd'), 'ospeli_facilities_check_undo');
    // Not tappable for the first moment, so a second tap "to check it worked" never undoes it.
    assert.equal(await undo.isDisabled(), true, 'locked for a moment after the save');
    await page.clock.fastForward(3e3);
    await page.waitForFunction(() => { const b = document.querySelector('[data-test="check-undo"]'); return b && !b.disabled; });
    const box = await undo.boundingBox();
    assert.ok(box.height >= 44, `Undo is ${Math.round(box.height)} px tall`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    await press(undo);
    await page.waitForFunction(() => /^Undone: Fuel level, Standby generator 1: 60 %\./.test(document.querySelector('[data-test="saved"]')?.textContent || ''));
    assert.equal(await page.locator('[data-test="check-undo"]').count(), 0, 'nothing more to undo');
    const after = await fuelNow(page);
    assert.deepEqual([after.levelPct, after.at], [before.levelPct, before.at], 'the reading before the slip is the newest again');
    assert.equal((await lastCheckEvent(page)).type, 'facilities.check-undone');
    assert.match(await page.locator('[data-test="recent"]').textContent(), /Fuel level: 60 % \(undone\)/, 'still in the log, marked undone');

    // Saved again and left: after the few minutes the Undo is gone and the reading stands.
    await saveFuel(page, press, 70);
    await page.waitForSelector('[data-test="check-undo"]');
    await page.clock.fastForward(5 * 60e3 + 2e3);
    await page.waitForFunction(() => document.querySelector('[data-test="saved"]') && !document.querySelector('[data-test="check-undo"]'));
    assert.equal((await lastCheckEvent(page)).type, 'facilities.check-recorded');
    assert.equal((await fuelNow(page)).levelPct, 70);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px, no network: opened offline, a reading is saved and undone, and it stays undone when the page is opened again', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/facilities' });
  const press = async (l) => { await l.scrollIntoViewIfNeeded(); return l.tap(); };
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await asAssistant(page);
  const before = await fuelNow(page);
  await saveFuel(page, press, 60);
  await page.clock.fastForward(3e3);
  await page.waitForFunction(() => { const b = document.querySelector('[data-test="check-undo"]'); return b && !b.disabled; });
  await press(page.locator('[data-test="check-undo"]'));
  await page.waitForFunction(() => /^Undone:/.test(document.querySelector('[data-test="saved"]')?.textContent || ''));
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => document.querySelector('.fac')?.dataset.role === 'facilities-assistant');
  assert.equal(await page.locator('[data-test="check-undo"]').count(), 0);
  const after = await fuelNow(page);
  assert.deepEqual([after.levelPct, after.at], [before.levelPct, before.at], 'still undone after opening again offline');
  assert.match(await page.locator('[data-test="recent"]').textContent(), /Fuel level: 60 % \(undone\)/);
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});
