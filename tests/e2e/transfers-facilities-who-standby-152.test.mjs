// Issue #152 (Expert panel, 20 Nov), swarm 4 Dec run 6, on screen. Transfers point 1: beside the
// on-time pickup figures, one line says which roles recorded the requester's reasons left out.
// Facilities point 1: ending a power outage offers one pick, did the standby supply carry the load,
// and the manager's outage hours show power hours with no supply apart from hours on standby.
// Phone and desktop widths; 44 px targets and 15 px text on the phone; no sideways scroll.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const px = async (page, sel) => (await (await page.waitForFunction((s) => { const e = document.querySelector(s); const v = e && e.isConnected ? parseFloat(getComputedStyle(e).fontSize) : NaN; return Number.isFinite(v) ? v : null; }, sel)).jsonValue());

for (const width of [360, 390, 1280]) {
  test(`#152 transfers 1: the coordinator sees which roles recorded the requester's reasons left out (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: '2026-11-10T14:00:00Z', path: '#/transfers', touch: width < 500 });
    await setRole(page, 'transport-coordinator');
    await page.evaluate(() => { location.hash = '#/transfers/board'; });
    await page.locator('[data-kpi="on-time-pickup"]').waitFor();
    const board = await cmd(page, 'ospeli_transfers_board', {}, 'transport-coordinator');
    const k = board.kpis.find((x) => x.id === 'on-time-pickup');
    assert.ok(k.leftOut > 0, 'the example hospital has journeys left out for a requester\'s reason');
    const line = page.locator('[data-kpi="on-time-pickup"] [data-test="left-out-by"]');
    await line.waitFor();
    const want = `The requester's reasons were recorded by: ${k.leftOutBy.map((r) => `${r.roleName} ${r.count}`).join(', ')}.`;
    assert.equal((await line.textContent()).trim(), want);
    assert.match(want, /Transport coordinator \d+/);
    assert.ok(await px(page, '[data-kpi="on-time-pickup"] [data-test="left-out-by"]') >= 15, 'the line is 15 px or more');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

const CLOCK = '2026-11-19T14:00:00Z';
async function facilitiesAs(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.fac');
    if (location.hash === '#/facilities') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/facilities';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.fac'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('.page-head'); }, role);
}

for (const width of [360, 390, 1280]) {
  test(`#152 facilities 1: ending a power outage asks whether standby carried the load, and the manager sees hours with no supply apart (${width}px)`, async () => {
    const touch = width < 500;
    const { context, page, errors } = await openPage(env, { width, height: 844, touch, clock: CLOCK, path: '#/facilities' });
    const started = await cmd(page, 'ospeli_facilities_outage_start', { utility: 'power', placeId: 'bld-main-a', cause: 'outside-supply', startedMinutesAgo: 30 }, 'estates-tech');
    await facilitiesAs(page, 'estates-tech');
    const row = page.locator(`[data-test="open-outage"][data-outage="${started.outageId}"]`);
    await row.locator('[data-test="outage-end"]').click();
    const picks = row.locator('[data-test="end-standby"] button');
    assert.deepEqual(await picks.evaluateAll((xs) => xs.map((x) => x.dataset.value)), ['yes', 'partly', 'no', 'none-here']);
    assert.deepEqual(await picks.evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-pressed'))), ['false', 'false', 'false', 'false'], 'nothing is picked in advance');
    if (touch) {
      const small = await picks.evaluateAll((xs) => xs.map((x) => x.getBoundingClientRect().height).filter((v) => v < 44));
      assert.deepEqual(small, [], 'every standby pick is 44 px or taller');
      assert.ok(await px(page, '[data-test="end-standby"] button') >= 15, 'the picks are 15 px or more');
    }
    await row.locator('[data-test="end-standby"] [data-value="no"]').click();
    await row.locator('[data-test="end-save"]').click();
    await page.waitForFunction(() => /Saved: Power outage ended/.test(document.querySelector('.fac')?.textContent || ''));
    const ended = await page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type === 'facilities.outage-ended').at(-1));
    assert.equal(ended.data.standby, 'no');

    await facilitiesAs(page, 'facilities-manager');
    const split = page.locator('[data-test="hours"] [data-utility="power"] [data-test="standby-split"]');
    await split.waitFor();
    assert.match(await split.textContent(), /30 min no supply/);
    assert.ok(await px(page, '[data-test="hours"] [data-utility="power"] [data-test="standby-split"]') >= 15, 'the split is 15 px or more');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
