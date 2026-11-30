// Expert panel, 29 Nov (ospeli/ospeli#206 items 1 and 2), on the diagnostics manager's measures at
// 360, 390 and 1280 px. (1) The in-lab figure is named "In the lab: received to result released";
// beside it "Request to collected" and "Collected to received at lab", urgent and routine apart, by
// the same rule as the lab rows (#207: "9 in 10 within" from 10 specimens, else "longest", one is its
// time), no target, with the specimens left out for no collection time counted. (2) The rejection rate
// in two parts, "Sample quality" and "Labelling or request", out of the same specimens as the total.
// Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
for (const width of [360, 390, 1280]) {
  test(`#206.1-2: steps before the lab and the rejection rate in two parts (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: CLOCK, path: '' });
    await page.waitForFunction(() => window.ospeli?.core);
    await setRole(page, 'diagnostics-manager');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'diagnostics-manager');
    await page.evaluate(() => { location.hash = '#/diagnostics'; });
    await page.waitForSelector('[data-test="tat-before-lab"]');

    const card = page.locator('[data-kpi="lab-turnaround"].dx-kpi');
    assert.equal((await card.locator('[data-test="tat-in-lab"]').textContent()).trim(), 'In the lab: received to result released');
    assert.deepEqual(await card.locator('[data-test="tat-before-lab"] .dx-tat-name').allTextContents(), ['Request to collected', 'Collected to received at lab']);
    const rows = await card.locator('[data-test="tat-before-lab"] [data-urgency]').allTextContents();
    assert.equal(rows.length, 4);
    for (const t of rows) {
      const m = /\((\d+) specimens?\)$/.exec(t);
      assert.ok(m, t);
      const n = Number(m[1]);
      if (n >= 10) assert.match(t, /; 9 in 10 within .+ \(\d+ specimens\)$/, t);
      else if (n > 1) assert.match(t, /; longest .+ \(\d+ specimens\)$/, t);
      else assert.doesNotMatch(t, /9 in 10|longest/, t);
    }
    assert.match(await card.locator('[data-test="tat-before-left-out"]').textContent(), /Left out: [1-9]\d* received with no collection time/);
    assert.doesNotMatch(await card.locator('[data-test="tat-before-lab"]').textContent(), /target/i, 'no target beside the steps');

    const rej = page.locator('[data-kpi="specimen-rejection-rate"].dx-kpi');
    const parts = await rej.locator('[data-test="rej-by-part"] li').allTextContents();
    assert.equal(parts.length, 2);
    assert.match(parts[0], /^Sample quality: [\d.]+% \(\d+ of \d+\)$/);
    assert.match(parts[1], /^Labelling or request: [\d.]+% \(\d+ of \d+\)$/);
    const [, , total] = /^(\d+)\/(\d+)$/.exec(await rej.getAttribute('data-n'));
    for (const p of parts) assert.equal(/of (\d+)\)$/.exec(p)[1], total, 'same specimens as the total');
    const sum = parts.reduce((s, p) => s + Number(/\((\d+) of/.exec(p)[1]), 0);
    const other = Number(/"Other" \((\d+)\)/.exec(await rej.textContent())[1]);
    assert.equal(String(sum + other), /^(\d+)\//.exec(await rej.getAttribute('data-n'))[1], 'the parts and "Other" make the total');

    for (const sel of ['[data-test="tat-before-lab"] [data-urgency]', '[data-test="rej-by-part"] li']) {
      const small = await page.$$eval(sel, (xs) => xs.map((x) => parseFloat(getComputedStyle(x).fontSize)).filter((f) => f < 15));
      assert.deepEqual(small, [], `text at least 15 px: ${sel}`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
