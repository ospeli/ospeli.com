// Design audit 4 Dec 2026 (template conformance, navigation v2) and ospeli/ospeli#260 item 4.
// 1. Clinics: no planned feature outside the page's one closed "Coming later (n)" (it sat inside a
//    guide suggestion and in a notice on Templates).
// 2. Pharmacy: "Stock levels and expiry: planned" moves into the page's "Coming later (n)".
// 3. Diagnostics reception: the module's big button says "Mark request received", not just
//    "Received" (the ribbon's own step button reads "Received in lab starts").
// 4. Coral is kept for the longest wait or forward: "Reject" (navy outline), "Not arrived" (mango
//    note style) and an off-target KPI tile on the bed board (mango) read their computed colours.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CORAL = 'rgb(224, 88, 62)';
const NAVY = 'rgb(11, 47, 78)';
const MANGO = 'rgb(238, 155, 0)';
const MANGO_TINT = 'rgb(253, 240, 217)';
const PLANNED = /planned, not built yet|is planned|:\s*planned\b/i;

// Text naming a planned feature that sits outside the page's "Coming later" box.
const plannedOutside = (page, scope) => page.evaluate(([sel, src]) => {
  const re = new RegExp(src, 'i');
  const out = [];
  for (const el of document.querySelectorAll(`${sel} *`)) {
    if (el.closest('[data-test="page-coming-later"]')) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
    if (re.test(own)) out.push(own.trim().slice(0, 90));
  }
  return out;
}, [scope, PLANNED.source]);
async function laterBox(page, scope) {
  const box = page.locator(`${scope} [data-test="page-coming-later"]`);
  assert.equal(await box.count(), 1, 'one "Coming later" box on the page');
  const n = await box.locator('li').count();
  assert.equal((await box.locator('summary').textContent()).trim(), `Coming later (${n})`);
  assert.equal(await box.evaluate((d) => d.tagName === 'DETAILS' && !d.open), true, 'closed until tapped');
  return box.textContent();
}

// ---------------------------------------------------------------- Clinics
const CL_CLOCK = '2026-11-10T14:00:00Z';
async function clinicsAs(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((target) => {
    const x = document.querySelector('.cl');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/clinics/_';
    location.hash = target;
  }, `#/clinics/${screen}`);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.cl'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s; }, [role, screen]);
}

