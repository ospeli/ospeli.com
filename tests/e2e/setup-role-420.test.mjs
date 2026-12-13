// ospeli/ospeli#420: a clinic's own setup kept the phone's role. A fresh phone used by the Clinic
// receptionist (or the Clinic nurse) goes Me > Set up your own clinic > defaults > Finish. Before,
// it landed on the clinic queue as the Outpatient manager, with no Call in, and nothing said so.
// done_when 1: after Finish the phone keeps the role it had before setup (a polyclinic role).
// done_when 2: the long-wait setting is still in the log as set by the Outpatient manager (#394); since
// #495 the setup.finished row is the phone's own role, with the manager's settings named in it.
// Synthetic data only: the default site names ("Main site", "Second site").
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, 14:00 on a phone set to UTC: inside 08:00-16:00
const newPhone = (width, height) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });

for (const [width, height, role, name] of [[390, 844, 'clinic-receptionist', 'Clinic receptionist'], [360, 640, 'clinic-nurse', 'Clinic nurse']]) {
  test(`done_when (#420) at ${width}x${height}: a ${name} phone finishes its own setup and is still the ${name}; the long-wait setting is the Outpatient manager's`, async () => {
    const { context, page, errors } = await newPhone(width, height);
    await page.waitForSelector('#main .cl[data-screen="queue"]');
    await setRole(page, role);
    const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
    await tap('#dock [data-dock="me"]');
    await page.waitForSelector('#main [data-test="me-own-setup"]');
    await tap('#main [data-test="me-own-setup"]');
    for (const s of ['sites', 'hours', 'clinics']) {
      await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`);
      await tap('#main [data-test="own-next"]');
    }
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await tap('#main [data-test="own-finish"]');
    await onQueue(page);

    // 1. The phone is still the role it was: not the Outpatient manager, and the screen says which.
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), role, `the ${name} phone keeps its role after Finish`);
    assert.equal(await page.evaluate(() => window.ospeli.core.getMeta('role', null)), role, 'kept on the phone, for the next open');
    // It holds through a reload.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), role, 'still the same role after a reload');

    // 2. The long-wait setting is in the log as the Outpatient manager's (#394); the setup row is the phone's (#495).
    const log = await page.evaluate(async () => {
      const c = window.ospeli.core;
      return { limit: (await c.events({ type: 'clinics.wait-limit-set' })).map((e) => [e.actorRole, e.data]),
        setup: (await c.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => [a.actorRole, a.detail?.settingsAs]) };
    });
    assert.deepEqual(log.limit, [['outpatient-manager', { off: true }]], 'the long-wait setting, set by the Outpatient manager');
    assert.deepEqual(log.setup, [[role, 'outpatient-manager']], 'the setup row is the phone\'s own role, done with the Outpatient manager\'s settings (#495)');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
