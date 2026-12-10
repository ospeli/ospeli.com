// ospeli/ospeli#460 (lane B military and manager re-reviews r9, 10 Dec): a phone reloaded while it
// shows the Shift handover stayed on "Still loading" for ever, and "Try again" hung the same way.
// Start-up drew the first page before it read the event log, and the handover waited for the log
// before it drew: each waited for the other. A desk phone left on the handover at close of day is
// reloaded by its browser next morning, so this is the pilot's normal morning.
// done_when, at 390 x 844: a phone opens #/home/handover, then the page is reloaded; within 10 s
// html[data-ready="true"] is set and [data-test="handover-first"] is on the screen, and
// [data-test="load-failed"] is not. With the site's own set-up and with the example. Fails on
// ospeli.com main 6ff11666. Made-up sites only; no people.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, inside the own set-up's default hours

// A phone with the site's own set-up (as "Set up your own clinic" leaves it), as the manager.
async function ownPhone() {
  const p = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await p.page.evaluate(async () => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const own = await import('/app/core/own-setup.js');
    await core.reset('outpatient-manager');
    await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    await core.setMeta('role', 'outpatient-manager');
    await core.setMeta('department', 'outpatients');
  });
  await p.page.reload();
  await p.page.waitForSelector('html[data-ready="true"]');
  return p;
}

async function examplePhone() {
  const p = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(p.page, 'ops-manager');
  return p;
}

// Open the handover the way a person does, then reload the page on it.
async function reloadOnHandover(page) {
  await page.evaluate(() => { location.hash = '#/home/handover'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home/handover' && document.querySelector('#main [data-test="handover-first"]'), null, { timeout: 30000 });
  await page.reload();
  const t0 = Date.now();
  let readyIn = null;
  try {
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && document.querySelector('#main [data-test="handover-first"]'), null, { timeout: 10000 });
    readyIn = Date.now() - t0;
  } catch { /* reported below */ }
  const seen = await page.evaluate(() => ({
    ready: document.documentElement.dataset.ready || null,
    route: document.documentElement.dataset.route || null,
    first: !!document.querySelector('#main [data-test="handover-first"]'),
    failed: !!document.querySelector('[data-test="load-failed"]'),
  }));
  return { readyIn, seen };
}

for (const [name, phone] of [['own set-up', ownPhone], ['example', examplePhone]]) {
  test(`#460 done_when (${name}) at 390 x 844: a reload on the Shift handover is ready within 10 s with the handover on screen`, { timeout: 120000 }, async () => {
    const { context, page, errors } = await phone();
    try {
      const { readyIn, seen } = await reloadOnHandover(page);
      assert.ok(readyIn !== null, `ready with the handover within 10 s of the reload; saw ${JSON.stringify(seen)}`);
      assert.equal(seen.route, '#/home/handover', 'the reload stays on the handover');
      assert.equal(seen.failed, false, 'no "Still loading" message');
      // Visible, not just present: the first part of the handover is on the first screen.
      const box = await page.locator('#main [data-test="handover-first"]').boundingBox();
      assert.ok(box && box.height > 0 && box.y < 844, `the handover's first part is on the screen (${JSON.stringify(box)})`);
      assert.deepEqual(errors, [], 'no page errors');
    } finally { await context.close(); }
  });
}
