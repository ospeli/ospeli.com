// ospeli/ospeli#371 on screen, at Example Polyclinic, at 360, 390 and 1280 px.
// done_when (1): the clinic receptionist logs a "Staff attitude" complaint whose note names a room
//   ("The doctor in room 3 was rude"); Save asks "This may point to one person. Save anyway?" and
//   nothing is written; "Save anyway" saves it. Asks, never blocks.
// done_when (2): Clinic day shows no "First patient called" line and "Off" for late clinic starts by
//   default; the outpatient manager switches late-start figures on for the Central site and the
//   Central clinics show their start figure again, Riverside's still none. Other roles see no switch.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site: morning clinics done
const count = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);
const tap = (page, sel, touch) => (touch ? page.locator(sel).first().tap() : page.locator(sel).first().click());
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

for (const [width, height] of [[390, 844], [360, 800], [1280, 860]]) {
  const touch = width < 1000;
  test(`done_when (#371) 1 at ${width} px: a Staff attitude note naming room 3 asks "This may point to one person. Save anyway?" before saving`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: null });
    await setRole(page, 'clinic-receptionist');
    await page.evaluate(() => { location.hash = '#/feedback'; });
    await page.waitForSelector('[data-test="log-form"]');
    await page.locator('.fb-pick', { hasText: 'Complaint' }).first()[touch ? 'tap' : 'click']();
    await page.locator('.fb-pick', { hasText: 'Staff attitude' }).first()[touch ? 'tap' : 'click']();
    await page.fill('#fb-note', 'The doctor in room 3 was rude');
    const n = await count(page);
    await tap(page, '[data-cmd="ospeli_experience_complaint_log"]', touch);
    await page.waitForSelector('[data-test="one-person-ask"]');
    assert.equal((await page.locator('[data-test="one-person-ask"]').innerText()).trim(), 'This may point to one person. Save anyway?');
    assert.equal(await count(page), n, 'nothing written before the answer');
    for (const sel of ['[data-test="save-anyway"]', '[data-test="change-note"]']) {
      const box = await page.locator(sel).boundingBox();
      assert.ok(box.height >= 44, `${sel}: 44 px touch target`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    await page.locator('[data-test="log-status"]').scrollIntoViewIfNeeded();
    await shot(page, `ask-${width}`);
    await tap(page, '[data-test="save-anyway"]', touch);
    await page.waitForFunction(() => /^Saved: FB-\d{5}/.test(document.querySelector('[data-test="log-status"]').textContent));
    const ev = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'feedback.logged' })).at(-1));
    assert.deepEqual([ev.data.theme, ev.data.note, ev.actorRole], ['attitude', 'The doctor in room 3 was rude', 'clinic-receptionist']);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`done_when (#371) 2 at ${width} px: late-start figures off by default at Example Polyclinic; the manager switches them on for one site`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: null });
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-measures"]');
    assert.equal(await page.locator('[data-test="clinics"]').getByText(/First (patient called|recorded call)/).count(), 0, 'no start figure on any clinic');
    for (const id of ['site-central', 'site-riverside', 'both']) {
      assert.equal((await page.locator(`[data-test="site-measures"] [data-site="${id}"] [data-measure="late"] dd`).innerText()).trim(), 'Off', `${id}: late clinic starts off`);
    }
    assert.equal((await page.locator('[data-kpi="clinic-start-punctuality"] .cl-kpi-value').innerText()).trim(), 'Off');
    const sw = page.locator('[data-test="late-switch"] li[data-site="site-central"] [data-test="late-starts-switch"]');
    assert.equal((await sw.innerText()).trim(), 'Switch on');
    assert.ok((await sw.boundingBox()).height >= 44, '44 px touch target');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    await page.locator('[data-test="late-switch"]').scrollIntoViewIfNeeded();
    await shot(page, `late-switch-off-${width}`);
    await (touch ? sw.tap() : sw.click());
    await page.waitForSelector('[data-test="late-switch"] li[data-site="site-central"][data-on="true"]');
    const ev = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'clinics.late-starts-set' })).at(-1));
    assert.deepEqual([ev.actorRole, ev.data.siteId, ev.data.on], ['outpatient-manager', 'site-central', true]);
    assert.match((await page.locator('[data-test="site-measures"] [data-site="site-central"] [data-measure="late"] dd').innerText()).trim(), /^\d+$/, 'Central: a count again');
    assert.equal((await page.locator('[data-test="site-measures"] [data-site="site-riverside"] [data-measure="late"] dd').innerText()).trim(), 'Off', 'Riverside keeps its own setting');
    const startLines = await page.locator('[data-test="clinics"] li.cl-day').evaluateAll((lis) => lis.map((li) => [li.querySelector('h3').textContent, /First (patient called|recorded call)|Nobody called yet|No call time/.test(li.textContent)]));
    assert.ok(startLines.some(([name, has]) => /Central/.test(name) && has), `a Central clinic shows its start figure ${JSON.stringify(startLines)}`);
    assert.ok(startLines.filter(([name]) => /Riverside/.test(name)).every(([, has]) => !has), 'Riverside clinics show none');
    await page.locator('[data-test="late-switch"]').scrollIntoViewIfNeeded();
    await shot(page, `late-switch-on-${width}`);
    assert.deepEqual(errors, []);
    await context.close();

    // Not the manager: no switch, and the words say who can switch.
    const other = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: null });
    await setRole(other.page, 'clinic-nurse');
    await other.page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await other.page.waitForSelector('[data-test="late-switch"]');
    assert.equal(await other.page.locator('[data-test="late-starts-switch"]').count(), 0);
    assert.match(await other.page.locator('[data-test="late-switch"]').innerText(), /can switch them/);
    assert.deepEqual(other.errors, []);
    await other.context.close();
  });
}
