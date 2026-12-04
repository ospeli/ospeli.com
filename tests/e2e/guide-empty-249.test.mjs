// Issue ospeli/ospeli#249 (split from #84 item 2): the guide's suggestion box in seven modules said
// only "Nothing to suggest right now." as a bare line. With the guide on and nothing to suggest, it
// now says what empty means on the same dashed empty-state card the other lists use, at 15 px or
// more, with no sideways scroll. Example General Hospital with no module history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z';
const WORDS = 'Nothing to suggest now: no rule in this guide needs a step.';
const MODULES = [
  ['supply-manager', '#/stores', 'stores'],
  ['outpatient-manager', '#/clinics', 'clinics'],
  ['facilities-manager', '#/facilities', 'facilities'],
  ['support-supervisor', '#/support/board', 'support'],
  ['pharmacy-manager', '#/pharmacy', 'pharmacy'],
  ['transport-coordinator', '#/transfers/board', 'transfers'],
  ['diagnostics-manager', '#/diagnostics', 'diagnostics'],
];

for (const width of [360, 390, 1280]) {
  test(`guide with nothing to suggest: says what empty means, on the empty-state card, in seven modules (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, touch: width < 500 });
    await page.evaluate(async () => {
      const { loadSyntheticHospital, currentHour } = await import('./core/generator.js');
      const core = window.ospeli.core; await core.reset();
      await loadSyntheticHospital(core, { end: currentHour(Date.parse(core.now())), modules: false });
    });
    for (const [role, path, mod] of MODULES) {
      await setRole(page, role);
      await page.evaluate((p) => { location.hash = p; }, path);
      // Scoped to this module's guide, which is on, so a box from the page before is never read.
      const empty = page.locator(`#main .mod-${mod} [data-test="guide"][data-on="true"] [data-test="no-suggestion"]`);
      await empty.waitFor();
      assert.equal(await empty.textContent(), WORDS, `${role} ${path}`);
      const r = await empty.evaluate((e) => {
        const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
      });
      assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `${mod}: ${JSON.stringify(r)}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, mod);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
