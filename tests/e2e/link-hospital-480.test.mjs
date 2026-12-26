// ospeli/ospeli#480: the public pages (overview, area pages, llms.txt) link straight to hospital
// pages of the app: app/#/beds, #/reporting, #/public-health and others. A new visit loads Example
// Polyclinic (#324), which has no wards or hospital measures, and on a first open by such a link the
// page was drawn before the example was marked: "No hospital is loaded on this device…" on the bed
// board and "Could not read the report. No site with that id. Sites here: site-central, …" on
// reporting. A first open by a link to a page the polyclinic does not use (registry.js
// NOT_AT_EXAMPLE) now loads Example General Hospital, so the page shows its own content.
// done_when (the issue's): a fresh profile at 390x844 opens app/#/beds and app/#/reporting and
// finds the page's own content on the first screen and no text matching "site-". Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const mainText = (page) => page.evaluate(() => document.querySelector('#main').innerText);
const settle = async (page, hash) => {
  await page.waitForFunction((x) => document.documentElement.dataset.route === x, hash);
  await page.waitForTimeout(500); // a page may read more after it is drawn
};

for (const [hash, own] of [
  ['#/beds', '#main [data-test="board-summary"], #main [data-test="ward-counts"], #main [data-test="bed-grid"]'],
  ['#/reporting', '#main [data-test="glance"], #main [data-test="flow-report"], #main [data-test="measure"]'],
]) {
  test(`390x844, fresh profile, first open by the public link app/${hash}: the page's own content, no "site-" id`, async () => {
    // example: null is the app's own choice, exactly as a visitor from the public pages gets it.
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: hash, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await settle(page, hash);
    const text = await mainText(page);
    assert.doesNotMatch(text, /No hospital is loaded/);
    assert.doesNotMatch(text, /Could not read|No site with that id|Something went wrong/);
    assert.doesNotMatch(text, /\bsite-[a-z]/, 'no internal site id on a page the public is sent to');
    assert.doesNotMatch(text, /does not use this page/, 'the page itself, not a dead end');
    assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital');
    // Something of the page's own is on the first screen.
    const first = await page.locator(own).first();
    assert.ok(await first.count(), `the page's own content (${own})`);
    const box = await first.boundingBox();
    assert.ok(box && box.y < 844, `on the first screen (top ${box?.y})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844, fresh profile, a plain first open still loads Example Polyclinic on the clinic queue (#324 unchanged)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
  assert.deepEqual(errors, []);
  await context.close();
});

// 25 Dec 2026, 30 reviews: a link that names a page opens that page, in an example with something on it and
// a role that can use it, and never under the "Where do you work?" sheet, now or on the next open.
const asked = (page) => page.locator('#dept-sheet[open]').count();
for (const [hash, name, role, own] of [
  ['#/engineering', 'Example General Hospital', 'estates-tech', 'Start job'],
  ['#/support', 'Example General Hospital', 'support-supervisor', 'Task board'],
  ['#/pharmacy', 'Example General Hospital', 'pharmacist', 'Dispensing queue'],
  ['#/process/map-002', 'Example Polyclinic', 'outpatient-manager', 'Clinic visit (Riverside)'],
]) {
  test(`390x844, fresh profile, app/${hash}: its page at ${name}, not asked where they work, not on a reload either`, async () => {
    const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: hash, example: null, department: null, ask: true, locale: 'en-GB', timezoneId: 'UTC' });
    await settle(page, hash);
    for (const when of ['first open', 'reload']) {
      assert.equal(await asked(page), 0, `${when}: no sheet`);
      assert.equal((await page.textContent('.hospital-name')).trim(), name, when);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.role), role, when);
      assert.ok((await mainText(page)).includes(own), `${when}: ${own}`);
      if (when === 'first open') { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); await settle(page, hash); }
    }
    await page.locator('#dept-btn').tap();
    await page.waitForSelector('#dept-sheet[open]');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: from a public page to the clinic map, then to the bed board, then to the map again: each opens on its own example', async () => {
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB', timezoneId: 'UTC' });
  const page = await context.newPage();
  const go = async (hash) => {
    await page.goto(new URL('../areas/', env.appUrl).href);
    await page.evaluate((x) => { const a = document.createElement('a'); a.href = `/app/${x}`; document.body.append(a); a.click(); }, hash);
    await page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
    await settle(page, hash);
  };
  await go('#/process/map-002');
  assert.match(await mainText(page), /Clinic visit \(Riverside\)/);
  await go('#/beds');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example General Hospital');
  assert.doesNotMatch(await mainText(page), /does not use this page/);
  assert.equal(await asked(page), 0);
  await go('#/process/map-002');
  assert.match(await mainText(page), /Clinic visit \(Riverside\)/);
  await context.close();
});

test('390x844: the link to the finished map on a phone that no longer has it: the maps page, with a way on, never an error', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: '#/process/map-002', example: 'hospital' });
  await page.waitForTimeout(500);
  const text = await mainText(page);
  assert.doesNotMatch(text, /Something went wrong/);
  assert.ok(await page.locator('#main a, #main button').count(), text);
  assert.deepEqual(errors, []);
  await context.close();
});

// The 12 fresh checkers of 25 Dec 2026: what a public link may and may not change on a phone.
const visit = async () => {
  const context = await env.browser.newContext({ ospeliExample: null, viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB', timezoneId: 'UTC' });
  const page = await context.newPage();
  const go = async (hash, ready = true) => {
    await page.goto(new URL('../areas/', env.appUrl).href);
    await page.evaluate((x) => { const a = document.createElement('a'); a.href = `/app/${x}`; document.body.append(a); a.click(); }, hash);
    if (!ready) return;
    await page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
    await settle(page, hash);
  };
  return { context, page, go, site: async () => (await page.textContent('.hospital-name')).trim(), role: () => page.evaluate(() => document.documentElement.dataset.role) };
};

test('a second module link opens for a job that uses that page, not the first link\'s job', async () => {
  const v = await visit();
  await v.go('#/facilities'); assert.equal(await v.role(), 'facilities-manager');
  await v.go('#/support'); assert.equal(await v.role(), 'support-supervisor'); assert.equal(await v.site(), 'Example General Hospital');
  await v.context.close();
});

test('a phone whose job was picked in the app keeps its site and its job when a public link is followed', async () => {
  const v = await visit();
  await v.go('#/beds');
  await v.page.evaluate(() => { location.hash = '#/me'; });
  await v.page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  const pick = v.page.locator('#main select').first();
  await pick.selectOption('pharmacist');
  await v.page.waitForFunction(() => document.documentElement.dataset.role === 'pharmacist');
  await v.go('#/process/walk');
  assert.equal(await v.site(), 'Example General Hospital', 'nothing is replaced');
  assert.equal(await v.role(), 'pharmacist');
  await v.context.close();
});

test('a first open left while it was still being set up: the next link opens on its own example', async () => {
  const v = await visit();
  await v.go('#/pharmacy', false);
  await v.page.waitForURL(/\/app\/#\/pharmacy/); await v.page.waitForTimeout(700);
  await v.go('#/clinics');
  assert.equal(await v.site(), 'Example Polyclinic'); assert.equal(await v.role(), 'clinic-receptionist');
  await v.go('#/facilities');
  assert.equal(await v.site(), 'Example General Hospital'); assert.equal(await v.role(), 'facilities-manager');
  await v.context.close();
});

test('a phone opened plainly, "Not now" on the department sheet, keeps its site when a public link is followed', async () => {
  const v = await visit();
  await v.page.goto(env.appUrl);
  await v.page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
  await v.page.getByRole('button', { name: 'Not now' }).tap();
  await v.go('#/process/walk');
  assert.equal(await v.site(), 'Example Polyclinic'); assert.equal(await v.role(), 'clinic-receptionist', 'the job it had');
  await v.context.close();
});

// 26 Dec 2026: found on the live site. A phone that already held a site got its list of maps from "See an example".
test('a phone with its own work: "See an example" shows the finished example beside it, and nothing of its own changes', async () => {
  const v = await visit();
  await v.page.goto(`${env.appUrl}#/beds`);
  await v.page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
  await v.page.evaluate(() => { location.hash = '#/me'; });
  await v.page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await v.page.locator('#main select').first().selectOption('pharmacist');
  await v.page.waitForFunction(() => document.documentElement.dataset.role === 'pharmacist');
  await v.go('#/process/map-002');
  assert.match(await mainText(v.page), /Clinic visit \(Riverside\)/, 'the finished example');
  assert.match(await v.page.textContent('[data-test="look-bar"]'), /An example\. Your own data is unchanged\./);
  assert.equal(await v.page.locator('dialog[open]').count(), 0, 'nothing asked first');
  // Still the example after a reload, and for the next public link.
  await v.page.reload(); await v.page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
  assert.match(await mainText(v.page), /Clinic visit \(Riverside\)/);
  // Timing a visit goes to the phone's own data, never the example's.
  await v.page.locator('#dock a[data-dock="walk"]').tap();
  await v.page.waitForFunction(() => !document.querySelector('[data-test="look-bar"]') && document.documentElement.dataset.ready === 'true' && document.documentElement.dataset.route === '#/process/walk', null, { timeout: 40000 });
  assert.equal(await v.site(), 'Example General Hospital'); assert.equal(await v.role(), 'pharmacist', 'the job picked before');
  await v.go('#/process/map-002');
  await v.page.locator('[data-test="look-leave"]').tap();
  await v.page.waitForFunction(() => !document.querySelector('[data-test="look-bar"]') && document.documentElement.dataset.ready === 'true', null, { timeout: 40000 });
  assert.equal(await v.site(), 'Example General Hospital'); assert.equal(await v.role(), 'pharmacist');
  // A page the phone's own site has opens there, not in the example.
  await v.go('#/pharmacy');
  assert.equal(await v.page.locator('[data-test="look-bar"]').count(), 0);
  await v.context.close();
});

test('the example kept apart: a new phone has none; timing, set-up and the data page always open the phone\'s own', async () => {
  // A phone with nothing on it: the example is its own first open, with no line about saved data.
  const n = await visit();
  await n.go('#/process/map-002');
  assert.equal(await n.page.locator('[data-test="look-bar"]').count(), 0);
  await n.context.close();
  const v = await visit();
  await v.page.goto(`${env.appUrl}#/beds`);
  await v.page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
  await v.page.evaluate(() => { location.hash = '#/me'; });
  await v.page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await v.page.locator('#main select').first().selectOption('pharmacist'); // in use now: a job is picked
  await v.page.waitForFunction(() => document.documentElement.dataset.role === 'pharmacist');
  // Its own map with the example's id is not the example.
  await v.page.evaluate(() => new Promise((done, fail) => {
    const r = indexedDB.open('ospeli');
    r.onerror = fail;
    r.onsuccess = () => { const tx = r.result.transaction('meta', 'readwrite'); tx.objectStore('meta').put({ id: 'process-maps', value: { maps: [{ id: 'map-002', title: 'My second map' }] } }); tx.oncomplete = () => { r.result.close(); done(); }; };
  }));
  for (const hash of ['#/process/walk', '#/data', '#/welcome']) {
    await v.go('#/process/map-002');
    assert.equal(await v.page.locator('[data-test="look-bar"]').count(), 1, 'the example, beside the phone\'s own');
    // Straight to the page by its address, as a bookmark is, not by a tap inside the app.
    await v.page.goto(`${env.base}/areas/`);
    await v.page.goto(`${env.appUrl}${hash}`);
    await v.page.waitForSelector('html[data-ready="true"]', { timeout: 40000 });
    assert.equal(await v.page.locator('[data-test="look-bar"]').count(), 0, hash);
    assert.equal(await v.site(), 'Example General Hospital', hash);
  }
  await v.context.close();
});
