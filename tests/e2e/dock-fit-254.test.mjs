// ospeli/ospeli#254, #255, #256 (items 1b to 1d of #165): on a phone the dock floats over the foot of
// the screen. A control on the first screen must be wholly above the dock's top (the raised Walk
// button included) or wholly below the first screen, never half under the dock, and a tap at its
// centre, when it is on screen, must land on it. Checked without scrolling at 360 by 640 and 390 by
// 844; at 1280 by 800 the dock is a rail beside the page and a tap at each centre lands on the control.
// #254 the pharmacy manager's guide switch; #255 the transport assistant's first "Take this one
// instead" (and the job's own button stays clear); #256 Engineering's sort and filter buttons, as the
// facilities technician and as the facilities manager. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';

// Each matching element: where it is, where the dock starts (Infinity when the dock is a rail, not
// over the page), and whether a tap at its centre lands on it.
const look = (page, sel) => page.locator(sel).evaluateAll((els) => els.map((el) => {
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none') {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  const onScreen = r.top < innerHeight && r.bottom > 0;
  const hit = onScreen ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
  return {
    name: el.textContent.trim().slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
    dockTop: Math.round(dockTop), vh: innerHeight, scrollY, onScreen, onIt: !!hit && (hit === el || el.contains(hit)), hit: hit ? `${hit.tagName}.${hit.className}` : null,
  };
}));
function clear(all, what) {
  assert.ok(all.length >= 1, `${what}: found`);
  for (const m of all) {
    const name = `${what} "${m.name}"`;
    assert.equal(m.scrollY, 0, `${name}: nothing was scrolled`);
    assert.ok(m.height >= 44, `${name} is still ${m.height} px tall`);
    const above = m.top >= 0 && m.bottom <= Math.min(m.dockTop, m.vh);
    const below = m.top >= m.vh;
    if (m.dockTop === Infinity) { // a rail beside the page: the foot of the screen is ordinary scrolling
      if (above) assert.ok(m.onIt, `${name}: a tap at its centre lands on it, not on ${m.hit}`);
      continue;
    }
    assert.ok(above || below, `${name} (${m.top} to ${m.bottom} px) is wholly above the dock's top (${m.dockTop} px) or wholly below the first screen (${m.vh} px); ${Math.max(0, Math.min(m.bottom, m.vh) - Math.max(m.top, m.dockTop))} px are under the dock`);
    if (m.onScreen) assert.ok(m.onIt, `${name}: a tap at its centre lands on it, not on ${m.hit}`);
  }
}

async function openAs(width, height, role, hash, ready) {
  const opened = await openPage(env, { width, height, touch: width < 900, clock: CLOCK });
  const { page } = opened;
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForSelector(ready);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  return opened;
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  const at = `${width}x${height}`;

  test(`${at}: Pharmacy, the manager's guide switch is not half under the dock (#254)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'pharmacy-manager', '#/pharmacy', '[data-test="guide"] [data-test="guide-switch"]');
    clear(await look(page, '[data-test="guide-switch"]'), 'the guide switch');
    // The guide and where the time goes are both still on the Turnaround screen.
    assert.equal(await page.locator('[data-test="stages"]').count(), 1);
    assert.equal(await page.locator('[data-test="guide"] h2').textContent(), 'Guide');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${at}: Cleaning and transport, the transport assistant's "Take this one instead" and the job's button are not half under the dock (#255)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'porter', '#/support', '[data-test="next-job"] [data-test="main-action"]');
    assert.ok(await page.locator('[data-test="take-instead"]').count() >= 2, 'other jobs to take instead');
    // The first other job's button, the one the first screen reaches: further rows move with the data.
    clear((await look(page, '[data-test="take-instead"]')).slice(0, 1), 'the first "Take this one instead"');
    clear(await look(page, '[data-test="next-job"] [data-test="main-action"]'), 'the job\'s button');
    // A tap still asks once before taking another job.
    const first = page.locator('[data-test="take-instead"]').first();
    const job = await first.evaluate((b) => b.closest('[data-task]').dataset.task);
    await first.evaluate((b) => b.click());
    assert.equal(await page.locator(`[data-task="${job}"] [data-test="confirm-take"]`).count(), 1, 'asks once');
    assert.deepEqual(errors, []);
    await context.close();
  });

  for (const role of ['estates-tech', 'facilities-manager']) {
    test(`${at}: Engineering, every sort and filter button is not half under the dock, as ${role} (#256)`, async () => {
      const { context, page, errors } = await openAs(width, height, role, '#/engineering', '.wo-controls [data-filter]');
      clear(await look(page, '.wo-controls [data-filter]'), 'the filter');
      clear(await look(page, '.wo-controls [data-sort]'), 'the sort');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}
