// Health records (module records, area C5): review blockers 3 to 7 of ospeli/ospeli#313 on the
// screen, as tests that fail until they are fixed (Swarm lane C run 7, 4 Dec 2026). Blockers 1 to 3
// on the measures are also in tests/unit/records-313.test.mjs. Operations only: where a folder is,
// requests for it and the filing backlog; never what is in a folder. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const MIN = 60e3; const DAY = 24 * 60 * MIN;
const fo = (n) => `fo-${String(n).padStart(5, '0')}`;

async function go(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mod-records');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/records') location.hash = '#/me';
    location.hash = '#/records';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.mod-records'); return x && x.isConnected && !x.dataset.stale && x.dataset.role === r && Number(x.dataset.drawn || 0) > 0 && x.querySelector('[data-test="waiting"], [data-test="counts"]'); }, role);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-records')?.dataset.drawn || 0));
async function tap(page, sel, { scroll = true } = {}) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  if (scroll) await l.scrollIntoViewIfNeeded();
  await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sel);
  await l.tap();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-records')?.dataset.drawn || 0) > was, n);
}
async function find(page, number) {
  await page.locator('.mod-records [data-test="folder-input"]').first().fill(String(number));
  await tap(page, '.mod-records [data-test="find"]');
  await page.waitForSelector(`.mod-records [data-test="folder"][data-folder="${fo(number)}"]`);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const waiting = async (page) => (await cmd(page, 'ospeli_records_requests', { limit: 200 }, 'records-clerk')).requests;
// Where a button sits now, against the screen and the dock, with no scrolling.
const placeOf = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('#dock');
  const d = dock && dock.getClientRects().length ? dock.getBoundingClientRect() : null;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), screen: window.innerHeight, dockTop: d ? Math.round(d.top) : null, dockBottom: d ? Math.round(d.bottom) : null };
}, sel);

