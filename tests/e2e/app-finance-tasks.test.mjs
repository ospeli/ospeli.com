// Finance and budgets (module finance, area D1): the Expert panel's blockers of 4 Dec 2026 that need a
// browser (ospeli/ospeli#297, lane B run 5), and the navigation-v2 checks on the module's page.
//   1. The panel's own check: an order of 400, then spend of 400 for it, and one tap says the order is
//      paid: the line shows committed 1,800, spent 600 and "1,400 units over".
//   4. The budget holder records only from the ward or department they picked: the whole-site view
//      has no record button (who holds which line is a founder decision, still open).
//   5. The finance officer at 1280 px sets a line's plan, puts an entry right and closes last year's
//      line, through the shared ospeli_budgets_* commands; the closed line refuses a new entry.
//   Navigation v2: no colour outside the shell's variables; axe-core (WCAG 2.0/2.1 A and AA) clean at
//   360x640, 390x844 and 1280x800 with every panel open; at 360 and 390 px every target at least
//   44 by 44 px and every text at least 15 px, no sideways scroll.
// Fixed clock, synthetic example hospital only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const PANEL_CLOCK = '2026-12-04T13:40:00Z'; // the panel's clock: Friday 09:40 at the example site
const CLOCK = '2026-11-10T14:00:00Z';
const ESTATES = 'bl-2026-equipment-repairs-dept-estates';
const UTIL = 'bl-2026-utilities-dept-estates';

async function asRole(page, role) {
  await setRole(page, role);
  await page.evaluate(() => {
    const x = document.querySelector('.fn');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/finance') location.hash = '#/finance/_';
    location.hash = '#/finance';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.fn'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="month-line"]'); }, role);
}
async function pick(page, cc) {
  await page.selectOption('.fn [data-test="cost-centre"]', cc);
  await page.waitForFunction((c) => document.querySelector('.fn [data-test="cost-centre"]')?.value === c && document.querySelector('.fn [data-test="total"]'), cc);
}
const run = (page, name, input, who) => page.evaluate(async ([n, i, w]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, typeof w === 'string' ? { type: 'human', role: w } : w); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, who]);
const budgetLog = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('budget.')));
const lineFigs = (page, id) => page.evaluate((l) => {
  const li = document.querySelector(`.fn [data-line="${l}"][data-test="line"]`);
  return li && { words: li.querySelector('[data-test="line-words"]').textContent, committed: li.querySelector('[data-test="committed"]').textContent, spent: li.querySelector('[data-test="spent"]').textContent };
}, id);
async function record(page, lineId, verb, units) {
  const line = page.locator(`.fn [data-line="${lineId}"][data-test="line"]`);
  if (!(await line.locator(`[data-test="record-${verb}"][open]`).count())) await line.locator(`[data-test="record-${verb}"] summary`).click();
  const n = (await budgetLog(page)).length;
  await line.locator(`[data-test="amount-${verb}"]`).fill(String(units));
  await line.locator(`[data-test="save-${verb}"]`).click();
  await waitUntil(page, async (k) => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('budget.')).length > k, n);
}

