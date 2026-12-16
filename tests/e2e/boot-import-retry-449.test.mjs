// Issue #449: after a reload the app sometimes read "Ospeli could not start". The boot error caught
// on the stack-p3 batch was "Failed to fetch dynamically imported module …/core/commands.js" (since
// 16 Dec the app reads core/command-registry.js first, the file routed below): one
// failed fetch of the commands file (a reload or a service worker taking over mid-request, or a
// phone's network dropping a request) was kept as the answer for good, because the import's promise
// was cached even when it failed. Now a failed read of the commands is tried again (three reads in
// all, app.js COMMANDS_TRIES); only when every read fails does the start stop.
// From lane A's lanea/boot-retry-449 (f16dcf75); the merge run's app fix allows three reads, so the
// second test's name says "every read" (it aborts every request, as before; assertions unchanged).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// On a timeout, say what the page shows (a red on the test runner explains itself).
async function whyNotReady(page) {
  return page.evaluate(() => JSON.stringify({ ds: { ...document.documentElement.dataset }, main: (document.querySelector('#main')?.innerText || '').slice(0, 300), again: sessionStorage.getItem('ospeli-start-again') })).catch((e) => String(e));
}

test('one failed read of the commands file does not stop the start (#449)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: '2026-11-10T10:00:00Z' });
  // From here no service worker answers, so every request reaches the route below.
  await context.route('**/app/core/command-registry.js', async (route) => {
    if (!context.__failedOnce) { context.__failedOnce = true; await route.abort('connectionreset'); return; }
    await route.continue();
  });
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
  await page.reload();
  await page.waitForFunction(() => !navigator.serviceWorker.controller);
  errors.length = 0;
  context.__failedOnce = false;
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 15000 })
    .catch(async (e) => { throw new Error(`${e.message}\npage: ${await whyNotReady(page)}\nerrors: ${errors.join(' | ')}`); });
  assert.equal(context.__failedOnce, true, 'the first read of commands.js was made to fail');
  assert.doesNotMatch(await page.locator('#main').innerText(), /could not start/i);
  assert.ok((await page.evaluate(() => window.ospeli.commands())).length > 0, 'the commands are in');
  await context.close();
});

test('when every read of the commands file fails the app still says it could not start (#449)', async () => {
  const { context, page } = await openPage(env, { width: 390, height: 844, clock: '2026-11-10T10:00:00Z' });
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
  await page.reload();
  await page.waitForFunction(() => !navigator.serviceWorker.controller);
  await context.route('**/app/core/command-registry.js', (route) => route.abort('connectionreset'));
  await page.reload();
  await page.waitForFunction(() => /could not start/i.test(document.querySelector('#main')?.innerText || ''), null, { timeout: 15000 });
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.ready), 'true');
  await context.close();
});
