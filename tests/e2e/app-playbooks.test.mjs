// Playbooks (X2), slice 1, in the app: the one-page monthly report. At 360, 390 and 1280 px: no
// sideways scroll, no console error and no serious or critical axe fault; phone rules (targets 44 px,
// text 15 px) at 360 and 390; the manager agrees one action on a 390 px touch phone (who, what, by
// when) and it shows on the report; a role with no rights sees no action button and one line saying
// who can; the guide switch; the report prints alone on one page, A4 and Letter. Fixed clock;
// fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* reported below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T18:00:00Z'; // 14:00 at the example site
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mod-playbooks');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/playbooks') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/playbooks';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.mod-playbooks'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="not-for"]') && x.querySelector('[data-test="guide"]'); }, role);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-playbooks button, .mod-playbooks a, .mod-playbooks select, .mod-playbooks input, .mod-playbooks summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-playbooks *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && el.tagName !== 'OPTION' && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document.querySelector('.mod-playbooks'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`));
  });
}
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const fig = (page, id) => page.locator(`[data-test="fig-${id}"]`).textContent();

for (const width of [360, 390, 1280]) {
  test(`at ${width} px: every role's view has no sideways scroll, no console error and no serious axe fault${width < 1024 ? '; phone rules hold' : ''}`, async () => {
    assert.ok(axeSource, 'axe-core is installed (npm ci)');
    const phone = width < 1024;
    const { context, page, errors } = await openPage(env, { width, height: phone ? 780 : 860, clock: CLOCK, touch: phone });
    try {
      for (const role of ['ops-manager', 'ward-nurse', 'outpatient-manager']) {
        await asRole(page, role);
        assert.match(await page.locator('[data-test="report-sheet"] h2').textContent(), /: .*December 2026/);
        assert.ok(await noSideways(page) <= 0, `${role}: no sideways scroll`);
        await page.locator('[data-test="definitions"] summary').click();
        assert.deepEqual(await axeFaults(page), [], `${role}: axe at ${width}`);
        if (phone) assert.deepEqual(await phoneProblems(page), [], `${role}: phone rules at ${width}`);
        await page.locator('[data-test="definitions"] summary').click();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test('first five minutes, outpatient manager on a 390 px touch phone: November\'s report for outpatients, one action agreed (who, what, by when)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
  try {
    await asRole(page, 'outpatient-manager');
    assert.equal(await page.locator('.mod-playbooks').getAttribute('data-department'), 'dept-outpatients', 'the device\'s department is the report\'s');
    await page.locator('[data-test="pick-month"]').selectOption('2026-11');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.month === '2026-11');
    const want = await cmd(page, 'ospeli_playbooks_report', { month: '2026-11', departmentId: 'dept-outpatients' }, 'outpatient-manager');
    for (const f of want.figures) {
      const shown = await fig(page, f.id);
      if (f.value != null) assert.match(shown, new RegExp(`(^|\\D)${f.value}(\\D|$)`), `${f.name} shows ${f.value}`);
      assert.ok(shown.includes(f.change), `${f.name}: the change in words`);
    }
    assert.match(await fig(page, 'longest-wait'), /Where: /);
    assert.equal(await page.locator('[data-test="no-action"]').count(), 1);
    // The button says what is missing until the person picks; nothing is chosen in advance.
    assert.match(await page.locator('[data-test="save-action"]').textContent(), /Add what will be done, who does it, by when/);
    assert.equal(await page.locator('[data-test="save-action"]').isDisabled(), true);
    if (await page.locator('[data-test="use-words"]').count()) await tap(page, '[data-test="use-words"]');
    else await page.locator('[data-test="action-what"]').fill('Open a second check-in desk on clinic mornings');
    assert.ok((await page.locator('[data-test="action-what"]').inputValue()).length > 5);
    await page.locator('[data-test="action-who"]').selectOption('clinic-receptionist');
    await page.locator('[data-test="action-when"]').fill('2026-12-18');
    assert.equal(await page.locator('[data-test="save-action"]').textContent(), 'Save the action');
    await tap(page, '[data-test="save-action"]');
    await page.waitForSelector('[data-test="report-sheet"] [data-test="action"]');
    assert.match(await page.locator('[data-test="action"]').textContent(), /Who: Clinic receptionist · By: 2026-12-18 · Open/);
    const list = await cmd(page, 'ospeli_actions_list', { sourceKind: 'report', sourceId: 'rep-202611', placeId: 'dept-outpatients' }, 'coo');
    assert.equal(list.actions.length, 1);
    assert.equal(list.actions[0].ownerRole, 'clinic-receptionist');
    assert.equal(await noSideways(page), 0);
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('a role with no rights sees no action or guide button and one line saying who can', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 780, clock: CLOCK, touch: true });
  try {
    await asRole(page, 'ward-nurse');
    assert.equal(await page.locator('.mod-playbooks [data-cmd]').count(), 0);
    assert.match(await page.locator('[data-test="who-can"]').textContent(), /Operations manager/);
    assert.equal(await page.locator('[data-test="use-words"]').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('the guide switch, manager view at 1280 px: off, no suggestions and the same figures; on again', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, department: 'outpatients' });
  try {
    await asRole(page, 'ops-manager');
    await page.locator('[data-test="pick-month"]').selectOption('2026-11');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.month === '2026-11');
    const figs = await page.locator('[data-test="report-sheet"] .pb-figs').textContent();
    assert.ok(await page.locator('[data-test="suggestion"]').count() >= 1, 'the example site has a longest wait to suggest from');
    // Manager view: the figures sit in one row of four.
    const tops = await page.locator('.pb-fig').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    assert.equal(new Set(tops).size, 1, 'four figures side by side at 1280 px');
    await page.click('[data-test="guide-switch"]');
    await page.waitForFunction(() => /guide is off/.test(document.querySelector('[data-test="guide"]')?.textContent || ''));
    assert.equal(await page.locator('[data-test="suggestion"]').count(), 0);
    assert.equal(await page.locator('[data-test="report-sheet"] .pb-figs').textContent(), figs);
    await page.click('[data-test="guide-switch"]');
    await page.waitForSelector('[data-test="suggestion"]');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

const pages = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
test('the report prints alone, with its definitions, on one page of A4 and of Letter', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, department: 'outpatients' });
  try {
    await asRole(page, 'ops-manager');
    await page.locator('[data-test="pick-month"]').selectOption('2026-11');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.month === '2026-11');
    await page.locator('[data-test="action-what"]').fill('Walk one clinic visit again in December');
    await page.locator('[data-test="action-who"]').selectOption('outpatient-manager');
    await page.locator('[data-test="action-when"]').fill('2026-12-31');
    await page.click('[data-test="save-action"]');
    await page.waitForSelector('[data-test="report-sheet"] [data-test="action"]');
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
    await page.click('[data-test="print"]');
    assert.equal(await page.evaluate(() => window.__printed), 1);
    await page.emulateMedia({ media: 'print' });
    const others = await page.evaluate(() => [...document.body.children].filter((x) => !x.classList.contains('print-sheet-root') && getComputedStyle(x).display !== 'none' && x.tagName !== 'SCRIPT').map((x) => x.tagName));
    assert.deepEqual(others, [], 'only the report is printed');
    const printed = await page.locator('.print-sheet-root').textContent();
    for (const w of ['Longest wait', 'Patients seen', 'Left before being seen', 'Walk one clinic visit again in December', 'Source: local definition']) assert.ok(printed.includes(w), `printed: ${w}`);
    assert.equal(await page.locator('.print-sheet-root [data-test="action-form"], .print-sheet-root [data-cmd]').count(), 0, 'no buttons or form on paper');
    // Making a PDF fires afterprint, which takes the print copy away (as after a real print): press Print again for each paper size.
    for (const format of ['A4', 'Letter']) {
      await page.emulateMedia({ media: 'screen' });
      await page.click('[data-test="print"]');
      await page.emulateMedia({ media: 'print' });
      assert.equal(pages(await page.pdf({ format, printBackground: true })), 1, `one page of ${format}`);
    }
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await page.evaluate(() => window.__printed), 3);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('print-recovery') || !!document.querySelector('.print-sheet-root')), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
