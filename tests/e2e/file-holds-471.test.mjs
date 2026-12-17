// ospeli/ospeli#471 done_when, app part: on the Data page, beside "Save weekly file" and beside
// "Save walks file", one line says the file holds this phone's timings and goes wherever it is sent,
// so the front page's "Ospeli sends nothing off the phone" is not read as "the timings never leave".
// At 390x844 (a phone) and 1280 (desktop): the line is in the same card as the button, body size
// (15 px or more), and on the screen when the button is. The front page part is in scripts/check.py.
// Synthetic data only (Example Polyclinic).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertShownInView } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const LINE = /This file holds this phone’s timings, with roles, not staff names\. It goes wherever you send it\./;

for (const [width, height, touch] of [[390, 844, true], [1280, 860, false]]) {
  test(`#471: the Data page says what the weekly and walks files hold, at ${width} px`, { timeout: 120e3 }, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch, example: 'polyclinic', department: null });
    try {
      await page.evaluate(() => { location.hash = '#/data'; });
      await page.waitForSelector('[data-test="older-pools"]', { state: 'attached', timeout: 30000 }); await page.evaluate(() => { document.querySelector('[data-test="older-pools"]').open = true; }); // #440: the one-kind cards sit in one closed group; open it, as a person taps it open
      for (const [card, btn] of [['week-pool', 'week-save'], ['walks-pool', 'walks-save']]) {
        await page.waitForSelector(`#main [data-test="${card}"] [data-test="${btn}"]`, { timeout: 30000 });
        const line = page.locator(`#main [data-test="${card}"] [data-test="file-holds"]`);
        assert.equal(await line.count(), 1, `one file line in ${card}`);
        assert.match((await line.textContent()).trim(), LINE, `${card} says what the file holds`);
        const px = await line.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        assert.ok(px >= 15, `${card} line is body size (${px} px)`);
        await line.scrollIntoViewIfNeeded();
        // Shown where the person is once scrolled to: the line and its button wholly in view (#231: not a first-screen check).
        await assertShownInView(line, `${card} line`);
        await assertShownInView(page.locator(`#main [data-test="${card}"] [data-test="${btn}"]`), `${card} line's button`);
      }
      // #472 item 6: a polyclinic has no hospital model; the export names the site's set-up.
      const what = (await page.textContent('#main [data-test="export-what"]')).replace(/\s+/g, ' ');
      assert.doesNotMatch(what, /hospital model/, `export card: ${what}`);
      assert.match(what, /the site’s set-up, the event log and the audit trail/);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
