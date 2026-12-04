// Critical care capacity (module critical-care): each persona's whole task, end to end, on a phone.
// Swarm lane C hardening (4 Dec 2026), on top of app-critical-care.test.mjs:
//  - the charge nurse at 360 and 390 px: a new referral into a free bed, ready to step down, a ward
//    bed asked for, left the unit to a ward, Undo puts the patient back, then left again;
//  - the critical care manager on a 360 and 390 px phone: close a bed, Undo, the guide switch;
//  - the patient flow coordinator at 360 px: the step-down tracker, a ward bed asked for, left the unit;
//  - offline: steps saved with no network survive a reload with no network, and Undo works offline;
//  - every measure tile on the board equals a recount made here, independently, from the stored event log.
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

// Open a screen of the module for a role, and wait until it is drawn for that role (waits are asked
// from here, not inside the page, so they still work while the page's clock is paused).
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  // Already there: the address would not change, so go by another screen to have it drawn afresh.
  if (await page.evaluate((s) => location.hash === `#/critical-care/${s}`, screen)) await go(page, role, screen === 'planned' ? 'stepdown' : 'planned');
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await waitUntil(page, ([r, s]) => { const x = document.querySelector('.mod-critical-care'); return !!(x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0); }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await waitUntil(page, (was) => Number(document.querySelector('.mod-critical-care')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const board = (page) => cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');

// Make sure the unit has an open, empty, staffed bed (the history may have it full).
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

// ---- an independent recount of the five measures from the stored event log ----
// Written here from the measure definitions on the tiles, without the module's own code: replay the
// log (undone steps left out), then count. Period: the last 30 days up to the page's clock.
const BED_IDS = Array.from({ length: 8 }, (_, i) => `ccu-bed-${String(i + 1).padStart(2, '0')}`);
const FROM = new Set(['ed', 'theatres', 'ward', 'other-hospital']);
const DESTS = new Set(['ward', 'transfer-out', 'other']);
const TRANSFER = new Set(['no-bed', 'no-staff', 'specialist-care', 'other']);
const ENDS = new Set(['no-bed', 'no-staff', 'not-needed', 'other']);
const CAPACITY = new Set(['no-bed', 'no-staff']);
const med = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function recount(log, nowIso, offsetMinutes) {
  const now = Date.parse(nowIso);
  const since = now - 30 * DAY; const until = now + 1;
  const inP = (iso) => iso != null && Date.parse(iso) >= since && Date.parse(iso) < until;
  const undone = new Set(log.filter((e) => e.type === 'critcare.undone').map((e) => e.data?.seq));
  const steps = log.filter((e) => (e.type.startsWith('critcare.') || e.type === 'code.opened' || e.type === 'code.closed') && !undone.has(e.seq)).sort((a, b) => a.seq - b.seq);
  const beds = new Map(BED_IDS.map((id) => [id, { closed: false, staffed: true, code: null }]));
  const stays = new Map();
  let last = since; let occ = 0; let open = 0; let staffed = 0;
  const accrue = (t) => {
    const a = Math.max(last, since); const z = Math.min(t, until);
    if (z > a) for (const b of beds.values()) { if (b.closed) continue; const hrs = (z - a) / HOUR; open += hrs; if (b.staffed) staffed += hrs; if (b.code) occ += hrs; }
    last = Math.max(last, t);
  };
  for (const e of steps) {
    accrue(Date.parse(e.at));
    const d = e.data || {}; const bed = beds.get(e.subject); const st = stays.get(e.subject);
    if (e.type === 'code.opened' && d.kind === 'critical-care-stay' && FROM.has(d.service) && !st) stays.set(e.subject, { state: 'waiting', referredAt: e.at, bedId: null });
    else if (e.type === 'code.closed' && st?.state === 'waiting') Object.assign(st, { state: 'ended', endedAt: e.at, endReason: 'closed' });
    else if (e.type === 'critcare.bed-staffed' && bed) bed.staffed = true;
    else if (e.type === 'critcare.bed-unstaffed' && bed) bed.staffed = false;
    else if (e.type === 'critcare.bed-closed' && bed && !bed.closed && !bed.code) bed.closed = true;
    else if (e.type === 'critcare.bed-reopened' && bed) bed.closed = false;
    else if (e.type === 'critcare.admitted') {
      const b = beds.get(d.bedId);
      if (st?.state === 'waiting' && b && !b.closed && !b.code) { Object.assign(st, { state: 'in-unit', bedId: d.bedId, admittedAt: e.at }); b.code = e.subject; }
    } else if (e.type === 'critcare.ready' && st?.state === 'in-unit' && !st.readyAt) st.readyAt = e.at;
    else if (e.type === 'critcare.ready-withdrawn' && st?.state === 'in-unit') st.readyAt = null;
    else if (e.type === 'critcare.left' && st?.state === 'in-unit') {
      const b = beds.get(st.bedId); if (b && b.code === e.subject) b.code = null;
      Object.assign(st, { state: 'left', leftAt: e.at, destination: DESTS.has(d.destination) ? d.destination : 'other', reason: d.destination === 'transfer-out' && TRANSFER.has(d.reason) ? d.reason : null });
    } else if (e.type === 'critcare.referral-ended' && st?.state === 'waiting') Object.assign(st, { state: 'ended', endedAt: e.at, endReason: ENDS.has(d.reason) ? d.reason : 'other' });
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

// Hold the page's clock at one moment (timers keep running), draw the board again, and check each
// tile against the recount at that same moment. Later steps are saved at that held time.
async function tilesMatchTheLog(page, role, where) {
  const t = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date(t + 30e3));
  await go(page, role, 'unit');
  await go(page, role, 'board');
  const { log, nowIso, offset } = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const sites = await core.listEntities('site');
    return { log: await core.events(), nowIso: core.now(), offset: sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0 };
  });
  const want = recount(log, nowIso, offset);
  const shown = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.mod-critical-care [data-kpi]')].map((li) => [li.dataset.kpi,
    { value: li.querySelector('.cc-kpi-value').textContent, more: li.querySelector(':scope > p.meta')?.textContent ?? null }])));
  assert.deepEqual(Object.keys(shown).sort(), Object.keys(want).sort(), `${where}: five tiles`);
  for (const id of Object.keys(want)) assert.deepEqual(shown[id], want[id], `${where}: tile ${id} equals the recount from the event log`);
  return want;
}

