// Pilot pack P19 (ospeli/ospeli#356) in the browser: Outpatient clinics → Monthly report for Example
// Polyclinic. done_when: a synthetic month prints one A4 page with all five parts (longest wait and
// where, before and after, patients seen, left before being seen, one sentence typed by a person);
// with AI helpers off it still prints. Also: the typed sentence goes on the page as text, never as
// HTML; a role without the command sees no form; the outpatient manager's first five minutes on a
// 390 px phone (ospeli/ospeli#112). Synthetic data only: the example's own clinics and the fictional
// walks in tests/month-report-facts.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { MONTH_MAPS, MONTH_ACTIONS } from '../month-report-facts.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-03T15:00:00Z'; // Thursday 11:00 at the example site: November is the last full month
const FIVE = ['1', '2', '3', '4', '5'];
const flat = (t) => t.replace(/\s+/g, ' ').trim();

async function seeded(opts = {}) {
  const o = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC', ...opts });
  await o.page.evaluate(async ([maps, acts]) => {
    const core = window.ospeli.core;
    await core.setMeta('process-maps', { maps, guideOn: true, nextId: 3 });
    await core.appendEvents(acts, 'system', 'test: walk actions');
  }, [MONTH_MAPS, MONTH_ACTIONS]);
  return o;
}
async function openReport(page, role = 'outpatient-manager') {
  await setRole(page, role);
  await page.evaluate(() => { location.hash = '#/clinics/month'; });
  await page.waitForSelector('[data-test="mr-parts"]');
}
// What the shared function gives for the month, read the way the screen reads it.
const expected = (page, role = 'outpatient-manager') => page.evaluate(async (r) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, 'ospeli_clinics_month_report', {}, { type: 'human', role: r });
}, role);
async function partsShown(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-test="mr-parts"] > li')].filter((li) => li.checkVisibility()).map((li) => li.dataset.part));
}
// The print page: exactly one A4 page holding the brand header and all five parts, no controls.
async function checkPrint(page, sentence) {
  await page.emulateMedia({ media: 'print' });
  const pr = await page.evaluate(() => {
    const seen = (sel) => [...document.querySelectorAll(sel)].some((e) => e.checkVisibility());
    return { head: seen('[data-test="mr-print-head"]'), logo: document.querySelector('[data-test="mr-print-head"] img')?.getAttribute('src'),
      note: document.querySelector('[data-test="mr-note"]')?.textContent, gone: ['#dock', '.dock', '.topbar', '.cl-tabs', '[data-test="mr-actions"]', '.mr-controls', '.mr-note-form'].filter(seen),
      foot: document.querySelector('[data-test="mr-foot"]')?.checkVisibility() ? document.querySelector('[data-test="mr-foot"]').textContent : null };
  });
  assert.ok(pr.head, 'brand header prints');
  assert.equal(pr.logo, '../brand/ospeli_horizontal_color.svg', 'the brand kit\'s own SVG, as it is');
  assert.deepEqual(await partsShown(page), FIVE, 'all five parts on paper');
  assert.equal(pr.note, sentence);
  assert.deepEqual(pr.gone, [], 'no dock, bars, tabs, pickers, form or buttons on paper');
  assert.match(pr.foot, /Synthetic demo data · no real patients or sites/);
  const pdf = await page.pdf({ format: 'A4' });
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) || []).length, 1, 'exactly one A4 page');
  await page.emulateMedia({ media: 'screen' });
}
async function setAi(page, on) {
  await setRole(page, 'ops-manager');
  await page.evaluate(() => { location.hash = '#/agents'; });
  await page.waitForSelector('[data-dial="off"]');
  page.once('dialog', (d) => d.accept());
  await page.locator(`[data-dial="${on ? 'advise' : 'off'}"]`).click();
  await waitUntil(page, async (want) => { const { runCommand } = await import('/app/core/commands.js'); return (await runCommand(window.ospeli.core, 'ospeli_agents_list', {}, { type: 'human', role: 'ops-manager' })).dial === want; }, on ? 'advise' : 'off');
}

