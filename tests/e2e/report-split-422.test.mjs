// ospeli/ospeli#422 on screen: the monthly report's clinic wait line splits each site at its own walk
// map's change, "Both sites" names the dates it used, and Clinic day's week view names the same date
// for the same map. Example Polyclinic (P21) with the clock on Fri 29 Jan 2027, and two made-up walk
// maps put on the phone: Central's first walk after its change on 12 Jan, Riverside's on 19 Jan.
// Screenshots of the report part at 360, 390 and 1280 px when OSPELI_SHOTS names a folder.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
const CLOCK = '2027-01-29T14:20:00Z'; // Friday 10:20 at the example site (UTC-4)

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const STEPS = [{ id: 's1', name: 'Registration', role: 'clerk' }, { id: 's2', name: 'Seen by a doctor', role: 'doctor' }];
function map(id, title, days, after, siteId) {
  const walks = days.map((d, i) => ({ id: `${id}-w${i + 1}@dev-1`, startedAt: `${d}T13:00:00.000Z`, finishedAt: `${d}T15:00:00.000Z`,
    steps: [{ stepId: 's1', waitSec: 300, workSec: 120 }, { stepId: 's2', waitSec: i < after ? 2400 : 900, workSec: 600 }] }));
  return { id, title, revision: 1, today: STEPS, proposed: STEPS, walks, walk: walks.at(-1), changeAfterWalk: after, siteId };
}
const MAPS = { guideOn: true, nextId: 3, maps: [
  map('map-001', 'Clinic visit (Central)', ['2027-01-05', '2027-01-07', '2027-01-09', '2027-01-12', '2027-01-14'], 3, 'site-central'),
  map('map-002', 'Clinic visit (Riverside)', ['2027-01-06', '2027-01-08', '2027-01-13', '2027-01-15', '2027-01-19', '2027-01-21'], 4, 'site-riverside'),
] };

for (const [width, height] of [[1280, 900], [390, 844], [360, 800]]) {
  test(`done_when (#422) at ${width} px: each site at its own change date; both sites name theirs; the week view names the same dates`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(async (maps) => { await window.ospeli.core.setMeta('process-maps', maps); }, MAPS);
    await page.evaluate(() => { location.hash = '#/month-report?month=2027-01'; });
    await page.waitForSelector('[data-test="mr-clinic-wait"]');
    const cw = await page.innerText('[data-test="mr-clinic-wait"]');
    assert.match(cw, /Central site \d+ min → \d+ min \(before: up to 9 Jan; after: from 12 Jan\)/, cw);
    assert.match(cw, /Riverside site \d+ min → \d+ min \(before: up to 15 Jan; after: from 19 Jan\)/, cw);
    assert.match(cw, /Both sites \d+ min → \d+ min \(before: up to 9 Jan, before either site's change; after: from 19 Jan, once both had changed\)/, cw);
    const p2 = await page.innerText('[data-part="before-after"]');
    assert.match(p2, /Clinic visit \(Central\): change marked after walk 3; first walk after the change: 12 Jan\./);
    assert.match(p2, /Clinic visit \(Riverside\): change marked after walk 4; first walk after the change: 19 Jan\./);
    if (width < 1000) {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
      const small = await page.evaluate(() => [...document.querySelectorAll('#main button, #main a, #main input')]
        .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)));
      assert.deepEqual(small, [], '44 px targets');
      const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-test="mr-clinic-wait"]')).fontSize));
      assert.ok(fs >= 15, `clinic wait text ${fs} px`);
    }
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('[data-part="before-after"]').screenshot({ path: `${SHOTS}/report-split-422-${width}.png` }); }

    // Clinic day's week view, same phone: the same day for the same map.
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="sw-change"]');
    const sw = await page.innerText('[data-test="sw-change"]');
    assert.match(sw, /Clinic visit \(Central\), \S+ 12 Jan \(week \d\)/, sw);
    assert.match(sw, /Clinic visit \(Riverside\), \S+ 19 Jan \(week \d\)/, sw);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
