// Crew night 7, shell (ospeli/ospeli docs/briefs/2026-11-28-crew-night-7.md, "crew/shell-n7"):
// Now tells an emergency department the truth, and a page that cannot load says so. Persona: a
// first-time emergency department receptionist, 360 px, one hand. Synthetic example hospital;
// made-up walk steps and proposals at a fictional site.
//   1. Now for the emergency department (#200 item 4; since #266 the department has its own board):
//      the four tiles from its board first, the board one tap away on the first screen, nothing
//      "planned, not built", and the ward numbers under "Whole hospital", not as the department's own.
//   2. No "AT ASKED" on "Needs you" (#198 point 6).
//   3. A page whose code cannot be fetched says so, with "Try again" (audit 28 Nov, offline).
//   4. Large text (1.3x): Stores does not scroll sideways at 360 px (audit 28 Nov).
//   5. Live walk → module: nothing in the shell holds the dock back once the walk is hidden (#201 item 3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-17T09:00:00Z';
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await route(page, h); };
// The top of each part of Now, in the order on screen.
const order = (page) => page.evaluate(() => [['walks', '[data-test="now-walks"]'], ['strip', '[data-test="now-flow"]'], ['needs', '[data-test="now-needs"]'], ['pages', '[data-test="role-shortcuts"]'], ['keys', '#kpi-h']]
  .map(([k, s]) => [k, document.querySelector(s)]).filter(([, e]) => e).sort((a, b) => a[1].getBoundingClientRect().top - b[1].getBoundingClientRect().top).map(([k]) => k));
const ED_STEPS = [{ wait: 30, work: 60, name: 'Arrived', role: 'Patient' }, { wait: 240, work: 120, name: 'Booked in', role: 'Reception' }, { wait: 600, work: 300, name: 'Triage', role: 'Nurse' }, { wait: 60, work: 30, name: 'Left', role: 'Patient' }];

