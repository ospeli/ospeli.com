// ospeli/ospeli#371 on screen (RULES 3: measure flows, never people), on Example Polyclinic.
// (1) A "Staff attitude" note naming a room asks "This may point to one person. Save anyway?" before
//     anything is saved; the person decides: Save anyway or Change it, both at least 44 px tall.
// (2) Clinic day shows nothing about late starts by default (no "First patient called N min after the
//     start", no Late clinic starts row or column, no start punctuality), only "Late starts: off at
//     this site"; the Outpatient manager switches it on and the figures come back. The month's CSV on
//     the Data page has no late-start columns while it is off. At 360, 390 and 1280 px, no sideways
//     scroll. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked
const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site: morning clinics done

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const logged = (page) => page.evaluate(async () => (await window.ospeli.core.events({ type: 'feedback.logged' })).length);
// The clinic screen may draw itself again while it is read (fresh figures): try the scroll again then.
const shot = async (page, loc, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (let i = 0; ; i++) { try { await loc.scrollIntoViewIfNeeded({ timeout: 3000 }); break; } catch (e) { if (i >= 4) throw e; } }
  await page.screenshot({ path: `${SHOTS}/${name}` });
};

for (const [width, height] of [[390, 844], [360, 800], [1280, 860]]) {
  const touch = width < 1000;
  const tap = (loc) => (touch ? loc.tap() : loc.click());

  test(`done_when (1) #371 at ${width} px: a Staff attitude note naming a room asks before saving; Change it and Save anyway`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'clinic-receptionist');
    await page.evaluate(() => { location.hash = '#/feedback/quick'; });
    await page.waitForSelector('[data-test="log-form"]');
    const n = await logged(page);
    await tap(page.locator('.fb-pick', { hasText: 'Complaint' }));
    await tap(page.locator('.fb-pick', { hasText: 'Staff attitude' }));
    await page.fill('[data-test="fb-note"]', 'Rude in room 3');
    await tap(page.locator('[data-cmd="ospeli_experience_complaint_log"]'));
    const ask = page.locator('[data-test="one-person"]');
    await ask.waitFor();
    assert.match(await ask.innerText(), /^This may point to one person\. Save anyway\?/);
    assert.equal(await logged(page), n, 'nothing saved before the person decides');
    for (const t of ['one-person-save', 'one-person-change']) {
      const b = await page.locator(`[data-test="${t}"]`).boundingBox();
      assert.ok(b.height >= 44, `${t}: ${b.height} px tall`);
    }
    assert.deepEqual(await page.locator('[data-test="one-person"] button').allInnerTexts(), ['Save anyway', 'Change it']);
    assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-test="one-person"] p')).fontSize)) >= 15, '15 px text');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await shot(page, ask, `one-person-prompt-${width}.png`);
    // Change it: the ask goes, the note stays to be changed, nothing saved.
    await tap(page.locator('[data-test="one-person-change"]'));
    assert.equal(await ask.count(), 0);
    assert.equal(await page.inputValue('[data-test="fb-note"]'), 'Rude in room 3');
    assert.equal(await logged(page), n);
    // Asked again; Save anyway saves it as typed.
    await tap(page.locator('[data-cmd="ospeli_experience_complaint_log"]'));
    await ask.waitFor();
    await tap(page.locator('[data-test="one-person-save"]'));
    await page.waitForFunction(() => /^Saved: FB-\d{5}/.test(document.querySelector('[data-test="log-status"]').textContent));
    assert.equal(await logged(page), n + 1);
    assert.equal(await page.evaluate(async () => (await window.ospeli.core.events({ type: 'feedback.logged' })).at(-1).data.note), 'Rude in room 3');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`done_when (2) #371 at ${width} px: Clinic day says nothing about late starts by default; the Outpatient manager switches them on`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-measures"]');
    // Everything on the page but the switch itself (its heading names what it switches).
    const main = async () => (await page.evaluate(() => { const m = document.querySelector('#main').cloneNode(true); m.querySelector('[data-test="late-starts"]')?.remove(); return m.innerText ?? m.textContent; }))
      .replace(/Late starts: off at this site\.?/g, '');
    assert.doesNotMatch(await main(), /late start|late clinic|after the start|started on time|on time|start punctuality/i, 'nothing about late starts');
    assert.equal(await page.locator('[data-measure="late"]').count(), 0);
    assert.equal((await page.locator('[data-test="sm-late-off"]').innerText()).trim(), 'Late starts: off at this site');
    const card = page.locator('[data-test="late-starts"]');
    assert.equal(await card.getAttribute('data-on'), 'false');
    assert.equal(await page.locator('[data-late="off"]').getAttribute('aria-pressed'), 'true');
    const heights = await page.evaluate(() => [...document.querySelectorAll('[data-test="late-starts"] button')].map((b) => b.getBoundingClientRect().height));
    assert.equal(heights.length, 2, 'Off and On');
    for (const x of heights) assert.ok(x >= 44, `switch ${x} px tall`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await shot(page, card, `late-starts-off-${width}.png`);
    await tap(page.locator('[data-late="on"]'));
    await page.waitForSelector('[data-test="late-starts"][data-on="true"]');
    await page.waitForSelector('[data-test="site-measures"] [data-measure="late"]');
    assert.match(await page.locator('#main').innerText(), /Late clinic starts/);
    assert.match(await page.locator('#main').innerText(), /First patient called|First recorded call|Nobody called yet|No call time recorded/);
    const e = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'clinics.late-starts-set' })).at(-1));
    assert.deepEqual([e.actorRole, e.data], ['outpatient-manager', { on: true }]);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await shot(page, page.locator('[data-test="late-starts"]'), `late-starts-on-${width}.png`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('done_when (2) #371: the month\'s CSV on the Data page has no late-start columns at Example Polyclinic by default', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-12-03T14:20:00Z', example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="month-csv"]');
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  const file = join(tmpdir(), `one-person-371-${process.pid}.csv`);
  await download.saveAs(file);
  const text = readFileSync(file, 'utf8');
  assert.match(text, /Late starts: off at this site/);
  assert.match(text, /Clinic measures/);
  // "later" in the walk chart's verdict words (#367), which the CSV carries since #403, is not about late
  // starts, nor is the late-tap note (#490: the desk's Arrived tap, a clinic-wide caveat); every other "late" still fails.
  assert.doesNotMatch(text.replace('Late starts: off at this site', '').replace('A late tap makes the wait look shorter.', '').replace(/\blater\b/gi, ''), /late/i, 'no late-start column or figure');
  assert.deepEqual(errors, []);
  await context.close();
});
