// Health records and information in the app (module records, area C5, slice 1): every role with no
// sideways scroll and no console error at 360, 390 and 1280 px; phone rules (targets 44 px, text
// 15 px) for the records clerk and the records manager; a role with no rights sees no action button
// and one line saying who can. The two first-five-minutes tests (ospeli/ospeli#112): the records
// clerk on a 390 px touch phone (find a folder by code, "Sent to" closes its request and Record
// retrieval time changes, "Cannot find" shows the places to check, "Found", Undo) and the records
// manager on a 390 px touch phone then at 1280 px (four counts with definitions, the oldest waiting
// request, the guide off and on). A double tap saves once and says "already saved"; offline after
// the first load; the Journey chip and the dock. Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const ROLES = ['records-clerk', 'records-manager', 'clinic-receptionist', 'porter'];
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function go(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => { if (location.hash !== '#/records') location.hash = '#/records'; });
  await page.waitForFunction((r) => { const x = document.querySelector('.mod-records'); return x && x.isConnected && x.dataset.role === r && Number(x.dataset.drawn || 0) > 0; }, role);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-records')?.dataset.drawn || 0));
// Tap, and wait for the page to be drawn again (a pick draws at once; a save reads again and draws).
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-records')?.dataset.drawn || 0) > was, n);
}
async function find(page, number) {
  await page.locator('.mod-records [data-test="folder-input"]').first().fill(String(number));
  await tap(page, '.mod-records [data-test="find"]');
  await page.waitForSelector(`.mod-records [data-test="folder"][data-folder="fo-${String(number).padStart(5, '0')}"]`);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-records button, .mod-records a, .mod-records summary, .mod-records input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${(el.textContent || el.value).trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-records *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
// On the first screen: scrolled to the top, the element's top part is inside the window and nothing covers it.
const onFirstScreen = (page, sel) => page.evaluate((s) => {
  window.scrollTo(0, 0);
  const el = document.querySelector(s);
  if (!el) return `${s}: not found`;
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2; const y = r.top + Math.min(r.height / 2, 20);
  if (y > window.innerHeight) return `${s}: ${Math.round(r.top)} px down, the window is ${window.innerHeight} px`;
  const hit = document.elementFromPoint(x, y);
  return hit && (el === hit || el.contains(hit)) ? true : `${s}: covered by ${hit?.tagName}.${hit?.className}`;
}, sel);

test('every role: no sideways scroll and no console error at 360, 390 and 1280 px; phone rules for the clerk and the manager; no rights, no buttons', async () => {
  for (const width of [360, 390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    for (const role of ROLES) {
      await go(page, role);
      if (role === 'records-clerk' || role === 'records-manager') {
        const q = await cmd(page, 'ospeli_records_requests', {}, role);
        await tap(page, `.mod-records [data-test="open-${q.requests[0].folder}"]`);
        if (await page.locator('.mod-records [data-test="send-open"]').count()) await tap(page, '.mod-records [data-test="send-open"]');
        if (await page.locator('.mod-records [data-test="found-open"]').count()) await tap(page, '.mod-records [data-test="found-open"]');
      }
      assert.ok(await noSideways(page) <= 0, `${role} at ${width}: no sideways scroll`);
      if (width < 500 && role.startsWith('records-')) assert.deepEqual(await phoneProblems(page), [], `${role} at ${width}: targets 44 px and text 15 px`);
      if (role === 'porter') {
        assert.equal(await page.locator('.mod-records [data-cmd]').count(), 0, 'no action button');
        assert.match(await page.locator('.mod-records [data-test="read-only"]').textContent(), /Read only for your role\. Records clerk, Records manager move folders/);
      }
      if (role === 'clinic-receptionist') {
        assert.equal(await page.locator('.mod-records [data-cmd="ospeli_records_folder_move"], .mod-records [data-cmd="ospeli_records_folder_missing"]').count(), 0, 'asks, never moves');
        assert.equal(await page.locator('.mod-records [data-test="ask-form"]').count(), 1);
      }
      assert.match(await page.locator('.mod-records [data-test="coming-later"]').textContent(), /Coming later: clinic pull list, coding queue, release of information/);
    }
    assert.deepEqual(errors, [], `no console error at ${width}`);
    await context.close();
  }
});

test('first five minutes, the records clerk on a 390 px phone: opens on Records, finds a folder, sends it (the request closes, retrieval time changes), cannot find, found, Undo', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await setRole(page, 'records-clerk');
  // Chosen from Now, the role opens on its own page (its home: Records).
  await page.waitForFunction(() => document.querySelector('.mod-records')?.dataset.role === 'records-clerk');
  assert.equal(await page.evaluate(() => location.hash), '#/records');
  assert.equal(await onFirstScreen(page, '.mod-records [data-test="folder-input"]'), true, 'the search box is on the first screen');
  // 1. A folder asked for and on the shelf: find it by its number and send it where it was asked for.
  const q0 = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  const r = q0.requests.find((x) => x.folderState === 'filed');
  const k0 = (await cmd(page, 'ospeli_records_overview', { days: 30 }, 'records-manager')).kpis[0];
  await find(page, Number(r.folder.slice(3)));
  assert.match(await page.locator('[data-test="folder"] [data-test="now"]').textContent(), /Now: Health records library/);
  assert.match(await page.locator('[data-test="folder"] [data-test="asked"]').textContent(), new RegExp(`Asked for: ${r.toName.replace(/[()]/g, '.')}`));
  await tap(page, '[data-test="send-open"]');
  assert.equal(await page.locator('[data-test="save-sent"]').isDisabled(), true, 'nothing picked in advance');
  await tap(page, `[data-test="send-form"] [data-test="pick-${r.to}"]`);
  assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px with the form open');
  await tap(page, '[data-test="save-sent"]');
  await page.waitForFunction(() => /Saved\./.test(document.querySelector('.mod-records [data-test="said"]')?.textContent || ''));
  const q1 = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  assert.ok(!q1.requests.some((x) => x.request === r.request), 'the request is closed');
  const k1 = (await cmd(page, 'ospeli_records_overview', { days: 30 }, 'records-manager')).kpis[0];
  assert.deepEqual([k1.n, k1.open], [k0.n + 1, k0.open - 1], 'Record retrieval time counts it');
  assert.match(await page.locator('[data-test="folder"] [data-test="now"]').textContent(), new RegExp(`Now: ${r.toName.replace(/[()]/g, '.')}`));
  // 2. Folder F1 is not on its shelf: Cannot find shows the places to check; then Found, in the library.
  await find(page, 1);
  await tap(page, '[data-test="cannot-find"]');
  await page.waitForSelector('[data-test="folder"][data-state="missing"] [data-test="check-places"] li');
  assert.match(await page.locator('[data-test="check-places"]').textContent(), /Health records library/);
  await page.waitForFunction(() => !document.querySelector('.mod-records [data-test="found-open"]')?.disabled);
  await tap(page, '[data-test="found-open"]');
  await tap(page, '[data-test="found-form"] [data-test="pick-dept-records"]');
  await tap(page, '[data-test="save-found"]');
  await page.waitForSelector('[data-test="folder"][data-state="to-file"]');
  // 3. Undo the last move: it is missing again.
  await page.waitForFunction(() => !document.querySelector('.mod-records [data-test="undo"]')?.disabled);
  assert.match(await page.locator('[data-test="undo"]').textContent(), /Undo: Found/);
  await tap(page, '[data-test="undo"]');
  await page.waitForSelector('[data-test="folder"][data-state="missing"]');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a double tap on "Save: sent to" saves one event, and the screen says "already saved"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  await find(page, 2);
  await tap(page, '[data-test="send-open"]');
  await tap(page, '[data-test="send-form"] [data-test="pick-dept-outpatients"]');
  const before = await page.evaluate(() => window.ospeli.core.eventCount());
  await page.locator('[data-test="save-sent"]').evaluate((b) => { b.click(); b.click(); });
  await page.waitForFunction(() => /Already saved/.test(document.querySelector('.mod-records [data-test="said"]')?.textContent || ''));
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), before + 1, 'one event');
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the records manager on a 390 px phone and at 1280 px: four counts with definitions, the oldest request, the guide off and on', async () => {
  for (const width of [390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    await go(page, 'records-manager');
    const counts = page.locator('.mod-records [data-test="counts"] [data-count]');
    assert.equal(await counts.count(), 4);
    for (const id of ['waiting', 'out', 'backlog', 'missing']) {
      const c = page.locator(`[data-count="${id}"]`);
      assert.match(await c.locator('.rec-stat-num').textContent(), /^\d+$/);
      assert.match(await c.locator('details').textContent(), /Source: local definition/);
      assert.equal(await onFirstScreen(page, `.mod-records [data-count="${id}"] .rec-stat-num`), true, `${id} on the first screen at ${width}`);
    }
    if (width < 500) assert.deepEqual(await phoneProblems(page), [], 'targets 44 px and text 15 px');
    // The oldest waiting request: open its folder.
    const o = await cmd(page, 'ospeli_records_overview', {}, 'records-manager');
    const oldest = o.counts.find((c) => c.id === 'waiting').oldest;
    assert.match(await page.locator('[data-count="waiting"]').textContent(), new RegExp(`Oldest: Request R${Number(oldest.id.slice(3))}`));
    await tap(page, `.mod-records [data-test="waiting"] [data-test="open-${oldest.folder}"]`);
    await page.waitForSelector(`.mod-records [data-test="folder"][data-folder="${oldest.folder}"]`);
    // Record retrieval time with its definition and source.
    assert.match(await page.locator('[data-kpi="records-retrieval-time"]').textContent(), /Median .*90th percentile .* delivered .* still waiting/);
    assert.match(await page.locator('[data-kpi="records-retrieval-time"] details').textContent(), /Source: local definition/);
    // The guide off: suggestions gone, nothing else changes; then on again.
    const countsText = await page.locator('[data-test="counts"]').textContent();
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
    assert.ok(await page.locator('[data-test="guide"] [data-rule]').count() >= 1);
    assert.ok(await page.locator('.rec-over-pill').count() >= 1, 'long waits marked first for the manager');
    await tap(page, '[data-test="guide-switch"]');
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /off/);
    assert.equal(await page.locator('[data-test="guide"] [data-rule]').count(), 0);
    assert.equal(await page.locator('.rec-over-pill').count(), 0);
    assert.equal(await page.locator('[data-test="counts"]').textContent(), countsText, 'nothing else changes');
    await page.waitForFunction(() => !document.querySelector('.mod-records [data-test="guide-switch"]')?.disabled);
    await tap(page, '[data-test="guide-switch"]');
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('offline after the first load: the page opens and shows the folders asked for', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await go(page, 'records-clerk');
  assert.ok(await page.locator('.mod-records [data-test="waiting"] [data-request]').count() >= 1);
  await find(page, 3);
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});

test('reachable from the dock and as a Journey chip', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await setRole(page, 'records-manager');
  await page.locator('#dock [data-dock="journey"]').tap();
  await page.locator('#main .journey a[data-module="records"]').tap();
  await page.waitForFunction(() => document.querySelector('.mod-records')?.dataset.role === 'records-manager' && location.hash === '#/records');
  assert.deepEqual(errors, []);
  await context.close();
});
