// Shared setup for end-to-end tests: a static server over web/ and a Chromium browser.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createServer } from '../../scripts/serve.mjs';
import { roleById } from '../../web/app/core/model.js';
import { moduleById } from '../../web/app/modules/registry.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export async function startApp() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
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
export async function openPage(env, { width = 1280, height = 860, path = '', testHook = true, clock, touch = false, locale, timezoneId, department = 'wards' } = {}) {
  const context = await env.browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...(touch ? { hasTouch: true, isMobile: true } : {}), ...(locale ? { locale } : {}), ...(timezoneId ? { timezoneId } : {}) });
  if (testHook) await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  const page = await context.newPage();
  if (clock) await page.clock.install({ time: new Date(clock) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(env.appUrl + path);
  await page.waitForSelector('html[data-ready="true"]');
  if (department) await chooseDepartment(page, department);
  return { context, page, errors };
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

// "Fits on the first screen" (ospeli/ospeli#231, item 4 of #155). Fonts and line breaks differ a
// little from machine to machine: run 111 put the nurse's first "Call in" 8 px below the first
// screen on the pipeline's fonts though it had 16 px to spare locally. So a first-screen check
// keeps at least 30 px to spare, through this one helper (tests/unit/first-screen-spare-231.test.mjs
// fails on a check made by hand).
// bottom: a number, a Playwright box ({ y, height }) or a rectangle ({ bottom }); null does not fit.
// screen: where the free screen ends: the viewport's height, or the top of the dock.
// A test may ask for more to spare, never less.
export const FIRST_SCREEN_SPARE = 30;
export function fitsFirstScreen(bottom, screen, { spare = FIRST_SCREEN_SPARE } = {}) {
  if (!(spare >= FIRST_SCREEN_SPARE)) throw new Error(`fitsFirstScreen: keep at least ${FIRST_SCREEN_SPARE} px to spare (asked for ${spare})`);
  if (bottom == null) return false;
  const end = typeof bottom === 'number' ? bottom : 'bottom' in bottom ? bottom.bottom : bottom.y + bottom.height;
  return end <= screen - spare;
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
const wholly = (l) => l.width > 0 && l.height > 0 && l.top >= 0 && l.left >= 0 && l.bottom <= l.vh && l.right <= l.vw;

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
export function inViewWhy(l) {
  if (!l) return 'not found';
  if (!wholly(l)) return `not wholly in view (${span(l)})`;
  return '';
}
export async function assertShownInView(locator, label = 'the element') {
  const l = (await locator.count()) ? await locator.first().evaluate(where) : null;
  const why = inViewWhy(l);
  if (why) throw new assert.AssertionError({ message: `${label}: ${why}`, actual: l, expected: 'wholly in view', operator: 'assertShownInView' });
}
