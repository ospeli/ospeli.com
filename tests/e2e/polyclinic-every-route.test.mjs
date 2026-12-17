// Pilot pack (ospeli/ospeli#271, swarm 4 Dec): with Example Polyclinic loaded, no page may break.
// The polyclinic seeds only what an outpatient site has (no wards, beds, vehicles, laboratory or
// maternity unit), so every page of every module, the new ones on main included, is opened with it
// loaded, as each module's own role, and each page's own links one level down. None may show
// "Something went wrong" or log an error. Also: Example Polyclinic is picked on Data and audit with
// no connection, from a button at least 44 px tall. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { MODULES, ROLE_MODULES } from '../../web/app/modules/registry.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running

async function loadPolyclinic(page) {
  await page.evaluate(() => { location.hash = '#/data'; });
  await page.waitForSelector('[data-test="load-polyclinic"]');
  page.once('dialog', (d) => d.accept());
  await Promise.all([page.waitForEvent('load'), page.tap('[data-test="load-polyclinic"]')]);
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal((await page.textContent('.hospital-name')).trim(), 'Example Polyclinic');
}

// Open a route and wait until the app has drawn it.
async function open(page, hash) {
  if (await page.evaluate((x) => location.hash === x && document.documentElement.dataset.route === x.replace(/\/$/, ''), hash)) return; // already drawn here
  const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([want, was]) => Number(document.documentElement.dataset.drawn || 0) > was
    && document.documentElement.dataset.route === want.replace(/\/$/, ''), [hash, n]);
  await page.waitForTimeout(150); // a page may fetch more after it is drawn
}

test('390 px, no connection: Example Polyclinic is picked on Data and audit; both example buttons are at least 44 px tall', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/data', locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  for (const sel of ['[data-test="load-hospital"]', '[data-test="load-polyclinic"]']) {
    const box = await page.locator(sel).boundingBox();
    assert.ok(box && box.height >= 44, `${sel} is ${box?.height} px tall`);
  }
  assert.equal((await page.textContent('[data-test="load-polyclinic"]')).trim(), 'Load Example Polyclinic');
  await loadPolyclinic(page);
  assert.equal(await page.evaluate(async () => (await window.ospeli.core.listEntities('site')).length), 2);
  assert.deepEqual(errors.filter((e) => !/net::ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e)), []);
  await context.close();
});

test('Example Polyclinic loaded: every module page, as its own role, and its links one level down, opens with no error', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/data', locale: 'en-GB', timezoneId: 'UTC' });
  await loadPolyclinic(page);
  // #375: the polyclinic stores only its own roles and its pharmacy's, so a page is opened as each of
  // its roles the polyclinic has, or as the Operations manager when it has none of them.
  const stored = await page.evaluate(async () => (await window.ospeli.core.listEntities('role')).map((e) => e.roleId));
  const rolesFor = (id) => { const rs = Object.keys(ROLE_MODULES).filter((r) => ROLE_MODULES[r].includes(id) && stored.includes(r)); return rs.length ? rs : ['ops-manager']; };
  const broken = [];
  const seen = new Set();
  const check = async (hash, role) => {
    const before = errors.length;
    await open(page, hash);
    const wrong = await page.locator('main h2:text-is("Something went wrong")').count();
    if (wrong || errors.length > before) broken.push(`${hash} as ${role}: ${wrong ? 'Something went wrong' : ''} ${errors.slice(before).join(' | ')}`);
  };
  for (const m of MODULES) {
    if (m.id === 'data') continue; // opened above, and its own buttons replace the data
    for (const role of rolesFor(m.id)) {
      await open(page, '#/home');
      await setRole(page, role);
      await check(`#/${m.id}`, role);
      seen.add(`#/${m.id}`);
      const links = await page.$$eval(`main a[href^="#/${m.id}/"]`, (as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
      for (const href of links.slice(0, 12)) {
        if (seen.has(`${role} ${href}`)) continue;
        seen.add(`${role} ${href}`);
        await check(href, role);
      }
    }
  }
  // A page of a kind of unit the polyclinic does not have says so in plain words (registry.js NOT_AT_EXAMPLE).
  for (const [hash, why] of [['#/maternity', /It has no maternity unit/], ['#/critical-care', /It has no critical care unit/]]) {
    await open(page, hash);
    const text = await page.innerText('main');
    assert.match(text, /Example Polyclinic does not use this page\./, hash);
    assert.match(text, why, hash);
  }
  assert.ok(seen.size >= MODULES.length, `opened ${seen.size} pages`);
  assert.deepEqual(broken, [], 'pages that broke with Example Polyclinic loaded');
  await context.close();
});
