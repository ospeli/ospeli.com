// First open on a cheap phone (swarm 4 Dec, ospeli/ospeli#303, #6): Now is drawn before the event
// log is in and fills its counts in after. Once the page is ready, every number on it must be the
// one a page drawn with the whole log already in gives (the way Now was always drawn before): the
// key number tiles, the flow strip, what needs you, events logged and audit entries. Checked on a
// first visit (the example hospital's events made after the first screen), on an opened device
// (the stored log read after the first screen), and on two module pages opened straight from the
// address bar (from the full-history check on perf/first-open-b). The clock is fixed so the page
// reads the same on both draws.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, chooseDepartment } from './helpers.mjs';

const FIXED = new Date('2026-12-01T10:20:00.000Z');
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function phone() {
  const context = await env.browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => {
    window.__OSPELI_TEST__ = true;
    // Whether the page said "still counting" before the log was in (set before any page script runs).
    window.__counting = false;
    new MutationObserver(() => { if (document.querySelector('[data-counting]')) window.__counting = true; })
      .observe(document, { childList: true, subtree: true });
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(FIXED);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { context, page, errors };
}

// What a person reads on the page: every number and word in <main>, minus the dialogs.
const pageText = (page) => page.evaluate(() => {
  const m = document.querySelector('#main').cloneNode(true);
  for (const n of m.querySelectorAll('dialog')) n.remove();
  return m.textContent.replace(/\s+/g, ' ').trim();
});
// The KPI tiles on the page, and the same KPIs worked out here from what the storage holds.
const tiles = (page) => page.evaluate(async () => {
  const { kpiContext } = await import('/app/modules/kpi-tiles.js');
  const { computeKpi, formatKpi, kpiById } = await import('/app/core/kpi.js');
  const core = window.ospeli.core;
  const shown = Object.fromEntries([...document.querySelectorAll('#main [data-kpi]')].map((b) => [b.dataset.kpi, b.querySelector('.kpi-value').textContent]));
  const kctx = await kpiContext(core);
  const stored = await core.db.getAll('events');
  const expected = Object.fromEntries(Object.keys(shown).map((id) => [id, formatKpi(kpiById(id), computeKpi(id, stored, kctx.opts).value)]));
  return { shown, expected, read: kctx.events.length, stored: stored.length };
});
// Draw the page again, now that the whole log is in, and read it again.
async function redraw(page, route) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('#main #role-select');
  await page.evaluate((r) => { location.hash = r; }, route);
  await page.waitForFunction((r) => document.documentElement.dataset.route === r, route);
  await page.waitForSelector('#main [data-kpi]');
  await page.waitForFunction(() => !document.querySelector('#main [data-counting]'));
  return pageText(page);
}
async function sameAsRedrawn(page, route, name) {
  const t = await tiles(page);
  assert.equal(t.read, t.stored, `${name}: the KPIs are worked out from the whole stored log`);
  assert.ok(Object.keys(t.shown).length >= 2, `${name} shows KPI tiles`);
  assert.deepEqual(t.shown, t.expected, `${name}: every tile equals the KPI from the whole log`);
  assert.equal(await page.locator('#main [data-counting]').count(), 0, `${name}: nothing still counting once ready`);
  const first = await pageText(page);
  assert.equal(await redraw(page, route), first, `${name}: the page reads the same drawn again with the whole log in`);
}

test('Now on a first visit: once ready, every number equals Now drawn again with the whole log in', { timeout: 300000 }, async () => {
  const { context, page, errors } = await phone();
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__counting), true, 'Now was first drawn before the log was in');
  await sameAsRedrawn(page, '#/home', 'Now (first visit, no department yet)');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Now on an opened device (Wards): once ready, every number equals Now drawn again with the whole log in', { timeout: 300000 }, async () => {
  const { context, page, errors } = await phone();
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await chooseDepartment(page, 'wards');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  assert.equal(await page.evaluate(() => window.__counting), true, 'Now was first drawn before the stored log was read');
  assert.equal(await page.locator('#main [data-test="flow-strip"]').count(), 1, 'the Wards flow strip is on the page');
  await sameAsRedrawn(page, '#/home', 'Now (opened device, Wards)');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [route, name] of [['#/beds', 'Bed board'], ['#/engineering', 'Engineering']]) {
  test(`${name} opened straight from the address bar on a first visit: every number is from the whole log`, { timeout: 300000 }, async () => {
    const { context, page, errors } = await phone();
    await page.goto(`${env.appUrl}${route}`);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
    await sameAsRedrawn(page, route, name);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
