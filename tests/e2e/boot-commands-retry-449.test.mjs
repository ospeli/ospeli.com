// ospeli/ospeli#449: the command files are read in after Now is drawn (boot, `commandsIn`). On a busy
// phone the browser can drop one of those module fetches, even one the service worker answers from
// its saved release. One dropped file must not stop the app with "Ospeli could not start": the app
// asks for the command files again, and the page still gets to "ready" with every command in.
// The shape of the red: a device that already holds its data is opened again (a reload). The first
// open of a new device reads the example hospital's maker first, which is not this path.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const file of ['core/tasks.js', 'modules/pharmacy/commands.js']) {
  test(`a dropped fetch of ${file} (one of the command files) does not stop the app (#449)`, async () => {
    const context = await env.browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${env.appUrl}#/home`);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 20000 });
    let dropped = 0;
    await context.route(`**/app/${file}`, (route) => (dropped++ === 0 ? route.abort('aborted') : route.continue()));
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 20000 });
    assert.ok(dropped >= 1, 'the first fetch was dropped');
    assert.doesNotMatch(await page.textContent('main'), /could not start/);
    assert.ok((await page.evaluate(() => window.ospeli.commands().length)) > 50, 'every command is in');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