// ---------------------------------------------------------------- blocker 1, the panel's own numbers
test('blocker 1: an order of 400 and its invoice of 400, with one tap on "paid", leave committed 1,800, spent 600 and "1,400 units over"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: PANEL_CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, 'dept-estates');
  const start = await lineFigs(page, ESTATES);
  assert.deepEqual([start.committed, start.spent], ['1,800 units', '200 units'], 'the panel\'s starting figures');
  await record(page, ESTATES, 'commit', 400);
  await record(page, ESTATES, 'spend', 400);
  await page.waitForSelector(`.fn [data-line="${ESTATES}"] [data-test="paid-ask"]`);
  const twice = await lineFigs(page, ESTATES);
  assert.deepEqual([twice.committed, twice.spent], ['2,200 units', '600 units'], 'before the tap the order is still open');
  const paid = page.locator(`.fn [data-line="${ESTATES}"] [data-test="paid-ask"] [data-cmd="ospeli_budgets_commitment_release"]`).first();
  assert.match(await paid.textContent(), /^Order of 400 units, this month: paid$/, 'the newest order first, in words');
  await paid.tap();
  await page.waitForFunction((l) => document.querySelector(`.fn [data-line="${l}"] [data-test="committed"]`)?.textContent === '1,800 units', ESTATES);
  const once = await lineFigs(page, ESTATES);
  assert.deepEqual([once.committed, once.spent], ['1,800 units', '600 units']);
  assert.match(once.words, /would take it 1,400 units over/);
  assert.equal(await page.locator(`.fn [data-line="${ESTATES}"] [data-test="paid-ask"]`).count(), 0, 'the question is gone once answered');
  const rel = (await budgetLog(page)).filter((e) => e.type === 'budget.commitment-released').at(-1);
  assert.deepEqual([rel.actorRole, rel.data.amount, rel.data.reason], ['budget-holder', 40000, 'Spent: the actual is recorded']);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- blocker 4, on the screen
test('blocker 4: the budget holder records only from the ward or department picked; the whole-site view has no record button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  await pick(page, '_site');
  assert.ok(await page.locator('.fn [data-test="line"]').count() >= 8);
  assert.equal(await page.locator('.fn [data-test="record-spend"], .fn [data-test="record-commit"]').count(), 0, 'no record button on the whole site');
  assert.ok(await page.locator('.fn').getByText('To record, pick your ward or department above.').first().isVisible());
  await pick(page, 'dept-estates');
  assert.ok(await page.locator(`.fn [data-line="${UTIL}"] [data-test="record-spend"]`).count() === 1, 'and on their own lines they can');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- blocker 5, the finance officer's tasks
test('blocker 5: the finance officer at 1280 px sets a plan, puts an entry right and closes last year\'s line; the closed line refuses a new entry', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, height: 800, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'finance-officer');
  await pick(page, 'dept-estates');
  const tasks = page.locator('.fn [data-test="finance-tasks"]');
  assert.equal(await tasks.count(), 1);
  // Set a plan: supplies for Facilities, 1,200 for the year, spread evenly: 100 this month.
  await tasks.locator('[data-test="set-plan"] summary').click();
  const save = tasks.locator('[data-test="save-plan"]');
  assert.ok(await save.isDisabled(), 'nothing is chosen in advance');
  await tasks.locator('[data-test="plan-cc"]').selectOption('dept-estates');
  await tasks.locator('[data-test="plan-cat"]').selectOption('supplies');
  await tasks.locator('[data-test="plan-total"]').fill('1200');
  assert.equal(await save.textContent(), 'Save a plan of 1,200 units for the year');
  await save.click();
  const SUP = 'bl-2026-supplies-dept-estates';
  await page.waitForSelector(`.fn [data-line="${SUP}"][data-test="line"]`);
  assert.equal(await page.locator(`.fn [data-line="${SUP}"] dl.fn-figs > div:first-child dd`).textContent(), '100 units');
  const set = (await budgetLog(page)).filter((e) => e.type === 'budget.set' && e.subject === SUP);
  assert.deepEqual([set.length, set[0].actorRole, set[0].data.months.reduce((s, x) => s + x, 0)], [1, 'finance-officer', 120000]);
  // Put an entry right: the budget holder's spend of 77 on utilities, taken back as "Wrong amount".
  const spend = await run(page, 'ospeli_budgets_actual_record', { entries: [{ lineId: UTIL, month: 11, amount: 7700 }], source: 'entered' }, 'budget-holder');
  const id = spend.entryIds[0];
  await page.waitForSelector(`.fn [data-test="entries"] [data-entry="${id}"]`, { state: 'attached' });
  if (!(await tasks.locator('[data-test="entries"][open]').count())) await tasks.locator('[data-test="entries"] > summary').click();
  await tasks.locator(`[data-entry="${id}"] [data-test="correct"] summary`).click();
  await tasks.locator(`[data-entry="${id}"] [data-reason="Wrong amount"]`).click();
  const rev = await waitUntil(page, async (e) => (await window.ospeli.core.events()).find((x) => x.type === 'budget.entry-reversed' && x.data.reverses === e) || null, id);
  assert.deepEqual([rev.actorRole, rev.data.amount, rev.data.reason], ['finance-officer', 7700, 'Wrong amount']);
  // Close last year's line, then a new entry on it is refused.
  // The example hospital holds this year only: last year's line is set first, as a finance officer would have.
  const OLD = 'bl-2025-utilities-dept-estates';
  assert.equal((await run(page, 'ospeli_budgets_set', { costCentreId: 'dept-estates', category: 'utilities', year: 2025, split: 'even', total: 4800000 }, 'finance-officer')).lineId, OLD);
  await page.waitForSelector(`.fn [data-close="${OLD}"]`, { state: 'attached' });
  if (!(await tasks.locator('[data-test="close-year"][open]').count())) await tasks.locator('[data-test="close-year"] > summary').click();
  const row = tasks.locator(`[data-close="${OLD}"]`);
  assert.equal(await row.count(), 1, `last year's line ${OLD} is offered for closing`);
  await row.locator('[data-test="close-line"]').click();
  await waitUntil(page, async (l) => (await window.ospeli.core.events()).some((x) => x.type === 'budget.line-closed' && x.subject === l), OLD);
  await page.waitForFunction((l) => !document.querySelector(`.fn [data-close="${l}"]`), OLD);
  const refused = await run(page, 'ospeli_budgets_actual_record', { entries: [{ lineId: OLD, month: 12, amount: 500 }], source: 'entered' }, 'finance-officer');
  assert.equal(refused.error, 'conflict', 'a closed line takes no new entry');
  assert.match(refused.message, /closed/);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- navigation v2
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black|red|green|blue|grey|gray|orange|yellow|purple|pink|navy|teal)\b(?=\s*[;,)}'"])/g;
test('tokens: no colour written outside the shell\'s variables in the module\'s style sheet or screen code', () => {
  const css = readFileSync(new URL('../../web/app/modules/finance/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const js = readFileSync(new URL('../../web/app/modules/finance/view.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.deepEqual([...(css.match(COLOUR) || []), ...(js.match(COLOUR) || [])], []);
});

async function openAll(page) {
  for (let i = 0; i < 4; i++) await page.evaluate(() => { for (const d of document.querySelectorAll('.fn details')) d.open = true; });
  await page.waitForTimeout(200);
}
async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run({ include: [['.fn']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')} | ${n.html.slice(0, 100)}`));
  });
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  const seen = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden' && n.getBoundingClientRect().width > 1 && n.getBoundingClientRect().height > 1;
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  if (wide > 0) out.push(`sideways scroll ${wide}px`);
  for (const n of document.querySelectorAll('.fn button, .fn a[href], .fn select, .fn summary, .fn input')) {
    if (!seen(n)) continue;
    const b = n.getBoundingClientRect();
    if (b.height < 43.5 || b.width < 43.5) out.push(`target ${n.tagName} "${(n.textContent || '').trim().slice(0, 30)}" is ${Math.round(b.width)}x${Math.round(b.height)}`);
  }
  for (const n of document.querySelectorAll('.fn, .fn *')) {
    if (!seen(n) || n.closest('.sr-only') || ![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
    const px = parseFloat(getComputedStyle(n).fontSize);
    if (px < 14.95) out.push(`text "${n.textContent.trim().slice(0, 30)}" is ${px}px`);
  }
  return [...new Set(out)];
});
for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`navigation v2 at ${width}x${height}: axe clean with every panel open (budget holder after a save, finance officer)${width < 900 ? ', targets 44 by 44 px and text 15 px' : ''}`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 900, clock: CLOCK, path: '#/finance' });
    const problems = [];
    await asRole(page, 'budget-holder');
    await pick(page, 'dept-estates');
    await record(page, UTIL, 'commit', 30);
    await record(page, UTIL, 'spend', 20);
    await page.waitForSelector('.fn [data-test="undo"]');
    await page.waitForSelector('.fn [data-test="paid-ask"]');
    await openAll(page);
    problems.push(...(await axeFaults(page)).map((x) => `holder: ${x}`));
    if (width < 900) problems.push(...(await phoneProblems(page)).map((x) => `holder: ${x}`));
    await asRole(page, 'finance-officer');
    await page.waitForSelector('.fn [data-test="finance-tasks"]');
    await openAll(page);
    problems.push(...(await axeFaults(page)).map((x) => `officer: ${x}`));
    if (width < 900) problems.push(...(await phoneProblems(page)).map((x) => `officer: ${x}`));
    assert.deepEqual(problems, []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
