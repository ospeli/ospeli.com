// Performance reporting: the expert panel's and the Critic's last points on issue #262 (Critic
// 7/10 minors; panel lane B run 6), each as a check that fails on 88283ac.
//   1. "Measures read on their own pages" names every module by its page name, never a raw id
//      ("maternity: 3 measures", "Open critical-care").
//   2. Taking back a check has an optional reason box on the page (the reason was reachable only
//      through the command); a reason with a phone number is refused and nothing is saved.
//   3. The decision-to-admit measure says which record it counts, and the emergency department
//      board's own figure (decision to admit to departure) is shown beside it with why they differ.
// Synthetic data only: Example General Hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-26T18:00:00Z'; // Thursday 26 Nov 2026, 14:00 at the example site (UTC-4)
async function open(page, role) {
  await setRole(page, role);
  await page.evaluate(() => {
    const x = document.querySelector('.rp');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/reporting') location.hash = '#/reporting/_';
    location.hash = '#/reporting';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.rp'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="flow-report"]'); }, role);
}
const undoneEvents = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type === 'reporting.report-undone').map((e) => ({ actorRole: e.actorRole, data: e.data })));

test('other modules are named by their page names, never a raw id', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await open(page, 'ops-manager');
  const names = await page.evaluate(async () => (await import('/app/modules/registry.js')).MODULES.map((m) => [m.id, m.name]));
  const byId = Object.fromEntries(names);
  const sec = page.locator('[data-test="other-measures"]');
  const summaries = await sec.locator('summary').allTextContents();
  const links = await sec.locator('a[href^="#/"]').evaluateAll((as) => as.map((a) => [a.getAttribute('href').slice(2), a.textContent]));
  assert.ok(summaries.length >= 2, 'some modules are listed');
  for (const s of summaries) {
    assert.doesNotMatch(s, /^[a-z][a-z0-9-]*:/, `summary starts with a raw id: "${s}"`);
    assert.ok(Object.values(byId).some((n) => s.startsWith(`${n}:`)), `summary reads a page name: "${s}"`);
  }
  for (const [id, text] of links) assert.equal(text, `Open ${byId[id]}`, `link to #/${id}`);
  const all = await sec.textContent();
  assert.doesNotMatch(all, /\bcritical-care\b|\bmaternity:/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('taking back a check: an optional reason typed on the page is kept; a phone number is refused', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await open(page, 'ops-manager');
  await page.locator('[data-period="last-week"]').tap();
  await page.waitForSelector('[data-period="last-week"][aria-pressed="true"]');
  await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-test="report-status"]')?.textContent.startsWith('Checked'));
  const reason = page.locator('#rp-undo-reason');
  assert.equal(await reason.count(), 1, 'a reason box beside "Take back the check"');
  const box = await reason.evaluate((e) => ({ h: e.getBoundingClientRect().height, f: parseFloat(getComputedStyle(e).fontSize), label: document.querySelector('label[for="rp-undo-reason"]')?.textContent || '' }));
  assert.ok(box.h >= 44, `reason box ${box.h} px high`);
  assert.ok(box.f >= 15, `reason text ${box.f} px`);
  assert.match(box.label, /optional/i);
  // A phone number in the reason: refused in plain words, nothing saved, the check still stands.
  await reason.fill('Ring 0771234567');
  await page.locator('[data-test="undo"]').tap();
  await page.waitForSelector('.rp-msg');
  assert.match(await page.locator('.rp-msg').textContent(), /^Not saved\. [A-Z]/);
  assert.deepEqual(await undoneEvents(page), []);
  assert.match(await page.locator('[data-test="report-status"]').textContent(), /^Checked/);
  assert.equal(await page.locator('#rp-undo-reason').inputValue(), 'Ring 0771234567', 'what was typed stays for a fix');
  // A clean reason: saved with the undo and shown in the history.
  await page.locator('#rp-undo-reason').fill('Checked the wrong week');
  await page.locator('[data-test="undo"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-test="report-status"]')?.textContent.startsWith('Not started'));
  assert.deepEqual((await undoneEvents(page)).map((e) => [e.actorRole, e.data.step, e.data.reason]), [['ops-manager', 'checked', 'Checked the wrong week']]);
  assert.match(await page.locator('[data-test="history"]').textContent(), /Reason: Checked the wrong week/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('decision to admit: the record it counts is named, and the ED board\'s figure is beside it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await open(page, 'ops-manager');
  const card = page.locator('[data-test="measure"][data-kpi="decision-to-bed"]');
  const side = card.locator('[data-test="alongside"]');
  assert.equal(await side.count(), 1, 'the ED board\'s figure is on the card');
  const text = await side.textContent();
  assert.match(text, /Decision to admit to departure/);
  assert.match(text, /emergency department board/i);
  assert.match(text, /bed board/i, 'says the report\'s own figure is the bed board\'s');
  assert.match(text, /different/i, 'says why they differ');
  const read = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    return runCommand(window.ospeli.core, 'ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, { type: 'human', role: 'ops-manager' });
  });
  const a = read.measures.find((m) => m.id === 'decision-to-bed').alongside;
  assert.ok(text.includes(a.display), `the figure on the card equals the read: "${a.display}"`);
  assert.equal(read.measures.length, 8, 'not a ninth figure on the report');
  assert.deepEqual(errors, []);
  await context.close();
});
