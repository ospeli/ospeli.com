// Expert panel, 29 Nov (ospeli/ospeli#207 item 2): "9 in 10 within" means something only with 10
// results or more. Below 10 the row shows the longest; with one result, just the time. Checked on
// every test group and urgency of the example site, at 360, 390 and 1280 px. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
for (const width of [360, 390, 1280]) {
  test(`#207.2: turnaround rows under 10 results show the longest, not "9 in 10 within" (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: CLOCK, path: '' });
    await page.waitForFunction(() => window.ospeli?.core);
    await setRole(page, 'diagnostics-manager');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'diagnostics-manager');
    await page.evaluate(() => { location.hash = '#/diagnostics'; });
    await page.waitForSelector('[data-test="tat-by-group"]');
    const rows = await page.$$eval('[data-test="tat-by-group"] [data-urgency]', (ps) => ps.map((p) => p.textContent));
    let small = 0;
    for (const t of rows) {
      const m = /\((\d+) results?\)$/.exec(t);
      if (!m) { assert.match(t, /no results$/, t); continue; }
      const n = Number(m[1]);
      if (n >= 10) assert.match(t, /; 9 in 10 within .+ \(\d+ results\)$/, t);
      else {
        small += 1;
        assert.doesNotMatch(t, /9 in 10/, `${n} results: ${t}`);
        if (n > 1) assert.match(t, /; longest .+ \(\d+ results\)$/, t);
      }
    }
    assert.ok(small > 0, 'the example site has rows under 10 results (control)');
    assert.match(await page.locator('[data-kpi="lab-turnaround"] .meta').first().textContent(), /under 10 results, the longest/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
