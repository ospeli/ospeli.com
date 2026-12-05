// Governance and accreditation in the app (module governance, slice 1): every role on every screen
// with no sideways scroll and no console error at 360, 390 and 1280 px; phone rules (targets 44 px,
// text 15 px) for the document owner and the quality manager; reached from the Journey page on a
// phone; a role with no rights sees no action button and one line saying who can; the guide switch.
// The two first-five-minutes tests (ospeli/ospeli#112): the document owner on a 390 px touch phone
// (start a review, pick the next review date, send it for approval; the quality manager approves and
// "past review" falls) and the quality manager on a 360 px phone (link evidence to a gap, mark a
// standard met, Undo, raise an action from the gap; the measures change). axe-core on each screen
// when it is installed. Fixed clock; fictional data and an invented example set of standards only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* axe test skips */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const ROLES = { 'document-owner': ['mine', 'register', 'standards'], 'quality-manager': ['standards', 'approvals', 'register'], 'ward-nurse': ['register', 'standards'] };
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function go(page, role, screen) {
  // The same address again draws nothing new: step off the page first.
  if (await page.evaluate((s) => location.hash === `#/governance/${s}`, screen)) {
    await page.evaluate(() => { location.hash = '#/journey'; });
    await page.waitForSelector('[data-test="journey"]');
  }
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { const x = document.querySelector('.mod-governance'); if (x) x.dataset.stale = 'true'; location.hash = `#/governance/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-governance'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-governance')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-governance')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const measure = async (page, id) => (await cmd(page, 'ospeli_governance_measures', {}, 'quality-manager')).measures.find((m) => m.id === id);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-governance button, .mod-governance a, .mod-governance select, .mod-governance input, .mod-governance summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-governance *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
// Colours come from the shell's tokens only: the module's sheet holds no colour value of its own.
test('the stylesheet uses the shell\'s colour tokens only, and every rule is the module\'s own', () => {
  const css = readFileSync(new URL('../../web/app/modules/governance/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'no hard-coded colour');
  for (const rule of css.split('}').map((x) => x.trim()).filter((x) => x && !x.startsWith('@media'))) assert.match(rule.replace(/^@media[^{]*\{/, '').trim(), /^\.mod-governance/, rule.slice(0, 60));
});

test('every role and screen: no sideways scroll and no console error at 360, 390 and 1280 px; phone rules', async () => {
  for (const width of [360, 390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK, touch: width < 500 });
    for (const [role, screens] of Object.entries(ROLES)) {
      for (const s of screens) {
        await go(page, role, s);
        assert.ok(await noSideways(page) <= 0, `${role} ${s} at ${width}: no sideways scroll`);
        if (width < 500 && role !== 'ward-nurse') assert.deepEqual(await phoneProblems(page), [], `${role} ${s} at ${width}: targets 44 px and text 15 px`);
        // Planned parts: one closed "Coming later (n)" and no planned line outside it.
        const later = await page.evaluate(() => { const b = document.querySelectorAll('.mod-governance [data-test="page-coming-later"]'); return { n: b.length, open: b[0]?.open, summary: b[0]?.querySelector('summary').textContent.trim(), items: b[0]?.querySelectorAll('li').length,
          outside: [...document.querySelectorAll('.mod-governance *')].filter((e) => [...e.childNodes].some((c) => c.nodeType === 3 && /planned, not built yet|coming later:/i.test(c.textContent)) && !b[0]?.contains(e)).length }; });
        assert.deepEqual(later, { n: 1, open: false, summary: `Coming later (${later.items})`, items: later.items, outside: 0 }, `${role} ${s}`);
      }
    }
    // An open standard, at phone width too.
    await go(page, 'quality-manager', 'standards');
    await tap(page, '[data-std="std-0402"] [data-test="open"]');
    assert.ok(await noSideways(page) <= 0, `open standard at ${width}`);
    if (width < 500) assert.deepEqual(await phoneProblems(page), [], `open standard at ${width}`);
    assert.deepEqual(errors, [], `no console error at ${width}`);
    await context.close();
  }
});

test('on the Journey page on a phone: Governance sits under "See and improve" and opens the module', async () => {
  for (const width of [360, 390]) {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK, touch: true });
    await setRole(page, 'document-owner');
    await page.evaluate(() => { location.hash = '#/journey'; });
    const chip = page.locator('[data-test="journey"] .j-box [data-module="governance"]');
    await chip.waitFor();
    assert.equal((await chip.textContent()).trim().startsWith('Governance'), true);
    assert.ok(await noSideways(page) <= 0, `journey at ${width}`);
    await chip.tap();
    await page.waitForFunction(() => document.querySelector('.mod-governance')?.dataset.screen === 'mine');
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('first five minutes, the document owner on a 390 px phone: start a review, pick the next review date, send it; the quality manager approves; past review falls', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'document-owner', 'mine');
  const past0 = (await measure(page, 'gov-documents-past-review')).value;
  // Past review first. The first past-review document not already under review has one button: Start review.
  assert.equal(await page.locator('[data-test="mine"] > li').first().locator('[data-test="past-review"]').count(), 1, 'past review shown first');
  const first = page.locator('[data-test="mine"] > li:has([data-test="past-review"]):has([data-test="start-review"])').first();
  const docId = await first.getAttribute('data-doc');
  const card = `[data-doc="${docId}"]`;
  await tap(page, `${card} [data-test="start-review"]`);
  // Send is not ready until a date is picked: the button says what is missing.
  assert.equal(await page.locator(`${card} [data-test="send-review"]`).isDisabled(), true);
  assert.match(await page.locator(`${card} [data-test="send-review"]`).textContent(), /Pick the next review date first/);
  await tap(page, `${card} [data-test="years-1"]`);
  await tap(page, `${card} [data-test="send-review"]`);
  await page.locator(`${card} [data-test="waiting"]`).waitFor();
  // The quality manager approves it on a phone too.
  await go(page, 'quality-manager', 'approvals');
  await tap(page, `[data-doc="${docId}"] [data-test="approve"]`);
  assert.equal((await measure(page, 'gov-documents-past-review')).value, past0 - 1, 'past review falls by one');
  assert.equal(await page.locator(`[data-doc="${docId}"]`).count(), 0, 'no longer waiting');
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the quality manager on a 360 px phone: link evidence to a gap, mark met, Undo, raise an action; the measures change', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 780, clock: CLOCK, touch: true });
  await go(page, 'quality-manager', 'standards');
  assert.match(await page.locator('[data-test="self-assessment"]').textContent(), /accreditor judges compliance; Ospeli does not/);
  const std = 'std-0402'; // a gap, not assessed, in the example history
  const card = `[data-std="${std}"]`;
  assert.equal(await page.locator(`${card} [data-test="gap"]`).count(), 1);
  const met0 = await measure(page, 'gov-standards-met');
  await tap(page, `${card} [data-test="open"]`);
  // Link a document.
  const sel = page.locator(`${card} [data-test="link-doc"]`);
  const opt = await sel.locator('option').nth(1).getAttribute('value');
  const n = await drawn(page);
  await sel.selectOption(opt);
  await page.waitForFunction((was) => Number(document.querySelector('.mod-governance').dataset.drawn) > was, n);
  await tap(page, `${card} [data-test="link"]`);
  assert.equal(await page.locator(`${card} [data-test="gap"]`).count(), 0, 'no longer a gap');
  // Mark met; Undo; mark partly.
  await tap(page, `${card} [data-test="assess-met"]`);
  let m = await measure(page, 'gov-standards-met');
  assert.deepEqual([m.met, m.assessed], [met0.met + 1, met0.assessed + 1]);
  assert.match(await page.locator(`${card} [data-test="undo"]`).textContent(), /Undo: marked met/);
  await tap(page, `${card} [data-test="undo"]`);
  m = await measure(page, 'gov-standards-met');
  assert.deepEqual([m.met, m.assessed], [met0.met, met0.assessed], 'undone');
  await tap(page, `${card} [data-test="assess-not-met"]`);
  // Raise an action from the gap: the button says what is missing until all three are given.
  const open0 = (await measure(page, 'gov-actions-overdue')).open;
  await page.locator(`${card} [data-test="action-title"]`).fill('Write the gap routine for each ward');
  assert.match(await page.locator(`${card} [data-test="raise"]`).textContent(), /Pick who does it first/);
  await tap(page, `${card} [data-test="owner-document-owner"]`);
  await tap(page, `${card} [data-test="due-30"]`);
  assert.equal(await page.locator(`${card} [data-test="action-title"]`).inputValue(), 'Write the gap routine for each ward', 'typed text kept across a redraw');
  await tap(page, `${card} [data-test="raise"]`);
  await page.locator(`${card} [data-test="actions"] li`).first().waitFor();
  assert.equal((await measure(page, 'gov-actions-overdue')).open, open0 + 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights sees no action button and one line saying who can; the guide switch', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK });
  await go(page, 'ward-nurse', 'standards');
  assert.match(await page.locator('[data-test="who-can"]').textContent(), /set by: Quality manager/);
  await tap(page, '[data-std="std-0101"] [data-test="open"]');
  for (const c of ['ospeli_governance_assess', 'ospeli_governance_evidence_link', 'ospeli_actions_create', 'ospeli_governance_guide_set']) assert.equal(await page.locator(`.mod-governance [data-cmd="${c}"]`).count(), 0, c);
  await go(page, 'quality-manager', 'standards');
  assert.ok(await page.locator('[data-test="guide"] .gov-sugg').count() > 0);
  await tap(page, '[data-test="guide-switch"]');
  await page.locator('[data-test="guide-off"]').waitFor();
  assert.equal(await page.locator('[data-test="guide"] .gov-sugg').count(), 0);
  await tap(page, '[data-test="guide-switch"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('axe-core: no serious or critical WCAG 2.1 A/AA fault on the governance screens at 360 and 1280 px', { skip: axeSource ? false : 'axe-core is not installed: npm install --no-save --no-package-lock axe-core@4.14.1' }, async () => {
  for (const width of [360, 1280]) {
    const { context, page } = await openPage(env, { width, clock: CLOCK, touch: width < 500 });
    for (const [role, screens] of Object.entries(ROLES)) {
      for (const s of screens) {
        await go(page, role, s);
        if (s === 'standards') await tap(page, '[data-std="std-0101"] [data-test="open"]');
        if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
        const faults = await page.evaluate(async () => {
          const res = await window.axe.run(document.querySelector('.mod-governance'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
          return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`);
        });
        assert.deepEqual(faults, [], `${role} ${s} at ${width}`);
      }
    }
    await context.close();
  }
});
