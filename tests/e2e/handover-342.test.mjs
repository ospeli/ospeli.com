// Pilot pack P12 (ospeli/ospeli#342): the shift handover screen on Now. done_when: the handover lists
// every open item from the synthetic day. The expected items are worked out from the page's own raw
// event log with the test's own rules (tests/unit/handover-expected-342.mjs), and each must be a row
// on the screen. Then a person taps "Hand over now" and the screen counts from that handover.
// Example Polyclinic (the default) and Example General Hospital. Phone widths: 44 px targets, 15 px
// text, no sideways scroll; screenshots at 360, 390 and 1280 px. Fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { expectedOpen } from '../unit/handover-expected-342.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T19:00:00Z'; // Friday 15:00 at the example sites
const SHOTS = process.env.OSPELI_SHOTS || null;

const drawnCount = (page) => page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
async function openHandover(page) {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.querySelector('#main [data-test="now-handover-open"]'));
  const was = await drawnCount(page);
  await page.click('#main [data-test="now-handover-open"]');
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
}
const rawEvents = (page) => page.evaluate(async () => (await window.ospeli.core.events()).map(({ type, subject, actorRole, data }) => ({ type, subject, actorRole, data })));

for (const [example, department] of [['polyclinic', 'outpatients'], ['hospital', 'wards']]) {
  test(`${example}: the handover screen lists every open item from the synthetic day; a tap records the handover`, { timeout: 180000 }, async () => {
    const { context, page, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK, example, department });
    await setRole(page, 'ops-manager'); // a role that may read every list, complaints included
    await openHandover(page);
    const expected = expectedOpen(await rawEvents(page));
    assert.ok(expected.length >= 15, `the synthetic day has open items (${expected.length})`);
    const shown = await page.$$eval('#main [data-test="handover-open"] li[data-key]', (els) => els.map((e) => e.dataset.key));
    assert.deepEqual(expected.filter((k) => !shown.includes(k)), [], `every open item is a row on the screen (${expected.length} expected)`);
    assert.deepEqual(shown.filter((k) => !expected.includes(k)), [], 'nothing closed is listed');
    assert.match(await page.innerText('#main [data-test="handover-none"]'), /No handover is recorded/);
    assert.equal((await rawEvents(page)).filter((e) => e.type === 'handover.given').length, 0, 'opening the screen records nothing');

    // People decide: the handover is recorded by the tap, and the screen then counts from it.
    const was = await drawnCount(page);
    await page.click('#main [data-test="handover-give"]');
    await page.waitForFunction((n) => Number(document.documentElement.dataset.handover || 0) > n, was);
    assert.match(await page.innerText('#main [data-test="handover-last"]'), /Last handover .* by the operations manager\. \d+ events? logged since\./);
    const given = (await rawEvents(page)).filter((e) => e.type === 'handover.given');
    assert.equal(given.length, 1);
    assert.equal(given[0].actorRole, 'ops-manager');
    assert.equal(given[0].data.open.length, expected.length, 'the handover keeps the list it showed');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`Example Polyclinic at ${width} px, front desk: the handover fits, with 44 px targets and 15 px text`, { timeout: 180000 }, async () => {
    const phone = width < 1000;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
    await openHandover(page);
    assert.match(await page.innerText('#main [data-kind="feedback"]'), /Not shown for your role/, 'complaints are said to be hidden, not shown as none');
    assert.ok(await page.locator('#main [data-test="handover-open"] li[data-key]').count() > 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    const small = await page.$$eval('#main [data-test="handover"] a, #main [data-test="handover"] button', (els) => els.filter((e) => e.offsetParent).map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter(([, hh, ww]) => hh < 44 || ww < 44));
    assert.deepEqual(small, [], 'every tap target is at least 44 px');
    if (phone) {
      const tiny = await page.evaluate(() => {
        const out = [];
        const walk = document.createTreeWalker(document.querySelector('#main'), NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const el = n.parentElement;
          if (!n.textContent.trim() || !el.offsetParent || el.closest('.sr-only')) continue;
          const px = parseFloat(getComputedStyle(el).fontSize);
          if (px < 15) out.push([n.textContent.trim().slice(0, 30), px]);
        }
        return out;
      });
      assert.deepEqual(tiny, [], 'no text under 15 px on a phone');
    }
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/p12-handover-${width}.png`, fullPage: true });
      await page.screenshot({ path: `${SHOTS}/p12-handover-${width}-first-screen.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
