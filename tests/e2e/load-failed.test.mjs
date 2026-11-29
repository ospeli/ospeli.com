// The app page when its own code cannot be fetched (crew hand-off, 28 Nov 2026): "Loading…" must
// not stay for ever. A line says what happened, with Try again. The page carries no inline script
// and no inline handler, because the site server's content security policy (default-src 'self')
// refuses both: the first version of this was inline and went red in the pipeline on 6c07501.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('the app page has no inline script and no inline event handler', () => {
  const html = readFileSync(new URL('../../web/app/index.html', import.meta.url), 'utf8');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) assert.ok(/\bsrc=/.test(m[1]) && !m[2].trim(), `a script in the page: ${m[0].slice(0, 80)}`);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline handler');
});

test('360 px: when the app\'s code cannot be fetched, the page says so with Try again, and trying again opens the app', async () => {
  const context = await env.browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  let block = true;
  await page.route('**/app/app.js', (route) => (block ? route.abort() : route.continue()));
  await page.goto(env.appUrl);
  await page.waitForSelector('[data-test="load-failed"]');
  assert.match(await page.textContent('[data-test="load-failed"]'), /^The app did not open\. The first load needs a connection\. Check it, then try again\. Try again$/);
  assert.equal(await page.locator('#main .loading').count(), 0, '"Loading…" is gone');
  const b = await page.locator('[data-test="load-failed"] button').boundingBox();
  assert.ok(b.height >= 44, `Try again is ${b.height} px high`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0);
  block = false;
  await page.tap('[data-test="load-failed"] button');
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.locator('[data-test="load-failed"]').count(), 0);
  await context.close();
});
