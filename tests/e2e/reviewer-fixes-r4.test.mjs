// Reviewer findings of 26 Dec 2026 (round 4), in the browser: Facilities opens on what it is for, the
// work order window has one "Close", and the emergency department preview keeps the keyboard's place,
// its small print at 15 px and its left edge under the logo. Made-up data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const CLOCK = '2026-11-10T10:00:00Z';

test('Facilities, manager: the log tiles and the link to report a fault come straight under Needs attention', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, path: '#/facilities', clock: CLOCK, touch: true });
  const order = () => page.evaluate(() => [...document.querySelectorAll('.fac > [data-test]')].map((e) => e.dataset.test).filter((x) => x !== 'proposals'));
  await setRole(page, 'facilities-manager');
  await page.waitForSelector('.fac[data-role="facilities-manager"] [data-test="attention"]');
  assert.deepEqual((await order()).slice(0, 4), ['attention', 'log', 'faults', 'guide']);
  assert.equal(await page.locator('[data-test="log"]').count(), 1);
  assert.equal(await page.locator('[data-test="open-engineering"]').textContent(), 'Report or work a fault: Engineering page');
  // A role that records nothing here is not told so at the top.
  await setRole(page, 'coo');
  await page.waitForSelector('.fac[data-role="coo"] [data-test="attention"]');
  const coo = await order();
  assert.deepEqual(coo.slice(0, 2), ['attention', 'faults']);
  assert.ok(coo.indexOf('read-only') > coo.indexOf('levels'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('the work order window: "Close work order" and "Back", which changes nothing', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, path: '#/engineering', clock: CLOCK });
  await setRole(page, 'estates-tech');
  await page.waitForSelector('[data-test="wo-queue"][data-role="estates-tech"] [data-wo]');
  const n = await page.evaluate(() => window.ospeli.core.eventCount());
  await page.locator('[data-test="wo-list"] [data-wo]').first().click();
  const buttons = page.locator('dialog.wo-dialog[open] .actions button');
  assert.deepEqual((await buttons.allTextContents()).slice(-2), ['Close work order', 'Back']);
  await buttons.last().click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n);
  assert.deepEqual(errors, []);
  await context.close();
});

async function openEd(width) {
  const context = await env.browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(env.base + '/demo/ed-flow/');
  await page.waitForSelector('#stats .stat');
  // Where the keyboard is: the button's words and the patient or suggestion it belongs to.
  const at = () => page.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, text: a.textContent, id: a.id, card: a.closest('.pt, .bwrow')?.querySelector('b').textContent || a.closest('.sugg')?.dataset.id || null }; });
  return { context, page, errors, at };
}

test('emergency department preview: "Skip to content" is the first stop, and goes past the header', async () => {
  const { context, page, errors, at } = await openEd(1280);
  await page.keyboard.press('Tab');
  assert.equal((await at()).text, 'Skip to content');
  assert.ok((await page.locator('a.skip').boundingBox()).x >= 0, 'shown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal((await at()).text, 'Back to Emergency department flow');
  assert.deepEqual(errors, []);
  await context.close();
});

test('emergency department preview: a button that redraws the page keeps the keyboard\'s place', async () => {
  const { context, page, errors, at } = await openEd(1280);
  const press = async (loc) => { await loc.focus(); await page.keyboard.press('Enter'); };
  const patients = () => page.locator('.pt .pt-top b').allTextContents();
  // The patient leaves: the card that takes its place.
  const left = page.locator('.pt', { hasText: 'Record left department' }).first();
  const was = await patients(), gone = await left.locator('.pt-top b').textContent();
  await press(left.locator('button', { hasText: 'Record left department' }));
  let f = await at();
  assert.equal(f.card, (await patients())[was.indexOf(gone)], JSON.stringify(f));
  // The next step of the same patient: Admit, then the ward to pick, then Bed requested.
  const admit = page.locator('.pt', { has: page.locator('button', { hasText: /^Admit$/ }) }).first();
  const who = await admit.locator('.pt-top b').textContent();
  await press(admit.locator('button', { hasText: /^Admit$/ }));
  f = await at();
  assert.deepEqual([f.tag, f.card], ['SELECT', who]);
  // A filter, a figure, the guide's Propose, Cancel and Not now.
  await press(page.locator('.chips button').nth(2));
  assert.match((await at()).text, /^Waiting for a decision/);
  await press(page.locator('#stats .stat').nth(1));
  assert.match((await at()).text, /Waiting for a bed/);
  await press(page.locator('.sugg[data-id=escalate] button.primary'));
  assert.deepEqual([(await at()).text, (await at()).card], ['Propose escalation', 'escalate']);
  await press(page.locator('.sugg[data-id=escalate] .confirm button', { hasText: 'Cancel' }));
  assert.equal((await at()).card, 'escalate');
  await press(page.locator('.sugg[data-id=escalate] button', { hasText: 'Not now' }));
  f = await at();
  assert.ok(f.tag === 'BUTTON' && f.card && f.card !== 'escalate', JSON.stringify(f));
  // The coordinator's Escalate goes grey: Bed ready, on the same row.
  await page.click('.roles button[data-role=flow]');
  const row = page.locator('.bwrow', { has: page.locator('button:enabled', { hasText: /^Escalate$/ }) }).first();
  const p = await row.locator('.who b').textContent();
  await press(row.locator('button', { hasText: /^Escalate$/ }));
  assert.deepEqual([(await at()).text, (await at()).card], ['Bed ready', p]);
  // The manager's site thresholds stay open while they are being set.
  await page.click('.roles button[data-role=ops]');
  await page.click('details.site summary');
  await page.fill('#spaces', '14');
  await page.keyboard.press('Enter');
  assert.equal((await at()).id, 'spaces');
  // Undo until nothing is left to undo.
  while (await page.locator('#undo').isEnabled()) await press(page.locator('#undo'));
  assert.equal((await at()).id, 'guide-on');
  assert.deepEqual(errors, []);
  await context.close();
});

test('emergency department preview: no words under 15 px, and its left edge is under the logo', async () => {
  const { context, page, errors } = await openEd(1280);
  for (const role of ['nurse', 'flow', 'ops']) {
    await page.click(`.roles button[data-role=${role}]`);
    if (role === 'ops') await page.click('details.site summary');
    const small = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !e.closest('script, style, svg') && parseFloat(getComputedStyle(e).fontSize) < 15).map((e) => e.textContent.slice(0, 40)));
    assert.deepEqual(small, [], role);
  }
  const x = await page.evaluate(() => ['.site-head .home', 'main > .crumb', '#layout'].map((s) => document.querySelector(s).getBoundingClientRect().left));
  const nav = await page.evaluate(() => ['.site-head nav', '#layout'].map((s) => document.querySelector(s).getBoundingClientRect().right));
  assert.ok(Math.max(...x) - Math.min(...x) < 1, `left edges ${x}`);
  assert.ok(Math.abs(nav[0] - nav[1]) < 1, `right edges ${nav}`);
  assert.deepEqual(errors, []);
  await context.close();
});