// Wait for the offline copy (the service worker controls the page), as the clinics and shell tests do.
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

for (const width of [360, 390]) {
  test(`the charge nurse at ${width} px: new referral into a free bed, ready to step down, ward bed asked, left to a ward, Undo, left again; the tiles match the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: true });
    await go(page, 'cc-nic', 'unit');
    const free = await freeBed(page);
    await go(page, 'cc-nic', 'stepdown'); await go(page, 'cc-nic', 'unit'); // draw again after the set-up
    const before = await board(page);
    // 1. A new referral from the emergency department, by taps only.
    await tap(page, '[data-test="new-referral-open"]');
    await tap(page, '[data-test="new-referral"] [data-test="pick-ed"]');
    assert.match(await page.locator('[data-test="save-referral"]').textContent(), /Add referral from emergency department/);
    await tap(page, '[data-test="save-referral"]');
    let b = await board(page);
    assert.equal(b.referrals.length, before.referrals.length + 1, 'one more referral waiting');
    const code = b.referrals.find((x) => x.from === 'ed' && !before.referrals.some((y) => y.code === x.code)).code;
    // 2. Into the free bed.
    await tap(page, `[data-code="${code}"] [data-test="referral-open"]`);
    await tap(page, `[data-code="${code}"] [data-test="pick-${free.id}"]`);
    await tap(page, `[data-code="${code}"] [data-test="save-admit"]`);
    b = await board(page);
    assert.equal(b.beds.find((x) => x.id === free.id).code, code, 'the patient is in the bed');
    assert.equal(b.counts.occupied, before.counts.occupied + 1);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll after admitting');
    // 3. Ready to step down (the team's decision, recorded), then a ward bed asked for on Ward A1.
    await tap(page, `[data-bed="${free.id}"] [data-test="ready"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="ward-open"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-ward-a1"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="save-ward"]`);
    b = await board(page);
    const ready = b.ready.find((x) => x.code === code);
    assert.ok(ready, 'on the step-down list');
    assert.equal(ready.wardId, 'ward-a1');
    assert.match(await page.locator(`[data-bed="${free.id}"] .cc-ready-line`).textContent(), /Ready to step down since .* ward bed asked: Ward A1/);
    // The step-down tracker shows it.
    await go(page, 'cc-nic', 'stepdown');
    assert.match(await page.locator(`[data-test="stepdown"] [data-code="${code}"]`).textContent(), /Ward bed asked for: Ward A1/);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the tracker');
    const m0 = await cmd(page, 'ospeli_critcare_measures', { days: 30 }, 'cc-nic');
    const n0 = m0.kpis.find((k) => k.id === 'cc-step-down-delay').n;
    // 4. Left the unit to Ward A1.
    await go(page, 'cc-nic', 'unit');
    await tap(page, `[data-bed="${free.id}"] [data-test="left-open"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-ward"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-ward-a1"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="save-left"]`);
    b = await board(page);
    assert.equal(b.beds.find((x) => x.id === free.id).code, null, 'the bed is free');
    assert.equal((await cmd(page, 'ospeli_critcare_measures', { days: 30 }, 'cc-nic')).kpis.find((k) => k.id === 'cc-step-down-delay').n, n0 + 1, 'the move is counted');
    // 5. Undo the move from "Just saved": the patient is back in the same bed, still ready, ward still asked.
    const row = page.locator('[data-test="recent"] li', { hasText: b.recent.find((r) => r.code === code).label });
    assert.match(await row.locator('[data-test="undo"]').textContent(), /Undo: left the unit/);
    await tap(page, `[data-test="recent"] li:has-text("${b.recent.find((r) => r.code === code).label}") [data-test="undo"]`);
    b = await board(page);
    const back = b.beds.find((x) => x.id === free.id);
    assert.deepEqual([back.code, back.wardId, !!back.readyAt], [code, 'ward-a1', true], 'undone: back in the bed, ready, ward asked');
    assert.equal(b.counts.occupied, before.counts.occupied + 1);
    assert.equal((await cmd(page, 'ospeli_critcare_measures', { days: 30 }, 'cc-nic')).kpis.find((k) => k.id === 'cc-step-down-delay').n, n0, 'the measure is worked out again without the move');
    const log = await page.evaluate(() => window.ospeli.core.events({ type: ['critcare.left', 'critcare.undone'] }));
    assert.ok(log.some((e) => e.type === 'critcare.left' && e.subject === code) && log.some((e) => e.type === 'critcare.undone' && e.subject === code), 'the step and the undo both stay in the record');
    await tilesMatchTheLog(page, 'cc-nic', `${width} px after Undo`);
    // 6. Left again, for real this time: the tiles still match the log.
    await go(page, 'cc-nic', 'unit');
    await tap(page, `[data-bed="${free.id}"] [data-test="left-open"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-ward"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-ward-a1"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="save-left"]`);
    await tilesMatchTheLog(page, 'cc-nic', `${width} px after the move`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the board');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the charge nurse offline at 390 px: a referral, into a bed and a bed not staffed, saved with no network, survive a reload with no network; Undo works offline', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  await offlineReady(page);
  const free = await freeBed(page);
  await go(page, 'cc-nic', 'stepdown');
  await context.setOffline(true);
  await go(page, 'cc-nic', 'unit');
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'the phone has no network');
  const before = await board(page);
  // A referral from theatres into the free bed, then another empty bed marked not staffed.
  await tap(page, '[data-test="new-referral-open"]');
  await tap(page, '[data-test="new-referral"] [data-test="pick-theatres"]');
  await tap(page, '[data-test="save-referral"]');
  let b = await board(page);
  const code = b.referrals.find((x) => x.from === 'theatres' && !before.referrals.some((y) => y.code === x.code)).code;
  await tap(page, `[data-code="${code}"] [data-test="referral-open"]`);
  await tap(page, `[data-code="${code}"] [data-test="pick-${free.id}"]`);
  await tap(page, `[data-code="${code}"] [data-test="save-admit"]`);
  b = await board(page);
  const other = b.beds.find((x) => !x.closed && !x.code && x.staffed && x.id !== free.id) || b.beds.find((x) => !x.closed && x.staffed && x.id !== free.id);
  await tap(page, `[data-bed="${other.id}"] [data-test="staffed"]`);
  b = await board(page);
  const counts = b.counts;
  // Reload with no network: the steps are still there, on the screen and in the record.
  await reloadOffline(page, 'cc-nic', 'unit');
  b = await board(page);
  assert.deepEqual(b.counts, counts, 'the counts survive the reload');
  assert.equal(b.beds.find((x) => x.id === free.id).code, code, 'the patient is still in the bed');
  assert.match(await page.locator(`[data-bed="${free.id}"] .cc-state`).textContent(), new RegExp(b.beds.find((x) => x.id === free.id).label));
  assert.equal(await page.locator(`[data-bed="${other.id}"] [data-test="staffed"]`).textContent(), 'Staffed: No');
  const kept = await page.evaluate((c) => window.ospeli.core.events({ subject: c }), code);
  assert.deepEqual(kept.map((e) => e.type).filter((t) => t !== 'code.stage'), ['code.opened', 'critcare.admitted'], 'the record kept both steps');
  // Undo the admission, offline: the patient is waiting for a bed again, and that survives a reload too.
  assert.match(await page.locator(`[data-bed="${free.id}"] [data-test="undo"]`).textContent(), /Undo: in this bed/);
  await tap(page, `[data-bed="${free.id}"] [data-test="undo"]`);
  await reloadOffline(page, 'cc-nic', 'unit');
  b = await board(page);
  assert.equal(b.beds.find((x) => x.id === free.id).code, null, 'the bed is free again');
  assert.ok(b.referrals.some((x) => x.code === code), 'the patient is waiting for a bed again');
  assert.equal(b.counts.occupied, counts.occupied - 1);
  assert.ok(await noSideways(page) <= 0);
  await tilesMatchTheLog(page, 'cc-nic', 'offline after the reload');
  await context.setOffline(false);
  assert.deepEqual(netErrors(errors), []);
  await context.close();
});

for (const width of [360, 390]) {
  test(`the critical care manager on a ${width} px phone: the board's tiles match the log, close a bed and Undo, the guide off survives an offline reload`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: true });
    await go(page, 'cc-manager', 'board');
    await offlineReady(page);
    await tilesMatchTheLog(page, 'cc-manager', `${width} px first look`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the board');
    // Close an empty bed for an equipment fault, then Undo it.
    const free = await freeBed(page);
    await go(page, 'cc-manager', 'unit');
    const closedBefore = (await board(page)).counts.closed;
    await tap(page, `[data-bed="${free.id}"] [data-test="close-open"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="pick-equipment"]`);
    await tap(page, `[data-bed="${free.id}"] [data-test="save-close"]`);
    assert.equal((await board(page)).counts.closed, closedBefore + 1, 'closed');
    assert.match(await page.locator(`[data-bed="${free.id}"] .cc-state`).textContent(), /Closed: Equipment fault/);
    await tilesMatchTheLog(page, 'cc-manager', `${width} px with a bed closed`);
    await go(page, 'cc-manager', 'unit');
    await tap(page, `[data-bed="${free.id}"] [data-test="undo"]`);
    assert.equal((await board(page)).counts.closed, closedBefore, 'undone');
    assert.equal(await page.locator(`[data-bed="${free.id}"] .cc-state`).textContent(), 'Free');
    // The guide off, then a reload with no network: still off, no suggestion shown, the tiles still match.
    await go(page, 'cc-manager', 'board');
    if (/on/.test(await page.locator('[data-test="guide"] h2').textContent())) await tap(page, '[data-test="guide-switch"]');
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /Guide: off/);
    await context.setOffline(true);
    await reloadOffline(page, 'cc-manager', 'board');
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /Guide: off/, 'the switch survives an offline reload');
    assert.equal(await page.locator('[data-test="guide"] .cc-sugg').count(), 0, 'no suggestion with the guide off');
    await tilesMatchTheLog(page, 'cc-manager', `${width} px offline`);
    await tap(page, '[data-test="guide-switch"]');
    assert.match(await page.locator('[data-test="guide"] h2').textContent(), /Guide: on/);
    assert.ok(await noSideways(page) <= 0);
    await context.setOffline(false);
    assert.deepEqual(netErrors(errors), []);
    await context.close();
  });
}

