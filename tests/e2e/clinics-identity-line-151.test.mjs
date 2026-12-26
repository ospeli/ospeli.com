// Issue #151, points 5 and 7: a code is not an identity check, so the queue says "Check identity your
// site's own way." under each Call in, and the close-out says it once; the waiting list and the two
// measures that count codes say "episodes, not people". Words only: nothing new is recorded. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const LINE = "Check identity your site's own way.";
const at = async (width, height, role, screen) => {
  const p = await openPage(env, { width, height, touch: width < 500, clock: CLOCK, path: '' });
  await setRole(p.page, role);
  await p.page.goto(`${env.appUrl}#/clinics/${screen}`);
  return p;
};
const rules = (page, sel) => page.evaluate((s) => ({ sw: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  px: [...document.querySelectorAll(s)].map((e) => parseFloat(getComputedStyle(e).fontSize)) }), sel);
const fits = async (page, sel) => {
  const r = await rules(page, sel);
  assert.ok(r.sw <= 0, `sideways scroll ${r.sw}`);
  assert.ok(r.px.length && r.px.every((x) => x >= 15), `${sel}: ${r.px} px`);
};

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  for (const role of ['clinic-nurse', 'clinic-receptionist']) {
    test(`#151 point 5: ${role} at ${width} px reads the identity line under each Call in, and only there`, async () => {
      const { context, page, errors } = await at(width, height, role, 'queue');
      await page.waitForSelector('[data-step="called"]');
      const rows = await page.evaluate(() => [...document.querySelectorAll('.cl-rows > li')].map((li) => {
        const line = li.querySelector('[data-test="identity"]'); const call = li.querySelector('[data-step="called"]');
        return { call: !!call, line: line?.textContent ?? null, under: line && call ? line.getBoundingClientRect().top >= call.getBoundingClientRect().bottom : null };
      }));
      assert.ok(rows.some((r) => r.call));
      for (const r of rows) assert.deepEqual([r.line, r.under], r.call ? [LINE, true] : [null, null]);
      await fits(page, '[data-test="identity"]');
      assert.deepEqual(errors, []);
      await context.close();
    });
  }

  test(`#151 points 5 and 7 at ${width} px: the close-out says the identity line once; the list and the two code counts say episodes, not people`, async () => {
    const { context, page, errors } = await at(width, height, 'outpatient-manager', 'referrals');
    await page.waitForSelector('[data-test="waiting"]');
    assert.match(await page.textContent('[data-test="order-note"]'), /The counts are episodes, not people\.$/);
    await page.goto(`${env.appUrl}#/clinics/summary`);
    await page.waitForSelector('[data-kpi]');
    const said = await page.evaluate(() => [...document.querySelectorAll('[data-kpi]')].filter((k) => k.querySelector('[data-test="episodes"]')).map((k) => [k.dataset.kpi, k.querySelector('[data-test="episodes"]').textContent]));
    assert.deepEqual(said, [['missed-appointment-rate', 'Episodes, not people: one person can count more than once.'], ['referral-to-first-appointment', 'Episodes, not people: one person can count more than once.']]);
    await fits(page, '[data-test="episodes"]');
    await page.clock.fastForward('05:00:00'); // 15:00 at the site: the morning clinics have ended
    await page.reload();
    await page.waitForSelector('[data-test="close-out"]');
    const boxes = await page.evaluate(() => [...document.querySelectorAll('[data-test="close-out"]')].map((b) => [...b.querySelectorAll('[data-test="identity"]')].map((x) => x.textContent)));
    for (const b of boxes) assert.deepEqual(b, [LINE]);
    await fits(page, '[data-test="identity"]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
