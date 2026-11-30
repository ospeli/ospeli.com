// A connected device and the trail mark (ospeli/ospeli#73; docs/SECURITY.md row A2). The Data page
// of a phone connected to a site's own server shows the mark of the site's trail as the phone
// holds it: the same mark the server's window prints, so one kept from either can be checked at
// either. Attack at the end: the server's trail loses nothing, but a mark with one wrong
// character, as a forger without the real trail would have, reads "Not the same" on the phone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
const { chromium } = createRequire(import.meta.url)('playwright');

const dir = mkdtempSync(join(tmpdir(), 'ospeli-site-mark-'));
let site; let browser;
before(async () => {
  site = await startServer({ file: join(dir, 'site.db'), port: 0, end: '2026-11-08T12:00:00.000Z' });
  browser = await chromium.launch();
});
after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });

test('a connected phone shows the server\'s own trail mark, and each end accepts a mark kept from the other', async () => {
  await site.consoleLine('add device');
  await site.consoleLine('front desk tablet');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(await site.consoleLine('2'))[1];
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('html[data-ready="connect"]');
  await page.fill('[data-test="connect-code"]', code.replace('-', ''));
  await page.locator('[data-test="connect-btn"]').tap();
  await page.waitForSelector('html[data-ready="true"]');
  await page.goto(`${site.url}/app/#/data`);
  await page.waitForSelector('[data-test="trail-mark-box"]');
  await page.locator('[data-test="trail-mark-box"] > summary').tap();
  await page.waitForFunction(() => /^The mark for now: /.test(document.querySelector('[data-test="trail-mark"]').textContent));
  const onPhone = (await page.textContent('[data-test="trail-mark"]')).replace('The mark for now: ', '');
  const atServer = /Mark for the trail as it is now: (\d+ [0-9a-f-]+)/.exec(await site.consoleLine('audit'))[1];
  assert.equal(onPhone, atServer, 'the phone and the server window give the same mark for the same trail');
  // A mark kept from the phone is accepted at the server window…
  assert.match(await site.consoleLine(`audit check ${onPhone}`), /^The same\./);
  // …and one kept from the server window is accepted on the phone.
  const check = async (typed) => {
    await page.fill('[data-test="trail-mark-typed"]', typed);
    await page.evaluate(() => { document.querySelector('[data-test="trail-mark-result"]').textContent = ''; });
    await page.locator('[data-test="trail-mark-check"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="trail-mark-result"]').textContent !== '');
    return page.textContent('[data-test="trail-mark-result"]');
  };
  assert.match(await check(atServer), /^The same\. Entries 1 to \d+ are the ones that were there/);
  const wrong = atServer.slice(0, -1) + (atServer.endsWith('0') ? '1' : '0');
  assert.match(await check(wrong), /^Not the same\. Entry \d+ is not the entry this mark was taken from/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
