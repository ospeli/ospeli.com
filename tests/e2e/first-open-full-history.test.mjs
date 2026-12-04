// First open on a cheap phone (swarm 4 Dec): a big log opens in two steps, its last 7 days first and
// the rest after the first screen is drawn (Core.openRecent, app.js readOlderHistory). Once the whole
// history is read, every number on the screen must be the one the whole history gives. Checked on Now
// and on two module pages (Bed board, Engineering), each opened straight from the address bar so it
// is first drawn from the recent part: its KPI tiles equal the KPIs worked out in the page from the
// whole log, and the whole page reads the same as when it is drawn again from the whole history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';
import { seedDevice } from './seed-device.mjs';

let env; let context;
before(async () => {
  env = await startApp();
  context = await env.browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await seedDevice(context, env.base, { opened: true });
});
after(async () => { await context?.close(); await env.close(); });

// What a person reads on the page: every number and word in <main>, minus the parts that say how old
// a reading is (they move with the clock).
const pageText = (page) => page.evaluate(() => {
  const m = document.querySelector('#main').cloneNode(true);
  for (const n of m.querySelectorAll('[data-asof], dialog')) n.remove();
  return m.innerText.replace(/\s+/g, ' ').trim();
});
// The KPI tiles on the page, and the same KPIs worked out here from the whole event log.
const tiles = (page) => page.evaluate(async () => {
  const { kpiContext } = await import('/app/modules/kpi-tiles.js');
  const { computeKpi, formatKpi, kpiById } = await import('/app/core/kpi.js');
  const core = window.ospeli.core;
  const shown = Object.fromEntries([...document.querySelectorAll('#main [data-kpi]')].map((b) => [b.dataset.kpi, b.querySelector('.kpi-value').textContent]));
  const kctx = await kpiContext(core);
  const whole = await core.db.getAll('events');
  const expected = Object.fromEntries(Object.keys(shown).map((id) => [id, formatKpi(kpiById(id), computeKpi(id, kctx.events, kctx.opts).value)]));
  return { shown, expected, events: kctx.events.length, whole: whole.length, partial: core.historyPartial };
});

for (const [route, name] of [['#/home', 'Now'], ['#/beds', 'Bed board'], ['#/engineering', 'Engineering']]) {
  test(`${name}: once the older history is read, every number equals the whole-history value`, { timeout: 300000 }, async () => {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.clock.setFixedTime(new Date());
    await page.goto(`${env.appUrl}${route}`);
    await page.waitForSelector('html[data-ready="true"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.history), 'recent', 'the page was first drawn from the last 7 days only');
    assert.equal(await page.locator('[data-test="history-note"]').count(), 1, 'the top bar says older records are being read');
    await page.waitForSelector('html[data-history="full"]', { timeout: 240000 });
    assert.equal(await page.locator('[data-test="history-note"]').count(), 0, 'and stops saying so when they are read');
    const t = await tiles(page);
    assert.equal(t.partial, false);
    assert.equal(t.events, t.whole, 'the KPIs are worked out from the whole log');
    assert.ok(Object.keys(t.shown).length >= 2, `${name} shows KPI tiles`);
    assert.deepEqual(t.shown, t.expected);
    const afterLoad = await pageText(page);
    // Draw the page again, now that the whole history is in memory, and read it again.
    await page.evaluate(() => { location.hash = '#/me'; });
    await page.waitForSelector('#main #role-select');
    await page.evaluate((r) => { location.hash = r; }, route);
    await page.waitForFunction((r) => document.documentElement.dataset.route === r, route.replace(/\/$/, ''));
    await page.waitForSelector('#main [data-kpi]');
    assert.equal(await pageText(page), afterLoad);
    assert.deepEqual(errors, []);
    await page.close();
  });
}
