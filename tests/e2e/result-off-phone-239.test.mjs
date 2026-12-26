// Issue #239: Copy as text, Download CSV and Share send a walk's timings off the phone, so the
// actions beside them say it, once, with the small-team limit. Synthetic imaging visit (result-seed.mjs); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt, twoWalkMap, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const LINE = 'This sends the timings off this phone. By role, not by name; in a small team a role can point to one person.';
const SEEDS = { 'one walk': (page) => walkIt(page, WALK1, { title: 'Outpatient CT' }), 'two walks': twoWalkMap };

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  for (const [name, seed] of Object.entries(SEEDS)) {
    test(`#239: ${name} at ${width} px: the actions say once that the timings leave the phone`, async () => {
      const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', width, height });
      await seed(page);
      await page.goto(`${env.appUrl}#/process/map-001`);
      await page.waitForSelector('[data-test="result-table"]');
      const look = await page.evaluate(() => {
        const box = document.querySelector('[data-test="result-actions"]'); const line = box.querySelector('[data-test="result-off-phone"]');
        return { lines: box.querySelectorAll('[data-test="result-off-phone"]').length, words: line?.textContent, shown: line?.checkVisibility(), px: line && parseFloat(getComputedStyle(line).fontSize),
          said: (document.querySelector('#main, main').innerText.match(/off this phone/g) || []).length,
          sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          tall: Math.round(document.querySelector('[data-test="result-panel"]').getBoundingClientRect().bottom - document.querySelector('.result-head').getBoundingClientRect().top) };
      });
      assert.equal(look.lines, 1, 'the line is beside the buttons');
      assert.equal(look.words, LINE);
      assert.ok(look.shown);
      assert.equal(look.said, 1, 'said once on the page');
      assert.ok(look.px >= 15, `${look.px} px`);
      assert.ok(look.sw <= 0, `sideways scroll ${look.sw}`);
      if (width === 360) assert.ok(look.tall <= 1600, `the Result tab is ${look.tall} px tall at 360 px (limit 1600)`);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}
