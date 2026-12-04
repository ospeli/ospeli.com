// ospeli/ospeli#242 (split from #192 item 4e): a map with two walk records, neither of which has a
// start time (as an imported or older record could), opens on its Result tab: the header is drawn with
// no date range, the page throws nothing, and no "Invalid Date" or "NaN" is on it. Phone and desktop.
// Synthetic imaging visit at no real site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const WALK = [{ name: 'Checked in', role: 'Reception', wait: 0, work: 120 }, { name: 'Scan', role: 'Imaging staff', wait: 300, work: 600 }];

for (const width of [360, 1280]) {
  test(`${width} px: two walks with no start time, the Result header is drawn with no date range`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 600 ? 800 : 900, path: '#/process', touch: width < 600, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
    const fin = await walkIt(page, WALK, { title: 'Outpatient scan' });
    await page.clock.fastForward(3600 * 1000);
    await walkIt(page, WALK.map((s) => ({ wait: s.wait, work: s.work })), { mapId: fin.mapId });
    // Take the start time off both stored walk records, as an imported or older record could lack it.
    const left = await page.evaluate(async (mapId) => {
      await window.ospeli.core.updateMeta('process-maps', (raw) => {
        for (const r of raw.maps.find((x) => x.id === mapId).walks) delete r.startedAt;
        return raw;
      });
      const raw = await window.ospeli.core.getMeta('process-maps', null);
      return raw.maps.find((x) => x.id === mapId).walks.map((r) => r.startedAt ?? null);
    }, fin.mapId);
    assert.deepEqual(left, [null, null], 'neither walk record has a start time');
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`);
    await page.reload();
    await page.waitForSelector('[data-test="result-header"]', { timeout: 5000 });
    await page.waitForSelector('[data-test="result-panel"]');
    const header = (await page.textContent('[data-test="result-header"]')).replace(/\s+/g, ' ').trim();
    assert.match(header, /^2 walks/, `the header says how many walks: "${header}"`);
    assert.doesNotMatch(header, /·\s*$/, `the header does not end on a dangling dot: "${header}"`);
    const text = await page.textContent('[data-test="process-body"]');
    assert.doesNotMatch(text, /Invalid Date|NaN/);
    // The Edit map tab's bar per walk says no date either, rather than "Invalid Date".
    await page.goto(`${env.appUrl}#/process/${fin.mapId}/edit`); await page.waitForSelector('[data-test="walk-bars"]');
    // Wait for the tab to finish drawing its bars (under load the section can be read mid-draw).
    await page.waitForFunction(() => /Walk 2 · \d/.test(document.querySelector('[data-test="walk-bars"]')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const edit = await page.textContent('[data-test="process-body"]');
    assert.doesNotMatch(edit, /Invalid Date|NaN/);
    assert.match(await page.textContent('[data-test="walk-bars"]'), /Walk 1 · \d/);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
