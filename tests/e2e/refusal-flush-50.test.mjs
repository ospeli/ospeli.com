// ospeli/ospeli#50 item 2 (panel night list 2, item 9): agent refusals counted on a phone (the same
// refusal again within a minute) are written to the audit trail at the next start, as one row of
// repeats, and the Data page says that row as repeats, never as one more refusal. At 360 x 640 and
// 390 x 844: axe clean, the filter a 44 px target, the row's text 15 px or more, no sideways scroll.
// Browser-only (Playwright); seen red only on CI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, waitUntil, setRole } from './helpers.mjs';

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// The trail's refusal rows, read from storage as a test may (the app never exposes this).
// With `want`, answers null until there are that many (for waitUntil).
const refusedRows = (want) => new Promise((resolve, reject) => {
  const req = indexedDB.open('ospeli');
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const get = req.result.transaction('audit', 'readonly').objectStore('audit').getAll();
    get.onsuccess = () => {
      req.result.close();
      const rows = get.result.filter((e) => e.action === 'agent.refused').map((e) => ({ flushed: e.detail?.flushed ?? null, count: e.detail?.repeats?.count ?? 0 }));
      resolve(want === undefined || rows.length === want ? rows : null);
    };
    get.onerror = () => reject(get.error);
  };
});

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`#50 item 2 at ${width}x${height}: counted refusals reach the trail at the next start, said as repeats on the Data page`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, path: '#/beds', testHook: false, clock: '2026-11-10T10:00:00Z' });
    await page.waitForSelector('.bed');
    await page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await window.ospeli.run('ospeli_beds_board', {}, { agent: 'looper', role: 'bed-manager' }).catch(() => {});
    });
    assert.deepEqual(await page.evaluate(refusedRows), [{ flushed: null, count: 0 }], 'one row; two counted, not written');
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    const rows = await waitUntil(page, refusedRows, 2);
    assert.deepEqual(rows[1], { flushed: 'start', count: 2 });
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('[data-test="audit-actor"]');
    await page.selectOption('[data-test="audit-actor"]', 'agent');
    const cell = page.locator('tbody td[data-action="agent.refused"]', { hasText: 'more times since the row before' });
    await cell.first().waitFor();
    assert.match(await cell.first().innerText(), /^Refused 2 more times since the row before: the bed board\. Agent access is off for this site\.$/);
    assert.equal(await page.locator('tbody td[data-action="agent.refused"]', { hasText: /^Refused: the bed board\./ }).count(), 1, 'the refusal itself, once');
    assert.ok(parseFloat(await cell.first().evaluate((n) => getComputedStyle(n).fontSize)) >= 15, 'text 15 px or more');
    assert.ok((await page.locator('[data-test="audit-actor"]').boundingBox()).height >= 44, 'the filter is a 44 px target');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    await page.evaluate(axeSource);
    // A message fading in ("Role set to …") is half clear for a moment: axe reads the page once it has gone.
    const noToast = () => page.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 8000 });
    const axeFaults = async () => { await noToast(); return page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)); };
    assert.deepEqual(await axeFaults(), []);
    // The Agents screen counts the three once (not four) and says where a count with no next row goes.
    await setRole(page, 'coo');
    await page.evaluate(() => { location.hash = '#/agents'; });
    const strangers = page.locator('[data-test="agents-strangers"]');
    await strangers.waitFor();
    assert.match(await strangers.innerText(), /Not on the list.*3 refused/s);
    assert.match(await strangers.innerText(), /A count with no next row is written on a row of its own when the app next starts\./);
    assert.ok(parseFloat(await strangers.locator('p.ag-text').first().evaluate((n) => getComputedStyle(n).fontSize)) >= 15, 'text 15 px or more');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, 'no sideways scroll');
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
    assert.deepEqual(await axeFaults(), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
