// ospeli/ospeli#256 (split from #165, item 1d): on a phone the dock floats over the foot of the
// screen. With nothing scrolled, every Engineering work-order filter control (the sort buttons and
// the filter chips) must sit wholly above the dock's top (the raised Walk button included) or wholly
// below the first screen, never half under the dock; and a tap at the centre of each one on screen
// must land on that control. Checked for the facilities technician and the managers who work the
// queue (operations and facilities manager), at 360 by 640 and 390 by 844, touch. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';

// Every sort and filter control: where it is, where the dock starts, and what a tap at its centre hits.
const measure = (page) => page.evaluate(() => {
  const dock = document.querySelector('#dock');
  let dockTop = Infinity;
  if (dock && getComputedStyle(dock).position === 'fixed' && getComputedStyle(dock).display !== 'none') {
    for (const x of [dock, ...dock.querySelectorAll('*')]) { const b = x.getBoundingClientRect(); if (b.height) dockTop = Math.min(dockTop, b.top); }
  }
  const els = [...document.querySelectorAll('.wo-controls [data-sort], .wo-controls [data-filter]')].filter((e) => e.getClientRects().length);
  return {
    vh: innerHeight, scrollY, dockTop: Math.round(dockTop),
    controls: els.map((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      const hit = cy >= 0 && cy < innerHeight ? document.elementFromPoint(cx, cy) : null;
      return { name: el.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), onIt: !!hit && (hit === el || el.contains(hit)), hit: hit ? `${hit.tagName}.${hit.className}` : null };
    }),
  };
});

const ROLES = [['estates-tech', 'the facilities technician'], ['ops-manager', 'the operations manager'], ['facilities-manager', 'the facilities manager']];

for (const [width, height] of [[360, 640], [390, 844]]) {
  for (const [role, who] of ROLES) {
    test(`${width}x${height}: Engineering as ${who}, every work-order filter is wholly above the dock or wholly below the first screen, and a tap at its centre lands on it (#256)`, async () => {
      const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK });
      await setRole(page, role);
      await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
      await page.evaluate(() => { location.hash = '#/engineering'; });
      await page.waitForSelector('.wo-controls [data-filter]');
      await page.evaluate(() => window.scrollTo(0, 0));
      const m = await measure(page);
      assert.equal(m.scrollY, 0, 'nothing was scrolled');
      assert.ok(m.dockTop < m.vh, `the dock floats over the page (top ${m.dockTop}, screen ${m.vh})`);
      assert.ok(m.controls.length >= 5, `sort and filter controls found: ${m.controls.length}`);
      for (const c of m.controls) {
        const above = c.top >= 0 && c.bottom <= m.dockTop;
        const below = c.top >= m.vh;
        assert.ok(above || below, `"${c.name}" at ${c.top} to ${c.bottom} px: wholly above the dock's top (${m.dockTop}) or wholly below the first screen (${m.vh})`);
        if (above) assert.ok(c.onIt, `"${c.name}": a tap at its centre lands on it, not on ${c.hit}`);
      }
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}
