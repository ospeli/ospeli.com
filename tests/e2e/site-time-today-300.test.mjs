// ospeli/ospeli#300 on a screen (swarm lane C run 7, 4 Dec 2026): the facilities waste screen's
// "Recorded today (N)" count follows the site's own clock, not the device's and not the older fixed
// offset. The site names America/New_York; the phone is set to Asia/Tokyo. The clock is pinned at
// 04:30Z on 20 Nov 2026: 23:30 on 19 Nov at the site (winter time, -5 h), 13:30 on 20 Nov on the
// phone. Two collections are recorded at 22:30 and 23:15 site time, so they are "today" at the site.
// The count is checked against a recount from the stored event log done here (from midnight on
// 19 Nov at the site, 05:00Z, written by hand), at 360 and 390 px, and again after an offline reload.
// Synthetic data only: the fictional example site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T04:30:00Z';
const SITE_MIDNIGHT = '2026-11-19T05:00:00.000Z'; // 00:00 on 19 Nov in New York, by hand

async function go(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.fac');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/facilities/waste') location.hash = '#/today';
    setTimeout(() => { location.hash = '#/facilities/waste'; }, 0);
  });
  await page.waitForFunction(() => {
    const x = document.querySelector('.fac');
    return x && !x.dataset.stale && x.dataset.screen === 'waste' && x.querySelector('[data-test="waste-today"]');
  });
}
const shown = async (page) => Number((await page.locator('[data-test="waste-today"] h2').textContent()).match(/Recorded today \((\d+)\)/)?.[1]);
const recount = (page) => page.evaluate(async (since) => {
  const evs = await window.ospeli.core.events({ type: 'facilities.waste-recorded' });
  const now = new Date().toISOString();
  return evs.filter((e) => e.at >= since && e.at <= now).length;
}, SITE_MIDNIGHT);

for (const width of [360, 390]) {
  test(`at ${width} px on a phone in Tokyo, "Recorded today" counts the waste recorded since midnight at a New York site, and again after an offline reload`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: true, clock: CLOCK, timezoneId: 'Asia/Tokyo', path: '#/facilities' });
    assert.equal(await page.evaluate(() => new Date().getTimezoneOffset()), -540, 'the phone is on Tokyo time');
    // The site names its zone (no screen sets it yet: it comes from the site record, as on the branch).
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const site = (await core.listEntities('site'))[0];
      await core.putEntity({ ...site, timeZone: 'America/New_York' }, 'coo');
    });
    // Two collections, 60 and 15 minutes ago: 22:30 and 23:15 on 19 Nov at the site.
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core;
      const who = { type: 'human', role: 'facilities-assistant' };
      await runCommand(core, 'ospeli_facilities_waste_record', { placeId: 'bld-main-b', stream: 'sharps', outcome: 'collected', containers: 2, minutesAgo: 60 }, who);
      await runCommand(core, 'ospeli_facilities_waste_record', { placeId: 'dept-emergency', stream: 'infectious', outcome: 'collected', containers: 3, minutesAgo: 15 }, who);
    });
    await go(page, 'facilities-assistant');
    const expected = await recount(page);
    assert.ok(expected >= 2, `the log holds at least the two new records since site midnight (saw ${expected})`);
    assert.equal(await shown(page), expected, 'the count on the screen equals the recount from the log in site time');

    // Offline reload: no network, the page is opened again from the phone's own copy.
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await go(page, 'facilities-assistant');
    assert.equal(await page.evaluate(async () => (await window.ospeli.core.listEntities('site'))[0].timeZone), 'America/New_York', 'the site zone is kept');
    assert.equal(await recount(page), expected, 'the stored log is the same after reload');
    assert.equal(await shown(page), expected, 'the count on the screen is the same after reload');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}
