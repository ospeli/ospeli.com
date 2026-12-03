import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 390, 1280]) {
  test(`KPI tiles show their definition on tap at ${width}px`, async () => {
    const { context, page, errors } = await openPage(env, { width, clock: '2026-11-10T10:00:00Z' });
    const tiles = page.locator('button.kpi');
    assert.equal(await tiles.count(), 7);
    // Issue #32 (behaviour change): "Discharges before noon" is no longer a headline tile. The ward
    // nurse owned it and now owns no KPI, so the tiles keep the library's order. Patient-hours waiting
    // for a bed takes its place; discharge timing is a diagnostic, kept in ospeli_kpi_list, not a tile.
    assert.equal(await page.locator('button[data-kpi="discharges-before-noon"], button[data-kpi="discharge-timing"]').count(), 0);
    const ph = page.locator('button[data-kpi="patient-hours-waiting-bed"]');
    assert.equal(await ph.count(), 1);
    assert.match(await ph.locator('.kpi-value').textContent(), /^\d+ h$/);
    assert.doesNotMatch(await ph.locator('.kpi-target').textContent(), /Off target|On target/, 'no default target');
    const phBox = await ph.boundingBox();
    assert.ok(phBox.x >= 0 && phBox.x + phBox.width <= width && phBox.height >= 44, 'the tile fits and is a 44 px target');
    await ph.click();
    const phText = await page.locator('dialog[open]').textContent();
    assert.match(phText, /90th percentile/);
    assert.match(phText, /Still waiting at the end/);
    // #222: the wait also ends when a patient leaves the emergency department without a ward bed, and
    // the 90th percentile is of the waits that ended in the period.
    assert.match(phText, /Left the emergency department without a ward bed: \d+\./);
    assert.match(phText, /90th percentile of the waits that ended in the period: \d+ h\./);
    assert.match(phText, /counting only the hours inside the period/);
    await page.keyboard.press('Escape');
    await page.click('button[data-kpi="occupancy"]');
    const dlg = page.locator('dialog[open]');
    await dlg.waitFor();
    const text = await dlg.textContent();
    for (const label of ['Counts', 'Out of', 'Leaves out', 'Target', 'Owner', 'Source', 'Period', 'Calculated from']) assert.match(text, new RegExp(label));
    assert.match(text, /of 120\)/);
    const box = await dlg.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, 'dialog fits the screen');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.kpi), 'occupancy', 'focus returns to the tile');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#32: the bed board shows patient-hours waiting, not discharges before noon', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, clock: '2026-11-10T10:00:00Z' });
  await page.evaluate(() => { location.hash = '#/beds'; });
  await page.waitForSelector('button.kpi[data-kpi="patient-hours-waiting-bed"]');
  assert.equal(await page.locator('button.kpi[data-kpi="discharges-before-noon"], button.kpi[data-kpi="discharge-timing"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('KPI values recompute from the event log', async () => {
  const { context, page } = await openPage(env, { clock: '2026-11-10T10:00:00Z' });
  const read = () => page.locator('button[data-kpi="open-work-orders"] .kpi-value').textContent();
  const before = Number(await read());
  await page.evaluate(() => window.ospeli.core.appendEvent({ type: 'asset.fault-reported', subject: 'asset-a1-sink-1', actorRole: 'ward-nurse', data: { workOrder: 'wo-e2e', priority: 'routine', title: 'Blocked sink' } }));
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(Number(await read()), before + 1);
  await context.close();
});
