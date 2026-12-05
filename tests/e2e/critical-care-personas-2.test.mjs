// Critical care capacity (module critical-care), slice 2 (ospeli/ospeli#265): what the first persona
// tests (critical-care-personas.test.mjs) did not cover. Swarm lane C, run 6 (4 Dec 2026):
//  - the patient flow coordinator's whole task at 360 and 390 px, with an offline reload in the middle:
//    the step-down tracker, a ward bed asked for, Undo of that ask, left the unit to the ward, Undo
//    from "Just saved", left again; Undo shows only for the steps that role may take;
//  - the charge nurse's whole task at 360 px with no network from the first step (390 px is in the
//    first file);
//  - Undo by role: shown only to a role that may undo that step, refused by the command for one that
//    may not (read-only role, the manager for a "left the unit", the coordinator for "ready");
//  - the five tiles on the board equal numbers worked out by hand from a small event log built here,
//    with an undone step in it, at the example site's own time.
// Operations only: the tests record what the team decided; nothing here decides anything clinical.
// Fixed clock; fictional data only (Example General Hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const MIN = 60e3; const HOUR = 3600e3; const DAY = 864e5;
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const netErrors = (errors) => errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e));
const nested = /\([^)]*\(/; // brackets inside brackets

async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  if (await page.evaluate((s) => location.hash === `#/critical-care/${s}`, screen)) await go(page, role, screen === 'planned' ? 'stepdown' : 'planned');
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
// The same, but say how it was refused instead of throwing.
const refusal = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); return null; } catch (e) { return e.code || e.message; }
}, [name, input, role]);
const board = (page) => cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
async function offlineReady(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) { await page.reload(); await page.waitForSelector('html[data-ready="true"]'); }
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller), null);
}
async function reloadOffline(page, role, screen) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await go(page, role, screen);
}
async function freeBed(page) {
  let b = await board(page);
  let free = b.beds.find((x) => !x.closed && !x.code && x.staffed);
  if (!free) {
    const empty = b.beds.find((x) => !x.closed && !x.code);
    if (empty) await cmd(page, 'ospeli_critcare_set_staffed', { bedId: empty.id, staffed: true }, 'cc-nic');
    else { const full = b.beds.find((x) => x.code); await cmd(page, 'ospeli_critcare_record_left', { code: full.code, destination: 'other' }, 'cc-nic'); }
    b = await board(page);
    free = b.beds.find((x) => !x.closed && !x.code && x.staffed);
  }
  return free;
}
const tiles = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mod-critical-care [data-kpi]')].map((li) => [li.dataset.kpi,
  { value: li.querySelector('.cc-kpi-value').textContent, more: li.querySelector(':scope > p.meta')?.textContent ?? null }])));

