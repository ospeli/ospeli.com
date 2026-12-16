// ospeli/ospeli#165 (Critic re-test, 15 Dec, eighth run): on a phone the dock floated over main
// buttons on a first screen, so a tap at a button's centre opened Walk and recorded nothing. Now a
// page at its top is moved just enough that no button's centre is under the dock. Checked at
// 390x844 and 360x640 for the roles the Critic named, the driver after picking a vehicle, and the
// pilot's clinic roles. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const ROLES = ['clinic-nurse', 'pharmacy-technician', 'pharmacist', 'outreach-worker', 'estates-tech', 'receptionist', 'driver', 'clinic-receptionist'];

// Every button that shows at least 12 px above the dock (so reads as a button) but whose centre
// a tap would hand to the dock. A button wholly under the dock can't be seen or mis-tapped.
async function covered(page) {
  await page.waitForTimeout(250);
  return page.evaluate(() => {
    const dock = document.getElementById('dock');
    if (!dock || getComputedStyle(dock).display === 'none') return [];
    const dockTop = dock.getBoundingClientRect().top;
    const out = [];
    for (const el of document.querySelectorAll('#main button:not([disabled]), #main a.btn, #main [role="button"]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top > dockTop - 12 || r.bottom <= 0) continue;
      const y = r.top + r.height / 2;
      if (y >= innerHeight) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      if (hit && dock.contains(hit)) out.push(`${el.textContent.trim().slice(0, 40)} (y ${Math.round(r.top)} to ${Math.round(r.bottom)})`);
    }
    return out;
  });
}

for (const [width, height] of [[390, 844], [360, 640]]) {
  for (const role of ROLES) {
    test(`${width}x${height}: ${role}'s first screen has no button under the dock (#165)`, async () => {
      const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '' });
      await page.waitForSelector('html[data-ready="true"]');
      await setRole(page, role);
      assert.deepEqual(await covered(page), [], `${role} at ${width}x${height}`);
      if (role === 'driver' && await page.locator('[data-vehicle="asset-vehicle-1"]').count()) {
        await page.locator('[data-vehicle="asset-vehicle-1"]').tap();
        await page.waitForSelector('[data-test="next-job"]', { timeout: 5000 }).catch(() => {});
        assert.deepEqual(await covered(page), [], `driver on Vehicle 1 at ${width}x${height}`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}

test('1280 px: no dock rule moves a wide page (the dock is a side rail there)', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, height: 860, clock: CLOCK, path: '' });
  await page.waitForSelector('html[data-ready="true"]');
  await setRole(page, 'driver');
  await page.waitForSelector('html[data-route]');
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Batch 29's red (16 Dec): on the bed board some row is always at the dock's edge, and the rule
// chased it 440 px down the page, so Beds opened past its own heading.
for (const [width, height] of [[390, 800], [360, 800], [390, 844], [360, 640]]) {
  test(`${width}x${height}: a long list opens at or near its top (Beds) (#165)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: '2026-11-10T10:00:00Z', path: '#/beds' });
    await page.waitForSelector('#main button');
    await page.waitForTimeout(400);
    const y = await page.evaluate(() => Math.round(scrollY));
    assert.ok(y <= 160, `Beds opens ${y} px down`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
