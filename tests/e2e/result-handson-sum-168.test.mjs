// ospeli/ospeli#168 (marketer, 28 Nov, point 2): on the Result each step's hands-on time was
// rounded alone, so eight rows of 2 min 30 s read "3 min" each beside a total of "20 min". A row's
// hands-on now follows the rule a wait follows (#228): its seconds under 5 minutes, whole minutes
// from 5 minutes up, so the rows and the total read as one sum. Synthetic imaging visit at no real
// site, made through the commands; the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => s.replace(/\s+/g, ' ').trim();
// Eight made-up steps, each 2 min 30 s hands-on after a 1 min wait: 20 min hands-on in all.
const NAMES = ['Checked in', 'Registered', 'Safety questions', 'Changed into gown', 'Cannula or prep', 'Scan', 'Images checked', 'Discharge talk'];
const ROLES = ['Reception', 'Reception', 'Imaging staff', 'Imaging staff', 'Radiology nurse', 'Imaging staff', 'Imaging staff', 'Radiology nurse'];
const STEPS = NAMES.map((name, i) => ({ name, role: ROLES[i], wait: 60, work: 150 }));

for (const [width, height, touch] of [[360, 740, true], [390, 844, true], [1280, 800, false]]) {
  test(`${width} px: eight rows of 2 min 30 s hands-on read as the 20 min total, never "3 min" each`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-04T09:00:00Z', department: 'imaging' });
    // The clock stands still between taps, so each step is exactly 2 min 30 s (no stray seconds from the test's own run time).
    await page.clock.pauseAt(new Date('2026-12-04T09:05:00Z'));
    const fin = await walkIt(page, STEPS, { title: 'Outpatient scan' });
    await page.clock.resume();
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const rows = await page.$$eval('[data-test="result-table"] tbody tr', (trs) => trs.map((tr) => (tr.querySelector('td')?.textContent || '').replace(/\s+/g, ' ').trim()));
    const timed = rows.filter((r) => /hands-on|· /.test(r) && !/clock started/i.test(r));
    assert.ok(timed.length >= 7, JSON.stringify(rows));
    for (const r of timed) {
      assert.doesNotMatch(r, /· 3 min\b/, `a row's 2 min 30 s is not rounded alone to 3 min: ${r}`);
      assert.match(r, /· 2 min 30 s\b/, r);
    }
    // The total the rows sit beside.
    const totals = flat(await page.textContent('[data-test="walk-totals"]'));
    assert.match(totals, /· 20 min hands-on$/, totals);
    // One sum: the rows' hands-on, as shown, add up to the total shown beside them.
    const shown = timed.map((r) => r.match(/· (?:(\d+) min)? ?(?:(\d+) s)?$/)).reduce((n, m) => n + 60 * (+m[1] || 0) + (+m[2] || 0), 0);
    assert.equal(shown, 8 * 150, `rows add up to the 20 min total: ${JSON.stringify(timed)}`);
    // Copy as text says the rows the same way.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.click('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.doesNotMatch(copied, /wait 1 min · 3 min/, copied);
    assert.match(copied, /wait 1 min · 2 min 30 s/, copied);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
