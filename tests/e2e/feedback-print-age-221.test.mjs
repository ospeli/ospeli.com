// ospeli/ospeli#221 items 7 and 8 (decision record 2 Dec 2026: a complaint marked for clinical
// review stays on the clock). Item 8: the queue's "By total age" list (open complaints and concerns,
// oldest received first) prints on one A4 page, with the app's bars, tabs, chips, guide and measures
// left off the paper. Item 7: the mark reads "Marked as passed to clinical review (your site's own
// route)" on the record and its timeline; never "paused" or "on hold". At 360, 390 and 1280 px:
// 44 px targets, 15 px text on a phone, no sideways scroll, no console error. Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';
const MARKED = "Marked as passed to clinical review (your site's own route)";
const read = (page, name, input) => page.evaluate(async ([n, i]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'patient-liaison' });
}, [name, input]);

for (const width of [360, 390, 1280]) {
  test(`${width} px: open complaints by total age, oldest first, print on one page (#221 item 8)`, async () => {
    const phone = width < 500;
    const { context, page, errors } = await openPage(env, { width, height: phone ? 844 : 900, touch: phone, clock: CLOCK, path: '#/feedback/queue' });
    await setRole(page, 'patient-liaison');
    await page.waitForSelector('[data-test="queue-list"] [data-record]');
    // A busy month: 20 more open complaints, received over the last 40 days, so the page is tested full.
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core; const who = { type: 'human', role: 'patient-liaison' };
      const themes = ['waiting', 'communication', 'access', 'environment'];
      const services = ['dept-outpatients', 'dept-emergency', 'dept-primary-care', 'dept-imaging', 'dept-laboratory'];
      for (let i = 0; i < 20; i += 1) {
        const at = new Date(Date.parse(core.now()) - (2 + i * 2) * 864e5).toISOString();
        await runCommand(core, 'ospeli_experience_complaint_log', { kind: i % 3 ? 'complaint' : 'concern', channel: 'letter', serviceId: services[i % 5], theme: themes[i % 4], receivedAt: at, clinical: i % 5 === 0 }, who);
      }
    });
    const chip = page.locator('[data-view="age"]');
    assert.equal((await chip.textContent()).trim(), 'By total age');
    if (phone) await chip.tap(); else await chip.click();
    await page.waitForSelector('[data-test="age-list"] [data-record]');
    const q = await read(page, 'ospeli_experience_queue_list', { view: 'age', limit: 200 });
    assert.ok(q.records.length >= 30, `a full list (${q.records.length})`);
    const shown = await page.locator('[data-test="queue-list"] [data-record]').evaluateAll((els) => els.map((e) => e.dataset.record));
    assert.deepEqual(shown, q.records.map((r) => r.id), 'the screen shows the read\'s order');
    const ages = q.records.map((r) => r.receivedDays);
    assert.deepEqual(ages, [...ages].sort((a, b) => b - a), 'oldest first');
    const first = q.records[0];
    assert.match(await page.locator(`[data-record="${first.id}"] [data-test="total-age"]`).textContent(), new RegExp(`^Open ${first.receivedDays} days · received `));
    const btn = page.locator('[data-test="print-age"]');
    assert.equal((await btn.textContent()).trim(), 'Print this list');
    assert.ok((await btn.boundingBox()).height >= 44, 'print button is 44 px or more');
    if (phone) {
      for (const sel of ['[data-test="print-age"]', '[data-test="age-title"]', `[data-record="${first.id}"] [data-test="total-age"]`]) {
        assert.ok(parseFloat(await page.locator(sel).evaluate((e) => getComputedStyle(e).fontSize)) >= 15, sel);
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');

    await page.emulateMedia({ media: 'print' });
    const pr = await page.evaluate(() => {
      const seen = (sel) => [...document.querySelectorAll(sel)].some((e) => e.checkVisibility());
      return {
        rows: [...document.querySelectorAll('[data-test="age-list"] [data-record]')].filter((e) => e.checkVisibility()).length,
        title: seen('[data-test="age-title"]'),
        gone: ['.topbar', '.dock', '.fb-tabs', '.fb-views', '[data-test="guide"]', '[data-kpi]', '[data-test="print-age"]', '.page-head'].filter(seen),
      };
    });
    assert.equal(pr.rows, q.records.length, 'every row prints');
    assert.ok(pr.title, 'the list says what it is on paper');
    assert.deepEqual(pr.gone, [], 'no bars, tabs, chips, guide, measures or buttons on paper');
    const pdf = await page.pdf({ format: 'A4' });
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length, 1, 'exactly one page');
    await page.emulateMedia({ media: 'screen' });
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: the mark reads "Marked as passed to clinical review (your site\'s own route)"; never "paused" or "on hold" (#221 item 7)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/feedback/queue' });
  await setRole(page, 'patient-liaison');
  await page.waitForSelector('[data-test="queue-list"] [data-record]');
  const id = await page.locator('[data-test="queue-list"] .fb-row:not(.is-clinical)').first().getAttribute('data-record');
  await page.locator(`[data-record="${id}"]`).tap();
  await page.waitForSelector('[data-test="record"]');
  await page.locator('[data-step-ask="clinical-review"]').tap();
  await page.locator('[data-test="confirm-yes"]').tap();
  await page.waitForSelector('[data-test="record"][data-clinical="true"]');
  assert.ok((await page.locator('[data-test="clinical-note"]').textContent()).startsWith(`${MARKED} today`));
  assert.match(await page.locator('[data-test="saved"]').textContent(), /marked as passed to clinical review \(your site's own route\)/);
  assert.match(await page.locator('[data-test="timeline"] li[data-step="clinical-review"]').textContent(), new RegExp(`^${MARKED.replace(/[()]/g, '\\$&')} · `));
  assert.doesNotMatch(await page.locator('.mod-feedback').textContent(), /paused|on hold/i);
  for (const tab of ['queue', 'themes', 'quick']) {
    await page.locator(`.fb-tabs a[data-tab="${tab}"]`).tap();
    await page.waitForSelector(`.fb-tabs a[data-tab="${tab}"][aria-current="page"]`);
    await page.waitForTimeout(200);
    assert.doesNotMatch(await page.locator('.mod-feedback').textContent(), /paused|on hold/i, tab);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
