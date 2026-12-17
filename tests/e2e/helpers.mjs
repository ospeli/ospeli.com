// Shared setup for end-to-end tests: a static server over web/ and a Chromium browser.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createServer } from '../../scripts/serve.mjs';
import { roleById } from '../../web/app/core/model.js';
import { moduleById } from '../../web/app/modules/registry.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

// Which example a fresh device loads (ospeli/ospeli#324). A new phone loads Example Polyclinic and
// opens on Clinics. The tests written for Example General Hospital choose it explicitly: every
// browser context made from env.browser seeds that choice before the app loads (a flag the app reads
// only on a local address, core/first-run.js), so those tests see exactly the hospital they were
// written for. A test about the new phone passes ospeliExample: null (the app's own choice) or
// 'polyclinic' in the context options, or example: null / 'polyclinic' to openPage.
export const TEST_EXAMPLE = 'hospital';
// A new phone reads Example Polyclinic pre-made, moved to this week (core/example-premade.js; pilot-1
// cold-start gate). The tests were written against the generator's example at the hour they run or
// at the clock they pin, so every context made here asks the app for the generator's (the flag
// window.__OSPELI_GENERATE__, read on a local address only). A test of the pre-made example passes
// ospeliGenerate: false in the context options, or generate: false to openPage.
function withExample(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async ({ ospeliExample = TEST_EXAMPLE, ospeliGenerate = true, ...options } = {}) => {
    const context = await newContext(options);
    if (ospeliExample) await context.addInitScript((x) => { window.__OSPELI_FIRST_EXAMPLE__ = x; }, ospeliExample);
    if (ospeliGenerate) await context.addInitScript(() => { window.__OSPELI_GENERATE__ = true; });
    return context;
  };
  return browser;
}

// root: the folder to serve (default web/). OSPELI_WEB_ROOT sets it for a whole run, so the suite
// can be run against the deploy copy (node scripts/build-dist.mjs dist; OSPELI_WEB_ROOT=dist).
export async function startApp({ root = process.env.OSPELI_WEB_ROOT || undefined } = {}) {
  const server = createServer(root);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = withExample(await chromium.launch());
  return {
    base,
    appUrl: `${base}/app/`,
    browser,
    async close() { await browser.close(); await new Promise((r) => server.close(r)); },
  };
}

// A fresh browser context per test (own IndexedDB and service worker), with error capture.
// testHook: expose window.ospeli.core for assertions (local only; issue #16). Pass false to see
// the app exactly as a browser agent on the live site does.
// clock: an ISO time to start the page's clock at (time then runs normally), so the synthetic
// hospital, which is generated from the current hour, is the same on every run.
// touch: a phone, so the test taps instead of clicking.
// locale: the device's language and region (for example 'en-GB'), for a test that checks a date's exact form.
// timezoneId: the device's time zone (for example 'UTC'), so a date checked from a pinned clock is the same on any machine (issue #95).
// department: navigation v2 asks where the person works on a first open. A test that is not about
// that picks "Wards" (the role then stays Ward nurse, as these tests were written). Pass null to
// see the first open exactly as a new person does, with the department sheet open.
// example: which example a fresh device loads ('hospital', the tests' own choice; 'polyclinic'; or
// null for the app's own first open, #324).
// generate: false reads Example Polyclinic pre-made, as a new phone does (see withExample above).
// ask: since #431 a new phone at Example Polyclinic is asked where it works too, over its clinic
// queue, once (the sheet's first-open form, #dept-sheet[data-asking="first"]). With department: null
// such a phone answers "Not now", as a person who keeps the department it was given does, and the
// test goes on from the clinic queue (pilot pack P1). Pass ask: true to leave that sheet open.
export async function openPage(env, { width = 1280, height = 860, path = '', testHook = true, clock, touch = false, locale, timezoneId, department = 'wards', example = TEST_EXAMPLE, ask = false, generate = true } = {}) {
  const context = await env.browser.newContext({ ospeliExample: example, ospeliGenerate: generate, viewport: { width, height }, acceptDownloads: true, ...(touch ? { hasTouch: true, isMobile: true } : {}), ...(locale ? { locale } : {}), ...(timezoneId ? { timezoneId } : {}) });
  if (testHook) await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  await throttleCpu(context, page);
  if (clock) await page.clock.install({ time: new Date(clock) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(env.appUrl + path);
  await page.waitForSelector('html[data-ready="true"]');
  if (department) await chooseDepartment(page, department);
  else if (!ask && await page.locator('#dept-sheet[open][data-asking="first"]').count()) {
    await page.locator('#dept-sheet [data-test="dept-close"]').press('Enter');
    await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]'));
  }
  return { context, page, errors };
}

// A slow phone on demand (ospeli/ospeli#492): with OSPELI_CPU_THROTTLE=6 every page made by openPage
// runs its scripts and layout 6 times slower (Chromium's own CPU throttling, as in DevTools), so a
// test that only passes on a fast machine shows it. Unset (the usual run), nothing changes.
export async function throttleCpu(context, page) {
  const rate = Number(process.env.OSPELI_CPU_THROTTLE || 0);
  if (!(rate > 1)) return;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
}

const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));

