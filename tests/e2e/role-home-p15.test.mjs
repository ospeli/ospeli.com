// Pilot pack P15: role-based home. At Example Polyclinic the front desk, the clinic nurse and the
// manager each see their own first screen and a short menu; everything else is one row further,
// under "All pages", and Search still finds every page. "Show all pages" under Me puts the full
// Journey back on this phone. Persona: a first-time clinic receptionist, phone in one hand, 390 px
// (and 360 px). done_when: the receptionist's menu has 4 items or fewer. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { JOURNEY, KEEPS_RUNNING, SEE_AND_IMPROVE } from '../../web/app/modules/departments.js';
import { moduleById, NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const FULL = [...new Set([...JOURNEY.flatMap((s) => s.modules), ...KEEPS_RUNNING, ...SEE_AND_IMPROVE])].filter((id) => moduleById(id)?.load);
// #431: pages Example Polyclinic does not use are in one closed group, "Not used at Example Polyclinic (n)",
// not ordinary chips. Every page is still on the Journey page: USED as chips, AWAY in that group.
const AWAY = FULL.filter((id) => NOT_AT_EXAMPLE.polyclinic[id]);
const USED = FULL.filter((id) => !NOT_AT_EXAMPLE.polyclinic[id]);
const awayChips = (page) => page.locator('#main [data-test="not-used"] .j-chip').evaluateAll((as) => as.map((a) => a.dataset.module));
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
// A cold open: the app opened again from the home screen icon, with no page in the address.
async function coldOpen(page, env) {
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]');
}
// The role chosen the way a person does: under Me.
async function chooseRole(page, role) {
  await go(page, '#/me');
  if ((await page.evaluate(() => document.documentElement.dataset.role)) === role) return; // the same role again changes nothing
  const n = await drawn(page);
  await page.selectOption('#role-select', role);
  // Me is drawn again for the new role.
  await page.waitForFunction(([r, was]) => document.documentElement.dataset.role === r && Number(document.documentElement.dataset.drawn || 0) > was && document.querySelector('#main [data-test="me-role"]'), [role, n]);
}
// A new phone: the app's own first open, Example Polyclinic, the clinic receptionist.
const newPhone = (width = 390, height = 844) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const mineChips = (page) => page.locator('#main [data-test="journey-mine"] .j-chip:visible');
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [width, height] of [[390, 844], [360, 800]]) {
  test(`${width}x${height}: the receptionist's cold open lands on the clinic queue; Journey offers 4 pages or fewer, then "All pages"`, async () => {
    const { context, page, errors } = await newPhone(width, height);
    await route(page, '#/clinics');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
    // Opened again later from the icon: the clinic queue again, not Now.
    await coldOpen(page, env);
    await route(page, '#/clinics');
    await page.waitForSelector('.cl[data-screen="queue"][data-role="clinic-receptionist"]');
    // Journey: the short menu first.
    await go(page, '#/journey');
    const n = await mineChips(page).count();
    assert.ok(n >= 1 && n <= 4, `the receptionist's menu has ${n} pages`);
    assert.equal(await page.textContent('#main [data-test="journey-mine"] h2'), 'Your pages');
    const mine = await mineChips(page).evaluateAll((as) => as.map((a) => a.dataset.module));
    assert.equal(mine[0], 'clinics', `clinics first: ${mine}`);
    // Nothing above "All pages" but the short menu: no other page chip shows before it is opened.
    const all = page.locator('#main [data-test="all-pages"]');
    assert.equal(await all.evaluate((d) => d.open), false, 'All pages starts closed');
    assert.equal(await page.textContent('#main [data-test="all-pages"] > summary'), `All pages (${FULL.length})`);
    assert.equal(await page.locator('#main .journey .j-chip:visible').count(), n, 'only the short menu shows');
    const sum = await page.locator('#main [data-test="all-pages"] > summary').boundingBox();
    assert.ok(sum.height >= 44, `All pages is a 44 px target (${sum.height})`);
    for (const box of await mineChips(page).evaluateAll((as) => as.map((a) => a.getBoundingClientRect().height))) assert.ok(box >= 44);
    // Opening it shows the full list, as the Journey page is today.
    await page.locator('#main [data-test="all-pages"] > summary').tap();
    assert.equal(await all.evaluate((d) => d.open), true);
    assert.deepEqual(new Set(await page.locator('#main [data-test="all-pages"] .j-chip:not([data-planned]):visible').evaluateAll((as) => as.map((a) => a.dataset.module))), new Set(USED));
    assert.deepEqual(new Set(await page.locator('#main [data-test="all-pages"] [data-test="not-used"] .j-chip').evaluateAll((as) => as.map((a) => a.dataset.module))), new Set(AWAY));
    // Closed again; Search still finds every page, the ones under All pages too.
    await page.locator('#main [data-test="all-pages"] > summary').tap();
    await page.fill('#journey-search', 'reporting');
    await page.waitForSelector('#main [data-test="all-pages"] a[data-module="reporting"]:visible');
    await page.fill('#journey-search', '');
    assert.equal(await all.evaluate((d) => d.open), false, 'clearing the search closes All pages again');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // Now's pages are the same short menu.
    await go(page, '#/home');
    await page.waitForSelector('[data-test="role-shortcuts"]');
    const now = await page.locator('[data-test="role-shortcuts"] a').count();
    assert.ok(now >= 1 && now <= 4, `Now offers ${now} pages`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390x844: the clinic nurse lands on the nurse\'s queue; the manager lands on Now with the flow strip and what needs you', async () => {
  const { context, page, errors } = await newPhone();
  await route(page, '#/clinics');
  await chooseRole(page, 'clinic-nurse');
  // Me says in words what this role's first screen and pages are.
  const words = await page.textContent('#main [data-test="me-role-home-words"]');
  assert.match(words, /First screen: Clinic queue/);
  assert.match(words, /Your pages: /);
  await coldOpen(page, env);
  await route(page, '#/clinics');
  await page.waitForSelector('.cl[data-screen="queue"][data-role="clinic-nurse"]');
  await go(page, '#/journey');
  const n = await mineChips(page).count();
  assert.ok(n >= 1 && n <= 4, `the nurse's menu has ${n} pages`);

  await chooseRole(page, 'outpatient-manager');
  assert.match(await page.textContent('#main [data-test="me-role-home-words"]'), /First screen: Now/);
  await coldOpen(page, env);
  await route(page, '#/home');
  await page.waitForSelector('#main [data-test="now-flow"]');
  await page.waitForSelector('#main [data-test="needs-list"], #main [data-test="needs-none"]');
  // The manager's Journey: the short list first, and every page at most 2 taps away (All pages starts open).
  await go(page, '#/journey');
  assert.ok(await mineChips(page).count() >= 1);
  assert.equal(await page.locator('#main [data-test="all-pages"]').evaluate((d) => d.open), true, 'open for the manager');
  for (const id of USED) assert.ok(await page.locator(`#main .journey a[data-module="${id}"]:visible`).count() >= 1, `${id} one tap from Journey`);
  assert.deepEqual(new Set(await awayChips(page)), new Set(AWAY));
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: "Show all pages" under Me restores the full Journey on this phone, and turns off again', async () => {
  const { context, page, errors } = await newPhone();
  await route(page, '#/clinics');
  await go(page, '#/me');
  const sw = page.locator('#main [data-test="me-show-all"]');
  assert.equal(await sw.getAttribute('aria-pressed'), 'false');
  assert.match(await sw.textContent(), /Show all pages/);
  assert.ok((await sw.boundingBox()).height >= 44);
  await sw.tap();
  await page.waitForFunction(() => document.querySelector('#main [data-test="me-show-all"]')?.getAttribute('aria-pressed') === 'true');
  // Kept on this phone: a cold open still shows them all.
  await coldOpen(page, env);
  await go(page, '#/journey');
  assert.equal(await page.locator('#main [data-test="journey-mine"]').count(), 0, 'no short menu');
  assert.equal(await page.locator('#main [data-test="all-pages"]').count(), 0, 'no All pages row');
  assert.deepEqual(new Set(await page.locator('#main .journey .j-chip:not([data-planned]):visible').evaluateAll((as) => as.map((a) => a.dataset.module))), new Set(USED));
  assert.deepEqual(new Set(await awayChips(page)), new Set(AWAY));
  // And back.
  await go(page, '#/me');
  await page.locator('#main [data-test="me-show-all"]').tap();
  await page.waitForFunction(() => document.querySelector('#main [data-test="me-show-all"]')?.getAttribute('aria-pressed') === 'false');
  await go(page, '#/journey');
  assert.ok(await mineChips(page).count() <= 4);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Example General Hospital is as before: no short menu, no All pages row, no Show all pages switch', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'outpatients' });
  await chooseRole(page, 'clinic-receptionist');
  assert.equal(await page.locator('#main [data-test="me-show-all"]').count(), 0);
  await go(page, '#/journey');
  assert.equal(await page.locator('#main [data-test="journey-mine"]').count(), 0);
  assert.equal(await page.locator('#main [data-test="all-pages"]').count(), 0);
  await coldOpen(page, env);
  await route(page, '#/home');
  assert.deepEqual(errors, []);
  await context.close();
});