// ---------------------------------------------------------------- 1. Now for the emergency department
for (const [width, height] of [[360, 740], [390, 844], [1280, 860]]) {
  test(`${width}x${height}: Emergency: its own four tiles first, the board one tap away on the first screen, nothing planned, and ward numbers under "Whole hospital"`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch: width < 900, department: 'emergency', clock: CLOCK });
    await page.waitForSelector('[data-test="now-flow"]');
    await page.waitForSelector('#kpi-h');
    const o = await order(page);
    assert.equal(o[0], 'strip', `the department's own strip comes first: ${o}`);
    assert.equal(o.at(-1), 'keys', `the numbers that are not the department's own come last: ${o}`);
    assert.ok(!o.includes('walks'), 'no walk yet: "From your walks" is not shown, as for every department with its own module');
    assert.deepEqual(await page.locator('.flow-tile .flow-name').allTextContents(), ['Waiting for triage', 'Triaged, not seen yet', 'Seen, no decision yet', 'Waiting for a ward bed']);
    // The board is one tap away, on the first screen (Critic on #266: it was below the fold).
    const board = page.locator('#main a.flow-tile[href="#/ed"]').first();
    const box = await board.boundingBox();
    assert.ok(box && box.y + box.height <= height, `a link to the board on the first screen (bottom at ${box && box.y + box.height})`);
    assert.ok(box.height >= 44, 'a 44 px target');
    assert.doesNotMatch(await page.textContent('#main'), /planned, not built/i);
    // The ward numbers say whose they are, and the words "Key numbers" are not used for them.
    assert.equal(await page.textContent('#kpi-h'), 'Whole hospital');
    assert.match(await page.textContent('[data-test="kpi-whose"]'), /not the emergency department's own/);
    assert.doesNotMatch(await page.textContent('#main'), /Key numbers/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    if (width < 900) { await board.tap(); await page.waitForFunction(() => document.documentElement.dataset.route?.startsWith('#/ed') && document.querySelector('main .ed')); }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('360x740: Emergency after one walk: the walk line is shown after the department\'s own strip (#266), with See map, and no "Walk a visit now"', async () => {
  const { page, context, errors } = await openPage(env, { width: 360, height: 740, touch: true, department: 'emergency', clock: CLOCK });
  await walkIt(page, ED_STEPS, { title: 'Walk-in visit', department: 'emergency' });
  await go(page, '#/journey'); await go(page, '#/home');
  await page.waitForSelector('[data-test="now-walk-line"]');
  const o = await order(page);
  assert.equal(o[0], 'strip', `${o}`);
  assert.ok(o.indexOf('walks') > 0, `the walk line is on Now: ${o}`);
  assert.match(await page.textContent('[data-test="now-walk-line"]'), /^Walk-in visit: longest wait 10 min before Triage$/);
  assert.equal(await page.locator('[data-test="now-walk-map"]').count(), 1);
  assert.equal(await page.locator('[data-test="now-walk-start"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844: Wards and Imaging are as before: Wards keeps "Key numbers" and its strip first; Imaging has no Key numbers and no walk box with no walk', async () => {
  const { page, context, errors } = await openPage(env, { width: 390, height: 844, touch: true, department: 'wards', clock: CLOCK });
  await page.waitForSelector('#kpi-h');
  assert.equal(await page.textContent('#kpi-h'), 'Key numbers');
  assert.equal(await page.locator('[data-test="kpi-whose"]').count(), 0);
  assert.equal(await page.locator('[data-test="now-walks"]').count(), 0);
  assert.equal((await order(page))[0], 'strip');
  const { chooseDepartment } = await import('./helpers.mjs');
  await chooseDepartment(page, 'imaging');
  await page.waitForSelector('[data-test="now-flow"]');
  assert.equal(await page.locator('#kpi-h').count(), 0);
  assert.equal(await page.locator('[data-test="now-walks"]').count(), 0);
  assert.equal((await order(page))[0], 'strip');
  // After a walk, Imaging's walk line sits after the strip, as before.
  await walkIt(page, ED_STEPS.map((s) => ({ ...s })), { title: 'Outpatient CT', department: 'imaging' });
  await go(page, '#/journey'); await go(page, '#/home');
  await page.waitForSelector('[data-test="now-walk-line"]');
  assert.equal((await order(page))[0], 'strip');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- 2. no "AT ASKED"
test('Laboratory, 390 px: the heading over a waiting proposal is the stage\'s tile words, never "At Received" or "At Asked"', async () => {
  const { page, context, errors } = await openPage(env, { width: 390, height: 844, touch: true, department: 'laboratory', clock: '2026-11-17T08:00:00Z' });
  await setRole(page, 'ops-manager');
  await page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js');
    const core = window.ospeli.core; const coo = { type: 'human', role: 'coo' };
    const wards = (await runCommand(core, 'ospeli_beds_board', {}, coo)).wards.map((w) => w.id);
    await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((id) => [id, true])) }, coo);
    await runCommand(core, 'ospeli_agents_add', { name: 'fix-bot', role: 'ops-manager', wards, days: 30 }, coo);
    const a = (await runCommand(core, 'ospeli_assets_list', { limit: 500 }, coo)).assets.find((x) => x.id === 'asset-a1-sink-1');
    await window.ospeli.run('ospeli_workorders_report_fault', { assetId: a.id, fault: a.faults[0], priority: 'routine' }, { agent: 'fix-bot', role: 'ops-manager' });
  });
  await go(page, '#/journey'); await go(page, '#/home');
  await page.waitForSelector('[data-test="decisions-waiting"] [data-test="needs-where"]');
  const where = await page.locator('[data-test="needs-where"]').allTextContents();
  assert.ok(where.includes('In the lab'), `the proposal sits under the tile it serves: ${where}`);
  for (const w of where) assert.doesNotMatch(w, /^At (Asked|Collected|Received|Done)\b/, w);
  const seen = await page.locator('[data-test="decisions-waiting"] [data-test="needs-where"]').first().innerText();
  assert.doesNotMatch(seen, /AT (ASKED|RECEIVED)/);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- 3. a page that cannot load says so
async function blockedContext(block) {
  // No service worker, so the browser asks the network for each file (as in the first seconds of a first open).
  const context = await env.browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  // 'hang': the request is held, as on a connection that never answers, until the test lets it go.
  const state = { mode: block, held: [], release() { this.mode = 'pass'; for (const r of this.held.splice(0)) r.continue(); } };
  await context.route('**/modules/stores/view.js', (r) => (state.mode === 'abort' ? r.abort('internetdisconnected') : state.mode === 'hang' ? state.held.push(r) : r.continue()));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { context, page, state, errors };
}
for (const mode of ['abort', 'hang']) {
  test(`360 px: Stores' code ${mode === 'abort' ? 'cannot be fetched' : 'never arrives'}: a plain message and a 44 px "Try again", never an endless "Loading…"; once it can be fetched, Try again opens the page`, async () => {
    const { context, page, state, errors } = await blockedContext(mode);
    await page.goto(`${env.appUrl}#/home`);
    await page.waitForSelector('html[data-ready="true"]');
    if (await page.locator('#dept-sheet[open]').count()) await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = '#/stores'; });
    await page.waitForSelector('[data-test="page-not-saved"]', { timeout: 15000 });
    assert.equal(await page.textContent('[data-test="page-not-saved"] p'), 'This page is not saved on this device yet. Connect once, then open it again.');
    assert.doesNotMatch(await page.textContent('#main'), /Loading…/);
    const again = page.locator('[data-test="page-again"]');
    assert.equal(await again.textContent(), 'Try again');
    const box = await again.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, `44 px target: ${JSON.stringify(box)}`);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.route), '#/stores');
    // Connected again. A held answer that arrives late draws the page by itself; Try again does the same.
    state.release();
    await again.tap().catch(() => { /* the page was already drawn when the answer came */ });
    await page.waitForSelector('#main .mod-stores', { timeout: 15000 });
    assert.equal(await page.locator('[data-test="page-not-saved"]').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
test('360 px: a cold open straight on Stores whose code cannot be fetched says so, not "Loading…"', async () => {
  const { context, page } = await blockedContext('abort');
  await page.goto(`${env.appUrl}#/stores`);
  await page.waitForSelector('[data-test="page-not-saved"]', { timeout: 15000 });
  assert.doesNotMatch(await page.textContent('#main'), /Loading…/);
  await context.close();
});

// ---------------------------------------------------------------- 4. large text
for (const dept of ['emergency', 'imaging']) {
  test(`360 px, 1.3x text, ${dept}: Stores and Engineering do not scroll sideways`, async () => {
    const { page, context, errors } = await openPage(env, { width: 360, height: 740, touch: true, department: dept, clock: CLOCK });
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    for (const h of ['#/stores', '#/engineering']) {
      await go(page, h);
      await page.waitForTimeout(300);
      // Since #113 (30 Nov) the Stores screens are one row of tabs that scrolls sideways on a phone, as a
      // table or the lanes do. A tab further along that row is not a page that scrolls sideways, so the
      // row is left out here and held to its own rule below: the row itself fits the screen, it can be
      // scrolled, and the tab of the screen being shown is in sight (security and audit run, 30 Nov:
      // the pipeline went red on this test after fix/113-3 was merged).
      const wide = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, over: [...document.querySelectorAll('#main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-wrap, .lanes, .sto-tabs')).map((e) => e.className).slice(0, 3) }));
      assert.ok(wide.sw <= 360, `${h}: page ${wide.sw} px wide (${wide.over})`);
      assert.deepEqual(wide.over, [], h);
      const row = await page.evaluate(() => {
        const t = document.querySelector('#main .sto-tabs'); if (!t) return null;
        const r = t.getBoundingClientRect(); const cur = t.querySelector('[aria-current="page"]')?.getBoundingClientRect();
        return { fits: r.left >= -1 && r.right <= innerWidth + 1, scrolls: t.scrollWidth <= t.clientWidth || ['auto', 'scroll'].includes(getComputedStyle(t).overflowX), current: !cur || (cur.left >= r.left - 1 && cur.right <= r.right + 1) };
      });
      if (h === '#/stores') assert.deepEqual(row, { fits: true, scrolls: true, current: true }, 'the Stores tab row fits the screen, scrolls, and shows this screen\'s tab');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
test('360 px, normal text: a short chip stays on one line', async () => {
  const { page, context } = await openPage(env, { width: 360, height: 740, touch: true, department: 'imaging', clock: CLOCK });
  await go(page, '#/stores');
  await page.waitForSelector('.chip');
  const tall = await page.evaluate(() => [...document.querySelectorAll('#main .chip')].filter((c) => c.textContent.length < 20 && c.getClientRects().length > 1).length);
  assert.equal(tall, 0);
  await context.close();
});

// ---------------------------------------------------------------- 5. live walk → module
test('360 px: the dock is back at once when the walk is hidden, so a bottom "Hide walk" to Journey then a module is 2 taps', async () => {
  const { page, context, errors } = await openPage(env, { width: 360, height: 740, touch: true, department: 'emergency', clock: CLOCK });
  await go(page, '#/process');
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  assert.equal(await page.locator('#dock').isVisible(), false, 'no dock on the walk screen');
  // The Builder's bottom "Hide walk" is a link; any link away from the walk does the same in the shell.
  // At once: checked in the same turn as the change of address, before the next page is drawn.
  const atOnce = await page.evaluate(() => new Promise((done) => {
    addEventListener('hashchange', () => done({ dock: getComputedStyle(document.querySelector('#dock')).display !== 'none', drawn: document.documentElement.dataset.route }), { once: true });
    location.hash = '#/journey';
  }));
  assert.equal(atOnce.dock, true, 'the dock shows as soon as the walk is left');
  assert.equal(atOnce.drawn, '#/process/walk', 'checked before Journey was drawn');
  await route(page, '#/journey');
  assert.equal(await page.locator('[data-test="walk-ribbon"]').isVisible(), true, 'the running walk shows on the ribbon');
  await page.locator('#main .journey a[data-module="beds"]').tap();
  await route(page, '#/beds');
  assert.equal(await page.locator('#dock').isVisible(), true);
  assert.deepEqual(errors, []);
  await context.close();
});