test('Clinics: planned features sit only under the page\'s closed "Coming later (n)", on Clinic day and on Templates', async () => {
  for (const width of [360, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: CL_CLOCK, path: '#/clinics' });
    await clinicsAs(page, 'outpatient-manager', 'summary');
    await page.waitForSelector('.cl [data-test="guide"] [data-rule="arrivals-bunched"]');
    assert.deepEqual(await plannedOutside(page, '.cl'), [], `Clinic day at ${width} px`);
    const later = await laterBox(page, '.cl');
    assert.match(later, /Changing clinic templates: planned, not built yet/);
    assert.match(later, /Recording reminder replies: planned, not built yet/);
    await clinicsAs(page, 'booking-clerk', 'templates');
    await page.waitForSelector('.cl [data-test="templates"]');
    assert.deepEqual(await plannedOutside(page, '.cl'), [], `Templates at ${width} px`);
    assert.match(await laterBox(page, '.cl'), /Changing clinic templates: planned, not built yet/);
    assert.match(await page.locator('.cl [data-test="read-only-templates"]').textContent(), /shown read-only/);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

// ---------------------------------------------------------------- Pharmacy
const PH_CLOCK = '2026-11-20T18:00:00Z';
async function pharmacyAs(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => {
    const x = document.querySelector('.mod-pharmacy');
    if (x) x.dataset.stale = 'true';
    location.hash = `#/pharmacy/${s}`;
    if (x && location.hash === `#/pharmacy/${s}`) window.dispatchEvent(new HashChangeEvent('hashchange'));
  }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-pharmacy'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && x.querySelector('[data-test="not-for"]'); }, [role, screen]);
}

test('Pharmacy: "Stock levels and expiry" sits only under the page\'s closed "Coming later (n)", on the queue and the summary', async () => {
  for (const width of [360, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: PH_CLOCK, path: '#/pharmacy' });
    for (const [role, screen] of [['pharmacy-technician', 'queue'], ['pharmacy-manager', 'summary']]) {
      await pharmacyAs(page, role, screen);
      assert.deepEqual(await plannedOutside(page, '.mod-pharmacy'), [], `${screen} at ${width} px`);
      assert.match(await laterBox(page, '.mod-pharmacy'), /Stock levels and expiry: planned, not built yet/);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
});

// ---------------------------------------------------------------- Diagnostics
const DX_CLOCK = '2026-11-19T14:00:00Z';
async function diagnosticsAs(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => { const x = document.querySelector('.dx'); if (location.hash === '#/diagnostics') return; if (x) x.dataset.stale = 'true'; location.hash = '#/diagnostics'; });
  await page.waitForFunction((r) => { const x = document.querySelector('.dx'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('.page-head'); }, role, { timeout: 20000 });
}

test('Diagnostics reception (#260 item 4): the big button says "Mark request received"; Reject is a navy outline; Not arrived is a mango note, never coral', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: DX_CLOCK, path: '#/diagnostics' });
  await diagnosticsAs(page, 'lab-reception');
  await page.waitForSelector('.dx [data-test="reception-row"] [data-test="receive"]');
  const labels = await page.locator('.dx [data-test="receive"]').allTextContents();
  assert.ok(labels.length > 0 && labels.every((t) => t.trim() === 'Mark request received'), `receive labels: ${[...new Set(labels)]}`);
  const reject = await page.locator('.dx [data-test="reception-row"] [data-test="reject"]').first().evaluate((b) => { const s = getComputedStyle(b); return { color: s.color, border: s.borderTopColor }; });
  assert.deepEqual(reject, { color: NAVY, border: NAVY }, 'Reject is a navy outline');
  await page.waitForSelector('.dx .chip.dx-hot');
  const chip = await page.locator('.dx .chip.dx-hot').first().evaluate((c) => { const s = getComputedStyle(c); return { text: c.textContent, bg: s.backgroundColor, color: s.color, ring: s.boxShadow }; });
  assert.equal(chip.text, 'Not arrived');
  assert.equal(chip.bg, MANGO_TINT, 'Not arrived uses the mango note fill');
  assert.equal(chip.color, NAVY);
  assert.ok(chip.ring.includes(MANGO), `a mango ring: ${chip.ring}`);
  const row = await page.locator('.dx .dx-row.is-late').first().evaluate((r) => getComputedStyle(r).borderLeftColor);
  assert.equal(row, MANGO, 'a not-arrived row is marked mango');
  const coral = await page.evaluate((c) => [...document.querySelectorAll('.dx [data-test="reception-row"], .dx [data-test="reception-row"] *, .dx [data-test="not-arrived"] h3')]
    .filter((el) => { const s = getComputedStyle(el); return [s.color, s.borderTopColor, s.borderLeftColor, s.backgroundColor].includes(c); }).map((el) => el.className || el.tagName), CORAL);
  assert.deepEqual(coral, [], 'no coral on the reception list');
  assert.notEqual(await page.locator('.dx [data-test="not-arrived"] h3').first().evaluate((x) => getComputedStyle(x).color), 'rgb(138, 36, 18)');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- Bed board
test('Bed board: an off-target KPI tile is marked mango, not coral (coral is for the longest wait or forward)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, clock: '2026-11-19T14:00:00Z', path: '#/beds' });
  await page.waitForSelector('#main .kpi');
  const off = await page.evaluate(() => {
    let tile = document.querySelector('#main .kpi.kpi-off');
    if (!tile) { tile = document.querySelector('#main .kpi').cloneNode(true); tile.classList.remove('kpi-on'); tile.classList.add('kpi-off'); document.querySelector('#main .kpi').after(tile); }
    return getComputedStyle(tile).borderTopColor;
  });
  assert.equal(off, MANGO);
  assert.deepEqual(errors, []);
  await context.close();
});
