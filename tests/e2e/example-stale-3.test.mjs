// Issue ospeli/ospeli#3 (Critic, 19 Nov): opened ten days after the example hospital was made,
// Transfers showed "longest 10 d" and Facilities showed every generator test "Missed", with no sign
// that nothing had been recorded since. Their figures still count to now, so each screen says the
// example data stopped and that those waits and misses are not real. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MADE = '2026-11-10T10:00:00Z';
const LATER = '2026-11-20T10:00:00Z'; // ten days on

for (const width of [360, 390, 1280]) {
  for (const path of ['#/transfers', '#/facilities']) {
    test(`${path} at ${width}px: stale example data is labelled; fresh is not`, async () => {
      const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: MADE, timezoneId: 'UTC', locale: 'en-GB', path });
      await page.waitForSelector(path === '#/transfers' ? '.trf' : '.fac');
      assert.equal(await page.locator('[data-test="example-stale"]').count(), 0, 'no notice on fresh example data');
      await page.clock.setSystemTime(new Date(LATER));
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      const note = page.locator('[data-test="example-stale"]');
      await note.waitFor();
      const text = await note.textContent();
      assert.match(text, /Example data up to 10 Nov/);
      assert.match(text, /not real/);
      assert.match(text, /Data and audit/);
      const box = await note.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'notice fits the screen');
      assert.ok(await note.evaluate((e) => parseFloat(getComputedStyle(e).fontSize) >= 15), 'text at least 15 px');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}
