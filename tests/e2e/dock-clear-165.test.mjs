// ospeli/ospeli#165 (Transfers, Engineering, Feedback and Cleaning): on a phone the dock floats over
// the foot of the screen, so a first-screen main action must end at or above the TOP of the dock (the
// raised Walk button included), not the bottom of the screen, and a tap at its centre must land on it,
// not on Walk. Checked without scrolling at 360 by 640 and 390 by 844; at 1280 by 800 the dock is a
// rail beside the page and the tap still lands on the button. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';

// Where the element is, where the dock starts (Infinity when the dock is a rail, not over the page),
// and what a tap at the element's centre would hit.
const look = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none') {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), dockTop: Math.round(dockTop), vh: innerHeight, scrollY, onIt: !!hit && (hit === el || el.contains(hit)), hit: hit ? `${hit.tagName}.${hit.className}` : null };
});
function clear(m, what) {
  assert.equal(m.scrollY, 0, `${what}: nothing was scrolled`);
  assert.ok(m.top >= 0 && m.bottom <= Math.min(m.dockTop, m.vh), `${what} ends at ${m.bottom} px, at or above the dock's top (${m.dockTop} px)`);
  assert.ok(m.onIt, `${what}: a tap at its centre lands on it, not on ${m.hit}`);
}

async function openAs(width, height, role, hash, ready) {
  const opened = await openPage(env, { width, height, touch: width < 900, clock: CLOCK, path: '' });
  const { page } = opened;
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForSelector(ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  return opened;
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  const at = `${width}x${height}`;

  test(`${at}: Transfers, the driver's vehicles and then "Arrived at pickup" are clear of the dock, and a tap at the button's centre takes the step (#165)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'driver', '#/transfers', '[data-test="pick-vehicle"] [data-vehicle]');
    const ids = await page.locator('[data-test="pick-vehicle"] [data-vehicle]').evaluateAll((els) => els.map((e) => e.dataset.vehicle));
    assert.ok(ids.length >= 3, `vehicles to pick from: ${ids.length}`);
    for (const id of ids) clear(await look(page, `[data-test="pick-vehicle"] [data-vehicle="${id}"]`), `the row for ${id}`);
    await page.locator('[data-vehicle="asset-vehicle-2"]').click();
    await page.waitForSelector('[data-test="next-job"][data-state="assigned"] [data-test="main-action"][data-step="arrived-pickup"]');
    await page.evaluate(() => window.scrollTo(0, 0));
    const m = await look(page, '[data-test="main-action"]');
    clear(m, '"Arrived at pickup"');
    assert.ok(m.bottom - m.top >= 56, 'still one big button');
    // The tap a driver makes: at the button's centre, without scrolling.
    const transfer = await page.locator('[data-test="next-job"]').getAttribute('data-transfer');
    const x = width / 2; const y = (m.top + m.bottom) / 2;
    if (width < 900) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await waitUntil(page, async (t) => (await window.ospeli.core.events({ subject: t })).at(-1)?.type === 'transfers.arrived-pickup', transfer);
    assert.equal(await page.evaluate(() => location.hash), '#/transfers', 'the tap did not open Walk');
    // The step list, what the journey needs and the daily check reminder are still on the card's screen.
    assert.equal(await page.locator('[data-test="next-job"] [data-test="steps"] li').count(), 4);
    assert.equal(await page.locator('[data-test="check-due"]').count(), 1);
    assert.equal(await page.locator('[data-test="release"]').count(), 1, 'End of shift is still there, under the job');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${at}: Engineering, the technician's "Start job" is clear of the dock (#165)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'estates-tech', '#/engineering', '[data-test="next-card"][data-mode="suggest"] [data-cmd="ospeli_workorders_start"]');
    clear(await look(page, '[data-test="next-card"] [data-cmd="ospeli_workorders_start"]'), '"Start job"');
    // The reason and the rule are still on the card.
    assert.match(await page.locator('[data-test="next-card"] [data-test="next-why"]').textContent(), /^Why this one: /);
    assert.equal(await page.locator('[data-test="wo-counts"]').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${at}: Patient feedback, the receptionist's "Hand over for a feedback card" is clear of the dock (#165)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'receptionist', '#/feedback', '[data-test="hand-over"]');
    clear(await look(page, '[data-test="hand-over"]'), '"Hand over for a feedback card"');
    assert.match(await page.locator('[data-test="handover"]').textContent(), /Five faces, one pick and an optional short note/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${at}: Cleaning and transport, the cleaner's "Start clean" is clear of the dock (#165)`, async () => {
    const { context, page, errors } = await openAs(width, height, 'cleaner', '#/support', '[data-test="next-job"][data-mode="next"] [data-test="main-action"]');
    const btn = '[data-test="next-job"] [data-test="main-action"]';
    assert.equal(await page.locator(btn).textContent(), 'Start clean');
    clear(await look(page, btn), '"Start clean"');
    assert.match(await page.locator('[data-test="queue-counts"]').textContent(), /^\d+ waiting · \d+ in progress/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
