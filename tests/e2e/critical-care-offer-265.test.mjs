// Critical care slice 2 (ospeli/ospeli#265): the patient flow coordinator's task on the step-down
// tracker, end to end on a touch phone: a ward bed was asked for, the coordinator finds one and
// records "ward bed offered" (picking the ward), the row says so, Undo takes it back, and the
// tracker's measure (ward bed asked to offered) equals a recount made here from the stored event
// log, not with the module's code. At 390 px the whole task is done with no network and survives a
// reload with no network. Targets 44 px, text 15 px, no sideways scroll.
// Waits are asked from the test, not inside the page, so they work while the page's clock is held.
// Fixed clock; fictional data only (Example General Hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const HOUR = 3600e3; const DAY = 864e5;
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  if (screen !== 'planned' && await page.evaluate((s) => location.hash === `#/critical-care/${s}`, screen)) await go(page, role, 'planned');
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await waitUntil(page, ([r, s]) => { const x = document.querySelector('.mod-critical-care'); return !!(x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0); }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await l.tap();
  await waitUntil(page, (was) => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const board = (page) => cmd(page, 'ospeli_critcare_board', {}, 'bed-manager');
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-critical-care button, .mod-critical-care a, .mod-critical-care summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-critical-care *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
});
async function offlineReady(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller), null);
}

// Recount from the stored log, written from the definition on the tile: undone steps left out; each
// offer in the last 30 days timed from the latest ask before it; an ask is ended by ready withdrawn
// or leaving; "no offer yet" is a patient still in the unit whose latest ask has no offer after it.
function recount(log, nowIso) {
  const now = Date.parse(nowIso); const since = now - 30 * DAY; const until = now + 1;
  const undone = new Set(log.filter((e) => e.type === 'critcare.undone').map((e) => e.data?.seq));
  const asked = new Map(); const waits = [];
  for (const e of [...log].sort((a, b) => a.seq - b.seq)) {
    if (undone.has(e.seq) || Date.parse(e.at) >= until) continue;
    if (e.type === 'critcare.ward-bed-asked') asked.set(e.subject, e.at);
    else if (e.type === 'critcare.ready-withdrawn' || e.type === 'critcare.left') asked.delete(e.subject);
    else if (e.type === 'critcare.ward-bed-offered' && asked.has(e.subject)) {
      if (Date.parse(e.at) >= since) waits.push((Date.parse(e.at) - Date.parse(asked.get(e.subject))) / HOUR);
      asked.delete(e.subject);
    }
  }
  const s = [...waits].sort((a, b) => a - b); const m = s.length >> 1;
  const med = s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
  return { value: med == null ? 'None yet' : `${med.toFixed(1)} h`, more: `${waits.length} ward beds offered. Asked for, no offer yet: ${asked.size}.` };
}
async function tileMatchesTheLog(page, where) {
  const { log, nowIso } = await page.evaluate(async () => ({ log: await window.ospeli.core.events(), nowIso: window.ospeli.core.now() }));
  const shown = await page.evaluate(() => { const li = document.querySelector('.mod-critical-care [data-kpi="cc-ward-offer"]'); return li && { value: li.querySelector('.cc-kpi-value').textContent, more: li.querySelector(':scope > p.meta').textContent }; });
  assert.deepEqual(shown, recount(log, nowIso), `${where}: the tracker's measure equals the recount from the event log`);
}

