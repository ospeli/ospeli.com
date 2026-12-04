// ospeli/ospeli#260 (design audit 4 Dec 2026): the laboratory walk's words, its first open and its
// clock, and the room above the walk ribbon on Diagnostics. Synthetic hospital and taps only.
//  1. The first-open sheet says "Walk a sample now" beside Laboratory and "Walk a prescription now"
//     beside Pharmacy (the department's `thing` word in core/walk.js), "Walk a visit now" elsewhere.
//  3. A cold open through "Walk a sample now" shows no role message over "Before you walk".
//  4. Diagnostics with a walk running: a button brought into view sits 24 px or more above the ribbon.
//  5. Result times use the top bar's clock style: "14:00", never "02:00 PM", on an en-US device.
// (Item 2, "Sent" as a moment, is in tests/unit/walk-lab-words-260.test.mjs and walk-departments-199.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';
import { DEPARTMENTS } from '../../web/app/modules/departments.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width}x${height}, #260 item 1: the department sheet says "Walk a sample now" for Laboratory and "Walk a prescription now" for Pharmacy`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch: true, department: null });
    await page.waitForSelector('#dept-sheet[open] [data-dept-walk]');
    const words = Object.fromEntries(await page.locator('#dept-sheet [data-dept-walk]').evaluateAll((els) => els.map((e) => [e.dataset.deptWalk, e.textContent.trim()])));
    assert.equal(words.laboratory, 'Walk a sample now');
    assert.equal(words.pharmacy, 'Walk a prescription now');
    for (const d of DEPARTMENTS.filter((x) => !['laboratory', 'pharmacy'].includes(x.id))) assert.equal(words[d.id], 'Walk a visit now', d.id);
    assert.equal(await page.getAttribute('#dept-sheet [data-dept-walk="laboratory"]', 'aria-label'), 'Walk a sample now, in Laboratory');
    const why = await page.textContent('#dept-why');
    assert.doesNotMatch(why, /Walk a visit now/, `the line above does not name one department's button: "${why}"`);
    // Every walk button is still a 44 px target with no sideways scroll.
    const boxes = await page.locator('#dept-sheet [data-dept-walk]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height, r.right]; }));
    for (const [w, h, right] of boxes) assert.ok(w >= 44 && h >= 44 && right <= width, `${w}x${h} at ${right}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x640, #260 item 3: a cold open through "Walk a sample now" shows no role message over "Before you walk"', async () => {
  const { page, context, errors } = await openPage(env, { width: 360, height: 640, touch: true, department: null });
  const seen = [];
  await page.exposeFunction('__said', (t) => seen.push(t));
  await page.evaluate(() => new MutationObserver(() => { const t = document.querySelector('#toast'); if (t.classList.contains('show')) window.__said(t.textContent); })
    .observe(document.querySelector('#toast'), { attributes: true, childList: true, characterData: true, subtree: true }));
  await page.locator('#dept-sheet [data-dept-walk="laboratory"]').tap();
  await page.waitForSelector('[data-test="walk-before"]');
  await page.waitForFunction(() => document.documentElement.dataset.department === 'laboratory');
  await page.waitForTimeout(600);
  assert.deepEqual(seen, [], 'no message on the walk route');
  assert.equal(await page.locator('#toast.show').count(), 0);
  assert.equal((await page.textContent('#dept-name')).trim(), 'Laboratory', 'the chip names the department');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 640], [1280, 860]]) test(`${width}x${height}, #260 item 4: on Diagnostics with a walk running, a button brought into view has 24 px or more clear above the ribbon`, async () => {
  const { page, context, errors } = await openPage(env, { width, height, touch: width < 600, clock: '2026-11-19T14:00:00Z', path: '#/diagnostics', department: 'laboratory' });
  await setRole(page, 'lab-reception');
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'lab-reception');
  await page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js');
    await runCommand(window.ospeli.core, 'ospeli_walks_start', { guidanceSeen: true, department: 'laboratory' }, { type: 'human', role: document.documentElement.dataset.role });
  });
  await page.waitForFunction(() => { const r = document.querySelector('#walk-ribbon'); return r && !r.hidden && r.getBoundingClientRect().height > 0; });
  await page.waitForSelector('.dx [data-test="receive"]');
  const gaps = await page.evaluate(async () => {
    const ribbonTop = () => document.querySelector('#walk-ribbon').getBoundingClientRect().top;
    const out = [];
    for (const b of [...document.querySelectorAll('.dx [data-test="receive"]')].slice(0, 6)) {
      window.scrollTo(0, 0);
      b.scrollIntoView({ block: 'end' }); // as far down as the page lets it sit: the scroll padding keeps it clear of the ribbon
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = b.getBoundingClientRect();
      if (r.bottom > 0 && r.bottom <= ribbonTop()) out.push(Math.round(ribbonTop() - r.bottom));
    }
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const low = Math.max(...[...document.querySelectorAll('#main button, #main a[href]')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().bottom));
    return { focused: out, end: Math.round(ribbonTop() - low) };
  });
  assert.ok(gaps.focused.length > 0, 'set up: a receive button was brought into view');
  for (const g of gaps.focused) assert.ok(g >= 24, `a button brought into view is ${g} px above the ribbon (${gaps.focused})`);
  assert.ok(gaps.end >= 24, `at the end of the page the last control is ${gaps.end} px above the ribbon`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x800 en-US, #260 item 5: the result says "started 14:00" in the top bar\'s clock style, never "02:00 PM"', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 800, path: '#/process', touch: true, locale: 'en-US', timezoneId: 'UTC', clock: '2026-12-02T14:00:00Z', department: 'laboratory' });
  const fin = await walkIt(page, [{ name: 'Labelled', role: 'Sample taker', wait: 0, work: 60 }, { name: 'Booked in', role: 'Lab reception', wait: 300, work: 120 }], { title: 'Routine sample from a clinic' });
  await page.evaluate((id) => { location.hash = `#/process/${id}`; }, fin.mapId);
  await page.waitForSelector('[data-test="result-header"]');
  const body = await page.evaluate(() => document.querySelector('#main').innerText);
  assert.doesNotMatch(body, /\b\d{1,2}:\d{2}\s?[AP]M\b/, 'no 12-hour times on the result');
  assert.match(body, /started 14:0\d/, 'the walk\'s start in 24-hour time');
  const top = (await page.textContent('.top-clock')).trim();
  assert.match(top, /^\d{2}:\d{2}$/, `the top bar: ${top}`);
  assert.deepEqual(errors, []);
  await context.close();
});
