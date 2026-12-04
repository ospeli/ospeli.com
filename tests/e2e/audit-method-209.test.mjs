// Issue #209 item 1, the method: the audit screen asks how the audit was done (By eye, the default,
// Marker gel or ATP swab). An audit by ATP swab is saved with its method, shows it in the history, and
// is scored on its own line under the tile: the by-eye figure and its count do not change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function asRole(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { location.hash = `#/support/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.sup'); return x && x.dataset.role === r && x.dataset.screen === s; }, [role, screen]);
}
const tile = (page) => page.evaluate(() => {
  const k = document.querySelector('[data-kpi="cleanliness-audit-score"]');
  return k && { n: k.dataset.n, value: k.querySelector('.sup-kpi-value')?.textContent, methods: [...k.querySelectorAll('[data-test="aud-by-method"] li')].map((li) => li.textContent.trim()) };
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width} px: the auditor picks how the audit was done; an ATP swab audit is scored apart from by eye (#209 item 1)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 500, clock: CLOCK });
    await asRole(page, 'support-supervisor', 'board');
    await page.waitForFunction(() => document.querySelector('[data-kpi="cleanliness-audit-score"]'));
    const before = await tile(page);
    assert.ok(!before.methods.some((m) => /^ATP swab/.test(m)), 'no ATP swab audit in the example data');

    await asRole(page, 'support-supervisor', 'audit');
    const methods = await page.$$eval('[data-test="aud-method"] [data-method]', (bs) => bs.map((b) => [b.textContent.trim(), b.getAttribute('aria-pressed')]));
    assert.deepEqual(methods, [['By eye', 'true'], ['Marker gel', 'false'], ['ATP swab', 'false']], 'By eye is the default');
    const size = await page.$eval('[data-test="aud-method"] [data-method="atp"]', (b) => [parseFloat(getComputedStyle(b).fontSize), b.getBoundingClientRect().height]);
    assert.ok(size[0] >= 15 && size[1] >= 44, `readable and big enough to tap, got ${size}`);
    await page.click('[data-test="aud-method"] [data-method="atp"]');
    await page.selectOption('[data-test="aud-where"]', 'ward-a3');
    await page.waitForFunction(() => document.querySelector('[data-risk="high"]')?.getAttribute('aria-pressed') === 'true');
    for (const el of ['floor', 'bed-frame', 'bedside']) await page.click(`[data-element="${el}"] [data-mark="pass"]`);
    await page.click('[data-element="toilet"] [data-mark="fail"]');
    await page.click('[data-test="aud-save"]');
    await page.waitForFunction(() => /Saved: .*ATP swab/.test(document.querySelector('[data-test="aud-result"]')?.textContent));
    // The next audit starts by eye again.
    assert.equal(await page.getAttribute('[data-test="aud-method"] [data-method="eye"]', 'aria-pressed'), 'true');
    const hist = await page.$eval('[data-area="ward-a3"] .sup-audit-list li', (li) => li.textContent);
    assert.match(hist, /ATP swab/);

    await asRole(page, 'support-supervisor', 'board');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-kpi="cleanliness-audit-score"] [data-test="aud-by-method"] li')].some((li) => /^ATP swab/.test(li.textContent.trim())));
    const now = await tile(page);
    assert.equal(now.n, before.n, 'the by-eye count is unchanged');
    assert.equal(now.value, before.value, 'the by-eye figure is unchanged');
    assert.ok(now.methods.includes('ATP swab: 75% (1)'), `ATP swab on its own line, got ${JSON.stringify(now.methods)}`);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
