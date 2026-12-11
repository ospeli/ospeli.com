// ospeli/ospeli#472 item 7: on a phone set to US English the monthly report's saved action said
// "Due Dec 18, 2026; walk again by Dec 25, 2026. Saved 11 Dec", two date forms in one line, and Now's
// "Your actions" said "Due Dec 16, 2026" on a page that says "Fri 11 Dec". The app's own day form
// (day, short month, year) is used on every device. Example Polyclinic (synthetic data only); clock pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z';
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const US = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}\b/;

test('#472 item 7: an en-US phone reads the app\'s own day form on the monthly report and on Now', { timeout: 120e3 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-US', timezoneId: 'America/New_York' });
  try {
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
    await page.waitForSelector('[data-test="month-report"] [data-part="action"] #mr-sentence');
    await page.fill('#mr-sentence', 'Open the second desk window at 08:15 on clinic mornings');
    await page.fill('[data-test="mr-due"]', '2026-12-09');
    await page.fill('[data-test="mr-again"]', '2027-01-12');
    await page.click('[data-test="mr-save"]');
    await page.waitForSelector('[data-test="mr-saved"]');
    const part = flat(await page.innerText('[data-part="action"]'));
    assert.doesNotMatch(part, US, `monthly report: ${part}`);
    assert.match(part, /Due 9 Dec 2026; walk again by 12 Jan 2027/, `monthly report: ${part}`);

    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction(() => /Due 9 Dec 2026/.test(document.querySelector('#main')?.innerText || ''), null, { timeout: 30000 });
    const now = flat(await page.innerText('#main'));
    assert.doesNotMatch(now, US, `Now: ${now.slice(0, 400)}`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
