// ospeli/ospeli#245: on screen, the walk-by-walk table marks an off-list step after the visit
// "After the visit. Not in the totals." as it marks a list step after the visit. The table card is
// drawn in a real browser from a synthetic repeat walk at no real site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('#245: the off-list row after the visit says "After the visit. Not in the totals." on screen', async () => {
  for (const width of [360, 390, 1280]) {
    const page = await env.browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(`${env.base}/app/modules/`).catch(() => {});
    const out = await page.evaluate(async () => {
      const { resultModel, tableCard } = await import('/app/modules/result-view.js');
      const list = [{ id: 's1', name: 'Arrived', role: 'Patient' }, { id: 's2', name: 'Scan', role: 'Imaging staff' }];
      const rec = (id, extra) => ({ id, startedAt: '2026-12-01T09:00:00Z', steps: [
        { stepId: 's1', waitSec: 60, workSec: 120 }, { stepId: 's2', waitSec: 300, workSec: 240 },
        ...(extra ? [{ name: 'Courier booked', role: 'Porter', waitSec: 900, workSec: 60, afterVisit: true }] : [])] });
      const model = resultModel({ m: { id: 'map-1', title: 'Outpatient CT' }, rg: { walks: [{}, {}] }, records: [rec('w1', false), rec('w2', true)], list, day: () => 'Tue 1 Dec', clock: () => '09:00' });
      document.body.replaceChildren(tableCard(model));
      const row = document.querySelector('tr[data-row="extra"]');
      return { note: row?.querySelector('[data-test="after-visit-row"]')?.textContent || null, cell: row?.querySelectorAll('td')[1]?.textContent || null };
    });
    assert.equal(out.note, 'After the visit. Not in the totals.', `at ${width} px`);
    assert.match(out.cell, /^15 min after the visit · took 1 min/, `at ${width} px`);
    await page.close();
  }
});
