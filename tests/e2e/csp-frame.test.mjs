// Security read of the pilot build (26 Dec 2026), two low findings, in the browser: the app runs under
// its content security policy with nothing refused, and shown in another site's frame it hides itself
// and says to open it in its own tab. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('390x844, in its own tab: the policy refuses nothing, and the page is not marked as framed', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true });
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.match(policy, /default-src 'self'/);
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-framed')), false);
  assert.ok(await page.locator('#main').isVisible(), 'the app is on the screen');
  assert.deepEqual(errors.filter((e) => /Content Security Policy/i.test(e)), [], 'nothing refused by the policy');
  await context.close();
});

test('390x844, inside another page\'s frame: the app hides itself and says to open it in its own tab', async () => {
  const context = await env.browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.setContent(`<iframe src="${env.appUrl}" style="width:380px;height:800px;border:0"></iframe>`);
  const frame = page.frameLocator('iframe');
  await frame.locator('html[data-framed]').waitFor({ state: 'attached' });
  assert.equal(await frame.locator('#main').isVisible(), false, 'the app is not shown in a frame');
  assert.equal(await frame.locator('#dock').isVisible(), false, 'its buttons are not shown in a frame');
  const said = await frame.locator('body').evaluate((b) => getComputedStyle(b, '::before').content);
  assert.match(said, /own tab/, `one line says what to do (${said})`);
  await context.close();
});