// ---- an independent recount from the stored log (same definitions as the first persona file) ----
const BED_IDS = Array.from({ length: 8 }, (_, i) => `ccu-bed-${String(i + 1).padStart(2, '0')}`);
const CAPACITY = new Set(['no-bed', 'no-staff']);
const med = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function recount(log, nowIso, offsetMinutes) {
  const now = Date.parse(nowIso); const since = now - 30 * DAY; const until = now + 1;
  const inP = (iso) => iso != null && Date.parse(iso) >= since && Date.parse(iso) < until;
  const undone = new Set(log.filter((e) => e.type === 'critcare.undone').map((e) => e.data?.seq));
  const steps = log.filter((e) => (e.type.startsWith('critcare.') || e.type === 'code.opened' || e.type === 'code.closed') && !undone.has(e.seq)).sort((a, b) => a.seq - b.seq);
  const beds = new Map(BED_IDS.map((id) => [id, { closed: false, staffed: true, code: null }]));
  const stays = new Map(); let last = since; let occ = 0; let open = 0; let staffed = 0;
  const accrue = (t) => { const a = Math.max(last, since); const z = Math.min(t, until);
    if (z > a) for (const b of beds.values()) { if (b.closed) continue; const hrs = (z - a) / HOUR; open += hrs; if (b.staffed) staffed += hrs; if (b.code) occ += hrs; }
    last = Math.max(last, t); };
  for (const e of steps) {
    accrue(Date.parse(e.at));
    const d = e.data || {}; const bed = beds.get(e.subject); const st = stays.get(e.subject);
    if (e.type === 'code.opened' && d.kind === 'critical-care-stay' && !st) stays.set(e.subject, { state: 'waiting', referredAt: e.at });
    else if (e.type === 'code.closed' && st?.state === 'waiting') Object.assign(st, { state: 'ended', endedAt: e.at, endReason: 'closed' });
    else if (e.type === 'critcare.bed-staffed' && bed) bed.staffed = true;
    else if (e.type === 'critcare.bed-unstaffed' && bed) bed.staffed = false;
    else if (e.type === 'critcare.bed-closed' && bed && !bed.closed && !bed.code) bed.closed = true;
    else if (e.type === 'critcare.bed-reopened' && bed) bed.closed = false;
    else if (e.type === 'critcare.admitted') { const b = beds.get(d.bedId); if (st?.state === 'waiting' && b && !b.closed && !b.code) { Object.assign(st, { state: 'in-unit', bedId: d.bedId, admittedAt: e.at }); b.code = e.subject; } }
    else if (e.type === 'critcare.ready' && st?.state === 'in-unit' && !st.readyAt) st.readyAt = e.at;
    else if (e.type === 'critcare.ready-withdrawn' && st?.state === 'in-unit') st.readyAt = null;
    else if (e.type === 'critcare.left' && st?.state === 'in-unit') { const b = beds.get(st.bedId); if (b && b.code === e.subject) b.code = null; Object.assign(st, { state: 'left', leftAt: e.at, destination: d.destination, reason: d.reason ?? null }); }
    else if (e.type === 'critcare.referral-ended' && st?.state === 'waiting') Object.assign(st, { state: 'ended', endedAt: e.at, endReason: d.reason });
  }
  accrue(until);
  const all = [...stays.values()];
  const toWard = all.filter((x) => x.state === 'left' && x.destination === 'ward' && inP(x.leftAt));
  const timed = toWard.filter((x) => x.readyAt).map((x) => (Date.parse(x.leftAt) - Date.parse(x.readyAt)) / HOUR);
  const night = toWard.filter((x) => { const hr = new Date(Date.parse(x.leftAt) + offsetMinutes * MIN).getUTCHours(); return hr >= 22 || hr < 7; }).length;
  const away = all.filter((x) => x.state === 'ended' && CAPACITY.has(x.endReason) && inP(x.endedAt)).length;
  const admitted = all.filter((x) => inP(x.admittedAt));
  const transfersOut = all.filter((x) => x.state === 'left' && x.destination === 'transfer-out' && CAPACITY.has(x.reason) && inP(x.leftAt)).length;
  const waits = admitted.map((x) => (Date.parse(x.admittedAt) - Date.parse(x.referredAt)) / HOUR);
  const pct = (v) => (v == null ? 'None yet' : `${Math.round(v * 100)}%`);
  const hrs = (v) => (v == null ? 'None yet' : `${v.toFixed(1)} h`);
  const occStaffed = staffed ? occ / staffed : null;
  return {
    'cc-occupancy': { value: pct(open ? occ / open : null), more: `Over staffed beds: ${pct(occStaffed)}${occStaffed > 1 ? '. Over 100% means patients were in beds without staff.' : ''}` },
    'cc-step-down-delay': { value: hrs(med(timed)), more: `${timed.length} moves to a ward timed; ${timed.filter((h) => h > 4).length} over 4 h; ${toWard.length - timed.length} with no "ready" recorded (left out).` },
    'cc-out-of-hours': { value: pct(toWard.length ? night / toWard.length : null), more: `${night} of ${toWard.length} moves to a ward.` },
    'cc-turned-away': { value: pct(away + admitted.length ? away / (away + admitted.length) : null), more: `${away} turned away of ${away + admitted.length}. Transfers out for no bed or no staff: ${transfersOut}.` },
    'cc-bed-wait': { value: hrs(med(waits)), more: `${waits.length} admissions.` },
  };
}
async function tilesMatchTheLog(page, role, where) {
  const t = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date(t + 30e3));
  await go(page, role, 'unit');
  await go(page, role, 'board');
  const { log, nowIso, offset } = await page.evaluate(async () => {
    const core = window.ospeli.core; const sites = await core.listEntities('site');
    return { log: await core.events(), nowIso: core.now(), offset: sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0 };
  });
  const want = recount(log, nowIso, offset);
  assert.deepEqual(await tiles(page), want, `${where}: every tile equals the recount from the event log`);
}

