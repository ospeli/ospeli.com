// ospeli/ospeli#254 (split from #165, item 1b): on a phone the dock floats over the foot of the
// screen. The pharmacy manager's guide switch on Turnaround must be either wholly above the dock's top
// (the raised Walk button included) or wholly below the first screen, never half under the dock; and
// when it is on the first screen a tap at its centre must land on it, not on the dock. Checked with
// nothing scrolled, on a touch phone at 360 by 640 and 390 by 844, no walk running; at 1280 by 800 the
// dock is a rail beside the page and the tap still lands on the switch. Same measuring as
// dock-clear-165. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site

// Where the element is, where the dock starts (Infinity when the dock is a rail, not over the page),
// and what a tap at the element's centre would hit.
const look = (page, sel) => page.locator(sel).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none') {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  const onScreen = r.top < innerHeight;
  const hit = onScreen ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), dockTop: Math.round(dockTop), vh: innerHeight, scrollY, onScreen, onIt: !!hit && (hit === el || el.contains(hit)), hit: hit ? `${hit.tagName}.${hit.className}` : null };
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  const at = `${width}x${height}`;
  test(`${at}: Pharmacy, the manager's guide switch is wholly above the dock or wholly below the first screen, and a tap at its centre lands on it (#254)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 900, clock: CLOCK, path: '' });
    await setRole(page, 'pharmacy-manager');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'pharmacy-manager');
    await page.evaluate(() => { location.hash = '#/pharmacy/summary'; });
    // Drawn for this role, with its own last line, and the switch laid out (not mid-redraw).
    await page.waitForFunction(() => { const x = document.querySelector('.mod-pharmacy[data-screen="summary"]'); const s = x?.querySelector('[data-test="guide-switch"]'); return x?.dataset.role === 'pharmacy-manager' && x.querySelector('[data-test="not-for"]') && s && s.getBoundingClientRect().height > 0; });
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await page.locator('#walk-ribbon:not([hidden]), [data-test="walk-ribbon"]:not([hidden])').count(), 0, 'no walk running');
    const check = async (state) => {
      const m = await look(page, '[data-test="guide-switch"]');
      assert.equal(m.scrollY, 0, `${state}: nothing was scrolled`);
      assert.ok(m.height >= 44, `${state}: the switch is still 44 px to tap (${m.height})`);
      if (m.onScreen) {
        assert.ok(m.top >= 0 && m.bottom <= Math.min(m.dockTop, m.vh), `${state}: the guide switch (${m.top} to ${m.bottom} px) is on the first screen, so it must end at or above the dock's top (${m.dockTop} px)`);
        assert.ok(m.onIt, `${state}: a tap at the switch's centre lands on it, not on ${m.hit}`);
      } else {
        assert.ok(m.top >= m.vh, `${state}: the guide switch starts at ${m.top} px, wholly below the first screen (${m.vh} px)`);
      }
    };
    assert.equal(await page.getAttribute('[data-test="guide"]', 'data-on'), 'true');
    await check('guide on');
    // Guide off: the card is shorter, and the switch must still not end up under the dock.
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      await runCommand(window.ospeli.core, 'ospeli_pharmacy_guide_set', { on: false }, { type: 'human', role: 'pharmacy-manager' });
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await page.waitForSelector('[data-test="guide"][data-on="false"] [data-test="guide-switch"]');
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    await check('guide off');
    // The guide card still has its heading and the switch; what the manager sees first is unchanged.
    assert.equal(await page.locator('[data-test="guide"] h2').textContent(), 'Guide');
    assert.equal(await page.locator('[data-test="longest"]').count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