test('the patient flow coordinator at 360 px: the step-down tracker longest first, a ward bed asked for, left the unit to that ward; the tiles match the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 800, clock: CLOCK, touch: true });
  await go(page, 'bed-manager', 'stepdown');
  // Make sure someone is ready to step down (the charge nurse records the team's decision).
  let b = await board(page);
  if (!b.ready.length) { const occ = b.beds.find((x) => x.code && !x.readyAt); await cmd(page, 'ospeli_critcare_mark_ready', { code: occ.code }, 'cc-nic'); }
  await go(page, 'bed-manager', 'unit'); await go(page, 'bed-manager', 'stepdown');
  b = await board(page);
  const rows = await page.locator('[data-test="stepdown"] > li').evaluateAll((ls) => ls.map((l) => l.dataset.code));
  assert.deepEqual(rows, b.ready.map((x) => x.code), 'the tracker lists everyone ready, longest wait first');
  const waits = b.ready.map((x) => x.waitMinutes);
  assert.deepEqual(waits, [...waits].sort((x, y) => y - x));
  const who = b.ready[0];
  const ward = b.wards.find((w) => w.id !== who.wardId);
  await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="ward-open"]`);
  await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="pick-${ward.id}"]`);
  await tap(page, `[data-test="stepdown"] [data-code="${who.code}"] [data-test="save-ward"]`);
  assert.match(await page.locator(`[data-test="stepdown"] [data-code="${who.code}"]`).textContent(), new RegExp(`Ward bed asked for: ${ward.name.replace(/[()]/g, '\\$&')}`));
  assert.ok(await noSideways(page) <= 0);
  // Left the unit to that ward, on the unit screen.
  await go(page, 'bed-manager', 'unit');
  await tap(page, `[data-bed="${who.bedId}"] [data-test="left-open"]`);
  await tap(page, `[data-bed="${who.bedId}"] [data-test="pick-ward"]`);
  await tap(page, `[data-bed="${who.bedId}"] [data-test="pick-${ward.id}"]`);
  await tap(page, `[data-bed="${who.bedId}"] [data-test="save-left"]`);
  b = await board(page);
  assert.equal(b.beds.find((x) => x.id === who.bedId).code, null, 'the bed is free');
  assert.ok(!b.ready.some((x) => x.code === who.code), 'off the step-down list');
  await tilesMatchTheLog(page, 'bed-manager', '360 px after the move');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the patient flow coordinator can undo a "left the unit" they recorded by mistake', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'bed-manager', 'unit');
  const b = await board(page);
  const occ = b.beds.find((x) => x.code);
  await cmd(page, 'ospeli_critcare_record_left', { code: occ.code, destination: 'other' }, 'bed-manager');
  await go(page, 'bed-manager', 'stepdown'); await go(page, 'bed-manager', 'unit');
  // The coordinator may record "left the unit", so a mistaken tap should be theirs to put right:
  // an Undo they can see and that works (a role that cannot run a command must not see its button).
  const undo = page.locator(`[data-test="recent"] [data-test="undo"]`).first();
  assert.equal(await undo.count(), 1, 'the coordinator sees Undo for the step they just saved');
  await tap(page, `[data-test="recent"] [data-test="undo"]`);
  assert.equal((await board(page)).beds.find((x) => x.id === occ.id).code, occ.code, 'after Undo the patient is back in the bed');
  assert.deepEqual(errors, []);
  await context.close();
});
