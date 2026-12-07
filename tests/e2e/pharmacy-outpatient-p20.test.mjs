// Pilot pack P20 (ospeli/ospeli#357) in the browser: at Example Polyclinic (two sites, no wards) the
// Pharmacy page is Outpatient dispensing. Ten synthetic prescriptions, handed in and handed over at
// known times, show "half within 11 min" and "9 in 10 within 25 min" in plain words; a person taps
// Handed in and Handed over at the counter; Out of stock lists the item and the site, and Back in
// stock takes it off. No sideways scroll, targets 44 px, text 15 px, no console error at 390 px.
// Operations timing only: no patient, no medicine name, no dose. Fixed clock; fictional data only.
// The polyclinic's seeded month (two stock-outs open, a few waiting) shows on first open too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site
const MINUTES = [12, 4, 25, 7, 40, 10, 6, 18, 8, 15]; // sorted 4 6 7 8 10 12 15 18 25 40: median 11, 90th (rank 9) 25
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('[data-test="outpatient"] button, [data-test="outpatient"] a, [data-test="outpatient"] select, [data-test="outpatient"] summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('[data-test="outpatient"] p, [data-test="outpatient"] li, [data-test="outpatient"] button, [data-test="outpatient"] span')) {
    const r = el.getBoundingClientRect();
    if (r.height && el.textContent.trim() && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
const outpatient = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, 'ospeli_pharmacy_outpatient', {}, { type: 'human', role: 'pharmacy-manager' });
});

test('done_when (#357), 390 px at Example Polyclinic: 10 prescriptions give the median and the 90th percentile in words; the counter taps; Out of stock lists item and site', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.keyboard.press('Escape').catch(() => {});
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  const seeded = await outpatient(page);
  assert.ok(seeded.times.n > 50 && seeded.stockOuts.length >= 1, 'the example comes with a month of counter history and something out of stock');
  // The polyclinic comes with a month of synthetic counter history. Eight days on, all of it is
  // older than the screen's 7 days, so the ten below are the only prescriptions in the times.
  await page.clock.setSystemTime(new Date(Date.parse(CLOCK) + 8 * 864e5));
  // Ten prescriptions, as the counter would record them, at known times in the last few hours.
  await page.evaluate(async (mins) => {
    const { runCommand } = await import('/app/core/commands.js');
    const core = window.ospeli.core;
    const real = core.clock;
    const base = Date.parse(core.now()) - 3 * 3600e3;
    let t = base;
    core.clock = () => new Date(t);
    try {
      const me = { type: 'human', role: 'pharmacy-technician' };
      const made = [];
      for (let i = 0; i < mins.length; i++) {
        t = base + i * 60e3;
        made.push({ id: (await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-in', siteId: i % 2 ? 'site-riverside' : 'site-central' }, me)).prescriptionId, over: t + mins[i] * 60e3 });
      }
      for (const x of made.sort((a, b) => a.over - b.over)) { t = x.over; await runCommand(core, 'ospeli_pharmacy_outpatient_step', { step: 'handed-over', prescriptionId: x.id }, me); }
    } finally { core.clock = real; }
  }, MINUTES);

  await setRole(page, 'pharmacy-technician');
  await page.evaluate(() => { location.hash = '#/pharmacy'; });
  await page.waitForSelector('.mod-pharmacy[data-screen="outpatient"] [data-test="op-times"]');
  assert.equal(await page.locator('.mod-pharmacy [data-test="not-at-site"]').count(), 0, 'the polyclinic uses the Pharmacy page now');
  const times = await page.innerText('[data-test="op-times"]');
  assert.match(times, /Half were handed over within 11 min/);
  assert.match(times, /9 in 10 within 25 min/);
  assert.match(times, /10 prescriptions/);
  assert.match(await page.textContent('[data-test="op-method"]'), /nearest rank/, 'the percentile method is stated (under How it is counted)');
  assert.match(await page.innerText('[data-test="op-by-site"]'), /Central site/);
  assert.match(await page.innerText('[data-test="op-by-site"]'), /Riverside site/);
  // The ward screens are not offered where there are no wards.
  assert.equal(await page.locator('.ph-tabs a[data-screen="discharge"]').count(), 0);

  // At the counter: pick the site, Handed in; it waits; Handed over.
  const before = new Set((await outpatient(page)).waiting.map((w) => w.id));
  await page.tap('[data-test="op-site"][data-site="site-riverside"]');
  await page.tap('[data-test="handed-in"]');
  const mine = await waitUntil(page, (seen) => [...document.querySelectorAll('[data-test="op-waiting"] li')].map((li) => li.dataset.prescription).find((id) => !seen.includes(id)), [...before]);
  const row = `[data-test="op-waiting"] li[data-prescription="${mine}"]`;
  assert.match(await page.innerText(row), /Riverside site/);
  await page.waitForFunction((sel) => { const b = document.querySelector(`${sel} [data-test="handed-over"]`); return b && !b.disabled; }, row);
  await page.tap(`${row} [data-test="handed-over"]`);
  await page.waitForSelector(row, { state: 'detached' });
  const v = await outpatient(page);
  assert.equal(v.times.n, 11, 'the tapped one is counted too');

  // Out of stock: site and item by picks; the list says the item and the site.
  await page.tap('[data-test="mark-out-box"] > summary');
  await page.tap('[data-test="so-site"][data-site="site-riverside"]');
  await page.tap('[data-test="so-item"][data-item="syrup-d"]');
  await page.tap('[data-test="mark-out"]');
  const so = '[data-test="stock-outs"] li[data-item="syrup-d"][data-site="site-riverside"]';
  await page.waitForSelector(so);
  assert.match(await page.innerText(so), /Syrup D.*Riverside site/s);
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
  assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px');
  await page.waitForFunction((sel) => { const b = document.querySelector(`${sel} [data-test="mark-back"]`); return b && !b.disabled; }, so);
  await page.tap(`${so} [data-test="mark-back"]`);
  await page.waitForSelector(so, { state: 'detached' });
  assert.match(await page.innerText('[data-test="outpatient"]'), /Ospeli does not hold what was prescribed/);
  assert.deepEqual(errors, []);
  await context.close();
});
