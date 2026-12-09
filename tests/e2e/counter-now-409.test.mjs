// Issue ospeli/ospeli#409: at a site with the outpatient dispensing counter (pilot pack P20), Now's
// Outpatients Leave tile counts the prescriptions waiting to be handed over, with the longest wait,
// from the same read as the counter page (ospeli_pharmacy_counter), and the shift handover's "Long
// waits now" lists a counter wait past the same limit, named "waiting at the pharmacy counter".
// done_when: on the Example Polyclinic seed a pharmacy technician taps Handed in at the Central
// counter, the clock moves on 35 minutes, and the outpatient manager opens Now and the handover.
// Example General Hospital (no counter) keeps Leave not counted. Fixed clock; synthetic data only.
// OSPELI_SHOTS=<dir> saves screenshots at 360, 390 and 1280 px.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-24T19:00:00Z'; // a Tuesday, 15:00 at the example site (UTC-4)
const SHOTS = process.env.OSPELI_SHOTS || null;
const counterRead = (page, siteId) => page.evaluate(async (s) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, 'ospeli_pharmacy_counter', { siteId: s }, { type: 'human', role: 'outpatient-manager' });
}, siteId);

async function openNow(page) {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.querySelector('#main [data-test="now-flow"] .flow-tile[data-stage="leave"]'), null, { timeout: 30000 });
}
async function openHandover(page) {
  const was = await page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
  await page.click('#main [data-test="now-handover-open"]');
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
}

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}px: a prescription waiting 35 min at the Central counter is on Now's Leave tile and in the handover's long waits`, { timeout: 180000 }, async () => {
    const phone = width < 1000;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    const before = [(await counterRead(page, 'site-central')).waiting.length, (await counterRead(page, 'site-riverside')).waiting.length];
    assert.deepEqual(before, [0, 0], 'the seed has no prescription waiting at either counter');

    // The pharmacy technician taps Handed in at the Central counter.
    await setRole(page, 'pharmacy-technician');
    await page.evaluate(() => { location.hash = '#/pharmacy'; });
    await page.waitForSelector('#main .mod-pharmacy[data-screen="counter"] [data-test="times"]');
    await page.locator('[data-test="site-pick"] [data-site="site-central"]').click();
    await page.waitForFunction(() => document.querySelector('#ph-in-h')?.textContent.includes('Central'));
    await page.locator('[data-test="hand-in"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-test="waiting"] li').length === 1);

    // 35 minutes later, the outpatient manager opens Now.
    await page.clock.fastForward(35 * 60000);
    await setRole(page, 'outpatient-manager');
    await openNow(page);
    const tile = '#main [data-test="now-flow"] .flow-tile[data-stage="leave"]';
    const tileText = (await page.innerText(tile)).replace(/\s+/g, ' ');
    assert.doesNotMatch(tileText, /not counted yet/, tileText);
    assert.equal((await page.textContent(`${tile} .flow-n`)).trim(), '1', tileText);
    assert.match(await page.textContent(`${tile} [data-test="flow-unit"]`), /^prescription$/, tileText);
    assert.match(tileText, /waiting at the counter/, tileText);
    const longest = (await page.textContent(`${tile} [data-test="flow-longest"]`)).trim();
    assert.match(longest, /^longest 3[5-6] min$/, longest);
    assert.doesNotMatch(await page.innerText('#main [data-test="flow-key"]'), /Leave is not counted/);
    if (SHOTS) { await page.locator('#main [data-test="now-flow"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/counter-now-${width}.png` }); }

    // The shift handover: one long wait at the pharmacy counter, Central.
    await openHandover(page);
    const rows = await page.$$eval('#main [data-test="handover-waits"] li', (xs) => xs.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
    const counter = rows.filter((r) => /waiting at the pharmacy counter/.test(r));
    assert.equal(counter.length, 1, JSON.stringify(rows));
    assert.match(counter[0], /^3[5-6] min waiting at the pharmacy counter, Central site \(1 prescription\)$/, counter[0]);
    if (SHOTS) { await page.locator('#main [data-test="handover-waits"]').scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/counter-handover-${width}.png` }); }

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('Example General Hospital has no counter: Outpatients Leave stays not counted', { timeout: 120000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, height: 800, clock: CLOCK, example: 'hospital', department: 'outpatients' });
  await openNow(page);
  const tile = '#main [data-test="now-flow"] .flow-tile[data-stage="leave"]';
  assert.match(await page.innerText(tile), /not counted yet/);
  assert.deepEqual(errors, []);
  await context.close();
});
