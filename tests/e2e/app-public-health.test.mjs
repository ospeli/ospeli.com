// Public health operations in the app (module public-health, area E3): every role and screen with no
// sideways scroll and no console error at 360, 390 and 1280 px; the outreach worker's first five
// minutes on a 390 px touch phone (records a session held with vials and doses, a fast second tap
// writes once, Undo, records a session not held with a reason, records a cold box reading out of range
// and undoes it); the page opens offline and waits for a connection to a site server; the immunisation
// programme manager at 1280 px reads the three measures with definitions and switches the guide off
// and on; a role with no rights sees no action button. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site: a fixed session and an outreach session today
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/public-health/${screen}` : '#/public-health';
  await page.evaluate((target) => {
    const x = document.querySelector('.ph');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/public-health/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.ph');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ph button, .ph a, .ph summary, .ph input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.ph *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.tagName === 'INPUT';
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const events = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).filter((e) => e.type.startsWith('publichealth.')).map((e) => [e.type, e.actorRole]), subject);

const SCREENS = [['outreach-worker', 'today'], ['immunisation-manager', 'review'], ['immunisation-manager', 'today'], ['ops-manager', 'review']];
for (const width of [360, 390, 1280]) {
  test(`every role and screen renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/public-health' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      await page.waitForSelector(`.ph [data-test="${screen === 'today' ? 'day-line' : 'guide'}"]`);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the main persona's first five minutes, untrained, on a phone.
test('the outreach worker\'s first five minutes on a 390 px touch phone: records a session held, undoes it, records one not held, records a cold box reading and undoes a slip', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  assert.equal(await page.locator('.ph').getAttribute('data-screen'), 'today', 'the outreach worker opens on today');
  assert.equal(await page.locator('.ph-tabs').count(), 0, 'one screen');
  assert.deepEqual(await phoneProblems(page), [], 'today: phone rules');
  // The first session to record has one big button, on the first screen.
  const card = page.locator('[data-test="session"]:has([data-test="report-open"])').first();
  const id = await card.getAttribute('data-session');
  const open = card.locator('[data-test="report-open"]');
  const ob = await open.boundingBox();
  const dockTop = await page.evaluate(() => document.querySelector('.dock')?.getBoundingClientRect().top ?? innerHeight);
  assert.ok(ob.height >= 56, `one big button in view above the dock (${ob.height} px at ${ob.y}, dock at ${dockTop})`);
  assertFitsFirstScreen(ob, dockTop, `one big button in view above the dock (${ob.height} px at ${ob.y}, dock at ${dockTop})`, { edge: 'the dock' });
  await open.tap();
  const row = () => page.locator(`[data-session="${id}"]`);
  await row().locator('[data-test="report-form"]').waitFor();
  // Nothing is chosen in advance.
  assert.ok(await row().locator('[data-test="report-save"]').isDisabled());
  assert.equal(await row().locator('[data-test="report-save"]').textContent(), 'Pick held or not held first');
  await row().locator('[data-outcome="held"]').tap();
  assert.equal(await row().locator('[data-test="report-save"]').textContent(), 'Enter the vials opened first');
  assert.deepEqual(await phoneProblems(page), [], 'the form: phone rules');
  // A slip in the numbers is caught before saving.
  await row().locator('[data-item="vac-mr"][data-field="vials"]').fill('2');
  await row().locator('[data-item="vac-mr"][data-field="doses"]').fill('24');
  assert.match(await row().locator('[data-test="form-problem"]').textContent(), /more than the 20 in 2 vials/);
  assert.ok(await row().locator('[data-test="report-save"]').isDisabled());
  await row().locator('[data-item="vac-mr"][data-field="vials"]').fill('3');
  await row().locator('[data-item="vac-opv"][data-field="vials"]').fill('1');
  await row().locator('[data-item="vac-opv"][data-field="doses"]').fill('17');
  const save = row().locator('[data-test="report-save"]');
  assert.equal(await save.textContent(), 'Save: held, 41 doses given');
  const sb = await save.boundingBox();
  await save.tap();
  // A second tap where the button was, as a person checking it worked would: nothing more is written.
  await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.waitForFunction((s) => document.querySelector(`[data-session="${s}"] [data-test="report-status"]`)?.textContent.startsWith('Held: 41 doses given'), id);
  await page.waitForTimeout(400);
  assert.deepEqual(await events(page, id), [['publichealth.session-reported', 'outreach-worker']], 'one report written');
  // Undo puts it right; both stay in the log.
  await row().locator('[data-test="undo-report"]').tap();
  await page.waitForFunction((s) => document.querySelector(`[data-session="${s}"] [data-test="report-open"]`), id);
  assert.deepEqual((await events(page, id)).map((e) => e[0]), ['publichealth.session-reported', 'publichealth.report-undone']);
  // Not held, with a reason picked.
  await row().locator('[data-test="report-open"]').tap();
  await row().locator('[data-outcome="not-held"]').tap();
  assert.equal(await row().locator('[data-test="report-save"]').textContent(), 'Pick a reason first');
  await row().locator('[data-reason="Vehicle not available"]').tap();
  assert.equal(await row().locator('[data-test="report-save"]').textContent(), 'Save: not held (Vehicle not available)');
  await row().locator('[data-test="report-save"]').tap();
  await page.waitForFunction((s) => document.querySelector(`[data-session="${s}"] [data-test="report-status"]`)?.textContent.startsWith('Not held: Vehicle not available'), id);
  // A cold box reading out of range: said in words; a slip is undone.
  const box = page.locator('[data-device="coldbox-1"]');
  await box.locator('[data-test="temp-input"]').fill('9.4');
  assert.equal(await box.locator('[data-test="temp-save"]').textContent(), 'Save 9.4 °C');
  await box.locator('[data-test="temp-save"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-device="coldbox-1"] [data-test="last-reading"]')?.textContent.includes('9.4 °C'));
  assert.match(await box.locator('[data-test="last-reading"]').textContent(), /Out of range \(2 to 8 °C\)/);
  assert.match(await page.locator('[data-test="guide-today"]').textContent(), /Cold box 1 read 9.4 °C/);
  await box.locator('[data-test="undo-reading"]').tap();
  await page.waitForFunction(() => !document.querySelector('[data-device="coldbox-1"] [data-test="last-reading"]')?.textContent.includes('9.4 °C'));
  assert.deepEqual((await events(page, 'coldbox-1')).slice(-2).map((e) => e[0]), ['publichealth.temperature-recorded', 'publichealth.reading-undone']);
  assert.equal(await noSideways(page) <= 0, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the page opens offline; on a device with no connection to its site server the taps wait and the worker is told to use paper', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 20 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('.ph [data-test="day-line"]');
  assert.ok(await page.locator('[data-test="report-open"]').count() > 0, 'today opens with no network');
  // A reading saved with no network is there after another offline reload: everything is on the device.
  const box = page.locator('[data-device="fridge-1"]');
  await box.locator('[data-test="temp-input"]').fill('5.2');
  await box.locator('[data-test="temp-save"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-device="fridge-1"] [data-test="last-reading"]')?.textContent.startsWith('5.2 °C'));
  await page.reload();
  await page.waitForSelector('.ph [data-test="day-line"]');
  assert.match(await page.locator('[data-device="fridge-1"] [data-test="last-reading"]').textContent(), /^5.2 °C/);
  // A device connected to a site server that lost its connection: the shell marks the page offline.
  await page.evaluate(() => { document.documentElement.dataset.site = 'offline'; });
  await page.evaluate(() => { location.hash = '#/public-health/_'; location.hash = '#/public-health'; });
  await page.waitForSelector('[data-test="offline"]');
  assert.match(await page.locator('[data-test="offline"]').textContent(), /on paper/);
  assert.ok(await page.locator('[data-test="report-open"]').first().isDisabled(), 'taps wait for a connection');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});

