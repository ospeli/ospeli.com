// ospeli/ospeli#292 (walk retest, 4 Dec 2026): after a wait of two minutes or more, "+ Another step"
// opened the extra step's sheet and the "Seemed to wait for:" chips at the same moment. The sheet was
// squeezed between them: roles cut by the buttons and off to the right, the tick "Only a call, message
// or form" under Save. Now the whole sheet is on the screen with nothing to slide, every target is
// 44 px, and the wait's reasons are asked once the sheet closes. Synthetic walk, the page's own clock.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page, want) => page.waitForFunction((w) => document.querySelector('[data-test="walk"]')?.dataset.state === w, want);
// Each control of the sheet: whole box on the screen, above the top of "Save step" (or the button row
// itself), 44 px, and the thing a tap at its centre lands on.
const look = (page) => page.evaluate(() => {
  const s = document.querySelector('[data-test="walk-extra"]');
  const save = s.querySelector('[data-test="walk-extra-save"]').getBoundingClientRect();
  const one = (e, { above = true } = {}) => {
    const t = e.matches('input[type="checkbox"]') ? e.closest('label') : e; const r = t.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const on = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
    return { what: e.dataset.test || e.id || e.textContent.trim(), on, above: !above || r.bottom <= save.top + 0.5, hit: !!hit && (t === hit || t.contains(hit)), h: Math.round(r.height), w: Math.round(r.width) };
  };
  return [
    one(s.querySelector('#wk-xname')),
    ...[...s.querySelectorAll('[data-test="walk-extra-roles"] button')].map((e) => one(e)),
    one(s.querySelector('[data-test="walk-extra-info"]')),
    one(s.querySelector('[data-test="walk-extra-later"]'), { above: false }),
    one(s.querySelector('[data-test="walk-extra-save"]'), { above: false }),
  ];
});
const bad = (rows) => rows.filter((r) => !r.on || !r.above || !r.hit || r.h < 44 || r.w < 44);

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height} touch: after a 3 min wait, the extra step's whole sheet is on the screen and every role, the tick and the buttons can be tapped`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: 'outpatients', clock: '2026-12-04T09:00:00' });
    await page.locator('.dock [data-dock="walk"]').tap();
    await page.locator('[data-test="walk-before-ok"]').tap();
    await page.waitForSelector('[data-test="walk"]');
    await page.clock.fastForward(20 * 1000);
    assert.equal(await page.textContent('[data-test="walk-main"]'), 'Patient arrived');
    await page.locator('[data-test="walk-main"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="walk-list-row"][data-n="1"]')?.dataset.state === 'timed');
    await page.clock.fastForward(3 * 60 * 1000);
    await page.locator('[data-test="walk-other"]').tap();
    await page.waitForSelector('[data-test="walk-extra"]');
    await state(page, 'step');
    const rows = await look(page);
    assert.equal(rows.filter((r) => /^(Reception|Nurse|Doctor|Pharmacy|Laboratory|Imaging)$/.test(r.what)).length >= 6, true, `every role is there (${rows.map((r) => r.what)})`);
    assert.deepEqual(bad(rows), [], `nothing cut, hidden or under the buttons (${JSON.stringify(rows)})`);
    assert.equal(await page.evaluate(() => { const s = document.querySelector('[data-test="walk-extra"]'); return s.scrollHeight > s.clientHeight + 1; }), false, 'the sheet does not scroll inside itself');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, true, 'no sideways scroll');
    const mainOn = await page.evaluate(() => { const r = document.querySelector('[data-test="walk-main"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
    assert.ok(mainOn, '"Step done" stays on the screen');

    // Save refused for a missing role: the line that says so does not push the roles out of reach.
    await page.fill('#wk-xname', 'Phoned the ward');
    await page.locator('[data-test="walk-extra-save"]').tap();
    await page.waitForSelector('[data-test="walk-error"]');
    assert.deepEqual(bad(await look(page)), [], 'after a refused Save every control is still on the screen and tappable');
    await page.locator('[data-test="walk-extra-roles"] [data-chip="xrole"]').first().tap();
    assert.equal(await page.locator('[data-test="walk-extra-roles"] [data-chip="xrole"]').first().getAttribute('aria-pressed'), 'true', 'the first tap on a role chose it');
    assert.equal(await page.locator('[data-test="walk-extra"] [data-test="walk-error"]').count(), 0, 'the refusal goes once a role is tapped');
    assert.equal((await page.textContent('#wk-extra-h')).trim(), 'Extra step: timing now', 'and the heading is back in its place');
    await page.locator('#wk-xmsg').tap();
    assert.equal(await page.locator('#wk-xmsg').isChecked(), true);
    await page.locator('[data-test="walk-extra-save"]').tap();
    await page.waitForFunction(() => !document.querySelector('[data-test="walk-extra"]'));

    // The wait that ended is asked about once the sheet has closed: nothing is lost.
    await page.waitForSelector('[data-test="walk-reason"]');
    const chips = await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-reason"] button')].map((e) => Math.round(e.getBoundingClientRect().height)));
    assert.ok(chips.length >= 5 && chips.every((x) => x >= 44), `the reasons are offered after Save, 44 px (${chips})`);
    const [w] = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-walks'))?.walks || []);
    assert.deepEqual([w.current.name, !!w.current.role, w.current.msg], ['Phoned the ward', true, true]);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
