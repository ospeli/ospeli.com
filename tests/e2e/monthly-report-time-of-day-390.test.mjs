// The monthly report (P19, ospeli/ospeli#356) reads before and after with the dated walk chart's
// verdict, so the time-of-day line (ospeli/ospeli#390) prints on it too, and the page stays one A4.
// Example Polyclinic's month of example data with the marked map's walks moved to 09:05 before the
// mark and 15:05 after it (same dates, same step times). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z';
const LINE = 'Before and after were walked at different times of day';
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;

for (const month of ['2026-11', '2026-12']) {
  test(`${month}: mornings before the mark, afternoons after: the report says so and still prints on one A4 page`, async () => {
    const { context, page, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate((m) => { location.hash = `#/month-report?month=${m}`; }, month);
    await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
    assert.doesNotMatch(await page.innerText('[data-part="before-after"]'), new RegExp(LINE), 'the example month is a mixed spread: no line');
    const moved = await page.evaluate(async () => {
      const core = window.ospeli.core;
      const meta = await core.getMeta('process-maps', null);
      let n = 0;
      const maps = meta.maps.map((m) => {
        if (!(Number.isInteger(m?.changeAfterWalk) && m.changeAfterWalk > 0)) return m;
        n += 1;
        return { ...m, walks: m.walks.map((r, i) => { const d = new Date(r.startedAt); /* 09:05 and 15:05 on the site's clock, the one a walk's time of day is read on since 25 Dec 2026 */ d.setUTCHours(i < m.changeAfterWalk ? 13 : 19, 5, 0, 0); return { ...r, startedAt: d.toISOString() }; }) };
      });
      await core.setMeta('process-maps', { ...meta, maps });
      return n;
    });
    assert.ok(moved >= 1);
    await page.reload();
    await page.waitForSelector('[data-test="month-report"] [data-part="action"]');
    const ba = (await page.innerText('[data-part="before-after"]')).replace(/\s+/g, ' ');
    assert.ok(ba.includes(`${LINE}: the walks before the mark in the morning, the walks after it in the afternoon.`), ba);
    await page.fill('#mr-sentence', 'Open the second desk window at 08:15 on clinic mornings');
    await page.click('[data-test="mr-save"]');
    await page.waitForSelector('[data-test="mr-saved"]');
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
    assert.equal(pdfPages(pdf), 1, 'one A4 page');
    if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/chart-time-of-day/month-report-${month}-print.png`, fullPage: true }); // only when asked
    assert.deepEqual(errors, []);
    await context.close();
  });
}