test('the immunisation programme manager at 1280 px: the three measures with definitions and sources, excursions, vaccine stock, the guide off and on; no person anywhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'immunisation-manager');
  assert.equal(await page.locator('.ph').getAttribute('data-screen'), 'review');
  const kpis = await page.locator('[data-kpi]').evaluateAll((els) => els.map((e) => e.dataset.kpi));
  assert.deepEqual(kpis, ['sessions-held', 'open-vial-wastage', 'excursion-time']);
  for (const k of kpis) assert.notEqual(await page.locator(`[data-kpi="${k}"] .ph-kpi-value`).textContent(), 'None yet', `${k} has a value`);
  // The figure on screen is the one the command recomputes from the log.
  const r = await run(page, 'ospeli_publichealth_review', {}, 'immunisation-manager');
  const held = r.kpis.find((k) => k.id === 'sessions-held');
  assert.equal(await page.locator('[data-kpi="sessions-held"] .ph-kpi-value').textContent(), `${Math.round(held.value * 100)}%`);
  await page.locator('[data-test="def-excursion-time"] > summary').click();
  assert.match(await page.locator('[data-test="def-excursion-time"]').textContent(), /Source: local definition; the 2 to 8 °C range/);
  assert.ok(await page.locator('[data-test="excursions"] li').count() >= 2, 'excursions listed');
  assert.equal(await page.locator('[data-test="stock"] li').count(), 5, 'five vaccines');
  assert.ok(await page.locator('[data-test="sessions"] li').count() > 15, 'sessions of the period');
  assert.match(await page.locator('[data-test="page-coming-later"] summary').textContent(), /^Coming later \(\d\)$/);
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
  assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
  const text = await page.locator('.ph').textContent();
  assert.doesNotMatch(text, /\b(Dr|Mr|Mrs|Ms)\.? [A-Z]/, 'no person named');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights sees today and the review with no action button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'ops-manager', 'today');
  await page.waitForSelector('[data-test="read-only"]');
  assert.equal(await page.locator('.ph [data-cmd], .ph [data-test="report-open"], .ph [data-test="temp-input"]').count(), 0);
  await asRole(page, 'ops-manager', 'review');
  assert.equal(await page.locator('.ph [data-cmd]').count(), 0);
  await asRole(page, 'outreach-worker');
  assert.equal(await page.locator('.ph [data-cmd="ospeli_publichealth_guide_set"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic point 2 on ospeli/ospeli#270: a freezing cold box must be typable on a keypad with no minus
// key. The reading is entered by taps only: the "Below zero" switch, then the digits.
test('at 390 px a below-zero cold box reading is entered by taps only, with no minus key, and opens an excursion', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  const box = page.locator('[data-device="coldbox-2"]');
  const below = box.locator('[data-test="temp-below"]');
  assert.equal(await below.getAttribute('aria-pressed'), 'false');
  await below.tap();
  await page.waitForFunction(() => document.querySelector('[data-device="coldbox-2"] [data-test="temp-below"]')?.getAttribute('aria-pressed') === 'true');
  await box.locator('[data-test="temp-input"]').tap();
  await page.keyboard.type('0.5'); // the keys of a decimal keypad: digits and a point, no minus
  assert.equal(await box.locator('[data-test="temp-save"]').textContent(), 'Save -0.5 °C');
  assert.deepEqual(await phoneProblems(page), [], 'the switch and the field keep the phone rules');
  await box.locator('[data-test="temp-save"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-device="coldbox-2"] [data-test="last-reading"]')?.textContent.startsWith('-0.5 °C'));
  assert.match(await box.locator('[data-test="last-reading"]').textContent(), /Out of range \(2 to 8 °C\)/);
  assert.equal(await box.locator('.ph-excursion').count(), 1, 'an excursion is open');
  const saved = await page.evaluate(async () => (await window.ospeli.core.events({ subject: 'coldbox-2' })).filter((e) => e.type === 'publichealth.temperature-recorded').at(-1).data.celsius);
  assert.equal(saved, -0.5);
  assert.equal(await box.locator('[data-test="temp-below"]').getAttribute('aria-pressed'), 'false', 'the switch is off again for the next reading');
  // The save button that cannot be used yet does not look like one that can (Critic point 5).
  const look = await box.locator('[data-test="temp-save"]').evaluate((b) => [b.disabled, b.textContent, getComputedStyle(b).backgroundColor]);
  assert.deepEqual(look.slice(0, 2), [true, 'Type the reading first']);
  assert.notEqual(look[2], 'rgb(11, 47, 78)', 'not drawn as a filled navy button');
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic point 1 on ospeli/ospeli#270: a report this phone did not just save (an older one still in its
// undo window) is never undone by one tap. Undo asks first, naming the session and when it was recorded.
test('at 390 px an Undo for a report not just saved on this phone asks first and names the session; "Keep it" writes nothing', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  const undo = page.locator('[data-test="undo-report"]').first();
  assert.equal(await undo.count(), 1, 'the example history has a report still in its undo window');
  const id = await undo.evaluate((b) => b.closest('[data-session]').dataset.session);
  const place = await page.locator(`[data-session="${id}"] h2`).evaluate((h) => h.firstChild.textContent);
  assert.match(await undo.getAttribute('aria-label'), new RegExp(`^Undo this report for ${place}, recorded at \\d\\d:\\d\\d$`));
  assert.match(await page.locator(`[data-session="${id}"] .meta`).first().textContent(), /· Recorded as (held|not held)$/, 'the card says what was recorded, not "Planned"');
  const n = (await events(page, id)).length;
  await undo.tap();
  const ask = page.locator(`[data-session="${id}"] [data-test="undo-confirm"]`);
  await ask.waitFor();
  assert.match(await ask.textContent(), new RegExp(`This report for ${place} was recorded at \\d\\d:\\d\\d, not just now on this phone\\. Undo it\\?`));
  assert.deepEqual(await phoneProblems(page), [], 'the question keeps the phone rules');
  await ask.locator('[data-test="undo-report-keep"]').tap();
  await page.waitForSelector(`[data-session="${id}"] [data-test="undo-report"]`);
  assert.equal((await events(page, id)).length, n, '"Keep it" writes nothing');
  await page.locator(`[data-session="${id}"] [data-test="undo-report"]`).tap();
  await page.locator(`[data-session="${id}"] [data-test="undo-report-yes"]`).tap();
  await page.waitForFunction((s) => document.querySelector(`[data-session="${s}"] [data-test="report-open"]`), id);
  assert.deepEqual((await events(page, id)).slice(-1), [['publichealth.report-undone', 'outreach-worker']]);
  assert.deepEqual(errors, []);
  await context.close();
});
