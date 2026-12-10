// Our way now (ospeli/ospeli#389, lean re-review 6 Dec): standard work has a home. On a map, "Agree
// this as our way" keeps the version in view as the agreed way, with an owner ROLE (picked from the
// role list, never a name) and the date. It prints on one A4 page. After the dated chart says "A real
// change", "Make Proposed our agreed way" is offered on the Result and needs a person's tap. One log
// entry (map.agreed) per agreement. With AI off (agents dial Off, guide off) it all works.
// Synthetic only: a made-up three-step scan visit and the fictional example processes; made-up
// times; the clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const LIST = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Scan', 'Imaging staff']];
const steps = (min) => [{ wait: 60, work: 120 }, { wait: min * 60 - 900, work: 240 }, { wait: 300, work: 180 }]
  .map((s, i) => ({ ...s, name: LIST[i][0], role: LIST[i][1] }));
// Twelve walks a day apart: six at about 30 min, then six at about 21 min. Six before the mark is more
// than the chart's 5 a side (#367, #446; was four before, 30, 31, 29, 32, mark after 4).
// The first walk is two days earlier (31 Oct), so the last walk and the agreement stay on 11 Nov.
const TOTALS = [30, 31, 29, 32, 30, 31, 22, 21, 23, 20, 22, 21];
const cmd = (page, name, input, role = 'ops-manager') => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const agreedLog = (page, mapId) => page.evaluate(async (id) => (await window.ospeli.core.auditLog()).filter((a) => a.action === 'map.agreed' && a.target === id).map((a) => ({ role: a.actorRole, type: a.actorType, detail: a.detail })), mapId);
const tall = async (page, sel) => (await page.locator(sel).boundingBox()).height >= 44;
// No print dialog in a test: window.print only counts (the page is already open, so set it in the page).
const noPrintDialog = (page) => page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
async function onePage(page) {
  await page.emulateMedia({ media: 'print' });
  const pdf = await page.pdf({ format: 'A4' });
  await page.emulateMedia({ media: 'screen' });
  return (pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
}

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} by ${height}, AI off: after the chart reads a signal (#446), a person makes Proposed our agreed way with an owner role and a date; it prints on one A4 page`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width, height, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-10-31T09:00:00Z', department: 'imaging' });
    await noPrintDialog(page);
    // AI off: the agents dial is at Off, and the map guide is switched off too.
    await page.goto(`${env.appUrl}#/agents`);
    await page.waitForSelector('[data-test="agents-dial"]');
    assert.equal(await page.getAttribute('[data-test="agents-dial"]', 'data-dial-now'), 'off', 'AI helpers are off');
    for (const [i, min] of TOTALS.entries()) {
      if (i) await page.clock.fastForward(24 * 3600 * 1000);
      await walkIt(page, steps(min), i ? { mapId: 'map-001' } : { title: 'Outpatient scan' });
    }
    await cmd(page, 'ospeli_maps_guide_set', { on: false });
    await page.goto(`${env.appUrl}#/process/map-001`);
    await page.waitForSelector('[data-test="run-chart"] svg');
    // No signal yet (no mark): nothing to agree is offered on the Result.
    assert.equal(await page.locator('[data-test="our-way-offer"]').count(), 0, 'no offer before a signal');

    await page.tap('[data-test="change-open"]');
    await page.selectOption('[data-test="change-after"]', '6');
    await page.tap('[data-test="change-save"]');
    await page.waitForSelector('[data-test="our-way-offer"]');
    assert.match(flat(await page.textContent('[data-test="run-verdict"]')), /^A signal worth a closer look/);
    assert.equal(flat(await page.textContent('[data-test="our-way-offer"]')), 'Make Proposed our agreed way');
    assert.ok(await tall(page, '[data-test="our-way-offer"]'), 'a 44 px tap');
    assert.ok(await tall(page, '[data-test="our-way-owner"]'), 'a 44 px owner picker');
    assert.match(flat(await page.textContent('[data-test="our-way"]')), /Not agreed yet/);
    // Nothing is agreed by itself, and not without an owner role.
    assert.equal((await cmd(page, 'ospeli_maps_get', { mapId: 'map-001', format: 'short' })).agreed, null);
    await page.tap('[data-test="our-way-offer"]');
    await page.waitForFunction(() => /Choose the role that owns it/.test(document.querySelector('[data-test="our-way-msg"]')?.textContent || ''));
    assert.equal((await cmd(page, 'ospeli_maps_get', { mapId: 'map-001', format: 'short' })).agreed, null, 'no agreed way without an owner role');
    // The picker lists roles, never people.
    const options = await page.locator('[data-test="our-way-owner"] option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]));
    assert.equal(options[0][0], '', 'no role chosen until a person chooses one');
    assert.ok(options.length > 2);
    const role = options.find(([v]) => v === 'ops-manager') || options[1];
    if (SHOTS) await page.locator('[data-test="our-way"]').screenshot({ path: `${SHOTS}/our-way-offer-${width}.png` });
    await page.selectOption('[data-test="our-way-owner"]', role[0]);
    await page.tap('[data-test="our-way-offer"]');
    await page.waitForSelector('[data-test="our-way-now"]');

    const m = await cmd(page, 'ospeli_maps_get', { mapId: 'map-001' });
    assert.ok(m.agreed, 'there is an agreed version');
    assert.equal(m.agreed.version, 'proposed');
    assert.equal(m.agreed.ownerRole, role[0], 'it has an owner role');
    assert.ok(Number.isFinite(Date.parse(m.agreed.at)), 'it has a date');
    assert.equal(m.agreed.at.slice(0, 10), '2026-11-11');
    assert.deepEqual(m.agreed.steps.map((s) => s.name), m.proposed.steps.map((s) => s.name));
    assert.deepEqual(await agreedLog(page, 'map-001'), [{ role: 'radiographer', type: 'human', detail: { version: 'proposed', ownerRole: role[0] } }], 'one log entry, by the person on this phone (their role)');
    assert.equal(flat(await page.textContent('[data-test="our-way-now"]')), `Our way since 11 Nov 2026 · Owner: ${role[1]} · 3 steps, from Proposed`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no sideways scroll');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/our-way-${width}.png`, fullPage: true });
    if (SHOTS) await page.locator('[data-test="our-way"]').screenshot({ path: `${SHOTS}/our-way-agreed-${width}.png` });

    // Print our way: one A4 page with the title, the owner role, the date and every step.
    await page.tap('[data-test="our-way-print"]');
    assert.equal(await page.evaluate(() => window.__printed), 1);
    await page.emulateMedia({ media: 'print' });
    const sheet = await page.evaluate(() => {
      const s = document.querySelector('[data-test="our-way-sheet"]');
      const shown = [...document.body.children].filter((e) => e.checkVisibility()).map((e) => e.dataset.test || e.id || e.tagName);
      return { text: s?.innerText || '', visible: !!s?.checkVisibility(), rows: s ? s.querySelectorAll('tbody tr').length : 0, shown };
    });
    assert.ok(sheet.visible, 'the sheet prints');
    assert.deepEqual(sheet.shown, ['our-way-sheet'], 'only the sheet prints');
    assert.equal(sheet.rows, 3);
    assert.match(flat(sheet.text), /Outpatient scan/);
    assert.match(flat(sheet.text), new RegExp(`Owner: ${role[1]}`));
    assert.match(flat(sheet.text), /Agreed 11 Nov 2026/);
    for (const [name, r] of LIST) assert.match(flat(sheet.text), new RegExp(`${name} ${r}`));
    if (SHOTS && width === 390) await page.screenshot({ path: `${SHOTS}/our-way-print.png`, fullPage: true });
    assert.equal(await onePage(page), 1, 'exactly one A4 page');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 by 844, AI off: on a typed map\'s Edit map, "Agree this as our way" keeps Today with an owner role and a date', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-01T10:00:00Z', department: 'wards' });
  await noPrintDialog(page);
  await cmd(page, 'ospeli_maps_guide_set', { on: false });
  const { mapId } = await cmd(page, 'ospeli_maps_create', { from: 'fault' });
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="our-way"]');
  assert.match(flat(await page.textContent('[data-test="guide"]')), /The guide is off/);
  assert.equal(flat(await page.textContent('[data-test="our-way-agree"]')), 'Agree this as our way');
  assert.ok(await tall(page, '[data-test="our-way-agree"]'));
  await page.selectOption('[data-test="our-way-owner"]', 'estates-tech');
  await page.tap('[data-test="our-way-agree"]');
  await page.waitForSelector('[data-test="our-way-now"]');
  const m = await cmd(page, 'ospeli_maps_get', { mapId, format: 'short' });
  assert.equal(m.agreed.version, 'today');
  assert.equal(m.agreed.ownerRole, 'estates-tech');
  assert.equal(m.agreed.at.slice(0, 10), '2026-12-01');
  assert.equal(m.agreed.stepCount, m.today.stats.steps);
  assert.equal((await agreedLog(page, mapId)).length, 1);
  assert.match(flat(await page.textContent('[data-test="our-way-now"]')), /^Our way since 1 Dec 2026 · Owner: [^·]+ · 9 steps, from Today$/);
  await page.tap('[data-test="our-way-print"]');
  assert.equal(await onePage(page), 1, 'a 9-step way is one A4 page');
  assert.deepEqual(errors, []);
  await context.close();
});
