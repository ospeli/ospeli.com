// #151 point 8, export only (panel night list 2, 29 Dec 2026, item 6): on the waiting list, a code's
// record holds "Download this code's record" for the outpatient manager only. The file is a CSV of the
// code's timeline: ids, steps, times and roles, no typed text and no name; the download is in the audit
// trail (role, time, code). Each size: axe finds nothing in the new part, targets 44 px, text 15 px or
// more, no sideways scroll. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CLOCK = '2026-11-10T14:00:00Z';
const SIZES = [[360, 640], [390, 844]];
const HEAD = 'Code,Time (UTC),Record,Step,Stage,Appointment,Place,By (role),Due by,Linked code';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const at = async (width, height, role) => {
  const p = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '' });
  await setRole(p.page, role);
  await p.page.goto(`${env.appUrl}#/clinics/referrals`);
  return p;
};
// axe (WCAG 2.0/2.1 A and AA) on one part of the page, and in it: every target 44 px, every text 15 px;
// on the whole page: no sideways scroll.
async function checkPart(page, sel) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  const faults = await page.evaluate(async (s) => {
    const el = document.querySelector(s);
    if (!el) return [`${s}: not on the page`];
    const res = await window.axe.run(el, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    const out = res.violations.flatMap((v) => v.nodes.map((n) => `axe ${v.id} ${n.target.join(' ')}`));
    const shown = (n) => { const r = n.getBoundingClientRect(); const c = getComputedStyle(n); return r.width > 1 && r.height > 1 && c.display !== 'none' && c.visibility !== 'hidden'; };
    for (const n of el.querySelectorAll('*')) {
      if (!shown(n) || n.closest('.sr-only')) continue;
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`text "${n.textContent.trim().slice(0, 30)}" is ${getComputedStyle(n).fontSize}`);
    }
    for (const n of el.querySelectorAll('a[href], button, summary, input, select')) {
      if (!shown(n) || n.disabled) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) out.push(`target "${n.textContent.trim().slice(0, 30)}" is ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (over > 0) out.push(`the page scrolls sideways by ${over}px`);
    return out;
  }, sel);
  assert.deepEqual(faults, [], `${sel}: ${faults.join('; ')}`);
}

for (const [width, height] of SIZES) {
  test(`#151 point 8 at ${width}x${height}: the outpatient manager downloads one code's record; ids, steps and times leave the phone, and the audit trail says so`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'outpatient-manager');
    await page.waitForSelector('[data-test="waiting"] > li');
    const row = page.locator('[data-test="waiting"] > li[data-state="waiting"]').first();
    const code = await row.getAttribute('data-code');
    await row.locator('[data-test="code-record"] > summary').tap();
    const btn = row.locator('[data-test="code-record-download"]');
    await btn.waitFor();
    assert.equal((await btn.textContent()).trim(), 'Download this code\'s record');
    await checkPart(page, `[data-code="${code}"] [data-test="code-record"]`);
    const before = await page.evaluate(async () => (await window.ospeli.core.auditLog()).length);
    const [download] = await Promise.all([page.waitForEvent('download'), btn.tap()]);
    assert.match(download.suggestedFilename(), new RegExp(`^ospeli-code-${code}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    const csv = (await readFile(await download.path(), 'utf8')).replace(/^\uFEFF/, '');
    const lines = csv.split('\r\n');
    assert.equal(lines[0], HEAD);
    assert.ok(lines.slice(1).some((l) => l.startsWith(`${code},`)), 'one row per step of this code');
    assert.ok(lines.slice(1).filter((l) => l && !l.startsWith(`${code},`)).every((l) => /^"?Ospeli does not identify patients\./.test(l)), 'no other code and no other text');
    const read = await page.evaluate(async (c) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, 'ospeli_codes_get', { code: c }, { type: 'human', role: 'outpatient-manager' });
    }, code);
    assert.equal(lines.filter((l) => l.startsWith(`${code},`)).length, read.timeline.length);
    for (const x of read.timeline) {
      if (x.placeName) assert.equal(csv.includes(x.placeName), false, 'no place name');
      if (x.reason) assert.equal(csv.includes(x.reason), false, 'no typed reason');
    }
    const logged = await page.evaluate(async (n) => (await window.ospeli.core.auditLog()).slice(n).filter((e) => e.action === 'code.record-downloaded'), before);
    assert.deepEqual(logged.map((e) => [e.action, e.actorRole, e.target]), [['code.record-downloaded', 'outpatient-manager', code]]);
    assert.equal(typeof logged[0].at, 'string');
    await row.locator('[data-test="code-record-status"]').filter({ hasText: 'Saved on this device' }).waitFor();
    await checkPart(page, `[data-code="${code}"] [data-test="code-record"]`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of SIZES) {
  test(`#151 point 8 at ${width}x${height}: the waiting list offers no code record download to the appointments scheduler`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'booking-clerk');
    await page.waitForSelector('[data-test="waiting"] > li');
    assert.equal(await page.locator('[data-test="code-record"], [data-test="code-record-download"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Night list 3 item 1b (29 Dec): a download whose audit entry fails at commit says so in the same words
// as the clinic runner ("Not saved. This phone could not save (<name>)."), never the browser's own.
for (const [width, height] of SIZES) {
  test(`night list 3 item 1b at ${width}x${height}: a code record whose audit entry fails at commit says "Not saved. This phone could not save (UnknownError).", never the browser's words`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await at(width, height, 'outpatient-manager');
    await page.waitForSelector('[data-test="waiting"] > li');
    const row = page.locator('[data-test="waiting"] > li[data-state="waiting"]').first();
    const code = await row.getAttribute('data-code');
    await row.locator('[data-test="code-record"] > summary').tap();
    const btn = row.locator('[data-test="code-record-download"]');
    await btn.waitFor();
    // From here a stand-in store: each write is taken, then fails at commit with the browser's own error,
    // as IndexedDB's transaction does when it aborts (IDBAdapter answers with the transaction's error).
    await page.evaluate(() => {
      window.ospeli.core.db._write = () => new Promise((resolve, reject) => setTimeout(() => reject(new DOMException('The write did not commit (stand-in).', 'UnknownError')), 0));
    });
    await btn.tap();
    const status = row.locator('[data-test="code-record-status"]');
    await status.filter({ hasText: 'Not saved' }).waitFor();
    assert.equal((await status.textContent()).trim(), 'Not saved. This phone could not save (UnknownError).');
    await checkPart(page, `[data-code="${code}"] [data-test="code-record"]`);
    // The whole error goes to the console, for whoever looks into it; nothing else.
    assert.deepEqual(errors.filter((e) => !e.startsWith('Ospeli: this phone could not save.')), []);
    await context.close();
  });
}
