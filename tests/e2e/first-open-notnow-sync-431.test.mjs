// ospeli/ospeli#431 and #464: "Not now" on a new phone's first-open sheet is kept in the tap itself.
// Main run 48806330020 went red on first-open-431 test 1 at 360x740 ("reload 1: the sheet stays closed"):
// the answer was only kept in the dialog's "close" event, which the browser fires a task after
// close(), so a reload in that gap opened the sheet again. Here the keeping is read in the same task
// as the tap, with nothing in between, which is exactly that gap. Touch phone, fresh profile, clock
// pinned. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const newPhone = (width, height) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, ask: true, locale: 'en-GB', timezoneId: 'UTC' });

for (const [width, height, how] of [[360, 740, 'Not now'], [390, 844, 'a tap outside the sheet']]) {
  test(`${width}x${height}: ${how} on the first-open sheet is kept before the sheet's close event`, async () => {
    const { context, page, errors } = await newPhone(width, height);
    await page.waitForSelector('#dept-sheet[open]');
    const kept = await page.evaluate((outside) => {
      const sheet = document.querySelector('#dept-sheet');
      let closeEventSeen = false;
      sheet.addEventListener('close', () => { closeEventSeen = true; }, { once: true });
      if (outside) sheet.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      else sheet.querySelector('[data-test="dept-close"]').click();
      // Same task as the tap: the close event has not come yet.
      return { closeEventSeen, asking: localStorage.getItem('ospeli-department-first-ask'), open: sheet.open };
    }, how !== 'Not now');
    assert.equal(kept.open, false, 'the sheet is closed by the tap');
    assert.equal(kept.closeEventSeen, false, 'this reads the gap before the close event');
    assert.equal(kept.asking, null, 'already kept: a reload now would not ask again');
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#dept-sheet[open]').count(), 0, 'after the reload the sheet stays closed');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.department), 'outpatients', '"Not now" keeps Outpatients');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
