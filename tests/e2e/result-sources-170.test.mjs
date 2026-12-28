// ospeli/ospeli#170 (swarm 4 Dec, fix/170-2): on the Result, the name or role of each step that came
// from the list is underlined with dashes (a pattern, not colour alone; no extra height at 360 px),
// with its words for a screen reader and in Copy as text, and the key in "How to read this"; and
// every walked result says what one walk cannot show (in "How to read this", on paper, in Copy).
// Synthetic imaging visit through the commands at no real site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { redoWalk } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = (o = {}) => openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z', department: 'imaging', ...o });
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const LOOK = 'A timed look at one patient visit. It does not show that any check was or was not done.';

test('360 px: the list\'s words are dashed on their rows; the picked step only its role; the one-visit line is said once; Copy and print carry both', async () => {
  const { context, page, errors } = await open({ width: 360, height: 640 });
  await redoWalk(page);
  await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  // Drawn apart without colour and without extra height: the list's words are underlined with dashes,
  // and a screen reader hears which part came from the list.
  const marks = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-test="result-table"] tr[data-row]')].map((tr) => {
    const dash = (t) => { const e = tr.querySelector(`[data-test="${t}"]`); return e ? `${e.textContent}:${getComputedStyle(e).textDecorationStyle}` : null; };
    return [tr.dataset.row, [dash('name-from-list'), dash('role-from-list'), tr.querySelector('[data-test="row-from-list"]')?.textContent || null]];
  })));
  assert.deepEqual(marks['map-001-s7'], ['Scan:dashed', 'Imaging staff:dashed', '. Name and role from the list, not confirmed.']);
  assert.deepEqual(marks['map-001-s6'], [null, 'Radiology nurse:dashed', '. Role from the list, not confirmed.'], 'picked: the name is the person\'s, the role still the list\'s');
  assert.deepEqual(marks['map-001-s8'], [null, null, null], 'the step of their own has no mark');
  // The dashes are said in "How to read this", with what one walk cannot show.
  assert.match(flat(await page.textContent('[data-test="read-names"]')), /On the step table such a name or role is underlined with dashes\./);
  assert.equal(await page.locator('[data-test="look-line"]').count(), 1);
  assert.equal(flat(await page.textContent('[data-test="look-line"]')), LOOK);
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  assert.match(copied, /\n7\. Scan \(Imaging staff\): wait 2 min 30 s · 10 min\n {3}Name and role from the list, not confirmed\n/);
  assert.ok(copied.includes(` ${LOOK}\nMeasured on 1 walk: a few visits, not every visit.`), 'at the end of "How to read this" in the copy');
  await page.emulateMedia({ media: 'print' }); await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const seen = await page.evaluate(() => ['look-line', 'name-from-list', 'read-names'].map((t) => document.querySelector(`[data-test="${t}"]`)?.checkVisibility() || false));
  assert.deepEqual(seen, [true, true, true], 'on paper: the dashes, and "How to read this" opened with their key and the one-visit line');
  assert.deepEqual(errors, []);
  await context.close();
});
