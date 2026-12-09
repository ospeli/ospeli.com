// ospeli/ospeli#407: the own set-up's site and clinic names (P23) are checked for personal details at
// their own step, in the same words as every other typed-text check (kit.checkTypedText). A site name
// with a phone number is refused at the sites step, a clinic named "Dr Smith clinic" at the clinics
// step; what was typed stays in the box; "Diabetes" and "Eye clinic" pass. At 360, 390 and 1280 wide.
// The names typed here are made up: synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
import { checkTypedText } from '../../web/app/core/kit.js';
import { OWN_NAME_ADVICE } from '../../web/app/core/own-setup.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked
const CLOCK = '2026-11-10T14:00:00Z';
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
// The words the typed-text check gives for this text in this box.
const words = (label, text) => { try { checkTypedText({ [label]: text }, [label], { advice: OWN_NAME_ADVICE }); return null; } catch (err) { return err.message; } };
const screenFaults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const n of document.querySelectorAll('#main a[href], #main button, #main input')) {
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (const n of document.querySelectorAll('#main *')) {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
  }
  return out;
});

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`done_when (#407) at ${width}: a phone number in a site name and "Dr Smith clinic" are refused at their step, the typed text kept; "Diabetes" and "Eye clinic" pass`, async () => {
    const touch = width < 800;
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    const tap = async (sel) => { await read(page); const l = page.locator(sel).first(); if (touch) await l.tap(); else await l.click(); };
    const type = async (sel, text) => { await tap(sel); await page.locator(sel).fill(text); };
    const values = (sel) => page.locator(sel).evaluateAll((xs) => xs.map((x) => x.value));
    const error = () => page.locator('#main [data-test="own-error"]');
    await page.waitForSelector('#main .cl[data-screen="queue"]');
    await tap('#dock [data-dock="me"]');
    await tap('#main [data-test="me-own-setup"]');
    await step(page, 'sites');

    // Sites: a phone number in the second site's name.
    const SITE = 'Hilltop 0868 123 4567';
    await type('#main [data-test="own-site-name"] >> nth=1', SITE);
    await tap('#main [data-test="own-next"]');
    await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
    assert.equal(await error().textContent(), words('Site 2', SITE));
    assert.match(await error().textContent(), /phone or ID number/);
    await step(page, 'sites');
    assert.deepEqual(await values('#main [data-test="own-site-name"]'), ['Main site', SITE], 'what was typed is kept');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/own-setup-site-refused-${width}.png`, fullPage: true }); }
    await type('#main [data-test="own-site-name"] >> nth=1', 'Hilltop');
    await tap('#main [data-test="own-next"]');
    await step(page, 'hours');
    await tap('#main [data-test="own-next"]');
    await step(page, 'clinics');

    // Clinics: a doctor's name as the clinic's name.
    const CLINIC = 'Dr Smith clinic';
    await type('#main [data-test="own-clinic-name"] >> nth=0', 'Diabetes');
    await type('#main [data-test="own-clinic-name"] >> nth=1', 'Eye clinic');
    await type('#main [data-test="own-clinic-name"] >> nth=2', CLINIC);
    await tap('#main [data-test="own-next"]');
    await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
    assert.equal(await error().textContent(), words('Clinic 3', CLINIC));
    assert.match(await error().textContent(), /^Clinic 3 looks like it names a person\. .*Ospeli holds no personal details\.$/);
    await step(page, 'clinics');
    assert.deepEqual(await values('#main [data-test="own-clinic-name"]'), ['Diabetes', 'Eye clinic', CLINIC], 'what was typed is kept');
    assert.deepEqual(await screenFaults(page), [], 'the refused step: no sideways scroll, 44 px targets, 15 px words');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/own-setup-clinic-refused-${width}.png`, fullPage: true });

    // Taken out: "Diabetes" and "Eye clinic" go through to the last step.
    await tap('#main [data-test="own-clinic-remove"] >> nth=2');
    await page.waitForFunction(() => document.querySelectorAll('#main [data-test="own-clinic-name"]').length === 2);
    await tap('#main [data-test="own-next"]');
    await step(page, 'limit');
    assert.match(await page.textContent('#main [data-test="own-summary"]'), /Main site, Hilltop/);
    assert.match(await page.textContent('#main [data-test="own-summary"]'), /Diabetes, Eye clinic/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
