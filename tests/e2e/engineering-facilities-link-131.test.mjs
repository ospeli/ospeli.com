// Issue ospeli/ospeli#131 point 4: the Engineering page links to Facilities (and Facilities already
// links back to Engineering's work orders). The link sits in the page's own head, not the shell or
// navigation; it is at least 44 px tall with 15 px text or more, in plain words, at 360, 390 and
// 1280 px, and one tap opens the Facilities page. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 390, 1280]) {
  for (const role of ['estates-tech', 'ward-nurse', 'ops-manager']) {
    test(`Engineering links to Facilities and back, as ${role} at ${width} px (#131)`, async () => {
      const { context, page, errors } = await openPage(env, { width, path: '#/engineering', clock: '2026-11-19T14:00:00Z', touch: width < 1000 });
      await setRole(page, role);
      await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
      await page.evaluate(() => { location.hash = '#/facilities'; });
      await page.waitForSelector('.fac .page-head');
      await page.evaluate(() => { location.hash = '#/engineering'; });
      await page.waitForSelector('.eng [data-test="wo-queue"]');
      const link = page.locator('.eng .page-head [data-test="to-facilities"]');
      assert.equal(await link.count(), 1, 'one link to Facilities in the Engineering page head');
      assert.equal(await link.getAttribute('href'), '#/facilities');
      assert.match(await link.textContent(), /Facilities/);
      const size = await link.evaluate((el) => { const r = el.getBoundingClientRect(); return { h: r.height, w: r.width, f: parseFloat(getComputedStyle(el).fontSize), right: r.right }; });
      assert.ok(size.h >= 44, `link is ${size.h} px tall`);
      assert.ok(size.f >= 15, `link text is ${size.f} px`);
      assert.ok(size.right <= width, 'the link fits the screen');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
      assert.equal(await page.locator('.topbar [data-test="to-facilities"], nav [data-test="to-facilities"]').count(), 0, 'not in the shell or navigation');

      if (width < 1000) await link.tap(); else await link.click();
      await page.waitForFunction(() => location.hash === '#/facilities' && document.querySelector('.fac .page-head'));
      const back = page.locator('.fac a[href="#/engineering"]');
      assert.ok(await back.count() >= 1, 'Facilities links back to Engineering');
      const bh = await back.first().evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(bh >= 44, `the link back is ${bh} px tall`);
      assert.deepEqual(errors, []);
      await context.close();
    });
  }
}
