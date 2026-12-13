// SIM-1 stage 3 (founder decision 12 Dec, docs/decisions/2026-12-12-pilot-on-hold-simulated-clinic.md):
// the simulated clinic's desk and clinician phone screens, tapped at 390x844 on touch, after the own
// set-up with its defaults. Guard: every control the front desk and the clinic nurse tap on the
// queue and the add panel is at least 44 x 44 px, and no screen scrolls sideways. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
const small = (page, label) => page.evaluate((label) => {
  const out = [];
  for (const el of document.querySelectorAll('button, a[href], input, select, summary, [role="button"]')) {
    if (!el.closest('#main')) continue; // the screen's own controls (the bar and the tab row have their own tests)
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue;
    if (r.height < 44 || r.width < 44) out.push(`${label} ${el.tagName} "${(el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,40)}" ${Math.round(r.width)}x${Math.round(r.height)} test=${el.dataset.test||''} cls=${el.className}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) out.push(`${label}: scrolls sideways (${document.documentElement.scrollWidth} > ${innerWidth})`);
  return out;
}, label);
test('SIM-1 stage 3 at 390x844: desk add panel, desk queue and clinic nurse queue: tap targets 44 px or more, no sideways scroll', async () => {
  const { page } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; }); await onQueue(page);
  await read(page); await page.locator('#main [data-test="add-here"]').tap();
  await read(page); await page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]').first().tap();
  await page.waitForTimeout(800);
  const bad = [...await small(page, 'desk add panel')];
  await read(page); await page.locator('#main [data-test="add-walk-in"]').tap();
  await page.waitForSelector('#main [data-test="here-now"] .cl-row[data-state="arrived"]');
  bad.push(...await small(page, 'desk queue'));
  await setRole(page, 'clinic-nurse');
  await page.evaluate(() => { location.hash = '#/clinics/queue'; }); await onQueue(page); await page.waitForTimeout(800);
  assert.equal(await page.locator('#main [data-test="main-action"]').first().textContent(), 'Call in', 'the clinic nurse sees the waiting patient with Call in');
  bad.push(...await small(page, 'clinic nurse queue'));
  assert.deepEqual(bad, [], `controls under 44 px or sideways scroll:\n${bad.join('\n')}`);
});
