// ospeli/ospeli#466 done_when 1 to 3 in the browser, at 390x844: a set-up-only weekly file (#462) is
// checked against the combining phone's set-up, so the week 0 test combine needs no test tap.
// Phone 1 (the lead) runs its own set-up with the defaults. Phone 2 runs its own set-up with Friday
// turned off. Phone 3 takes its set-up from phone 1's file (#439). Phones 2 and 3 each save a
// set-up-only weekly file from the Data page with no tap; phone 1 adds each from its Data page.
// (1) phone 2's file is refused with the "set up differently" words, not "No walks and no clinic taps";
// (2) phone 3's file says its set-up matches; the two answers differ. Nothing is added either way.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-30T14:00:00Z'; // a Wednesday, inside opening hours on a phone set to UTC
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const phone = () => openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const ready = (page) => page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
const taps = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => /^(slot|appointment)\.(arrived|called|finished|step|booked)|^walk\./.test(e.type)).length);

async function ownSetup(page, { fridayOff = false } = {}) {
  await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    if (step === 'hours' && fridayOff) {
      const fri = page.locator('#main [data-test="own-day"][data-day="5"]');
      assert.equal(await fri.getAttribute('aria-pressed'), 'true', 'Friday is open by default');
      await read(page); await fri.tap();
      await page.waitForFunction(() => document.querySelector('#main [data-test="own-day"][data-day="5"]')?.getAttribute('aria-pressed') === 'false');
    }
    await read(page); await page.locator('#main [data-test="own-next"]').tap();
  }
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await read(page); await page.locator('#main [data-test="own-finish"]').tap();
  await ready(page);
}

async function saveSetupFile(page) {
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('#main [data-test="week-save"]', { timeout: 30000 });
  await read(page);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#main [data-test="week-save"]').tap()]);
  await page.waitForSelector('#main [data-test="week-status"][data-setup-only="true"]');
  return dl.path();
}

async function addOnPhone(page, file) {
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('#main [data-test="week-add"]', { timeout: 30000 });
  await page.evaluate(() => { const s = document.querySelector('#main [data-test="week-status"]'); s.textContent = ''; delete s.dataset.ok; });
  await page.setInputFiles('#main [data-test="week-file"]', file);
  await page.waitForFunction(() => (document.querySelector('#main [data-test="week-status"]')?.textContent || '').trim().length > 0, null, { timeout: 30000 });
  const el = page.locator('#main [data-test="week-status"]');
  return { words: (await el.textContent()).trim(), ok: await el.getAttribute('data-ok') };
}

test('#466: a set-up-only file from a phone set up differently is refused; a matching one says it matches', { timeout: 6 * 60e3 }, async () => {
  const [one, two, three] = [await phone(), await phone(), await phone()];
  try {
    await ownSetup(one.page);
    await ownSetup(two.page, { fridayOff: true });
    const oneFile = await saveSetupFile(one.page);

    // Phone 3 takes phone 1's set-up from its file (#439).
    const p3 = three.page;
    await p3.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await p3.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(p3);
    const [chooser] = await Promise.all([p3.waitForEvent('filechooser'), p3.locator('#main [data-test="own-from-pick"]').tap()]);
    await chooser.setFiles(oneFile);
    await p3.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(p3); await p3.locator('#main [data-test="own-finish"]').tap();
    await ready(p3);

    const twoFile = await saveSetupFile(two.page);
    const threeFile = await saveSetupFile(p3);
    for (const x of [one, two, three]) assert.equal(await taps(x.page), 0, 'no test tap on any phone');
    const before = await one.page.evaluate(async () => (await window.ospeli.core.events()).length);

    // done_when 1: phone 2 (Friday off) is refused with the set-up words.
    const differs = await addOnPhone(one.page, twoFile);
    assert.equal(differs.ok, 'false', differs.words);
    assert.match(differs.words, /set up differently/);
    assert.doesNotMatch(differs.words, /No walks and no clinic taps/);
    assert.match(differs.words, /Nothing was changed\./);

    // done_when 2: phone 3 (set-up from phone 1's file) matches, in other words.
    const matches = await addOnPhone(one.page, threeFile);
    assert.equal(matches.ok, 'true', matches.words);
    assert.match(matches.words, /set-up matches this phone/);
    assert.doesNotMatch(matches.words, /set up differently/);
    assert.notEqual(matches.words, differs.words);

    // Nothing was added to phone 1 by either file.
    assert.equal(await one.page.evaluate(async () => (await window.ospeli.core.events()).length), before, 'no event added on phone 1');
    assert.equal(await taps(one.page), 0);
    for (const x of [one, two, three]) assert.deepEqual(x.errors.filter((e) => !/favicon/.test(e)), []);
  } finally { for (const x of [one, two, three]) await x.context.close(); }
});
