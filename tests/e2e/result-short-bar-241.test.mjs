// ospeli/ospeli#241 (split from #192 item 4c): a very short walk's bar is drawn at its true width on
// the shared time scale. Walks of 40 min and 1 min of one map: the 1-minute bar is 2.5% of the
// 40-minute bar, never the old 8% floor (which read as about 3 min). Phone and desktop widths.
// Synthetic imaging visit at no real site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Walk 1: 40 min (2400 s). Walk 2, the same map: 1 min (60 s).
const LONG = [{ name: 'Checked in', role: 'Reception', wait: 0, work: 600 }, { name: 'Scan', role: 'Imaging staff', wait: 900, work: 900 }];
const SHORT = [{ wait: 0, work: 30 }, { wait: 10, work: 20 }];

for (const width of [360, 390, 1280]) {
  test(`${width} px: walks of 40 min and 1 min, the short bar is 2.5% as wide as the long one`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 600 ? 800 : 900, path: '#/process', touch: width < 600, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-02T09:00:00Z', department: 'imaging' });
    const fin = await walkIt(page, LONG, { title: 'Outpatient scan' });
    await page.clock.fastForward(3600 * 1000);
    await walkIt(page, SHORT, { mapId: fin.mapId });
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="bar-walk"]');
    const bars = await page.$$eval('[data-test="bar-walk"]', (bs) => bs.map((b) => ({ sec: Number(b.dataset.sec), w: b.getBoundingClientRect().width })));
    assert.equal(bars.length, 2);
    assert.deepEqual(bars.map((b) => b.sec), [2400, 60], 'the walks are 40 min and 1 min');
    const ratio = bars[1].w / bars[0].w;
    assert.ok(Math.abs(ratio - 0.025) < 0.005, `the 1-minute bar is ${(100 * ratio).toFixed(1)}% of the 40-minute bar: it should be 2.5%`);
    assert.ok(bars[1].w >= 3, `the 1-minute bar is still visible (${bars[1].w.toFixed(1)} px)`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
