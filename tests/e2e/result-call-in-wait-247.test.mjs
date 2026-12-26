// ospeli/ospeli#247 points 1 and 2 (marketer, 4 Dec 2026). While a prescription waits to be picked,
// the pharmacist phones the ward; the person walking adds it as their own step and ticks "Only a
// call, message or form". The headline keeps the wait whole, with the call named inside it.
// Point 1: the call's time is inside that wait and also inside "hands-on"; one small line under the
// totals says so, only when such a step is inside the longest wait. Point 2: on a one-walk map the
// headline is already on the card above, so the bar's caption only says where ("Longest wait:
// before “Picked”"); its screen-reader words and Copy as text keep the whole headline.
// Synthetic walk at no real site, made through the commands; the page's clock is pinned and moved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'ops-manager' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const tick = (page, s) => page.clock.fastForward(s * 1000);

// Handed in; 134 s before "Entered" (60 s); 78 s; a 20 s call the person added; 62 s; "Picked" (90 s).
async function callWalk(page, { msg = true } = {}) {
  await run(page, 'ospeli_walks_start', { department: 'pharmacy', guidanceSeen: true });
  await tick(page, 20); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  await tick(page, 134); await run(page, 'ospeli_walks_step_start', { listStep: 2 }); await tick(page, 60); await run(page, 'ospeli_walks_step_done');
  await tick(page, 78); await run(page, 'ospeli_walks_step_start'); await tick(page, 20); await run(page, 'ospeli_walks_step_done');
  await run(page, 'ospeli_walks_step_name', { name: 'Phoned the ward with a query', role: 'Pharmacy', typed: true, msg });
  await tick(page, 62); await run(page, 'ospeli_walks_step_start', { listStep: 3 }); await tick(page, 90); await run(page, 'ospeli_walks_step_done');
  await tick(page, 5);
  return run(page, 'ospeli_walks_finish');
}

// Real taps add a second or two to the page's pinned clock, so the seconds are matched loosely.
const HEAD = /^Longest wait: 2 min 4\d s before “Picked” \(includes a 2\d s call, message or form\)$/;

for (const [width, height] of [[360, 640], [390, 844], [1280, 800]]) {
  test(`${width} px: a call inside the longest wait is said once as still counted as hands-on, and the bar's caption does not repeat the headline`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, path: '#/process', touch: width < 640, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-04T09:00:00Z', department: 'pharmacy' });
    const fin = await callWalk(page);
    await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
    const head = flat(await page.textContent('[data-test="walk-longest"]'));
    assert.match(head, HEAD);
    // Point 1: one small line under the totals; the totals themselves stay as timed.
    const callSec = head.match(/includes a (\d+ s) call/)[1];
    assert.equal(flat(await page.textContent('[data-test="walk-info-hands-on"]')), `The ${callSec} call, message or form is still counted as hands-on.`);
    const order = await page.$$eval('.walk-answer > p', (ps) => ps.map((p) => p.dataset.test || p.className));
    assert.equal(order.indexOf('walk-info-hands-on'), order.indexOf('walk-totals') + 1, `right under the totals (${order.join(', ')})`);
    // Point 2: the caption under the bar says where, not the headline again.
    assert.deepEqual(await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim())), ['Longest wait: before “Picked”']);
    const label = await page.getAttribute('[data-test="bar-walk"]', 'aria-label');
    assert.ok(label.includes(`${head}.`), `the bar's own words keep the whole headline (${label})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, 'no sideways scroll');
    if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/r247-${width}.png`, fullPage: true });
    // Copy as text: the headline and the walk's own line in full, and the hands-on line with the totals.
    await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
    await page.click('[data-test="result-copy"]');
    const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
    assert.equal(copied.split(head).length, 3, 'the headline and the walk\'s own line both say it in Copy as text');
    assert.ok(copied.includes(`\nThe ${callSec} call, message or form is still counted as hands-on.\n`), copied);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: the same walk with the call not ticked: no hands-on line, and the caption is as before', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-04T09:00:00Z', department: 'pharmacy' });
  const fin = await callWalk(page, { msg: false });
  await page.goto(`${env.appUrl}#/process/${fin.mapId}`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  assert.equal(await page.locator('[data-test="walk-info-hands-on"]').count(), 0);
  const plain = flat(await page.textContent('[data-test="walk-longest"]'));
  assert.doesNotMatch(plain, /call, message or form/);
  assert.deepEqual(await page.$$eval('[data-test="bar-longest"]', (ps) => ps.map((p) => p.textContent.replace(/\s+/g, ' ').trim())), [plain]);
  assert.deepEqual(errors, []);
  await context.close();
});
