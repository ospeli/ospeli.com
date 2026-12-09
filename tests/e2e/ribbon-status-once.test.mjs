// The ribbon's own tap says one thing (Builder night 15, 9 Dec 2026; ribbon-clock-213 red 7 of 17 on
// the stack-p3 batch). The tap's save wakes the ribbon's own re-read; when that came back before the
// tap's answer, the status line said "Walk: Waiting." and the button changed, and only then did the
// status say "Arrived saved.": a screen reader heard two things, and a check made in between read
// the wrong one. Now nothing is drawn from a re-read while the ribbon's own tap is being saved: the
// button and the status line change together, once. Synthetic walk; the page's clock is the test's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}: "Patient arrived" on the ribbon: the status line says "Arrived saved." once, at the moment the button changes, and nothing else`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, path: '#/process/walk', touch: true, department: 'emergency', clock: '2026-11-19T09:00:00' });
    await page.waitForSelector('[data-test="walk-before"]');
    await page.tap('[data-test="walk-before-ok"]');
    await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.clock.fastForward(48000);
    await page.tap('[data-test="walk-leave"]');
    await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden; });
    assert.equal((await page.textContent('[data-test="ribbon-act"]')).trim(), 'Patient arrived');
    // Every change to the status line and to the button's words from here on, in order.
    await page.evaluate(() => {
      window.__seen = [];
      const status = document.querySelector('[data-test="ribbon-status"]'); const act = document.querySelector('[data-test="ribbon-act"]');
      const note = () => window.__seen.push({ status: status.textContent, act: act.textContent.trim() });
      for (const el of [status, act]) new MutationObserver(note).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await page.locator('[data-test="ribbon-act"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="ribbon-act"]')?.textContent.trim() === 'Booked in starts');
    await page.waitForTimeout(1200); // every re-read the tap woke has come back
    const seen = await page.evaluate(() => window.__seen);
    const said = [...new Set(seen.map((s) => s.status).filter(Boolean))];
    assert.deepEqual(said, ['Arrived saved.'], `the status line says one thing: ${JSON.stringify(seen)}`);
    const changed = seen.filter((s) => s.act === 'Booked in starts');
    assert.ok(changed.length && changed.every((s) => s.status === 'Arrived saved.'), `once the button has changed the status line already says what was saved: ${JSON.stringify(seen)}`);
    assert.equal(await page.textContent('[data-test="ribbon-status"]'), 'Arrived saved.');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
