// ospeli/ospeli#221 items 1 to 3 on a phone (decision record 2 Dec: a complaint marked for clinical
// review stays on the clock). The Patient relations lead opens Clinical review: rows are longest
// marked first, each says "Marked N days ago · received N days ago", a late one reads "Late · with
// clinical review", the counts line gives the longest marked, and each reply measure has the figure
// without the marked ones beside it. No "paused" or "on hold" anywhere in the module. At 360 and
// 390 px: 15 px text or more on the new lines, no sideways scroll, no console error. Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';

for (const width of [360, 390]) {
  test(`${width} px: the clinical review list, the late words and the second figure (#221)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: true, clock: CLOCK, path: '#/feedback/queue' });
    await setRole(page, 'patient-liaison');
    await page.waitForSelector('[data-test="queue-list"] [data-record]');
    // A record marked for clinical review that is past its reply due date, made here so the test does
    // not depend on the example's draw: logged 20 days back, marked, never replied.
    const id = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const core = window.ospeli.core; const who = { type: 'human', role: 'patient-liaison' };
      const at = new Date(Date.parse(core.now()) - 20 * 864e5).toISOString();
      const r = await runCommand(core, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', receivedAt: at, clinical: true }, who);
      return r.recordId;
    });
    await page.locator('[data-view="clinical"]').tap();
    await page.waitForSelector(`[data-record="${id}"]`);
    const q = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, 'ospeli_experience_queue_list', { view: 'clinical', limit: 200 }, { type: 'human', role: 'patient-liaison' });
    });
    const shown = await page.locator('[data-test="queue-list"] [data-record]').evaluateAll((els) => els.map((e) => e.dataset.record));
    assert.deepEqual(shown, q.records.map((r) => r.id), 'the screen shows the read\'s order');
    const marked = q.records.map((r) => r.clinicalDays);
    assert.deepEqual(marked, [...marked].sort((a, b) => b - a), 'longest marked first');
    const row = page.locator(`[data-record="${id}"]`);
    assert.match(await row.locator('.fb-row-due').textContent(), /^Late · with clinical review · reply was due /);
    assert.equal(await row.getAttribute('class'), 'fb-row is-over');
    assert.equal(await row.locator('[data-test="clinical-days"]').textContent(), 'Marked today · received 20 days ago');
    assert.match(await page.locator('[data-test="clinical-oldest"]').textContent(), new RegExp(`longest marked ${q.counts.clinicalOldestDays === 0 ? 'today' : `${q.counts.clinicalOldestDays} days? ago`}`));
    // The reply measures: the headline counts every complaint; the second figure is beside it when any was marked.
    const t = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, 'ospeli_experience_themes_get', { format: 'short' }, { type: 'human', role: 'patient-liaison' });
    });
    for (const k of t.kpis.filter((x) => x.withoutClinicalText)) {
      assert.equal(await page.locator(`[data-kpi="${k.id}"] [data-test="without-clinical"]`).textContent(), k.withoutClinicalText);
    }
    // Opened, the record says the clock does not stop.
    await row.tap();
    await page.waitForSelector('[data-test="record"][data-clinical="true"]');
    assert.match(await page.locator('[data-test="clinical-note"]').textContent(), /^Marked as passed to clinical review \(your site's own route\) today .*received 20 days ago\. .*the reply clock does not stop for clinical review\.$/);
    assert.match(await page.locator('[data-test="due"]').textContent(), /Reply by .* · late · with clinical review/);
    const words = await page.locator('.mod-feedback').textContent();
    assert.doesNotMatch(words, /paused|on hold|not called overdue/i);
    for (const sel of ['[data-test="clinical-note"]']) assert.ok(parseFloat(await page.locator(sel).evaluate((e) => getComputedStyle(e).fontSize)) >= 15, sel);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