test('#313 blocker 5: phone, clerk at 390 by 844: after tapping the place that asked, Save is fully visible above the dock with no scroll', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const r = (await waiting(page)).find((x) => x.folderState === 'filed');
  await find(page, Number(r.folder.slice(3)));
  await tap(page, '[data-test="send-open"]');
  const pick = `[data-test="send-form"] [data-test="pick-${r.to}"]`;
  if (await page.locator(`${pick}[aria-pressed="true"]`).count() === 0) await tap(page, pick);
  const p = await placeOf(page, '[data-test="save-sent"]');
  const limit = p.dockTop ?? p.screen;
  assert.ok(p.top >= 0 && p.bottom <= limit, `DEFECT (#313 blocker 5): after picking the place that asked, Save is at ${p.top} to ${p.bottom} px; the screen ends at ${p.screen} px and the dock starts at ${p.dockTop} px. The clerk has to scroll past the other places to find it.`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#313 blocker 5: when one place asked for the folder, that place is picked already in "Sent to"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const all = await waiting(page);
  const one = all.find((x) => x.folderState === 'filed' && all.filter((y) => y.folder === x.folder).length === 1);
  assert.ok(one, 'a folder on the shelf asked for by one place');
  await find(page, Number(one.folder.slice(3)));
  await tap(page, '[data-test="send-open"]');
  const save = page.locator('[data-test="save-sent"]');
  assert.equal(await page.locator(`[data-test="send-form"] [data-test="pick-${one.to}"]`).getAttribute('aria-pressed'), 'true',
    `DEFECT (#313 blocker 5): one place asked for the folder, but "Sent to" opens with nothing picked (Save says "${(await save.textContent()).trim()}").`);
  assert.equal(await save.isDisabled(), false);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#313 blocker 6: phone, manager at 390 by 844: the first "Open Folder" button is clear of the dock', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-manager');
  await page.evaluate(() => window.scrollTo(0, 0));
  const p = await placeOf(page, '.mod-records [data-test="waiting"] [data-test^="open-fo-"]');
  assert.ok(p, 'an "Open Folder" button in the waiting list');
  const under = p.dockTop != null && p.bottom > p.dockTop && p.top < p.dockBottom;
  assert.ok(!under, `DEFECT (#313 blocker 6): the first "Open Folder" button is at ${p.top} to ${p.bottom} px and the dock covers ${p.dockTop} to ${p.dockBottom} px: it sits under the dock.`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('#313 blocker 7: "Cancel request" looks secondary to "Open Folder" beside it, and asks to confirm before it cancels', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const r = (await waiting(page))[0];
  const row = `.mod-records [data-test="waiting"] [data-request="${r.request}"]`;
  const looks = await page.evaluate((s) => {
    const css = (el) => { const c = getComputedStyle(el); return [c.backgroundColor, c.color, c.borderTopColor, c.borderTopStyle, c.borderTopWidth, c.fontWeight, c.textDecorationLine, c.fontSize].join(' | '); };
    const row = document.querySelector(s);
    return { open: css(row.querySelector('[data-test^="open-fo-"]')), cancel: css(row.querySelector('[data-test="cancel-open"]')) };
  }, row);
  assert.notEqual(looks.cancel, looks.open, `DEFECT (#313 blocker 7): "Cancel request" and "Open Folder" look the same on every card (both: ${looks.open}).`);
  // The confirm step: the first tap only asks why; the request still waits until Save.
  await tap(page, `${row} [data-test="cancel-open"]`);
  assert.ok(await page.locator(`${row} [data-test="save-cancel"]`).isDisabled(), 'Save waits for a reason');
  assert.ok((await waiting(page)).some((x) => x.request === r.request), 'nothing cancelled by the first tap');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#313 blocker 4: a request for a folder marked "cannot find" leaves the waiting count, and the place that asked sees "Not available"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  const asked = new Set((await waiting(page)).map((x) => x.folder));
  let n = 1;
  for (; n < 200; n++) {
    if (asked.has(fo(n))) continue;
    const f = await cmd(page, 'ospeli_records_folder_find', { folder: fo(n) }, 'records-clerk').catch(() => null);
    if (f?.state === 'filed') break;
  }
  await cmd(page, 'ospeli_records_request', { folder: fo(n), to: places[0].id }, 'clinic-receptionist');
  const request = (await waiting(page)).find((x) => x.folder === fo(n))?.request;
  assert.ok(request, 'a request made');
  const count = async () => (await cmd(page, 'ospeli_records_overview', { days: 30 }, 'records-manager')).counts.find((c) => c.id === 'waiting').count;
  const before = await count();
  await go(page, 'records-clerk');
  await find(page, n);
  await tap(page, '[data-test="cannot-find"]');
  await page.waitForSelector('[data-test="folder"][data-state="missing"]');
  if ((await waiting(page)).some((x) => x.request === request)) {
    // Not closed by itself: the clerk must be able to close it as "Not available".
    const row = `.mod-records [data-test="waiting"] [data-request="${request}"]`;
    await tap(page, `${row} [data-test="cancel-open"]`);
    const na = page.locator(`${row} .rec-form button`, { hasText: /not available/i });
    assert.ok(await na.count() >= 1, `DEFECT (#313 blocker 4): Folder F${n} is marked "cannot find", its request still waits (count ${before}), and the reasons to close it offer no "Not available": ${(await page.locator(`${row} .rec-form`).textContent()).trim()}`);
    await na.first().tap();
    await tap(page, `${row} [data-test="save-cancel"]`);
  }
  assert.equal(await count(), before - 1, 'the request left the waiting count');
  await go(page, 'clinic-receptionist');
  assert.match(await page.locator('.mod-records').textContent(), new RegExp(`F${n}\\b[^]*Not available|Not available[^]*F${n}\\b`), `DEFECT (#313 blocker 4): the place that asked is not told Folder F${n} is not available.`);
  assert.deepEqual(errors, []);
  await context.close();
});

// Blocker 3 on the screen: the tile counts folders out past a return-by period, with all folders out beside it.
test('#313 blocker 3: the "Folders out longest" tile counts folders out past a return-by period, with all folders out on a second line', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-manager');
  const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-manager');
  const T = Math.floor(Date.parse(await page.evaluate(() => window.ospeli.core.now())) / MIN) * MIN;
  await page.clock.setFixedTime(new Date(T));
  const at = (m) => new Date(T - m).toISOString();
  const ev = (m, type, f, data, role = 'records-clerk') => ({ type, subject: f, actorRole: role, at: at(m), recordedAt: at(m), data });
  // F10 sent to a clinic 10 minutes ago; F11 sent 60 days ago. Nothing else out.
  const hand = [
    ev(90 * DAY, 'records.folder-registered', fo(10), { folder: fo(10), home: 'dept-records' }, 'records-manager'),
    ev(90 * DAY, 'records.folder-registered', fo(11), { folder: fo(11), home: 'dept-records' }, 'records-manager'),
    ev(60 * DAY, 'records.folder-moved', fo(11), { folder: fo(11), from: 'dept-records', to: places[0].id, step: 'sent' }),
    ev(10 * MIN, 'records.folder-moved', fo(10), { folder: fo(10), from: 'dept-records', to: places[0].id, step: 'sent' }),
  ];
  await page.evaluate(async (h) => {
    const core = window.ospeli.core;
    const data = await core.exportData();
    data.events = [...data.events.filter((x) => !x.type.startsWith('records.')), ...h].map((x, i) => ({ ...x, seq: i + 1 }));
    await core.importData(data, 'coo');
  }, hand);
  await page.evaluate(() => { location.hash = '#/me'; });
  await go(page, 'records-manager');
  const tile = page.locator('.mod-records [data-count="out"]');
  const num = (await tile.locator('.rec-stat-num').textContent()).trim();
  assert.equal(num, '1', `DEFECT (#313 blocker 3): the tile shows ${num}: every folder out, including one sent to a clinic 10 minutes ago. Expected 1 (out past a return-by period).`);
  assert.match(await tile.textContent(), /\b2\b[^.]*\bout\b|\bout\b[^.]*\b2\b/i, 'all folders out (2) on a second line');
  assert.deepEqual(errors, []);
  await context.close();
});
