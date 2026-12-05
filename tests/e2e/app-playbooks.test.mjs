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

// ---- Expert panel (lane B run 4) B1 to B4 and the Critic's blockers (ospeli/ospeli#289) ----

test('B1: from a first open as the outpatient manager at 390 px, Journey has the monthly report; a search for "monthly report" finds it and a tap opens it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true, department: 'outpatients' });
  try {
    await setRole(page, 'outpatient-manager');
    await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/journey'; });
    await page.waitForSelector('#main .journey');
    const chip = page.locator('#main .journey a[data-module="playbooks"]');
    assert.equal(await chip.count(), 1, 'a Journey chip for the monthly report');
    await page.locator('[data-test="journey-search"]').fill('monthly report');
    assert.equal(await chip.isVisible(), true, 'the search finds it');
    assert.ok((await chip.boundingBox()).height >= 44, 'a 44 px target');
    await chip.tap();
    await page.waitForSelector('.mod-playbooks [data-test="report-sheet"]');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('B2, B3, B4 and N2 at 390 px: no "from 0" on the seeded reports, left before being seen above 0 and as the command says, few records said outside the closed section and on paper', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
  try {
    await asRole(page, 'outpatient-manager');
    for (const month of ['2026-12', '2026-11']) {
      await page.locator('[data-test="pick-month"]').selectOption(month);
      await page.waitForFunction((m) => document.querySelector('.mod-playbooks')?.dataset.month === m, month);
      const sheet = await page.locator('[data-test="report-sheet"]').textContent();
      assert.doesNotMatch(sheet, /from 0\b/, `${month}: no comparison with a period the log does not cover`);
      assert.match(sheet, /No records before 4 November: no fair comparison/);
    }
    assert.match(await page.locator('[data-test="report-sheet"] h2').textContent(), /^Outpatients: November 2026 \(records from 4 November\)$/);
    // B4: the seeded November report shows patients who left before being seen, as the command counts them.
    const want = await cmd(page, 'ospeli_playbooks_report', { month: '2026-11', departmentId: 'dept-outpatients' }, 'outpatient-manager');
    const left = want.figures.find((f) => f.id === 'left-unseen').value;
    assert.ok(left > 0, 'someone left before being seen in November');
    assert.equal(await page.locator('[data-test="fig-left-unseen"] .pb-value').textContent(), `${left} patients`);
    // The figures rest on: shown on the sheet itself, not only inside the closed section.
    assert.equal(await page.locator('[data-test="definitions"] .pb-rest').count(), 0);
    assert.equal(await page.locator('[data-test="report-sheet"] .pb-rest').isVisible(), true);
    assert.equal(await page.locator('[data-test="care"]').count(), 0, 'November rests on many waits: no care line');
    // N2 and B3: the Emergency department has no booked clinic sessions and few waits.
    await page.locator('[data-test="pick-department"]').selectOption('dept-emergency');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.department === 'dept-emergency');
    assert.match(await page.locator('[data-test="fig-patients-seen"]').textContent(), /Not counted here: no booked clinic sessions/);
    const care = page.locator('[data-test="report-sheet"] > [data-test="care"]');
    assert.equal(await care.isVisible(), true, 'the care line is on the sheet, outside the closed section');
    assert.match(await care.textContent(), /^Few records this month: read with care\./);
    await page.evaluate(() => { window.print = () => {}; });
    await tap(page, '[data-test="print"]');
    assert.match(await page.locator('.print-sheet-root').textContent(), /Few records this month: read with care/, 'the care line is on paper');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Critic 2: a double tap on Save 120 ms apart saves one action and says only "Action saved." in plain words', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
  try {
    await asRole(page, 'ops-manager');
    await page.locator('[data-test="pick-month"]').selectOption('2026-11');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.month === '2026-11');
    await page.evaluate(() => { window.__toasts = []; new MutationObserver(() => { const t = document.querySelector('#toast').textContent; if (t && window.__toasts.at(-1) !== t) window.__toasts.push(t); }).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); });
    // Three times: the second tap may land while the first is saving, or just after it is saved.
    const titles = ['Open a second check-in desk on clinic mornings', 'Walk one eye clinic visit again in December', 'Call the eye clinic patients in booked order'];
    for (const [i, title] of titles.entries()) {
      await page.locator('[data-test="action-what"]').fill(title);
      await page.locator('[data-test="action-who"]').selectOption('clinic-receptionist');
      await page.locator('[data-test="action-when"]').fill('2026-12-18');
      const btn = page.locator('[data-test="save-action"]');
      await btn.scrollIntoViewIfNeeded();
      const box = await btn.boundingBox();
      const x = box.x + box.width / 2; const y = box.y + box.height / 2;
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(120);
      await page.touchscreen.tap(x, y);
      await page.waitForFunction((n) => document.querySelectorAll('[data-test="report-sheet"] [data-test="action"]').length >= n, i + 1);
      await page.waitForTimeout(800);
      assert.equal(await page.locator('[data-test="report-sheet"] [data-test="action"]').count(), i + 1, `${title}: saved once`);
    }
    const toasts = await page.evaluate(() => window.__toasts);
    assert.deepEqual(toasts.filter((t) => t !== 'Action saved.'), [], `only "Action saved." is said: ${JSON.stringify(toasts)}`);
    assert.ok(toasts.length >= 1 && toasts.every((t) => !/input\.|Not saved/.test(t)));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('Critic 3: an action saved by mistake is taken back on the page at 390 px (44 px target); the log keeps both entries; paper leaves it out', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
  try {
    await asRole(page, 'ops-manager');
    await page.locator('[data-test="pick-month"]').selectOption('2026-11');
    await page.waitForFunction(() => document.querySelector('.mod-playbooks')?.dataset.month === '2026-11');
    await page.locator('[data-test="action-what"]').fill('Walk one clinic visit again in December');
    await page.locator('[data-test="action-who"]').selectOption('porter');
    await page.locator('[data-test="action-when"]').fill('2026-12-18');
    await tap(page, '[data-test="save-action"]');
    await page.waitForSelector('[data-test="report-sheet"] [data-test="action"]');
    const back = page.locator('[data-test="take-back"]');
    assert.equal(await back.count(), 1, 'a way to take it back');
    await back.scrollIntoViewIfNeeded();
    assert.ok((await back.boundingBox()).height >= 44, 'a 44 px target');
    await back.tap();
    await page.waitForFunction(() => /· Dropped$/.test(document.querySelector('[data-test="report-sheet"] [data-test="action"]')?.textContent || ''));
    const log = await page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('action.')).map((e) => [e.type, e.data?.status ?? null, e.data?.reason ?? null]));
    assert.deepEqual(log, [['action.created', null, null], ['action.status', 'dropped', 'Raised by mistake']]);
    assert.equal(await page.locator('[data-test="take-back"]').count(), 0, 'nothing left to take back');
    await page.evaluate(() => { window.print = () => {}; });
    await tap(page, '[data-test="print"]');
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.print-sheet-root [data-test="action"]').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length), 0, 'an action taken back is not on paper');
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
