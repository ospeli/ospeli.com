// Issue ospeli/ospeli#3: the example hospital is made once, up to the hour it was opened. Opened
// again days later, the key numbers must not pass for current: they are worked out up to the
// example's last event and say so, in plain words beside the tiles.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MADE = '2026-11-10T10:00:00Z';
const LATER = '2026-11-20T10:00:00Z'; // ten days on

for (const width of [360, 390, 1280]) {
  test(`example data opened ten days later is labelled and not shown as current at ${width}px`, async () => {
    const { context, page, errors } = await openPage(env, { width, clock: MADE, timezoneId: 'UTC', locale: 'en-GB' });
    // Fresh example data: no notice, numbers are current.
    assert.equal(await page.locator('[data-test="kpi-stale"]').count(), 0);
    // The line over the tiles names the ones counted at one moment, not "Last 7 days" (night list 2 item 2).
    assert.match(await page.locator('[data-test="now-keys"] [data-test="kpi-period"]').textContent(), /^Bed occupancy, open work orders and late work orders are counts now; the others cover the last 7 days\./);
    await page.clock.setSystemTime(new Date(LATER));
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    const note = page.locator('[data-test="now-keys"] [data-test="kpi-stale"]');
    assert.equal(await note.count(), 1, 'a notice beside the key numbers');
    const text = await note.textContent();
    assert.match(text, /Example data up to 10 Nov/);
    assert.match(text, /not current/i);
    // The 7-day numbers are worked out up to the example's last event, so they are not blank.
    for (const id of ['patient-hours-waiting-bed', 'alos', 'bed-turnaround']) {
      assert.notEqual(await page.locator(`button[data-kpi="${id}"] .kpi-value`).textContent(), 'No data', `${id} has data`);
    }
    // A point-in-time number says when it was true, not "now".
    await page.click('button[data-kpi="occupancy"]');
    const dlg = page.locator('dialog[open]');
    await dlg.waitFor();
    const period = await dlg.textContent();
    assert.match(period, /At 10\/11\/2026/);
    assert.doesNotMatch(period, /20\/11\/2026/);
    await page.keyboard.press('Escape');
    // Readable and inside the screen.
    const box = await note.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, 'notice fits the screen');
    assert.ok(await note.evaluate((e) => parseFloat(getComputedStyle(e).fontSize) >= 15), 'text at least 15 px');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
