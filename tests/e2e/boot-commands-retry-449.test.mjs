// ospeli/ospeli#449: the command files are read in after Now is drawn (boot, `commandsIn`; every
// module's pack and the shared commands just after "ready", app.js loadRest, 16 Dec). On a busy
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

// On a timeout, say what the page shows (a red on the test runner explains itself).
async function whyNotReady(page) {
  return page.evaluate(() => JSON.stringify({ ds: { ...document.documentElement.dataset }, main: (document.querySelector('#main')?.innerText || '').slice(0, 300), again: sessionStorage.getItem('ospeli-start-again'), tries: sessionStorage.getItem('ospeli-start-again-tries') })).catch((e) => String(e));
}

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
    const errorsSeen = [];
    page.on('console', (m) => { if (m.type() === 'error') errorsSeen.push(m.text()); });
    await page.reload();
    // Every module's pack and the shared commands come in just after "ready" (cold-start gate, 16 Dec):
    // data-commands="all" once they are in.
    await page.waitForSelector('html[data-ready="true"][data-commands="all"]', { timeout: 20000 })
      .catch(async (e) => { throw new Error(`${e.message}\npage: ${await whyNotReady(page)}\nconsole: ${errorsSeen.join(' | ')}`); });
    assert.ok(dropped >= 1, 'the first fetch was dropped');
    assert.doesNotMatch(await page.textContent('main'), /could not start/);
    assert.ok((await page.evaluate(() => window.ospeli.commands().length)) > 50, 'every command is in');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Some browsers (the test runner's among them) keep a module file that failed as failed for the
// life of the page, so every read on that page fails. Here every read the page makes is dropped
// (app.js COMMANDS_TRIES, three): the app opens itself afresh once, and the fresh page starts.
// What is counted is what the page did, not what reached the network: such a browser asks the
// network once and fails the second and third tries itself (main run 48423369594 saw 1 request),
// another asks each time. So: no read was answered before the fresh page, at least one was refused,
// and the page itself records three failed tries before it opened afresh. The test first finds
// out which kind of browser it is on, and where the browser asks each time it still counts three
// reads (a failed read kept and awaited three times would count three tries with one read).
test('when every read on the page fails, the app opens itself afresh once and starts (#449)', async () => {
  const context = await env.browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${env.appUrl}#/home`);
  await page.waitForSelector('html[data-ready="true"]', { timeout: 20000 });
  // A browser that keeps a failure for the page: every read before the app opened itself afresh
  // is dropped; reads on the fresh page (it has marked the start again) are answered.
  // Which kind of browser is this? Ask for a file that is refused, twice, and count what reached
  // the network (with the app's own pause between the two). Where the browser asks each time, the three network reads are still counted below.
  let probed = 0;
  await context.route('**/app/probe-449-not-a-file.js', (route) => { probed += 1; return route.abort('aborted'); });
  await page.evaluate(async (url) => { for (let i = 0; i < 2; i += 1) { await import(url).catch(() => {}); await new Promise((r) => { setTimeout(r, 200); }); } }, `${env.appUrl}probe-449-not-a-file.js`);
  const asksEachTime = probed >= 2;
  let dropped = 0;
  let answered = 0;
  const freshPage = async () => {
    for (let i = 0; i < 20; i += 1) {
      const fresh = await page.evaluate(() => !!sessionStorage.getItem('ospeli-start-again')).catch(() => undefined);
      if (fresh !== undefined) return fresh;
      await new Promise((r) => { setTimeout(r, 50); });
    }
    return false;
  };
  await context.route('**/app/core/command-registry.js', async (route) => {
    if (await freshPage()) { answered += 1; await route.continue(); } else { dropped += 1; await route.abort('aborted'); }
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && document.documentElement.dataset.commands === 'all' && !!sessionStorage.getItem('ospeli-start-again'), null, { timeout: 25000 })
    .catch(async (e) => { throw new Error(`${e.message}\npage: ${await whyNotReady(page)}\ndropped: ${dropped}, answered: ${answered}`); });
  assert.ok(dropped >= 1, `a read on the first page was refused (${dropped})`);
  if (asksEachTime) assert.ok(dropped >= 3, `this browser asks each time, so every one of the three reads on the first page was dropped (${dropped})`);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('ospeli-start-again-tries')), '3', 'the first page tried three times, and every try failed, before it opened afresh');
  assert.ok(answered >= 1, 'the fresh page read the commands (no read was answered before it)');
  assert.doesNotMatch(await page.textContent('main'), /could not start/);
  assert.ok((await page.evaluate(() => window.ospeli.commands().length)) > 50, 'every command is in');
  assert.deepEqual(errors, []);
  await context.close();
});
