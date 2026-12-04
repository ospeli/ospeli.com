// ospeli/ospeli#255 (child of #165): on a phone the dock floats over the foot of the screen. With
// nothing scrolled, the transport assistant's "Take this one instead" buttons on Cleaning and
// transport (My team's jobs) must each be wholly above the dock's top (the raised Walk button
// included) or wholly below the first screen, never half under the dock; a tap at the centre of one
// on screen lands on it, not on the dock. The job's main button stays clear of the dock too. At
// 1280 by 800 the dock is a rail beside the page. Fictional data only (Example General Hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';

// Each element's box, the dock's top (Infinity when the dock is not over the page) and whether a tap
// at the element's centre would hit it.
const look = (page, sel) => page.locator(sel).evaluateAll((els) => {
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none') {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  return els.map((el) => {
    const r = el.getBoundingClientRect();
    const cy = r.top + r.height / 2;
    const onScreen = cy >= 0 && cy < innerHeight; // its centre is on the first screen
    const hit = onScreen ? document.elementFromPoint(r.left + r.width / 2, cy) : null;
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), dockTop: Math.round(dockTop), vh: innerHeight, scrollY,
      onScreen, onIt: !!hit && (hit === el || el.contains(hit)), hit: hit ? `${hit.tagName}.${hit.className}` : null };
  });
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  const at = `${width}x${height}`;
  test(`${at}: the transport assistant's "Take this one instead" buttons are wholly above the dock or below the first screen, and the job's button is clear of the dock (#255)`, async () => {
    const touch = width < 900;
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, path: '' });
    await setRole(page, 'porter');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'porter');
    await page.evaluate(() => { location.hash = '#/support'; });
    await page.waitForSelector('.sup[data-role="porter"] [data-test="next-job"][data-mode="next"] [data-test="main-action"]');
    await page.waitForSelector('[data-test="take-instead"]');
    await page.evaluate(() => window.scrollTo(0, 0));

    const [main] = await look(page, '[data-test="next-job"] [data-test="main-action"]');
    assert.equal(main.scrollY, 0, 'nothing was scrolled');
    assert.ok(main.top >= 0 && main.bottom <= Math.min(main.dockTop, main.vh), `the job's button ends at ${main.bottom} px, at or above the dock's top (${main.dockTop} px)`);
    assert.ok(main.onIt, `a tap at the job's button's centre lands on it, not on ${main.hit}`);

    const rows = await look(page, '[data-test="take-instead"]');
    assert.ok(rows.length >= 2, `other waiting jobs offer "Take this one instead" (${rows.length})`);
    rows.forEach((m, i) => {
      const what = `"Take this one instead" ${i + 1} (${m.top} to ${m.bottom} px, dock top ${m.dockTop}, screen ${m.vh})`;
      const above = m.bottom <= m.dockTop; // with no dock over the page (a rail), any spot is clear of it
      const below = m.top >= m.vh;
      assert.ok(above || below, `${what} is wholly above the dock's top or wholly below the first screen`);
      if (m.onScreen) assert.ok(m.onIt, `${what}: a tap at its centre lands on it, not on ${m.hit}`);
    });
    // The button still asks once, from where it is.
    const first = rows.findIndex((m) => m.onScreen);
    if (first >= 0) {
      const b = page.locator('[data-test="take-instead"]').nth(first);
      if (touch) await b.tap(); else await b.click();
      await page.waitForSelector('[data-test="confirm-take"]');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
