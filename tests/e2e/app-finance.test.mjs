// Finance and budgets in the app (module finance, area D1): every role with no sideways scroll and no
// console error at 360, 390 and 1280 px; the budget holder's first five minutes on a 390 px touch phone
// (picks their department, sees the month in plain words with the over-plan line first, records an
// order and spend in whole units and the month changes, flags the line the guide points at and clears
// it); the finance officer at 1280 px reads the measures with definitions and switches the guide off
// and on (the page works the same); a role with no rights sees no action button; an agent's flag
// waits for a person. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: day 10 of November
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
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
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.fn button, .fn a, .fn summary, .fn select, .fn input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.fn *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const run = (page, name, input, who) => page.evaluate(async ([n, i, w]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, typeof w === 'string' ? { type: 'human', role: w } : w); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, who]);
const ESTATES = 'bl-2026-equipment-repairs-dept-estates';

const ROLES = ['budget-holder', 'finance-officer', 'ops-manager', 'coo'];
for (const width of [360, 390, 1280]) {
  test(`every role renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/finance' });
    for (const role of ROLES) {
      await asRole(page, role);
      if (role === 'budget-holder') await pick(page, 'dept-estates');
      await page.waitForSelector('.fn [data-test="total"]');
      for (const d of await page.locator('.fn details').all()) await d.evaluate((x) => { x.open = true; });
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} scrolls sideways by ${o} px at ${width}`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the budget holder's first five minutes, untrained, on a phone.
test('the budget holder\'s first five minutes on a 390 px touch phone: their month in words, an order and spend recorded, a flag raised and cleared', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'budget-holder');
  assert.equal(await page.locator('.fn [data-test="pick-first"]').count(), 1, 'nothing is chosen for them: they pick their department');
  await pick(page, 'dept-estates');
  assert.deepEqual(await phoneProblems(page), [], 'phone rules');
  // The month in plain words, and the line at risk first, on the first screen.
  const total = page.locator('.fn [data-test="total"]');
  assert.match(await total.textContent(), /this month/);
  const first = page.locator('.fn [data-test="line"]').first();
  assert.equal(await first.getAttribute('data-line'), ESTATES);
  assert.equal(await first.getAttribute('data-state'), 'at-risk');
  assert.match(await first.locator('[data-test="line-words"]').textContent(), /committed would take it .* over/);
  const box = await first.boundingBox();
  assert.ok(box.y < 844, 'the first line starts on the first screen');
  // Record an order of 250 units on the utilities line: the Save button says what is missing until an amount is typed.
  const util = page.locator('.fn [data-line="bl-2026-utilities-dept-estates"]');
  const committedBefore = await util.locator('[data-test="committed"]').textContent();
  await util.locator('[data-test="record-commit"] summary').tap();
  const save = util.locator('[data-test="save-commit"]');
  assert.equal(await save.textContent(), 'Type an amount first');
  assert.ok(await save.isDisabled());
  await util.locator('[data-test="amount-commit"]').fill('250');
  assert.equal(await save.textContent(), 'Save 250 units');
  await save.tap();
  await page.waitForFunction((b) => document.querySelector('.fn [data-line="bl-2026-utilities-dept-estates"] [data-test="committed"]')?.textContent !== b, committedBefore);
  // Spend of 1,200 units on the same line.
  const spentBefore = await util.locator('[data-test="spent"]').textContent();
  await util.locator('[data-test="record-spend"] summary').tap();
  await util.locator('[data-test="amount-spend"]').fill('1200');
  await util.locator('[data-test="save-spend"]').tap();
  await page.waitForFunction((b) => document.querySelector('.fn [data-line="bl-2026-utilities-dept-estates"] [data-test="spent"]')?.textContent !== b, spentBefore);
  const recorded = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['budget.actual-recorded', 'budget.commitment-recorded'] })).slice(-2).map((e) => [e.type, e.data.amount, e.actorRole]));
  assert.deepEqual(recorded, [['budget.commitment-recorded', 25000, 'budget-holder'], ['budget.actual-recorded', 120000, 'budget-holder']], 'whole units saved as minor units, by role');
  // The guide points at the line at risk, with its numbers; one tap flags it.
  const sugg = page.locator(`.fn [data-test="suggestions"] li[data-line="${ESTATES}"][data-rule="commitments-tip-over"]`);
  assert.match(await sugg.textContent(), /if all of it is spent/);
  await sugg.locator('[data-test="flag-line"]').tap();
  await page.waitForSelector(`.fn [data-line="${ESTATES}"] [data-test="flag"]`);
  // And clears it with what was done.
  await page.locator(`.fn [data-line="${ESTATES}"] [data-test="clear-flag"] summary`).tap();
  await page.locator(`.fn [data-line="${ESTATES}"] [data-outcome="Order or spend held back"]`).tap();
  await page.waitForFunction((l) => !document.querySelector(`.fn [data-line="${l}"] [data-test="flag"]`), ESTATES);
  const flags = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['finance.flag-raised', 'finance.flag-cleared'] })).map((e) => [e.type, e.actorRole]));
  assert.deepEqual(flags, [['finance.flag-raised', 'budget-holder'], ['finance.flag-cleared', 'budget-holder']]);
  assert.deepEqual(await phoneProblems(page), [], 'phone rules after the work');
  assert.ok((await noSideways(page)) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the finance officer at 1280 px: the whole site with over-plan lines first, the measures with definitions, the guide off and on, an agent\'s flag waiting', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'finance-officer');
  assert.equal(await page.locator('.fn [data-test="cost-centre"]').inputValue(), '_site', 'the whole site first');
  const states = await page.locator('.fn [data-test="line"]').evaluateAll((xs) => xs.map((x) => x.dataset.state));
  const rank = states.map((s) => ({ over: 0, 'at-risk': 1, on: 2, none: 3 }[s]));
  assert.deepEqual(rank, [...rank].sort((a, b) => a - b), 'over plan first');
  await page.locator('.fn [data-test="kpis"] summary').click();
  assert.equal(await page.locator('.fn [data-kpi]').count(), 4);
  assert.match(await page.locator('.fn [data-kpi="committed-not-spent"]').textContent(), /local definition/);
  // An agent's flag waits for a person on this page.
  await run(page, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'].map((w) => [w, true])) }, 'coo');
  await run(page, 'ospeli_agents_add', { name: 'budget-bot', role: 'budget-holder', wards: ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], days: 30 }, 'coo');
  const p = await run(page, 'ospeli_finance_flag_raise', { lineId: ESTATES, reason: 'commitments-tip-over', source: 'spend-sheet' }, { type: 'agent', agent: 'budget-bot', role: 'budget-holder' });
  assert.equal(p.status, 'proposed');
  await page.waitForFunction(() => /Flag line bl-2026-equipment-repairs-dept-estates/.test(document.querySelector('.fn [data-test="proposals"]')?.textContent || ''));
  assert.equal(await page.locator(`.fn [data-line="${ESTATES}"] [data-test="flag"]`).count(), 0, 'nothing flagged until a person accepts');
  // The guide off: no suggestions, the lines the same; then on again.
  const lines = await page.locator('.fn [data-test="line"]').count();
  await page.locator('.fn [data-test="guide-switch"]').click();
  await page.waitForSelector('.fn [data-test="guide"][data-on="false"]');
  assert.equal(await page.locator('.fn [data-test="suggestions"]').count(), 0);
  assert.equal(await page.locator('.fn [data-test="line"]').count(), lines, 'with the guide off the page works the same');
  await page.locator('.fn [data-test="guide-switch"]').click();
  await page.waitForSelector('.fn [data-test="guide"][data-on="true"]');
  assert.ok(await page.locator('.fn [data-test="suggestions"] li').count() > 0);
  assert.ok((await noSideways(page)) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights to record sees the lines, no action button, and who can', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/finance' });
  await asRole(page, 'ops-manager');
  await page.waitForSelector('.fn [data-test="line"]');
  assert.equal(await page.locator('.fn [data-cmd]').count(), 0, 'no button that runs a command');
  assert.match(await page.locator('.fn [data-test="read-only"]').textContent(), /Budget holder/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role the budget lines are not for (ward nurse) is told who they are for, with no error', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/finance' });
  await page.waitForSelector('.fn [data-test="not-for-role"]');
  assert.match(await page.locator('.fn [data-test="not-for-role"]').textContent(), /Budget holder/);
  assert.deepEqual(errors, []);
  await context.close();
});