// Choose the department in the department sheet (opened from the chip when it is not open), with
// the keyboard: a key press has no spot on the screen, so the app's guard against a second tap
// falling through a closed dialog (issue #147) never holds back the test's next tap. Returns once
// the page has been drawn again for the new department. The same department again changes nothing.
export async function chooseDepartment(page, id) {
  const open = () => page.locator('#dept-sheet[open]').count();
  if ((await page.evaluate(() => document.documentElement.dataset.department)) === id) {
    if (await open()) await page.keyboard.press('Escape');
    return;
  }
  const n = await drawn(page);
  if (!(await open())) await page.locator('#dept-btn').press('Enter');
  await page.locator(`#dept-sheet [data-dept="${id}"]`).press('Enter');
  await page.waitForFunction(([d, was]) => document.documentElement.dataset.department === d && !document.querySelector('#dept-sheet[open]') && Number(document.documentElement.dataset.drawn || 0) > was, [id, n]);
}

// Change the role the way a person does in navigation v2: open Me, choose the role, go back to the
// page they were on (it is drawn again for the new role). Before navigation v2 the role list was in
// the top bar and a role whose whole job is on one page jumped there from the home page by itself;
// that jump is gone, so from the home page this opens the role's own page, as those tests expect.
// The same role chosen again changes nothing, as before.
export async function setRole(page, role) {
  const state = await page.evaluate(() => ({ hash: location.hash, role: document.documentElement.dataset.role }));
  if (state.role === role) return;
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForSelector('#main #role-select');
  await page.selectOption('#role-select', role);
  await page.waitForFunction((r) => document.documentElement.dataset.role === r, role);
  const onHome = /^(#\/?(home\/?)?)?$/.test(state.hash);
  const r = roleById(role);
  const to = !onHome ? state.hash : r.startsOnHome && moduleById(r.home)?.load ? `#/${r.home}` : '#/home';
  await page.evaluate((h) => { location.hash = h; }, to);
  const want = await page.evaluate(() => location.hash);
  await page.waitForFunction((h) => location.hash === h && (document.documentElement.dataset.route === h || document.documentElement.dataset.route === h.replace(/\/$/, '')), want);
}

// Wait until a check run in the page comes back true, and return its answer (issue #133).
// page.waitForFunction cannot do this for an async check: it takes the returned promise as "true" and
// goes on at once. This asks the page again every 50 ms until the answer is true or the time is up,
// and a page that is being drawn again between two asks is simply asked again.
export async function waitUntil(page, check, arg, { timeout = 15000, every = 50 } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { last = await page.evaluate(check, arg); } catch (e) {
      if (!/Execution context was destroyed|navigation/i.test(String(e))) throw e;
      last = undefined;
    }
    if (last) return last;
    if (Date.now() > end) throw new Error(`waitUntil: still not true after ${timeout} ms (last answer ${JSON.stringify(last)}): ${String(check).slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, every));
  }
}

// Walk mode's naming sheet (walk-first week, 23 Nov 2026): typing and the two tick boxes are behind
// "More options". Opens them the way a person does, when they are not open already.
export async function openMore(page) {
  if (await page.locator('[data-test="walk-more-box"]').count()) return;
  await page.locator('[data-test="walk-more"]').click();
  await page.waitForSelector('[data-test="walk-more-box"]');
}

// A proposal an agent queued before its command, or that step, became people only (the witness rule,
// ospeli/ospeli#227): an agent can no longer queue it, but one queued earlier still shows on its card
// until a person decides, and Accept then writes nothing (expired). Queued the way the command layer
// queued it: the ward it names and what the agent saw. who = { agent, role }.
export async function queueOld(page, name, input, who) {
  return page.evaluate(async ([n, inp, w]) => {
    const { commandByName } = await import('/app/core/commands.js');
    const core = window.ospeli.core;
    const cmd = commandByName(n);
    const claimed = cmd.wardOf ? await cmd.wardOf(core, inp) : null;
    let wardId = null;
    for (const id of (Array.isArray(claimed) ? claimed : [claimed]).filter((x) => typeof x === 'string')) {
      if ((await core.getEntity(id))?.type === 'ward') { wardId = id; break; }
    }
    const extra = cmd.snapshot ? await cmd.snapshot(core, inp) : {};
    return { status: 'proposed', proposal: await core.propose({ type: 'agent', ...w }, n, inp, { wardId, ...extra }) };
  }, [name, input, who]);
}

// Empty beds for a test of agent proposals (ospeli/ospeli#502): flagging an expected discharge is people
// only now, so those tests propose taking an empty bed out of service. A ward nurse empties and cleans
// n occupied beds of one ward first, as staff do. Answers the beds, now ready, as the board lists them.
export async function readyBeds(page, n, wardId) {
  return page.evaluate(async ([count, ward]) => {
    const { runCommand } = await import('./core/commands.js');
    const core = window.ospeli.core;
    const who = { type: 'human', role: 'ward-nurse' };
    const list = async () => (await runCommand(core, 'ospeli_beds_board', {}, who)).beds;
    const all = await list();
    const occupied = (w) => all.filter((b) => b.wardId === w && b.state === 'occupied');
    const w = ward || all.map((b) => b.wardId).find((id) => occupied(id).length >= count);
    const ids = occupied(w).slice(0, count).map((b) => b.id);
    if (ids.length < count) throw new Error(`only ${ids.length} of ${count} occupied beds`);
    for (const bedId of ids) for (const name of ['ospeli_beds_mark_vacated', 'ospeli_beds_start_clean', 'ospeli_beds_finish_clean']) await runCommand(core, name, { bedId }, who);
    const now = await list();
    return ids.map((id) => now.find((b) => b.id === id));
  }, [n, wardId ?? null]);
}

// The Result's step numbers are placed for their row's width, and placed again when it changes
// (#354: the CI runner once measured a row placed while still narrow, before it was placed again).
// Waits until every row of numbers was last placed at the width it has now, twice in a row; fails
// if that does not happen within the timeout, so a row that is never placed again is still caught.
export async function barsPlaced(page, { timeout = 3000 } = {}) {
  const ok = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('.result-bars .rnums')];
    return rows.length > 0 && rows.every((r) => r.dataset.placed === String(Math.round(r.getBoundingClientRect().width)));
  });
  const end = Date.now() + timeout;
  let streak = 0;
  while (Date.now() < end) {
    streak = (await ok()) ? streak + 1 : 0;
    if (streak >= 2) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`the Result's step numbers were not placed at their rows' widths within ${timeout} ms (#354)`);
}

// "Fits on the first screen" (ospeli/ospeli#231, item 4 of #155). Fonts and line breaks differ a
// little from machine to machine: run 111 put the nurse's first "Call in" 8 px below the first
// screen on the pipeline's fonts though it had 16 px to spare locally. So a first-screen check
// keeps at least 30 px to spare, through this one helper (tests/unit/first-screen-spare-231.test.mjs
// fails on a check made by hand).
// bottom: a number, a Playwright box ({ y, height }) or a rectangle ({ bottom }); null does not fit.
// screen: where the free screen ends: the viewport's height, or the top of the dock.
// A test may ask for more to spare, never less.
export const FIRST_SCREEN_SPARE = 30;
const bottomOf = (bottom) => (bottom == null ? null : typeof bottom === 'number' ? bottom : 'bottom' in bottom ? bottom.bottom : bottom.y + bottom.height);
const enough = (spare) => { if (!(spare >= FIRST_SCREEN_SPARE)) throw new Error(`first-screen check: keep at least ${FIRST_SCREEN_SPARE} px to spare (asked for ${spare})`); };
// How far the element's bottom ends above the screen's end (negative: below it); null when not found.
export function firstScreenRoom(bottom, screen) {
  const end = bottomOf(bottom);
  return end == null ? null : screen - end;
}
// true or false, for a check that is part of a larger one; prefer assertFitsFirstScreen, which says by how much.
export function fitsFirstScreen(bottom, screen, { spare = FIRST_SCREEN_SPARE } = {}) {
  enough(spare);
  const room = firstScreenRoom(bottom, screen);
  return room != null && room >= spare;
}
// The assertion: fails unless the bottom ends at least `spare` px (30 by default, never less) above the
// screen's end, and says by how much it missed. edge names that end in the message: 'the fold' by
// default, 'the dock' where the dock's top is the end.
export function assertFitsFirstScreen(bottom, screen, label = 'the element', { spare = FIRST_SCREEN_SPARE, edge = 'the fold' } = {}) {
  enough(spare);
  const room = firstScreenRoom(bottom, screen);
  if (room != null && room >= spare) return room;
  const r = (n) => Math.round(n * 10) / 10;
  const said = room == null ? 'not found'
    : `its bottom is at ${r(screen - room)} px, ${room >= 0 ? `${r(room)} px above` : `${r(-room)} px below`} ${edge} at ${r(screen)} px: ${r(spare - room)} px short of the ${spare} px to spare a first-screen check keeps (ospeli/ospeli#231)`;
  throw new assert.AssertionError({ message: `${label}: ${said}`, actual: room, expected: `at least ${spare} px to spare`, operator: 'assertFitsFirstScreen' });
}

// Where an element is, measured in the page: its rectangle, the screen, and whether it (or a box it
// sits in) is pinned with position fixed or sticky.
const where = (e) => {
  let pin = '';
  for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
    const p = getComputedStyle(n).position;
    if (p === 'fixed' || p === 'sticky') { pin = p; break; }
  }
  const r = e.getBoundingClientRect();
  return { pin, top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
};
const span = (l) => `${Math.round(l.top)} to ${Math.round(l.bottom)} of ${l.vh}, ${Math.round(l.left)} to ${Math.round(l.right)} of ${l.vw}`;
// Half a pixel is allowed for sub-pixel layout; end is where the free screen stops (the viewport's foot, or the dock's top).
const wholly = (l, end = l.vh) => l.width > 0 && l.height > 0 && l.top >= -0.5 && l.left >= -0.5 && l.bottom <= end + 0.5 && l.right <= l.vw + 0.5;

// A control pinned to the screen (the walk's main button and bar, the dock, the walk ribbon) is not a
// "fits on the first screen" case: its place does not move with the fonts, so it needs no 30 px to
// spare (lead's decision on #231, 3 Dec). It must be pinned, though: '' when the element, or a box
// it sits in, has position fixed or sticky and the element lies wholly inside the screen; otherwise
// why not. There is no general way out of the 30 px rule: an element that is not pinned fails here.
export function pinnedWhy(l) {
  if (!l) return 'not found';
  if (!l.pin) return 'not pinned: neither it nor a box it sits in has position fixed or sticky, so it must fit the first screen with 30 px to spare (fitsFirstScreen)';
  if (!wholly(l)) return `pinned (${l.pin}) but not wholly on the screen (${span(l)})`;
  return '';
}
// pinnedOnScreen gives the reason ('' when pinned and wholly on the screen); assertPinnedOnScreen fails with it.
export async function pinnedOnScreen(locator) {
  return pinnedWhy((await locator.count()) ? await locator.first().evaluate(where) : null);
}
export async function assertPinnedOnScreen(locator, label = 'the pinned control') {
  const l = (await locator.count()) ? await locator.first().evaluate(where) : null;
  const why = pinnedWhy(l);
  if (why) throw new assert.AssertionError({ message: `${label}: ${why}`, actual: l, expected: 'pinned and wholly on the screen', operator: 'assertPinnedOnScreen' });
}

// Something the app shows where the person is after a tap (an error under a field, a heading a link
// jumped to), wherever the page is scrolled. Not a first-screen case either: it must lie wholly in
// the screen as it is now. Use fitsFirstScreen for anything that must be there on opening the page.
export function inViewWhy(l, { end } = {}) {
  if (!l) return 'not found';
  if (!wholly(l, end ?? l.vh)) return `not wholly in view (${span(l)}${end != null ? `; the free screen ends at ${Math.round(end)}` : ''})`;
  return '';
}
// Where every match of a locator is (the same reading as above, for a list of chips or rows).
export async function placesOf(locator) {
  return locator.evaluateAll((els) => els.map((e) => {
    let pin = '';
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const p = getComputedStyle(n).position;
      if (p === 'fixed' || p === 'sticky') { pin = p; break; }
    }
    const r = e.getBoundingClientRect();
    return { what: e.dataset.test || e.id || e.textContent.trim(), pin, top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
  }));
}
export async function assertShownInView(locator, label = 'the element') {
  const l = (await locator.count()) ? await locator.first().evaluate(where) : null;
  const why = inViewWhy(l);
  if (why) throw new assert.AssertionError({ message: `${label}: ${why}`, actual: l, expected: 'wholly in view', operator: 'assertShownInView' });
}