for (const width of [360, 390]) {
  test(`the patient flow coordinator at ${width} px${width === 390 ? ', offline' : ''}: ward bed offered on the step-down tracker, Undo, offered again; the measure matches the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width === 390 ? 844 : 740, clock: CLOCK, touch: true });
    await go(page, 'bed-manager', 'stepdown');
    if (width === 390) await offlineReady(page);
    // Someone ready to step down with a ward bed asked for and no offer yet (the charge nurse records the team's decision).
    let b = await board(page);
    let who = b.ready.find((x) => x.wardId && !x.offeredAt);
    if (!who) {
      const occ = b.beds.find((x) => x.code && !x.readyAt);
      await cmd(page, 'ospeli_critcare_mark_ready', { code: occ.code }, 'cc-nic');
      await cmd(page, 'ospeli_critcare_ward_bed_asked', { code: occ.code, wardId: b.wards[0].id }, 'cc-nic');
      b = await board(page);
      who = b.ready.find((x) => x.code === occ.code);
    }
    // Wait an hour for the ward, then go offline.
    await page.clock.setFixedTime(new Date(Date.parse(await page.evaluate(() => window.ospeli.core.now())) + HOUR));
    if (width === 390) { await go(page, 'bed-manager', 'unit'); await context.setOffline(true); }
    await go(page, 'bed-manager', 'stepdown');
    await tileMatchesTheLog(page, 'before');
    const row = `[data-test="stepdown"] [data-code="${who.code}"]`;
    assert.equal(await page.locator(`${row} [data-test="offered"]`).count(), 0);
    // The coordinator found a bed on another ward than the one asked.
    const ward = b.wards.find((w) => w.id !== who.wardId);
    await tap(page, `${row} [data-test="offer-open"]`);
    assert.equal(await page.locator(`${row} [data-test="save-offer"]`).isDisabled(), true, 'no ward chosen in advance');
    assert.deepEqual(await phoneProblems(page), []);
    await tap(page, `${row} [data-test="offer-form"] [data-test="pick-${ward.id}"]`);
    await tap(page, `${row} [data-test="save-offer"]`);
    assert.match(await page.locator(`${row} [data-test="offered"]`).textContent(), new RegExp(`Ward bed offered: ${ward.name.replace(/[()]/g, '\\$&')}`));
    assert.equal(await page.locator(`${row} [data-test="offer-open"]`).count(), 0, 'offered once');
    await tileMatchesTheLog(page, 'after the offer');
    if (width === 390) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await go(page, 'bed-manager', 'stepdown');
      assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
      assert.match(await page.locator(`${row} [data-test="offered"]`).textContent(), /Ward bed offered/, 'the offer survives a reload with no network');
    }
    // Undo: the offer is gone, the ask stays, and both steps stay in the record.
    assert.match(await page.locator(`${row} [data-test="undo"]`).textContent(), /Undo: ward bed offered/);
    await tap(page, `${row} [data-test="undo"]`);
    b = await board(page);
    assert.deepEqual([b.ready.find((x) => x.code === who.code).offeredAt, b.ready.find((x) => x.code === who.code).wardId], [null, who.wardId]);
    const kept = (await page.evaluate((c) => window.ospeli.core.events({ subject: c }), who.code)).map((e) => e.type);
    assert.ok(kept.includes('critcare.ward-bed-offered') && kept.includes('critcare.undone'));
    await tileMatchesTheLog(page, 'after Undo');
    // Offered again, for real.
    await tap(page, `${row} [data-test="offer-open"]`);
    await tap(page, `${row} [data-test="offer-form"] [data-test="pick-${ward.id}"]`);
    await tap(page, `${row} [data-test="save-offer"]`);
    await tileMatchesTheLog(page, 'offered again');
    assert.deepEqual(await phoneProblems(page), []);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The offer shows on the unit's bed card too.
    await go(page, 'bed-manager', 'unit');
    assert.match(await page.locator(`[data-bed="${who.bedId}"] .cc-ready-line`).textContent(), new RegExp(`offered: ${ward.name.replace(/[()]/g, '\\$&')}`));
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

test('a role that cannot record an offer sees no "Ward bed offered" button', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'stepdown');
  const b = await board(page);
  if (!b.ready.some((x) => x.wardId && !x.offeredAt)) {
    const occ = b.beds.find((x) => x.code && !x.readyAt);
    await cmd(page, 'ospeli_critcare_mark_ready', { code: occ.code }, 'cc-nic');
    await cmd(page, 'ospeli_critcare_ward_bed_asked', { code: occ.code, wardId: b.wards[0].id }, 'cc-nic');
  }
  await go(page, 'cc-nic', 'unit'); await go(page, 'cc-nic', 'stepdown');
  assert.ok(await page.locator('[data-test="offer-open"]').count() >= 1, 'the charge nurse may record it');
  await go(page, 'ops-manager', 'stepdown');
  assert.equal(await page.locator('[data-test="offer-open"]').count(), 0, 'the operations manager reads only');
  assert.equal(await page.locator('[data-kpi="cc-ward-offer"]').count(), 1, 'and sees the measure');
  assert.deepEqual(errors, []);
  await context.close();
});
