// #354, third look (7 Dec 2026): main run 47859000654 and stack-p2 run 47838563396 failed result-n7 and
// result-nums-rethin on the CI runner with every step number hidden but the longest wait's, while
// the numbers' final places did not touch. The Result card is built before it is put in the page
// (the action card is read in between), and Chrome reports a 0 by 0 size for a card that is not in
// the page yet: the numbers were thinned on that, all in one spot. They were placed again only at
// the next frame after the card went in, and a busy runner let the test read the page before that
// frame. Now the numbers are never thinned on a card that is not in the page, and are placed the
// moment the card goes in, on the page's finished layout, so no frame can see them out of place.
// This test reads the numbers in the same task that puts the Result in the page (a
// MutationObserver runs before any frame), then again once the page has settled: the two agree.
// Synthetic imaging visits at no real site (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { nightSeven } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const shown = () => [...document.querySelectorAll('.result-bars .rnums')].map((r) => [...r.children].map((n) => n.checkVisibility()));

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: the step numbers are placed the moment the Result is in the page, as they are once it settles`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width, height });
    await nightSeven(page);
    // Watch for the Result table going in: the observer runs in the same task, before any frame.
    // Set by Playwright: the page's content security policy (no new Function) does not apply to it.
    await page.evaluate(`window.__shown = ${shown.toString()}`);
    await page.evaluate(() => {
      const read = window.__shown;
      const mo = new MutationObserver(() => {
        if (!document.querySelector('[data-test="result-table"]') || !document.querySelector('.result-bars')) return;
        window.__atInsert = read(); mo.disconnect();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const atInsert = await page.evaluate(() => window.__atInsert);
    assert.ok(atInsert, 'the observer saw the Result go in');
    // Settled: a few frames later, with the fonts in.
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise((r) => { let n = 0; const tick = () => (++n > 3 ? r() : setTimeout(tick, 16)); tick(); }));
    await page.clock.runFor(100);
    const settled = await page.evaluate(shown);
    // Walk 2 once settled: the 10-minute scan keeps its number, the 50 s redo before it gives way (result-n7).
    assert.ok(settled[1][6] && !settled[1][5], `settled walk 2: ${settled[1]}`);
    assert.ok(settled.every((row) => row.filter(Boolean).length > 1), `settled: more than one number per bar: ${JSON.stringify(settled)}`);
    assert.deepEqual(atInsert, settled, 'the numbers when the Result went in are the numbers once it settled');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
