// Issue ospeli/ospeli#236 (split from #161, the A5 review): shell text under 15 px at 1280 px. The
// page eyebrow was 12.16 px and the guide switch 14.08 to 14.4 px on a wide screen (the phone rule
// already lifted them to 15 px under 641 px); "Role" was 14.4 px at all widths in the old top bar.
// At 360, 390 and 1280 px this reads the computed size of the page eyebrow, the guide switch and the
// role's label on three module pages (process maps, diagnostics and pharmacy, each as the role that
// may switch its guide) and on Me, where navigation v2 keeps the role picker, and fails below 15 px.
// It also checks the eyebrow and the guide switch stay on one line and inside the page. Fixed clock;
// fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const SIZES = [[360, 640], [390, 844], [1280, 900]];
const PAGES = [
  { role: 'ward-nurse', hash: '#/process', name: 'process maps', eyebrow: 'Process maps' },
  { role: 'diagnostics-manager', hash: '#/diagnostics', name: 'diagnostics', eyebrow: 'Diagnostics' },
  { role: 'pharmacy-manager', hash: '#/pharmacy', name: 'pharmacy', eyebrow: 'Pharmacy operations' },
];

// Every visible element of a kind on the page, with its size in px and whether it fits on one line.
const read = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)]
  .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
  .map((e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    return { text: e.textContent.trim().slice(0, 40), px: parseFloat(cs.fontSize), oneLine: r.height <= line * 1.6 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth), right: r.right };
  }), sel);

for (const [width, height] of SIZES) {
  for (const p of PAGES) {
    test(`${width}x${height}, ${p.name}: the eyebrow, the guide switch and any role label in the top bar are 15 px or more`, async () => {
      const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: width < 500 });
      await setRole(page, p.role);
      if (await page.evaluate(() => location.hash) !== p.hash) {
        await page.evaluate((h) => { location.hash = h; }, p.hash);
        await page.waitForFunction((h) => document.documentElement.dataset.route === h, p.hash);
      }
      // The page's own eyebrow, not the one left from the page drawn before the role changed.
      await page.waitForFunction((t) => document.querySelector('#main .eyebrow')?.textContent.trim() === t, p.eyebrow);
      await page.waitForSelector('#main [data-test="guide-switch"]');
      const eyebrow = await read(page, '#main .eyebrow');
      const guide = await read(page, '#main [data-test="guide-switch"]');
      const role = await read(page, '.topbar .role label, .topbar [data-test="device-role"], .topbar [data-test="role"]');
      assert.ok(eyebrow.length >= 1 && guide.length >= 1, 'the page shows an eyebrow and a guide switch');
      const vw = await page.evaluate(() => document.documentElement.clientWidth);
      for (const [what, list] of [['eyebrow', eyebrow], ['guide switch', guide], ['role label', role]]) {
        for (const x of list) {
          assert.ok(x.px >= 15, `${what} "${x.text}" is ${x.px} px (15 px or more wanted)`);
          assert.ok(x.right <= vw + 0.5, `${what} "${x.text}" ends at ${x.right} px, past the ${vw} px page`);
        }
      }
      for (const x of [...eyebrow, ...guide]) assert.ok(x.oneLine, `"${x.text}" wraps onto a second line`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test(`${width}x${height}, Me: the Role heading and the role picker's label are 15 px or more`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, clock: CLOCK, touch: width < 500 });
    await page.evaluate(() => { location.hash = '#/me'; });
    await page.waitForSelector('#main #role-select');
    const sizes = await read(page, '#main .eyebrow, #me-role-h, label[for="role-select"], #role-select');
    assert.equal(sizes.length, 4, 'the eyebrow, the Role heading, the label and the picker are shown');
    for (const x of sizes) assert.ok(x.px >= 15, `"${x.text.slice(0, 20)}" is ${x.px} px (15 px or more wanted)`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