// ---------------------------------------------------------------- the patient flow coordinator
for (const width of [360, 390]) {
  test(`the patient flow coordinator at ${width} px: tracker, ward bed asked, Undo, offline reload, left to the ward, Undo from Just saved, left again; the tiles match the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, touch: true });
    await go(page, 'bed-manager', 'stepdown');
    await offlineReady(page);
    // Someone ready to step down (the charge nurse records the team's decision), and another patient
    // the charge nurse has just marked ready: a step the coordinator may not take, so may not undo.
    let b = await board(page);
    const notReady = b.beds.filter((x) => x.code && !x.readyAt);
    if (!b.ready.length) await cmd(page, 'ospeli_critcare_mark_ready', { code: notReady.shift().code }, 'cc-nic');
    const nurseOnly = notReady[0];
    await cmd(page, 'ospeli_critcare_mark_ready', { code: nurseOnly.code }, 'cc-nic');
    await go(page, 'bed-manager', 'unit'); await go(page, 'bed-manager', 'stepdown');
    b = await board(page);
    const who = b.ready.find((x) => x.code !== nurseOnly.code);
    const wardBefore = who.wardId ?? null;
    const ward = b.wards.find((w) => w.id !== who.wardId);
    const wardRe = new RegExp(`Ward bed asked for: ${ward.name.replace(/[()]/g, '\\$&')}`);
    // 1. The tracker: everyone ready, longest wait first.
    assert.deepEqual(await page.locator('[data-test="stepdown"] > li').evaluateAll((ls) => ls.map((l) => l.dataset.code)), b.ready.map((x) => x.code));
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the tracker');
    // 2. A ward bed asked for, from the tracker.
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="ward-open"]`);
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="pick-${ward.id}"]`);
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="save-ward"]`);
    assert.match(await page.locator(`[data-test="stepdown"] [data-code="${who.code}"]`).textContent(), wardRe);
    // 3. Asked by mistake: Undo on the bed card puts the ask back as it was.
    await go(page, 'bed-manager', 'unit');
    const card = `[data-bed="${who.bedId}"]`;
    assert.match(await page.locator(`${card} [data-test="undo"]`).textContent(), /Undo: ward bed asked/);
    await tap(page, `${card} [data-test="undo"]`);
    assert.equal((await board(page)).ready.find((x) => x.code === who.code).wardId ?? null, wardBefore, 'the ask is undone');
    // The coordinator's bed cards: no staffed, ready or close buttons, and no Undo for the nurse's "ready".
    assert.equal(await page.locator('.mod-critical-care [data-test="staffed"], .mod-critical-care [data-test="ready"], .mod-critical-care [data-test="close-open"]').count(), 0, 'only the coordinator\'s own buttons');
    assert.equal(await page.locator(`[data-bed="${nurseOnly.id}"] [data-test="undo"]`).count(), 0, 'no Undo for a "ready" only the charge nurse may record');
    // 4. Ask again, then the network goes and the page is reloaded with no network.
    await go(page, 'bed-manager', 'stepdown');
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="ward-open"]`);
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="pick-${ward.id}"]`);
    await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="save-ward"]`);
    await context.setOffline(true);
    await reloadOffline(page, 'bed-manager', 'stepdown');
    assert.match(await page.locator(`[data-test="stepdown"] [data-code="${who.code}"]`).textContent(), wardRe, 'the ask survives an offline reload');
    // 5. Left the unit to that ward, offline, by taps.
    await go(page, 'bed-manager', 'unit');
    await tap(page, `${card} [data-test="left-open"]`);
    await tap(page, `${card} [data-test="pick-ward"]`);
    await tap(page, `${card} [data-test="pick-${ward.id}"]`);
    await tap(page, `${card} [data-test="save-left"]`);
    b = await board(page);
    assert.equal(b.beds.find((x) => x.id === who.bedId).code, null, 'the bed is free');
    // 6. Reload offline: still left; "Just saved" offers the coordinator an Undo, in plain words.
    await reloadOffline(page, 'bed-manager', 'unit');
    const label = (await board(page)).recent.find((r) => r.code === who.code).label;
    const row = `[data-test="recent"] li:has-text("${label}")`;
    const words = await page.locator(row).textContent();
    assert.match(words, /left the unit/);
    assert.doesNotMatch(words, nested, 'no brackets inside brackets');
    assert.match(await page.locator(`${row} [data-test="undo"]`).textContent(), /Undo: left the unit/);
    await tap(page, `${row} [data-test="undo"]`);
    b = await board(page);
    const back = b.beds.find((x) => x.id === who.bedId);
    assert.deepEqual([back.code, !!back.readyAt, back.wardId], [who.code, true, ward.id], 'back in the bed, still ready, the ward still asked');
    await reloadOffline(page, 'bed-manager', 'unit');
    assert.equal((await board(page)).beds.find((x) => x.id === who.bedId).code, who.code, 'the Undo survives an offline reload');
    const log = await page.evaluate((c) => window.ospeli.core.events({ subject: c }), who.code);
    assert.ok(log.some((e) => e.type === 'critcare.left') && log.some((e) => e.type === 'critcare.undone'), 'the step and the undo both stay in the record');
    // 7. Left for real, still offline; the tiles equal a recount from the log.
    await tap(page, `${card} [data-test="left-open"]`);
    await tap(page, `${card} [data-test="pick-ward"]`);
    await tap(page, `${card} [data-test="pick-${ward.id}"]`);
    await tap(page, `${card} [data-test="save-left"]`);
    assert.ok(!(await board(page)).ready.some((x) => x.code === who.code), 'off the step-down list');
    await tilesMatchTheLog(page, 'bed-manager', `${width} px offline after the move`);
    assert.ok(await noSideways(page) <= 0);
    await context.setOffline(false);
    assert.deepEqual(netErrors(errors), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the charge nurse, offline at 360 px
test('the charge nurse at 360 px with no network: referral, bed, ready, ward bed asked, reload, left to the ward, Undo, left again; the tiles match the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  await offlineReady(page);
  const free = await freeBed(page);
  await go(page, 'cc-nic', 'stepdown');
  await context.setOffline(true);
  await reloadOffline(page, 'cc-nic', 'unit');
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  const before = await board(page);
  await tap(page, '[data-test="new-referral-open"]');
  await tap(page, '[data-test="new-referral"] [data-test="pick-ward"]');
  await tap(page, '[data-test="save-referral"]');
  let b = await board(page);
  const code = b.referrals.find((x) => x.from === 'ward' && !before.referrals.some((y) => y.code === x.code)).code;
  await tap(page, `[data-code="${code}"] [data-test="referral-open"]`);
  await tap(page, `[data-code="${code}"] [data-test="pick-${free.id}"]`);
  await tap(page, `[data-code="${code}"] [data-test="save-admit"]`);
  const card = `[data-bed="${free.id}"]`;
  await tap(page, `${card} [data-test="ready"]`);
  await tap(page, `${card} [data-test="ward-open"]`);
  await tap(page, `${card} [data-test="pick-ward-a1"]`);
  await tap(page, `${card} [data-test="save-ward"]`);
  await reloadOffline(page, 'cc-nic', 'unit');
  b = await board(page);
  const bed = b.beds.find((x) => x.id === free.id);
  assert.deepEqual([bed.code, !!bed.readyAt, bed.wardId], [code, true, 'ward-a1'], 'all four steps survive an offline reload');
  await tap(page, `${card} [data-test="left-open"]`);
  await tap(page, `${card} [data-test="pick-ward"]`);
  await tap(page, `${card} [data-test="pick-ward-a1"]`);
  await tap(page, `${card} [data-test="save-left"]`);
  const label = (await board(page)).recent.find((r) => r.code === code).label;
  await tap(page, `[data-test="recent"] li:has-text("${label}") [data-test="undo"]`);
  assert.equal((await board(page)).beds.find((x) => x.id === free.id).code, code, 'undone: back in the bed');
  await tap(page, `${card} [data-test="left-open"]`);
  await tap(page, `${card} [data-test="pick-ward"]`);
  await tap(page, `${card} [data-test="pick-ward-a1"]`);
  await tap(page, `${card} [data-test="save-left"]`);
  await reloadOffline(page, 'cc-nic', 'unit');
  assert.equal((await board(page)).beds.find((x) => x.id === free.id).code, null, 'left, after an offline reload');
  await tilesMatchTheLog(page, 'cc-nic', '360 px offline');
  assert.ok(await noSideways(page) <= 0);
  await context.setOffline(false);
  assert.deepEqual(netErrors(errors), []);
  await context.close();
});

// ---------------------------------------------------------------- Undo by role
test('Undo by role: shown only to a role that may undo that step, and refused by the command for one that may not', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  let b = await board(page);
  const [a, c] = b.beds.filter((x) => x.code && !x.readyAt);
  const left = await cmd(page, 'ospeli_critcare_record_left', { code: a.code, destination: 'other' }, 'cc-nic');
  const ready = await cmd(page, 'ospeli_critcare_mark_ready', { code: c.code }, 'cc-nic');
  const leftSeq = left.events[0]; const readySeq = ready.events[0];
  const undoCount = async (role, sel) => { await go(page, role, 'stepdown'); await go(page, role, 'unit'); return page.locator(sel).count(); };
  const JUST = '[data-test="recent"] [data-test="undo"]';
  const READY = `[data-bed="${c.id}"] [data-test="undo"]`;
  // Who sees which Undo: charge nurse both; coordinator only "left"; manager only neither of these
  // (it may not record "left" or "ready"); operations manager (read only) none at all.
  assert.deepEqual([await undoCount('cc-nic', JUST), await undoCount('cc-nic', READY)], [1, 1], 'charge nurse');
  assert.deepEqual([await undoCount('bed-manager', JUST), await undoCount('bed-manager', READY)], [1, 0], 'patient flow coordinator');
  assert.deepEqual([await undoCount('cc-manager', JUST), await undoCount('cc-manager', READY)], [0, 0], 'critical care manager');
  assert.equal(await undoCount('ops-manager', '.mod-critical-care [data-test="undo"]'), 0, 'operations manager (read only)');
  // And the command agrees with the buttons: each of those refused, nothing changed.
  assert.equal(await refusal(page, 'ospeli_critcare_undo', { seq: readySeq }, 'bed-manager'), 'forbidden', 'coordinator may not undo ready');
  assert.equal(await refusal(page, 'ospeli_critcare_undo', { seq: leftSeq }, 'cc-manager'), 'forbidden', 'manager may not undo left');
  assert.equal(await refusal(page, 'ospeli_critcare_undo', { seq: leftSeq }, 'ops-manager'), 'forbidden', 'read-only role may not undo');
  b = await board(page);
  assert.equal(b.beds.find((x) => x.id === a.id).code, null, 'still left');
  assert.ok(b.beds.find((x) => x.id === c.id).readyAt, 'still ready');
  // The coordinator's own Undo works by a tap (the old red, test 7 of the first file, from the other side).
  await go(page, 'bed-manager', 'stepdown'); await go(page, 'bed-manager', 'unit');
  await tap(page, JUST);
  assert.equal((await board(page)).beds.find((x) => x.id === a.id).code, a.code, 'the coordinator undid the "left"');
  assert.doesNotMatch(await page.locator('body').textContent(), /cannot run/, 'no refusal shown');
  // After 10 minutes the Undo is gone for everyone, and the command says it is too late.
  await page.clock.setFixedTime(new Date(Date.parse(CLOCK) + 11 * MIN));
  assert.equal(await undoCount('cc-nic', READY), 0, 'no Undo after 10 minutes');
  assert.equal(await refusal(page, 'ospeli_critcare_undo', { seq: readySeq }, 'cc-nic'), 'conflict', 'too late');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- the tiles from a hand-built log
// The example's critical care history is taken out and replaced by one day built here by hand. The
// example site is 4 hours behind UTC (UTC-4), so 14:00 there is 18:00 UTC. Times below are UTC.
//  A pc-09001 ED: referred 19 Nov 00:00, Bed 1 02:00, ready 10:00, ward bed asked 10:30, left to a ward 14:00 (10:00 site)
//  B pc-09002 theatres: referred 01:00, Bed 2 01:30, ready 12:00, left to a ward 20 Nov 03:00 (23:00 site: out of hours)
//  C pc-09003 ward: referred 03:00, turned away (no bed) 05:00
//  D pc-09004 ED: referred 04:00, Bed 3 08:00, transfer out (no staff) 20:00
//  E pc-09005 ED: referred 06:00, Bed 4 06:00, left to a ward 20 Nov 10:30 (06:30 site: out of hours), no "ready"
//  F pc-09006 ED: referred 07:00, Bed 6 07:30, ready 09:00, left to a ward 11:00, that "left" UNDONE at 11:05: still in Bed 6
//  Bed 5 not staffed 00:00 to 12:00; Bed 8 closed 00:00 to 06:00.
// Worked out by hand, at 20 Nov 18:00 UTC over the last 30 days:
//  Occupancy: occupied A 12 + B 25.5 + D 12 + E 28.5 + F 34.5 = 112.5 bed-hours; open 8 x 720 - 6 = 5754 -> 2%;
//    staffed 5754 - 12 = 5742 -> 2%.
//  Step-down delay: A 4 h, B 15 h -> median 9.5 h; 2 timed; 1 over 4 h (B; A is not over); 1 with no ready (E).
//  Out of hours: B and E of A, B, E -> 2 of 3 -> 67%.
//  Turned away: C, 1 of 1 + 5 admitted = 6 -> 17%; 1 transfer out for no staff (D).
//  Wait for a bed: A 2, B 0.5, D 4, E 0, F 0.5 -> median 0.5 h; 5 admissions.
const HAND = {
  'cc-occupancy': { value: '2%', more: 'Over staffed beds: 2%' },
  'cc-step-down-delay': { value: '9.5 h', more: '2 moves to a ward timed; 1 over 4 h; 1 with no "ready" recorded (left out).' },
  'cc-out-of-hours': { value: '67%', more: '2 of 3 moves to a ward.' },
  'cc-turned-away': { value: '17%', more: '1 turned away of 6. Transfers out for no bed or no staff: 1.' },
  'cc-bed-wait': { value: '0.5 h', more: '5 admissions.' },
};
test('the board\'s five tiles equal numbers worked out by hand from a small event log, with an undone step in it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-manager', 'board');
  const offset = await page.evaluate(async () => (await window.ospeli.core.listEntities('site')).find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes);
  assert.equal(offset, -240, 'the example site is UTC-4 (the hand numbers depend on it)');
  const result = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const data = await core.exportData();
    const ccCodes = new Set(data.events.filter((e) => e.type === 'code.opened' && e.data?.kind === 'critical-care-stay').map((e) => e.subject));
    const kept = data.events.filter((e) => !e.type.startsWith('critcare.') && !ccCodes.has(e.subject));
    const T = (d, hm) => `2026-11-${d}T${hm}:00.000Z`;
    const ev = (type, subject, at, d = null) => ({ type, subject, actorRole: 'cc-nic', at, recordedAt: at, data: d });
    const opened = (c, service, at) => ({ type: 'code.opened', subject: c, actorRole: 'cc-nic', at, recordedAt: at, data: { kind: 'critical-care-stay', service, source: 'referral' } });
    const hand = [
      ev('critcare.bed-unstaffed', 'ccu-bed-05', T(19, '00:00')), ev('critcare.bed-closed', 'ccu-bed-08', T(19, '00:00'), { reason: 'equipment' }),
      opened('pc-09001', 'ed', T(19, '00:00')), opened('pc-09002', 'theatres', T(19, '01:00')),
      ev('critcare.admitted', 'pc-09002', T(19, '01:30'), { bedId: 'ccu-bed-02' }), ev('critcare.admitted', 'pc-09001', T(19, '02:00'), { bedId: 'ccu-bed-01' }),
      opened('pc-09003', 'ward', T(19, '03:00')), opened('pc-09004', 'ed', T(19, '04:00')), ev('critcare.referral-ended', 'pc-09003', T(19, '05:00'), { reason: 'no-bed' }),
      opened('pc-09005', 'ed', T(19, '06:00')), ev('critcare.admitted', 'pc-09005', T(19, '06:00'), { bedId: 'ccu-bed-04' }), ev('critcare.bed-reopened', 'ccu-bed-08', T(19, '06:00')),
      opened('pc-09006', 'ed', T(19, '07:00')), ev('critcare.admitted', 'pc-09006', T(19, '07:30'), { bedId: 'ccu-bed-06' }),
      ev('critcare.admitted', 'pc-09004', T(19, '08:00'), { bedId: 'ccu-bed-03' }), ev('critcare.ready', 'pc-09006', T(19, '09:00'), { bedId: 'ccu-bed-06' }),
      ev('critcare.ready', 'pc-09001', T(19, '10:00'), { bedId: 'ccu-bed-01' }), ev('critcare.ward-bed-asked', 'pc-09001', T(19, '10:30'), { bedId: 'ccu-bed-01', wardId: 'ward-a1' }),
      ev('critcare.left', 'pc-09006', T(19, '11:00'), { bedId: 'ccu-bed-06', destination: 'ward', wardId: 'ward-a1' }),
      ev('critcare.ready', 'pc-09002', T(19, '12:00'), { bedId: 'ccu-bed-02' }), ev('critcare.bed-staffed', 'ccu-bed-05', T(19, '12:00')),
      ev('critcare.left', 'pc-09001', T(19, '14:00'), { bedId: 'ccu-bed-01', destination: 'ward', wardId: 'ward-a1' }),
      ev('critcare.left', 'pc-09004', T(19, '20:00'), { bedId: 'ccu-bed-03', destination: 'transfer-out', reason: 'no-staff' }),
      ev('critcare.left', 'pc-09002', T(20, '03:00'), { bedId: 'ccu-bed-02', destination: 'ward', wardId: 'ward-a2' }),
      ev('critcare.left', 'pc-09005', T(20, '10:30'), { bedId: 'ccu-bed-04', destination: 'ward', wardId: 'ward-a1' }),
    ];
    // One log in time order, numbered again from 1 (a real log is in time order: each step is saved at "now").
    const undoF = { type: 'critcare.undone', subject: 'pc-09006', actorRole: 'cc-nic', at: T(19, '11:05'), recordedAt: T(19, '11:05'), data: { seq: null } };
    const events = [...kept, ...hand, undoF].map((e) => ({ ...e }))
      .map((e, n) => [e, n]).sort(([a, n], [b, m]) => (a.at < b.at ? -1 : a.at > b.at ? 1 : n - m)).map(([e]) => e);
    events.forEach((e, n) => { e.seq = n + 1; });
    const u = events.find((e) => e.type === 'critcare.undone');
    u.data = { seq: events.find((e) => e.type === 'critcare.left' && e.subject === 'pc-09006').seq };
    await core.importData({ ...data, events }, 'system');
    return { removed: data.events.length - kept.length, events: events.length };
  });
  assert.ok(result.removed > 0, 'the example\'s own critical care history was taken out');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await go(page, 'cc-manager', 'unit');
  await go(page, 'cc-manager', 'board');
  assert.deepEqual(await tiles(page), HAND, 'every tile equals the hand-worked number');
  // The board now: F is back in Bed 6, still ready (the undone "left" is left out); nobody else.
  const b = await board(page);
  assert.deepEqual(b.beds.filter((x) => x.code).map((x) => [x.id, x.code, !!x.readyAt]), [['ccu-bed-06', 'pc-09006', true]]);
  assert.deepEqual(b.ready.map((x) => x.code), ['pc-09006']);
  assert.deepEqual(errors, []);
  await context.close();
});
