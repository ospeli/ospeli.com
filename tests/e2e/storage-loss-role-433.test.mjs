// ospeli/ospeli#433 (Critic, 8 Dec 2026): a polyclinic phone whose browser cleared its storage came
// back as "Ward nurse" with no department, on Clinic day, with no "Arrived" button. The reload kept
// the page in the address (#/clinics...), so the new-phone first open (pilot pack P1, #324) was
// skipped and the app-wide default role was used, a job the polyclinic does not have.
// Now a cleared device gets the same first open as a new phone: the example's own department and
// role (Outpatients, Clinic receptionist) and the clinic queue, after the "browser cleared" notice.
// Checked on a touch phone at 360 and 390 px, and at 1280. Fresh browser profiles, clock pinned.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site: morning clinics running

async function clearAndReload(context, page, types, hash) {
  await page.goto('about:blank');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.clearDataForOrigin', { origin: env.base, storageTypes: types });
  await cdp.detach();
  await page.goto(`${env.appUrl}${hash}`);
  await page.waitForSelector('html[data-ready="true"]');
}

const cases = [
  [390, 844, 'indexeddb', '#/clinics/queue'],
  [390, 844, 'indexeddb,local_storage', '#/clinics/queue'],
  [360, 740, 'indexeddb', '#/clinics'],
  [1280, 860, 'indexeddb,local_storage', '#/clinics/queue'],
];
for (const [width, height, types, hash] of cases) {
  test(`${width}x${height}, ${types} cleared, reloaded on ${hash}: still Clinic receptionist at Outpatients with Arrived buttons (#433)`, async () => {
    const phone = width < 641;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.evaluate((h) => { location.hash = h; }, '#/clinics/queue');
    await page.waitForSelector('.cl [data-step="arrived"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');

    await clearAndReload(context, page, types, hash);
    const notice = page.locator('[data-test="data-lost"]');
    await notice.waitFor();
    assert.match(await notice.innerText(), /browser cleared the data saved on this device/i);
    // Never a job the polyclinic does not have, and its department is set, as on a new phone.
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist', 'not Ward nurse');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.department), 'outpatients');
    // The notice is read first; then the new-phone question (#431) may ask where they work: "Not now" keeps Outpatients.
    const ok = notice.locator('button');
    if (phone) await ok.tap(); else await ok.click();
    await page.waitForFunction(() => !document.querySelector('[data-test="data-lost"]'));
    await page.waitForTimeout(300);
    if (await page.locator('#dept-sheet[open]').count()) {
      const close = page.locator('#dept-sheet [data-test="dept-close"]');
      if (phone) await close.tap(); else await close.click();
      await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
    }
    assert.equal(await page.evaluate(() => document.documentElement.dataset.department), 'outpatients');
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    // The queue opened at #/clinics/queue, not the #/clinics one still on screen (it is swapped out, and a
    // button measured on it has no box).
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics/queue');
    await page.waitForSelector('.cl [data-step="arrived"]');
    assert.ok(await page.locator('.cl [data-step="arrived"]').count() >= 1, 'at least one Arrived button on Clinic queue');
    const box = await page.locator('.cl [data-step="arrived"]').first().boundingBox();
    assert.ok(box.height >= 44, 'Arrived is a 44 px target');
    // Me says the job, not Ward nurse.
    assert.doesNotMatch(await page.locator('body').innerText(), /Ward nurse/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
