// Issue ospeli/ospeli#252 (item 2d of #84): on the bed board, a filter no bed matches and a ward
// with no bed changes were small grey lines. Each now says what empty means on the dashed
// empty-state card, and a filter with no match offers a way back to all beds.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z';
const card = (loc) => loc.evaluate((e) => {
  const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, left: b.left, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
});

for (const width of [360, 390, 1280]) {
  test(`bed board: a filter with no match and a ward with no bed changes say so on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    // Example General Hospital's wards and beds with no bed history yet: every bed is as set up,
    // so the ward has no bed changes and no bed is out of service.
    await page.evaluate(async () => {
      const { generateHospital, currentHour } = await import('./core/generator.js');
      const core = window.ospeli.core; await core.reset();
      const { entities, events, meta } = generateHospital({ end: currentHour(Date.parse(core.now())), modules: false });
      await core.putEntities(entities, 'system', 'Example General Hospital, test');
      await core.appendEvents(events.filter((e) => !/^(bed\.|patient\.)/.test(e.type)), 'system', 'no bed history');
      await core.setMeta('synthetic', true); await core.setMeta('generator', meta); await core.setMeta('setup', 'done');
    });
    await setRole(page, 'bed-manager');
    await page.evaluate(() => { location.hash = '#/beds'; });
    await page.waitForSelector('#main [data-test="bed-grid"] .bed');

    // Recent changes on this ward: none yet.
    const recent = page.locator('#main [data-test="recent"] [data-test="recent-empty"]');
    await recent.waitFor();
    assert.equal(await recent.textContent(), 'No bed changes on this ward yet. Each move of a bed shows here, newest first.');
    let r = await card(recent);
    assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `recent: ${JSON.stringify(r)}`);

    // A filter with no match: out of service.
    await page.locator('.chip-btn[data-filter="oos"]').click();
    await page.waitForFunction(() => document.querySelector('.chip-btn[data-filter="oos"]')?.getAttribute('aria-pressed') === 'true');
    const empty = page.locator('#main [data-test="bed-grid"] [data-test="grid-empty"]');
    await empty.waitFor();
    assert.equal(await empty.locator('p').textContent(), 'No bed on this ward is out of service. Pick "All beds" to see every bed again.');
    r = await card(empty);
    const grid = await page.locator('#main [data-test="bed-grid"]').evaluate((g) => g.getBoundingClientRect().width);
    assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `grid: ${JSON.stringify(r)}`);
    assert.ok(r.right - r.left >= grid - 1, `the card spans the grid: ${r.right - r.left} of ${grid}`);
    const all = empty.locator('button[data-test="show-all-beds"]');
    assert.equal(await all.textContent(), 'Show all beds');
    assert.ok((await all.evaluate((b) => b.getBoundingClientRect().height)) >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);

    // The button brings every bed back.
    await all.click();
    await page.waitForFunction(() => document.querySelector('.chip-btn[data-filter="all"]')?.getAttribute('aria-pressed') === 'true');
    assert.equal(await empty.count(), 0);
    assert.ok(await page.locator('#main [data-test="bed-grid"] .bed').count() > 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
