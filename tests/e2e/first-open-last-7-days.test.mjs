// Pilot pack P22 (ospeli/ospeli#359): the last 7 days first, on a new phone (first open as defined in
// tests/e2e/first-open-5s.test.mjs, with the 84-day history). The clinic queue is drawn from the whole
// example log, held in memory, and takes a tap at once; the example days are stored after the first
// screen, the newest 7 days first, then the older days, under the tap, without holding it back. Nothing is lost:
// once all is stored the log is every example event, once, in order, then the tap; and a page
// reloaded while the older days are still being stored finishes the setup and keeps the tap.
// Synthetic data only; a local static server; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../../scripts/first-open.mjs';
import { chromium, newPhone, marks, BIG_DAYS, CPU } from './first-open-phone.mjs';

// Tap the first patient row's own button on the queue; answer once the row shows the change.
async function tapQueue(page) {
  const row = page.locator('.cl [data-test="queue"] li:has([data-test="main-action"]), .cl [data-test="here-now"] li:has([data-test="main-action"])').first();
  const id = await row.getAttribute('data-appointment');
  const was = await row.getAttribute('data-state');
  await row.locator('[data-test="main-action"]').tap();
  await page.waitForFunction(([a, s]) => { const r = document.querySelector(`.cl li[data-appointment="${a}"]`); return r && r.dataset.state !== s; }, [id, was], { timeout: 60000 });
  return { id, state: await page.locator(`.cl li[data-appointment="${id}"]`).first().getAttribute('data-state') };
}

// What the storage holds now, read straight from it (not through the list the screens read).
const stored = (page) => page.evaluate(async () => {
  const core = window.ospeli.core;
  const ready = document.documentElement.dataset.ready === 'true';
  const n = await core.db.count('events');
  return { ready, n, setup: await core.getMeta('setup'), total: await core.eventCount() };
});

// Every example event, once and in order, then the tap: checked against the generator run again.
const wholeLog = (page) => page.evaluate(async (days) => {
  const core = window.ospeli.core;
  const { generateHospital } = await import('./core/generator.js');
  const meta = await core.getMeta('generator');
  const made = generateHospital({ end: meta.end, days, example: 'polyclinic' }).events;
  const log = await core.db.getAll('events');
  const key = (e) => [e.type, e.subject, e.actorRole, e.at, JSON.stringify(e.data)].join('|');
  return {
    made: made.length, stored: log.length, count: await core.eventCount(),
    inOrder: log.every((e, i) => e.seq === i + 1),
    sameAsMade: made.every((e, i) => key(e) === key(log[i])),
    after: log.slice(made.length).map((e) => [e.type, e.subject, e.actorRole]),
    setup: await core.getMeta('setup'), note: await core.getMeta('setup-fill', null),
    trail: (await core.auditLog()).map((a) => a.action),
  };
}, BIG_DAYS);

test('older history arrives after the first screen, a tap on the queue is not held back by it, and nothing is lost', { timeout: 10 * 60e3 }, async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  const { context, page, errors, cdp } = await newPhone(browser, { days: BIG_DAYS, cpu: CPU });
  try {
    await page.goto(srv.appUrl);
    await page.waitForSelector('html[data-usable="true"]', { timeout: 180000 });
    // A much slower phone from here (the timing is first-open-5s's job), so the checks below surely
    // run while the older days are still being stored, on any test machine.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 40 });
    const atUsable = await stored(page);
    assert.equal(atUsable.ready, false, 'the queue takes taps before every example event is stored');
    assert.ok(atUsable.n < atUsable.total, `part of the log is stored (${atUsable.n} of ${atUsable.total})`);
    const { id, state } = await tapQueue(page);
    const atTap = await stored(page);
    assert.equal(atTap.ready, false, 'the tap was written while the older days were still being stored');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.waitForSelector('html[data-ready="true"]', { timeout: 300000 });
    const m = await marks(page);
    assert.ok(m['test:queue-visible'] < m['ospeli:site-stored'], 'the queue was drawn before the older days were stored');
    assert.ok(m['ospeli:usable'] < m['ospeli:recent-stored'] && m['ospeli:recent-stored'] < m['ospeli:site-stored'], `taps first, then the newest 7 days stored, then the older days (${JSON.stringify(m)})`);
    const w = await wholeLog(page);
    assert.equal(w.inOrder, true, 'every number once, none missing');
    assert.equal(w.sameAsMade, true, 'every example event, as made');
    assert.equal(w.stored, w.made + 1);
    assert.equal(w.count, w.stored);
    assert.equal(w.after.length, 1);
    assert.equal(w.after[0][1], id, 'the tap is in the log, after the example');
    assert.equal(w.after[0][2], 'clinic-receptionist');
    assert.equal(w.setup, 'done');
    assert.equal(w.note, null);
    assert.equal(w.trail.filter((a) => a === 'events.loaded').length, 1);
    // The tap is still shown when the page is drawn again from the stored log.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    assert.equal(await page.locator(`.cl li[data-appointment="${id}"]`).first().getAttribute('data-state'), state, 'the queue shows the tap after a reload');
    assert.equal((await wholeLog(page)).stored, w.stored, 'opened again: nothing set up again');
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); await srv.close(); }
});

test('a page reloaded while the older days are still being stored finishes the setup and keeps the tap', { timeout: 10 * 60e3 }, async () => {
  const srv = await startServer();
  const browser = await chromium.launch();
  const { context, page, errors, cdp } = await newPhone(browser, { days: BIG_DAYS, cpu: CPU });
  try {
    await page.goto(srv.appUrl);
    await page.waitForSelector('html[data-usable="true"]', { timeout: 180000 });
    // A much slower phone from here, so the page is surely reloaded before the older days are all stored.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 40 });
    const { id, state } = await tapQueue(page);
    const before = await stored(page);
    assert.equal(before.setup, 'started', 'the setup is still under way when the page is reloaded');
    assert.ok(before.n < before.total, `part of the log is stored (${before.n} of ${before.total})`);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 180000 });
    const w = await wholeLog(page);
    assert.equal(w.inOrder, true, 'every number once, none missing');
    assert.equal(w.sameAsMade, true, 'every example event, as made, once');
    assert.equal(w.stored, w.made + 1);
    assert.equal(w.after[0][1], id, 'the tap made before the reload is kept');
    assert.equal(w.setup, 'done');
    assert.equal(w.note, null);
    assert.ok(w.trail.includes('setup.restarted'), 'the trail says the setup was finished on this open');
    await page.waitForSelector(`.cl li[data-appointment="${id}"]`);
    assert.equal(await page.locator(`.cl li[data-appointment="${id}"]`).first().getAttribute('data-state'), state, 'the queue shows the tap after the reload');
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); await srv.close(); }
});
