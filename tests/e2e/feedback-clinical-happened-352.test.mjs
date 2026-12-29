// ospeli/ospeli#352 item 2 on a phone (panel night list 28 Dec, item 5). The Quality lead marks a
// complaint as passed to clinical review and says it happened earlier: a time after now is refused in
// plain words and nothing is marked; a time three days back is kept. The record then shows both times
// and the role that entered it, the timeline line says "happened ... entered ...", and the days since
// marked count from when it happened. At 360 x 640 and 390 x 844: axe finds nothing in the new parts,
// targets 44 px, text 15 px or more, no sideways scroll, no console error. Example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';
const SIZES = [[360, 640], [390, 844]];
const DAY = 864e5;

// axe (WCAG 2.0/2.1 A and AA) on one part of the page, and in it: every target 44 px, every text 15 px;
// on the whole page: no sideways scroll.
async function checkPart(page, sel) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  const faults = await page.evaluate(async (s) => {
    const el = document.querySelector(s);
    if (!el) return [`${s}: not on the page`];
    const res = await window.axe.run(el, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    const out = res.violations.flatMap((v) => v.nodes.map((n) => `axe ${v.id} ${n.target.join(' ')}`));
    const shown = (n) => { const r = n.getBoundingClientRect(); const c = getComputedStyle(n); return r.width > 1 && r.height > 1 && c.display !== 'none' && c.visibility !== 'hidden'; };
    for (const n of [el, ...el.querySelectorAll('*')]) {
      if (!shown(n) || n.closest('.sr-only')) continue;
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`text "${n.textContent.trim().slice(0, 30)}" is ${getComputedStyle(n).fontSize}`);
    }
    for (const n of el.querySelectorAll('a[href], button, summary, input, select')) {
      if (!shown(n) || n.disabled) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.push(`target "${n.textContent.trim().slice(0, 30)}" is ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (over > 0) out.push(`the page scrolls sideways by ${over}px`);
    return out;
  }, sel);
  assert.deepEqual(faults, [], `${sel}: ${faults.join('; ')}`);
}
const run = (page, name, input, role = 'patient-liaison') => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
// A moment as the phone's date and time box takes it (its own local time), `ms` from now.
const localValue = (page, ms) => page.evaluate((d) => { const t = new Date(Date.now() + d); return new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }, ms);

for (const [width, height] of SIZES) {
  test(`${width}x${height}: a clinical mark entered late keeps when it happened and when it was entered (#352 item 2)`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/feedback/queue' });
    await setRole(page, 'quality-lead');
    // A complaint received 5 days back, made here so the test does not depend on the example's draw.
    const id = (await run(page, 'ospeli_experience_complaint_log', { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', receivedAt: new Date(Date.parse(CLOCK) - 5 * DAY).toISOString() })).recordId;
    await page.evaluate((rid) => { location.hash = `#/feedback/record/${rid}`; }, id);
    await page.waitForSelector('[data-test="record"][data-clinical="false"]');

    // A time after now: refused in plain words, nothing marked.
    await page.locator('[data-step-ask="clinical-review"]').tap();
    await page.waitForSelector('[data-test="clinical-confirm"]');
    await checkPart(page, '[data-test="clinical-confirm"]');
    await page.locator('[data-test="fb-clinical-when"]').fill(await localValue(page, 2 * 3600e3));
    await page.locator('[data-test="clinical-confirm"] [data-test="confirm-yes"]').tap();
    await waitUntil(page, () => /^Not saved\./.test(document.querySelector('[data-test="saved"]')?.textContent || ''));
    assert.match(await page.locator('[data-test="saved"]').textContent(), /after now/);
    assert.equal(await page.locator('[data-test="record"]').getAttribute('data-clinical'), 'false', 'nothing was marked');

    // Three days back: kept.
    await page.locator('[data-step-ask="clinical-review"]').tap();
    await page.waitForSelector('[data-test="clinical-confirm"]');
    await page.locator('[data-test="fb-clinical-when"]').fill(await localValue(page, -3 * DAY));
    await page.locator('[data-test="clinical-confirm"] [data-test="confirm-yes"]').tap();
    await page.waitForSelector('[data-test="record"][data-clinical="true"]');
    const g = await run(page, 'ospeli_experience_record_get', { recordId: id }, 'quality-lead');
    assert.notEqual(g.record.clinicalSince, g.record.clinicalEnteredAt, 'both times are kept');
    assert.equal(g.record.clinicalEnteredBy, 'quality-lead');
    assert.equal(g.record.clinicalDays, 3, 'the clock counts from when it happened');
    assert.match(await page.locator('[data-test="clinical-note"]').textContent(), /^Marked as passed to clinical review \(your site's own route\) 3 days ago /);
    assert.match(await page.locator('[data-test="clinical-times"]').textContent(), /^Passed on .+\. Entered .+ by Quality lead\.$/);
    assert.match(await page.locator('[data-test="timeline"] [data-step="clinical-review"]').textContent(), / · happened .+ · entered .+ · Quality lead$/);
    await checkPart(page, '[data-test="clinical-times"]');
    await checkPart(page, '[data-test="timeline"]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