test('done_when (#356): a synthetic month shows the five parts at 390 px, prints one A4 page, and prints the same with AI helpers off', async () => {
  const { context, page, errors } = await seeded();
  await openReport(page);
  const want = await expected(page);
  assert.equal(want.month, '2026-11', 'defaults to the last full month with data');
  assert.equal(flat(await page.innerText('[data-test="mr-title"]')), 'November 2026 · Both sites');
  assert.match(await page.innerText('[data-test="mr-how"]'), /^How to read this: .*Example data, not a real clinic\.$/);
  assert.deepEqual(await partsShown(page), FIVE);
  const b = want.scopes.both.words;
  // 1. The longest wait on the walks (Central's, 35 min before the doctor) and the median wait to be seen, named apart.
  assert.equal(flat(await page.innerText('[data-test="mr-longest"]')), `Longest wait on the walks: ${b.longest}`);
  assert.match(b.longest, /^12 to 35 min before “Seen by a doctor”: the longest wait on all 10 walks of map “Clinic visit \(Central\)” this month\.$/);
  assert.equal(flat(await page.innerText('[data-test="mr-wait-seen"]')), `Wait to be seen (median, clinic queue): ${b.waitToBeSeen}`);
  assert.match(b.waitToBeSeen, /^\d+ min, the median of \d+ patients called in$/);
  // 2. Before and after, by the walk chart's rule: Central a real change; Riverside not enough walks yet.
  const change = (await page.locator('[data-test="mr-change"]').allInnerTexts()).map(flat);
  assert.equal(change.length, 2);
  assert.match(change.join(' | '), /Map “Clinic visit \(Central\)”: A real change: the 6 walks after the mark all took less time/);
  assert.match(change.join(' | '), /Map “Clinic visit \(Riverside\)”: Not enough walks yet: 1 walk after the mark/);
  // 3 and 4. The clinic queue's own counts for November, both sites (P18).
  assert.equal(flat(await page.innerText('[data-test="mr-seen"]')), b.seen);
  assert.ok(want.scopes.both.seen.n > 20, `a month of clinics (${want.scopes.both.seen.n} seen)`);
  assert.equal(flat(await page.innerText('[data-test="mr-left"]')), b.leftUnseen);
  assert.match(flat(await page.innerText('[data-test="mr-missed"]')), /^Missed appointments: \d+$/);
  // 5. Nothing typed yet: said in words.
  assert.equal(await page.innerText('[data-test="mr-note"]'), 'not recorded this month');
  // A site on its own.
  await page.locator('.mr-sites [data-site="site-riverside"]').tap();
  assert.equal(flat(await page.innerText('[data-test="mr-title"]')), 'November 2026 · Riverside site');
  assert.match(flat(await page.innerText('[data-test="mr-longest"]')), /25 min before “Seen by a doctor”.*all 3 walks/);
  await page.locator('.mr-sites [data-site="both"]').tap();
  // The sentence, typed by the outpatient manager.
  const sentence = 'Book arrival times 10 minutes apart at both sites from the first week of next month.';
  await page.locator('[data-test="mr-note-in"]').fill(sentence);
  await page.locator('[data-test="mr-note-save"]').tap();
  await page.waitForFunction((t) => document.querySelector('[data-test="mr-note"]')?.textContent === t, sentence);
  const ev = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'report.month-note-set' })).at(-1));
  assert.deepEqual([ev.actorRole, ev.data.month, ev.data.scope], ['outpatient-manager', '2026-11', 'both']);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/monthly-report-390.png`, fullPage: true }); }
  await checkPrint(page, sentence);
  if (SHOTS) { await page.emulateMedia({ media: 'print' }); await page.screenshot({ path: `${SHOTS}/monthly-report-print.png`, fullPage: true }); await page.emulateMedia({ media: 'screen' }); }
  // AI helpers on, then Off (the real switch on the AI helpers page, opened from Me): the page prints the same.
  await setAi(page, true);
  await setAi(page, false);
  await openReport(page);
  assert.equal(await page.innerText('[data-test="mr-note"]'), sentence);
  await checkPrint(page, sentence);
  assert.deepEqual(errors, []);
  await context.close();
});

test('attack: script text typed as the sentence is shown as text; a role without the command sees no form and no report tab', async () => {
  const { context, page, errors } = await seeded();
  await openReport(page);
  const script = '<script>window.__pwned = 1</script><img src=x onerror="window.__pwned = 2">';
  await page.locator('[data-test="mr-note-in"]').fill(script);
  await page.locator('[data-test="mr-note-save"]').tap();
  // A text with angle brackets may be asked about as a possible name; the command decides, the screen only shows text.
  await waitUntil(page, () => document.querySelector('[data-test="mr-note"]')?.textContent !== 'not recorded this month' || document.querySelector('.toast')?.textContent.includes('Not saved'));
  const saved = await page.evaluate(() => document.querySelector('[data-test="mr-note"]').textContent);
  if (saved !== script) {
    // Saved through the command with the name question answered, as a person would after the prompt.
    await page.evaluate(async (t) => { const { runCommand } = await import('/app/core/commands.js'); await runCommand(window.ospeli.core, 'ospeli_clinics_month_note_set', { month: '2026-11', site: 'both', text: t, notAName: true }, { type: 'human', role: 'outpatient-manager' }); }, script);
    await page.waitForFunction((t) => document.querySelector('[data-test="mr-note"]')?.textContent === t, script);
  }
  const look = await page.evaluate(() => ({ pwned: window.__pwned ?? null, kids: document.querySelector('[data-test="mr-note"]').children.length, scripts: document.querySelectorAll('.cl-month script, .cl-month img[src="x"]').length }));
  assert.deepEqual(look, { pwned: null, kids: 0, scripts: 0 }, 'shown as text, nothing run');
  // The clinic receptionist: no Monthly report tab; the address falls back to the queue.
  await setRole(page, 'clinic-receptionist');
  await page.evaluate(() => { location.hash = '#/clinics/month'; });
  await page.waitForFunction(() => document.querySelector('.cl')?.dataset.role === 'clinic-receptionist');
  assert.equal(await page.locator('.cl-tabs [data-screen="month"]').count(), 0);
  assert.equal(await page.locator('[data-test="mr-note-in"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Adoption check (ospeli/ospeli#112): the manager's first five minutes, untrained, on a phone.
test('the outpatient manager\'s first five minutes on a 390 px phone: finds the monthly report, reads it, types the month\'s sentence and prints it', async () => {
  const { context, page, errors } = await seeded();
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/clinics'; });
  await page.waitForSelector('.cl-tabs [data-screen="month"]');
  await page.locator('.cl-tabs [data-screen="month"]').tap();
  await page.waitForSelector('[data-test="mr-parts"]');
  // One phone screen and a bit: the first part starts on the first screen, the fifth within two.
  const tops = await page.evaluate(() => [...document.querySelectorAll('[data-test="mr-parts"] > li')].map((li) => Math.round(li.getBoundingClientRect().top + window.scrollY)));
  assert.ok(tops[0] < 844, `part 1 on the first screen (${tops[0]} px)`);
  assert.ok(tops[4] < 2 * 844, `part 5 within two screens (${tops[4]} px)`);
  const small = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.cl-month button, .cl-month select, .cl-month input, .cl-tabs a')) { const r = el.getBoundingClientRect(); if (r.height && r.height < 44) out.push(`${el.tagName} ${Math.round(r.height)} px`); }
    for (const el of document.querySelectorAll('.cl-month *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && el.checkVisibility() && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" ${getComputedStyle(el).fontSize}`);
    }
    return out;
  });
  assert.deepEqual(small, [], 'targets 44 px, text 15 px');
  const save = page.locator('[data-test="mr-note-save"]');
  assert.equal(await save.textContent(), 'Type the sentence first');
  assert.ok(await save.isDisabled(), 'nothing saved until a person types');
  await page.locator('[data-test="mr-note-in"]').fill('Open the second desk window at 08:15 on clinic mornings.');
  await save.tap();
  await page.waitForFunction(() => document.querySelector('[data-test="mr-note"]')?.textContent.startsWith('Open the second desk window'));
  assert.match(await page.innerText('[data-test="mr-pdf-words"]'), /Save as PDF/);
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.locator('[data-test="mr-print"]').tap();
  await page.locator('[data-test="mr-pdf"]').tap();
  assert.equal(await page.evaluate(() => window.__printed), 2, 'Print and Save as PDF both open the browser\'s print');
  assert.deepEqual(errors, []);
  await context.close();
});
