// "Beds at 2 p.m." on the bed board (founder, 2 Jan 2027): the card's numbers add up on a phone and a
// computer, and the three things people enter for it change it. Example General Hospital, made-up data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { startApp, openPage, setRole, waitUntil, readyBeds } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TEN = '2026-11-09T14:00:00Z'; // Monday, 10 a.m. at the example hospital
const SIZES = [[360, 640], [390, 844], [1280, 860]];
const axeSource = (() => { try { return readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { return null; } })();

async function board(role, { clock = TEN, width = 390, height = 844 } = {}) {
  const o = await openPage(env, { clock, width, height, path: '#/beds', timezoneId: 'Europe/Paris' }); // a phone set to another zone
  await setRole(o.page, role);
  await waitUntil(o.page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await o.page.reload();
  await o.page.waitForSelector('html[data-ready="true"]');
  await o.page.waitForSelector('[data-test="ahead-big"]');
  return o;
}
const num = (page, t) => page.locator(`[data-test="${t}"] .ahead-n`).textContent().then((x) => Number(x.replace('−', '-')));
const total = (page) => page.locator('[data-test="ahead-total"]').textContent().then((x) => Number(x.replace('−', '-')));
async function adds(page) {
  const [e, l, w, u, t] = [await num(page, 'ahead-empty'), await num(page, 'ahead-leaving'), await num(page, 'ahead-waiting'), await num(page, 'ahead-usual'), await total(page)];
  assert.equal(e + l - w - u, t, `${e} + ${l} - ${w} - ${u} is ${t} on screen`);
  return t;
}
const untilTotal = (page, n) => page.waitForFunction((x) => Number(document.querySelector('[data-test="ahead-total"]')?.textContent.replace('−', '-')) === x, n);

for (const [width, height] of SIZES) {
  test(`at ${width} x ${height}: the sum adds up, a shortage is red and in words, nothing scrolls sideways, and the checker finds nothing`, async () => {
    const { context, page, errors } = await board('bed-manager', { width, height });
    const t = await adds(page);
    assert.ok(t <= 0, 'the example is short at this hour');
    assert.match(await page.locator('[data-test="ahead-big"]').textContent(), /beds? short|No beds to spare/);
    assert.equal(await page.locator('[data-test="ahead"]').getAttribute('data-state'), 'short');
    assert.match(await page.locator('[data-test="ahead-foot"]').textContent(), /Counted at 10:0\d\. Ospeli does not alert anyone/);
    for (const d of ['ahead-how', 'ahead-log']) await page.locator(`details:has([data-test="${d === 'ahead-how' ? 'ahead-how-body' : d}"]) > summary`).click();
    await page.waitForSelector('[data-test="ahead-score"]');
    assert.ok(await page.locator('.ahead-table tbody tr').count() >= 10, 'the log has the days before');
    assert.match(await page.locator('[data-test="ahead-how-body"]').textContent(), /no AI.*not been tested in a real hospital/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    const small = await page.evaluate(() => [...document.querySelectorAll('.ahead button, .ahead summary, .ahead label, [data-test="add-patient"], .text-btn')].filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.textContent));
    assert.deepEqual(small, [], 'every control is 44 px tall');
    if (axeSource) {
      await page.evaluate(axeSource);
      const bad = await page.evaluate(async () => (await window.axe.run('main', { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`));
      assert.deepEqual(bad, []);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('a clerk adds a patient: one more waiting, one fewer to spare, a number and no name; the coordinator takes them off with a reason', async () => {
  const { context, page, errors } = await board('unit-clerk');
  const before = await total(page); const waiting = await num(page, 'ahead-waiting');
  await page.locator('[data-test="add-patient"]').click();
  await page.locator('#add-ward').selectOption('ward-a1');
  await page.locator('[data-test="add-save"]').click();
  const label = await page.locator('[data-test="added"] b').textContent();
  assert.match(label, /^Patient \d+$/);
  await page.locator('dialog[open] button').click();
  await untilTotal(page, before - 1);
  assert.equal(await num(page, 'ahead-waiting'), waiting + 1);
  await adds(page);
  assert.equal(await page.locator('[data-off]').count(), 0, 'a clerk does not take patients off');
  // The same ward again a moment later: asked first.
  await page.locator('[data-test="add-patient"]').click();
  await page.locator('#add-ward').selectOption('ward-a1');
  await page.locator('[data-test="add-save"]').click();
  await page.waitForFunction(() => /added for the same ward a moment ago/.test(document.querySelector('[data-test="add-say"]')?.textContent || ''));
  await page.locator('dialog[open] .btn-ghost').click();
  assert.equal(await total(page), before - 1);
  await setRole(page, 'bed-manager');
  await page.locator(`[aria-label="Take off the list: ${label}"]`).click();
  await page.locator('[data-test="off-save"]').click();
  assert.match(await page.locator('dialog[open] .ahead-say').textContent(), /Choose a reason first/);
  await page.locator('#off-reason').selectOption('mistake');
  await page.locator('[data-test="off-save"]').click();
  await untilTotal(page, before);
  assert.match(await page.locator('[data-test="taken-off"]').textContent(), new RegExp(`${label} \\(added by mistake\\)`));
  assert.deepEqual(errors, []);
  await context.close();
});

test('leaving times: the picker starts at "Not known yet", in the site\'s clock; a time in reach counts and shows on the bed', async () => {
  const { context, page, errors } = await board('bed-manager');
  const before = await num(page, 'ahead-leaving');
  const id = await page.locator('.bed.st-occupied').first().getAttribute('data-bed');
  const bed = page.locator(`.bed[data-bed="${id}"]`);
  await bed.click();
  const sel = page.locator('#leaving-time');
  assert.equal(await sel.evaluate((s) => s.selectedOptions[0].text), 'Not known yet');
  assert.equal(await sel.evaluate((s) => s.querySelector('optgroup option').text), '10:30', 'the next half hour at the hospital, not the phone\'s zone');
  await page.locator('dialog[open] [data-action="expect-discharge"]').click();
  await page.waitForFunction((b) => document.querySelector(`.bed[data-bed="${b}"] [data-test="leaves"]`)?.textContent === 'No leaving time', id);
  assert.equal(await num(page, 'ahead-leaving'), before, 'no time: not counted');
  assert.match(await page.locator('[data-test="ahead-left-out"]').textContent(), /going home with no leaving time given/);
  await bed.click();
  await sel.selectOption({ label: '11:30' });
  await page.locator('dialog[open] [data-action="change-leaving"]').click();
  await page.waitForFunction((b) => document.querySelector(`.bed[data-bed="${b}"] [data-test="leaves"]`)?.textContent === 'Leaves 11:30', id);
  assert.equal(await num(page, 'ahead-leaving'), before + 1);
  await adds(page);
  await bed.click();
  assert.equal(await page.locator('[data-test="leaving-says"]').textContent(), '11:30');
  assert.equal(await sel.evaluate((s) => s.selectedOptions[0].text), '11:30');
  assert.deepEqual(errors, []);
  await context.close();
});

test('no nurse: the bed leaves the count and "Find a bed", says so on its tile, and comes back with the nurse', async () => {
  const { context, page, errors } = await board('bed-manager');
  await readyBeds(page, 3);
  await page.waitForFunction(() => Number(document.querySelector('[data-test="sum-available"] b').textContent) >= 3);
  const ward = await page.evaluate(() => [...document.querySelectorAll('.ward-tab')].find((b) => !/\b0 free/.test(b.textContent) && b.dataset.ward !== 'ward-c1').dataset.ward);
  await page.locator(`.ward-tab[data-ward="${ward}"]`).click();
  const empty = await num(page, 'ahead-empty'); const free = Number(await page.locator('[data-test="sum-available"] b').textContent());
  const id = await page.locator('.bed.st-available').first().getAttribute('data-bed');
  await page.locator(`.bed[data-bed="${id}"]`).click();
  await page.locator('[data-test="set-nurse"]').click();
  await page.waitForSelector(`.bed[data-bed="${id}"] [data-test="no-nurse"]`);
  assert.equal(await num(page, 'ahead-empty'), empty - 1);
  assert.equal(Number(await page.locator('[data-test="sum-available"] b').textContent()), free - 1);
  assert.match(await page.locator(`.bed[data-bed="${id}"]`).getAttribute('aria-label'), /No nurse/);
  assert.match(await page.locator('[data-test="ahead-left-out"]').textContent(), /1 bed with no nurse/);
  await page.locator('[data-find]').first().click();
  await page.waitForSelector('.banner');
  await page.locator(`.ward-tab[data-ward="${ward}"]`).click();
  assert.equal(await page.locator(`.bed.match[data-bed="${id}"]`).count(), 0, 'not offered to a waiting patient');
  await page.locator('.banner .btn', { hasText: 'Cancel' }).click();
  await page.locator(`.bed[data-bed="${id}"]`).click();
  await page.locator('[data-test="set-nurse"]').click();
  await page.waitForFunction((b) => !document.querySelector(`.bed[data-bed="${b}"] [data-test="no-nurse"]`), id);
  assert.equal(await num(page, 'ahead-empty'), empty);
  assert.deepEqual(errors, []);
  await context.close();
});

test('above zero it says "up to" until nurse cover is checked, and never turns into a promise', async () => {
  const { context, page, errors } = await board('bed-manager');
  const need = 2 - await total(page);
  await readyBeds(page, need + 2 + Number(await page.locator('[data-test="sum-available"] b').textContent()), undefined);
  await page.waitForFunction(() => document.querySelector('[data-test="ahead"]').dataset.state === 'if-staffed');
  assert.match(await page.locator('[data-test="ahead-big"]').textContent(), /^Up to \d+ beds? to spare$/);
  await page.locator('[data-test="cover-checked"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="ahead"]').dataset.state === 'spare');
  assert.match(await page.locator('[data-test="ahead-answer"]').textContent(), /^\d+ beds? to spareIf everyone leaves on time\.$/);
  await adds(page);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the warning has one owner: the coordinator ticks what was done and it is in the log; a nurse only reads it', async () => {
  const { context, page, errors } = await board('bed-manager');
  await page.locator('[data-test="ahead-more-done"]').click();
  await page.locator('[data-test="ahead-save"]').click();
  assert.equal(await page.locator('[data-test="ahead-done"]').count(), 0, 'nothing ticked, nothing saved');
  await page.locator('.ahead-tick', { hasText: 'Asked for nurse cover' }).click();
  await page.locator('.ahead-tick', { hasText: 'Told the emergency department' }).click();
  await page.locator('[data-test="ahead-save"]').click();
  await page.waitForSelector('[data-test="ahead-done"]');
  assert.match(await page.locator('[data-test="ahead-done"]').textContent(), /^Done at 10:0\d: Asked for nurse cover\. Told the emergency department\.$/);
  await page.locator('details:has([data-test="ahead-log"]) > summary').click();
  assert.match(await page.locator('.ahead-table tr[data-day="2026-11-09"]').textContent(), /10 a\.m\..*Not yet.*Asked for nurse cover/);
  await setRole(page, 'ward-nurse');
  await page.waitForFunction(() => document.querySelector('[data-test="ahead-done"]') && !document.querySelector('[data-test="ahead-save"], [data-test="ahead-more-done"], [data-test="cover-checked"]'));
  assert.deepEqual(errors, []);
  await context.close();
});

test('after 2 p.m. there is no count, and today\'s line in the log says what 2 p.m. turned out to be', async () => {
  const { context, page, errors } = await board('bed-manager', { clock: '2026-11-09T19:00:00Z' });
  assert.equal(await page.locator('[data-test="ahead-big"]').textContent(), 'It is past 2 p.m.');
  assert.equal(await page.locator('[data-test="ahead-total"]').count(), 0);
  await page.locator('details:has([data-test="ahead-log"]) > summary').click();
  assert.match(await page.locator('.ahead-table tr[data-day="2026-11-09"] td').nth(2).textContent(), /\d+ empty, \d+ waiting/);
  assert.deepEqual(errors, []);
  await context.close();
});
