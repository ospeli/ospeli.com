// The recovery sheet offered after a locked export (ospeli/ospeli#93; hardening plan item 2), in a
// browser at 360 px: it names the file and its trail mark, it prints alone, and the passphrase is
// nowhere in the page, before, during or after the print. The passphrase is made at test time.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage } from './helpers.mjs';

// axe-core is installed by the pipeline; locally: npm install --no-save --no-package-lock axe-core@4.14.1
let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* that part is skipped */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const inPage = (page, text) => page.evaluate((t) => document.documentElement.outerHTML.includes(t) || [...document.querySelectorAll('input')].some((i) => i.value.includes(t)), text);

test('after a locked export a recovery sheet is offered; it prints alone and never holds the passphrase', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/data', width: 360, height: 640, touch: true });
  const pass = `sheet ${randomBytes(9).toString('hex')}`;
  assert.equal(await page.locator('[data-test="recovery-box"]').isHidden(), true, 'no sheet before an export');

  await page.tap('[data-test="lock-open"]');
  await page.fill('[data-test="lock-pass-1"]', pass); await page.fill('[data-test="lock-pass-2"]', pass);
  const [download] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="lock-save"]')]);
  await page.waitForSelector('[data-test="recovery-box"]:not([hidden])');
  const sheet = page.locator('[data-test="recovery-box"] [data-test="recovery-sheet"]');
  const text = await sheet.textContent();
  assert.ok(text.includes(download.suggestedFilename()), 'the sheet names the file that was saved');
  const mark = await page.evaluate(async () => { const { trailMark } = await import('./core/audit.js'); return trailMark(await window.ospeli.core.auditLog()); });
  assert.ok(mark && text.includes(mark), 'the sheet carries the trail mark of the export');
  assert.match(text, /Write it here by hand\. Ospeli does not print it or keep it/);
  assert.match(text, /If the passphrase is lost, nobody can open the file/);
  assert.equal(await inPage(page, pass), false, 'the passphrase is not in the page');

  // A phone: nothing scrolls sideways, the button fits a thumb, the words can be read.
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
  assert.ok((await page.locator('[data-test="recovery-print"]').boundingBox()).height >= 44);
  const small = await sheet.evaluate((el) => [...el.querySelectorAll('*')].filter((x) => x.childElementCount === 0 && x.textContent.trim() && parseFloat(getComputedStyle(x).fontSize) < 15).map((x) => x.tagName));
  assert.deepEqual(small, [], 'text of 15 px or more');

  if (axeSource) {
    await page.evaluate(axeSource);
    const faults = await page.evaluate(async () => (await window.axe.run(document.querySelector('[data-test="recovery-box"]'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 80)}`));
    assert.deepEqual(faults, [], 'no accessibility fault in the sheet');
  }

  // Print: only the sheet is on the paper, and it still holds no passphrase.
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.tap('[data-test="recovery-print"]');
  assert.equal(await page.evaluate(() => window.__printed), 1);
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('.print-sheet-root [data-test="recovery-sheet"]').isVisible(), true, 'the sheet is printed');
  const others = await page.evaluate(() => [...document.body.children].filter((x) => !x.classList.contains('print-sheet-root') && getComputedStyle(x).display !== 'none' && x.tagName !== 'SCRIPT').map((x) => x.tagName + '.' + x.className));
  assert.deepEqual(others, [], 'nothing else is printed');
  assert.match(await page.locator('.print-sheet-root').textContent(), /Recovery sheet for a locked Ospeli export/);
  assert.equal(await inPage(page, pass), false, 'the passphrase is not in the printed page');
  // After the print the page is as it was, so the next print (a process map, say) is not blanked.
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('print-recovery') || !!document.querySelector('.print-sheet-root')), false);
  await page.emulateMedia({ media: 'screen' });

  // The sheet is not kept: gone after leaving the page, and nothing about it is stored.
  await page.evaluate(() => { location.hash = '#/beds'; });
  await page.waitForFunction(() => !document.querySelector('[data-test="recovery-box"]'));
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="recovery-box"]', { state: 'attached' });
  assert.equal(await page.locator('[data-test="recovery-box"]').isHidden(), true);
  const kept = await page.evaluate((p) => JSON.stringify({ ...localStorage }).includes(p) || JSON.stringify({ ...sessionStorage }).includes(p) || JSON.stringify({ ...localStorage, ...sessionStorage }).includes('Recovery sheet'), pass);
  assert.equal(kept, false);
  assert.deepEqual(errors, []);
  await context.close();
});
