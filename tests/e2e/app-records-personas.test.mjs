// Health records and information (module records, area C5, slice 1): the personas' whole task, end
// to end (Swarm lane C test hardening, 4 Dec 2026). Adds what app-records.test.mjs does not cover:
//   - offline: a "sent to" and a request made with no network are still there after a reload with
//     no network;
//   - Undo takes back a wrong "passed on" (sent to the wrong place; sent to the place that asked,
//     but the wrong folder, which closed a request: the request waits again, its clock untouched);
//   - a wrong request step: a request asked for by mistake is taken back with Cancel and leaves the
//     measure; a request cancelled by mistake can be put back (Undo) with its first clock;
//   - the manager's four counts and Record retrieval time on the screen equal a recount, done here
//     without the module's code, of a hand-built event log whose answers are also worked out by hand
//     (at 390 px by touch and at 1280 px);
//   - the records clerk's full task on a 360 px and a 390 px touch phone: the oldest request sent,
//     the folder back and filed, a folder that cannot be found then found and filed, a folder asked
//     for someone; targets 44 px, text 15 px, no sideways scroll, no console error.
// Operations only: where a folder is, never what is in it. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { fmtWait } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const MIN = 60e3; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const netNoise = (errors) => errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e));
const fo = (n) => `fo-${String(n).padStart(5, '0')}`;
const rq = (n) => `rq-${String(n).padStart(5, '0')}`;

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
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sel);
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-records')?.dataset.drawn || 0) > was, n);
}
async function find(page, number) {
  await page.locator('.mod-records [data-test="folder-input"]').first().fill(String(number));
  await tap(page, '.mod-records [data-test="find"]');
  await page.waitForSelector(`.mod-records [data-test="folder"][data-folder="${fo(number)}"]`);
}
const said = (page, re) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('.mod-records [data-test="said"]')?.textContent || ''), re.source);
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
  return [...new Set(out)].slice(0, 10);
});
// Nothing covers the button where a thumb would tap it (the dock, a bar).
const notCovered = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return `${s}: not found`;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit && (el === hit || el.contains(hit)) ? true : `${s}: covered by ${hit?.tagName}.${hit?.className}`;
}, sel);
const waiting = async (page) => (await cmd(page, 'ospeli_records_requests', { limit: 200 }, 'records-clerk')).requests;
const kpi = async (page) => (await cmd(page, 'ospeli_records_overview', { days: 30 }, 'records-manager')).kpis[0];
const placeName = (places, id) => places.find((p) => p.id === id)?.name;

test('offline: a "sent to" and a request made with no network are still there after a reload with no network', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForSelector('html[data-ready="true"]');
  await go(page, 'records-clerk');
  const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  const [p, q] = [places[0], places[1]];
  await context.setOffline(true);
  // A move: Folder F2 (on the shelf, never asked for) sent to the first place.
  await find(page, 2);
  await tap(page, '[data-test="send-open"]');
  await tap(page, `[data-test="send-form"] [data-test="pick-${p.id}"]`);
  await tap(page, '[data-test="save-sent"]');
  await said(page, /Saved\./);
  // A request: Folder F1 asked for at the second place, for someone, from the clerk's own screen.
  await page.locator('.mod-records [data-test="ask-more"] summary').tap();
  await page.locator('.mod-records [data-test="ask-folder"]').fill('1');
  await tap(page, `.mod-records [data-test="ask-to-${q.id}"]`);
  await tap(page, '.mod-records [data-test="save-ask"]');
  await page.waitForFunction((f) => !!document.querySelector(`.mod-records [data-test="waiting"] [data-folder="${f}"]`), fo(1));
  const count = await page.evaluate(() => window.ospeli.core.eventCount());
  // A reload with no network.
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await go(page, 'records-clerk');
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), count, 'every event is still there');
  const row = page.locator(`.mod-records [data-test="waiting"] [data-folder="${fo(1)}"]`);
  assert.equal(await row.count(), 1, 'the request made offline is still waiting');
  assert.match(await row.textContent(), new RegExp(`Folder F1 to ${q.name.replace(/[()]/g, '.')}`));
  await find(page, 2);
  assert.match(await page.locator('[data-test="folder"] [data-test="now"]').textContent(), new RegExp(`Now: ${p.name.replace(/[()]/g, '.')}`), 'the move made offline is still there');
  assert.equal(await page.locator('[data-test="folder"]').getAttribute('data-state'), 'out');
  assert.deepEqual(netNoise(errors), []);
  await context.close();
});

test('Undo takes back a wrong "passed on": sent to the wrong place; sent to the place that asked but the wrong folder (its request waits again, with its first clock)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  const filed = (await waiting(page)).filter((x) => x.folderState === 'filed');
  assert.ok(filed.length >= 2, 'two requests for folders on the shelf');
  // 1. Sent to the wrong place: the request stays waiting; Undo puts the folder back on the shelf.
  const a = filed[0];
  const wrong = places.find((x) => x.id !== a.to);
  await find(page, Number(a.folder.slice(3)));
  await tap(page, '[data-test="send-open"]');
  await tap(page, `[data-test="send-form"] [data-test="pick-${wrong.id}"]`);
  await tap(page, '[data-test="save-sent"]');
  await said(page, /Saved\./);
  assert.ok((await waiting(page)).some((x) => x.request === a.request), 'sent elsewhere: the request still waits');
  assert.match(await page.locator('[data-test="undo"]').textContent(), new RegExp(`Undo: .*${wrong.name.replace(/[()]/g, '.')}`));
  await tap(page, '[data-test="undo"]');
  await page.waitForSelector('[data-test="folder"][data-state="filed"]');
  assert.match(await page.locator('[data-test="folder"] [data-test="now"]').textContent(), /Now: Health records library/);
  const a2 = (await waiting(page)).find((x) => x.request === a.request);
  assert.equal(a2?.madeAt, a.madeAt, 'the request still waits, with its first clock');
  // 2. The place that asked, but the wrong folder: the request closed; Undo opens it again.
  const b = filed[1];
  const k0 = await kpi(page);
  await find(page, Number(b.folder.slice(3)));
  await tap(page, '[data-test="send-open"]');
  await tap(page, `[data-test="send-form"] [data-test="pick-${b.to}"]`);
  await tap(page, '[data-test="save-sent"]');
  await said(page, /Saved\./);
  assert.ok(!(await waiting(page)).some((x) => x.request === b.request), 'the request closed');
  const k1 = await kpi(page);
  assert.deepEqual([k1.n, k1.open], [k0.n + 1, k0.open - 1]);
  await tap(page, '[data-test="undo"]');
  await page.waitForSelector('[data-test="folder"][data-state="filed"]');
  const b2 = (await waiting(page)).find((x) => x.request === b.request);
  assert.ok(b2, 'the request waits again');
  assert.equal(b2.madeAt, b.madeAt, 'with its first clock');
  const k2 = await kpi(page);
  assert.deepEqual([k2.n, k2.open, k2.value], [k0.n, k0.open, k0.value], 'Record retrieval time is as before');
  assert.match(await page.locator('[data-test="folder"] [data-test="asked"]').textContent(), new RegExp(`Asked for: ${placeName(places, b.to).replace(/[()]/g, '.')}`));
  // Nothing is erased: both moves and both undos stay in the record.
  const log = await page.evaluate(() => window.ospeli.core.events({ type: ['records.folder-moved', 'records.undone'] }));
  assert.equal(log.filter((e) => e.type === 'records.undone' && [a.folder, b.folder].includes(e.data.folder)).length, 2);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a wrong request step: a request asked for by mistake is taken back with Cancel and leaves the measure', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
  const k0 = await kpi(page);
  const n0 = (await waiting(page)).length;
  await page.locator('.mod-records [data-test="ask-more"] summary').tap();
  await page.locator('.mod-records [data-test="ask-folder"]').fill('1');
  await tap(page, `.mod-records [data-test="ask-to-${places[0].id}"]`);
  await tap(page, '.mod-records [data-test="save-ask"]');
  const row = `.mod-records [data-test="waiting"] [data-folder="${fo(1)}"]`;
  await page.waitForSelector(row);
  assert.equal((await waiting(page)).length, n0 + 1);
  await tap(page, `${row} [data-test="cancel-open"]`);
  await tap(page, `${row} [data-test="pick-wrong-folder"]`);
  assert.match(await page.locator(`${row} [data-test="save-cancel"]`).textContent(), /Save: cancel \(wrong folder asked for\)/);
  await tap(page, `${row} [data-test="save-cancel"]`);
  await page.waitForFunction((s) => !document.querySelector(s), row);
  assert.equal((await waiting(page)).length, n0, 'back to the requests there were');
  const k1 = await kpi(page);
  assert.deepEqual([k1.n, k1.open, k1.value], [k0.n, k0.open, k0.value], 'left out of Record retrieval time');
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a wrong request step: a request cancelled by mistake can be put back (Undo) with its first clock', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'records-clerk');
  const r = (await waiting(page))[0]; // the oldest: cancelling it by mistake loses the longest wait
  const row = `.mod-records [data-test="waiting"] [data-request="${r.request}"]`;
  await tap(page, `${row} [data-test="cancel-open"]`);
  await tap(page, `${row} [data-test="pick-not-needed"]`);
  await tap(page, `${row} [data-test="save-cancel"]`);
  await page.waitForFunction((s) => !document.querySelector(s), row);
  // A person sees at once that it was the wrong row. The move screens offer Undo for 10 minutes;
  // the request list should too, and the request should come back with the time it was first asked.
  const undo = page.locator('.mod-records button', { hasText: /^Undo/ });
  assert.ok(await undo.count() >= 1, 'DEFECT: after "Cancel request" no Undo is offered anywhere on the page (view.js waitingList; commands.js ospeli_records_undo takes folder moves only, UNDOABLE in logic.js). Asking again starts a new request with a new clock, so its wait drops out of Record retrieval time.');
  await tap(page, '.mod-records button:has-text("Undo")');
  const back = (await waiting(page)).find((x) => x.request === r.request);
  assert.ok(back, 'the same request waits again');
  assert.equal(back.madeAt, r.madeAt, 'with its first clock');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---- the manager's four counts and Record retrieval time, from a hand-built event log ----
// Fifteen folders, ten requests, times in minutes before "now" (T). Answers worked out by hand:
//   delivered in the last 30 days: R1 30 min, R2 10, R3 50, R4 90, R10 120 (found at the place that
//   asked) → sorted 10, 30, 50, 90, 120: median 50 min, 90th percentile (nearest rank 5 of 5) 120 min,
//   5 delivered. R5 was delivered 40 days ago (outside the period). R8 was cancelled (left out).
//   Still waiting: R6 (120 min), R7 (30 min), R9 (360 min; its folder went to another place) → 3.
//   Out: F3, F6, F7, F13, F15 → 5; oldest F7, sent 40 days less 200 min ago → 39 whole days.
//   Filing backlog: F4 (back 24 h ago), F12 (found in the library 20 h ago) → 2; oldest F4, 24 h 00 min.
//   Missing: F11 (marked 4 days ago) → 1; oldest 4 days. Guide: F11 over 2 days; R9 and R6 over 60 min.
const HAND = { waiting: [3, 'Request R9 for Folder F13', 360], out: [5, 'Folder F7', 39], backlog: [2, 'Folder F4', 1440], missing: [1, 'Folder F11', 4], median: 50, p90: 120, n: 5, open: 3 };
function handLog(T, P) {
  const at = (m) => new Date(T - m * MIN).toISOString();
  const L = 'dept-records';
  const out = [];
  const e = (m, type, subject, actorRole, data) => out.push({ m, type, subject, actorRole, data });
  for (let i = 1; i <= 15; i++) e(45 * 24 * 60 - i, 'records.folder-registered', fo(i), 'records-manager', { folder: fo(i), home: L });
  const ask = (m, n, f, to) => e(m, 'records.request-made', rq(n), 'clinic-receptionist', { request: rq(n), folder: fo(f), to });
  const move = (m, f, step, from, to) => e(m, 'records.folder-moved', fo(f), 'records-clerk', { folder: fo(f), from, to, step });
  const D = 24 * 60;
  ask(3 * D, 1, 3, P[0]); move(3 * D - 30, 3, 'sent', L, P[0]);
  ask(2 * D, 2, 4, P[1]); move(2 * D - 10, 4, 'sent', L, P[1]); move(D, 4, 'back', P[1], L);
  ask(D + 300, 3, 5, P[2]); move(D + 250, 5, 'sent', L, P[2]); move(D + 130, 5, 'back', P[2], L); move(D + 70, 5, 'filed', L, L);
  ask(300, 4, 6, P[0]); move(210, 6, 'sent', L, P[0]);
  ask(40 * D, 5, 7, P[1]); move(40 * D - 200, 7, 'sent', L, P[1]);
  ask(120, 6, 8, P[0]);
  ask(30, 7, 9, P[2]);
  ask(180, 8, 10, P[1]); e(120, 'records.request-cancelled', rq(8), 'clinic-receptionist', { request: rq(8), reason: 'asked-twice' });
  ask(360, 9, 13, P[0]); move(330, 13, 'sent', L, P[3]);
  e(4 * D, 'records.folder-missing', fo(11), 'records-clerk', { folder: fo(11) });
  e(D + 60, 'records.folder-missing', fo(12), 'records-clerk', { folder: fo(12) }); e(20 * 60, 'records.folder-found', fo(12), 'records-clerk', { folder: fo(12), to: L });
  ask(480, 10, 15, P[2]); e(470, 'records.folder-missing', fo(15), 'records-clerk', { folder: fo(15) }); e(360, 'records.folder-found', fo(15), 'records-clerk', { folder: fo(15), to: P[2] });
  return out.sort((x, y) => y.m - x.m).map(({ m, ...rest }) => ({ ...rest, at: at(m), recordedAt: at(m) }));
}
// The recount, from the definitions on the screen, written without the module's code.
function recount(events, now) {
  const t = Date.parse(now); const L = 'dept-records';
  const f = new Map(); const r = new Map();
  for (const ev of events) {
    const d = ev.data || {};
    if (ev.type === 'records.folder-registered') f.set(d.folder, { place: L, state: 'filed', since: ev.at });
    if (ev.type === 'records.request-made') r.set(ev.subject, { folder: d.folder, to: d.to, made: ev.at, state: 'waiting' });
    if (ev.type === 'records.request-cancelled') r.get(ev.subject).state = 'cancelled';
    const x = f.get(d.folder);
    const deliver = (to) => { for (const q of r.values()) if (q.state === 'waiting' && q.folder === d.folder && q.to === to) Object.assign(q, { state: 'delivered', delivered: ev.at }); };
    if (ev.type === 'records.folder-moved') {
      Object.assign(x, d.step === 'sent' ? { place: d.to, state: 'out' } : d.step === 'back' ? { place: L, state: 'to-file' } : { place: L, state: 'filed' }, { since: ev.at });
      if (d.step === 'sent') deliver(d.to);
    }
    if (ev.type === 'records.folder-missing') Object.assign(x, { state: 'missing', missingSince: ev.at });
    if (ev.type === 'records.folder-found') { Object.assign(x, { place: d.to, state: d.to === L ? 'to-file' : 'out', since: ev.at }); if (d.to !== L) deliver(d.to); }
  }
  const label = (id) => `Folder F${Number(id.slice(3))}`;
  const oldest = (st, key) => [...f.entries()].filter(([, v]) => v.state === st).sort((a, b) => Date.parse(a[1][key]) - Date.parse(b[1][key]));
  const w = [...r.entries()].filter(([, q]) => q.state === 'waiting').sort((a, b) => Date.parse(a[1].made) - Date.parse(b[1].made));
  const o = oldest('out', 'since'); const b = oldest('to-file', 'since'); const m = oldest('missing', 'missingSince');
  const mins = [...r.values()].filter((q) => q.state === 'delivered' && t - Date.parse(q.delivered) <= 30 * DAY).map((q) => (Date.parse(q.delivered) - Date.parse(q.made)) / MIN).sort((x, y) => x - y);
  const mid = mins.length % 2 ? mins[(mins.length - 1) / 2] : (mins[mins.length / 2 - 1] + mins[mins.length / 2]) / 2;
  return {
    waiting: [w.length, `Request R${Number(w[0][0].slice(3))} for ${label(w[0][1].folder)}`, Math.round((t - Date.parse(w[0][1].made)) / MIN)],
    out: [o.length, label(o[0][0]), Math.floor((t - Date.parse(o[0][1].since)) / DAY)],
    backlog: [b.length, label(b[0][0]), Math.round((t - Date.parse(b[0][1].since)) / MIN)],
    missing: [m.length, label(m[0][0]), Math.floor((t - Date.parse(m[0][1].missingSince)) / DAY)],
    median: mid, p90: mins[Math.ceil(0.9 * mins.length) - 1], n: mins.length, open: w.length,
  };
}

for (const width of [390, 1280]) {
  test(`the records manager at ${width} px: the four counts and Record retrieval time equal a recount of a hand-built event log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    await go(page, 'records-manager');
    const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-manager');
    const P = places.slice(0, 4).map((p) => p.id);
    const T = Math.floor(Date.parse(await page.evaluate(() => window.ospeli.core.now())) / MIN) * MIN + 30e3;
    await page.clock.setFixedTime(new Date(T)); // the waits on the screen do not move while it is read
    const log = handLog(T, P);
    // Every records event replaced by the hand-built ones, through export and import as a person would.
    await page.evaluate(async (hand) => {
      const core = window.ospeli.core;
      const data = await core.exportData();
      const kept = data.events.filter((x) => !x.type.startsWith('records.'));
      data.events = [...kept, ...hand].map((x, i) => ({ ...x, seq: i + 1 }));
      await core.importData(data, 'coo');
    }, log);
    await page.evaluate(() => { location.hash = '#/me'; });
    await go(page, 'records-manager');
    const stored = await page.evaluate(() => window.ospeli.core.events({ type: ['records.folder-registered', 'records.folder-moved', 'records.folder-missing', 'records.folder-found', 'records.request-made', 'records.request-cancelled', 'records.undone'] }));
    const mine = recount(stored, new Date(T).toISOString());
    assert.deepEqual(mine, HAND, 'the recount agrees with the answers worked out by hand');
    // The screen: four counts with their oldest.
    for (const id of ['waiting', 'out', 'backlog', 'missing']) {
      const [count, words, age] = HAND[id];
      const c = page.locator(`.mod-records [data-count="${id}"]`);
      assert.equal(await c.locator('.rec-stat-num').textContent(), String(count), `${id}: count`);
      const ageWords = id === 'out' || id === 'missing' ? `${age} days` : fmtWait(age);
      assert.match(await c.textContent(), new RegExp(`Oldest: ${words}, ${ageWords}`), `${id}: oldest`);
    }
    // Record retrieval time, with the waiting beside it, not in it.
    const k = page.locator('.mod-records [data-kpi="records-retrieval-time"]');
    assert.equal((await k.locator('.rec-kpi-value').textContent()).trim(), `Median ${fmtWait(HAND.median)}`);
    assert.match(await k.textContent(), new RegExp(`90th percentile ${fmtWait(HAND.p90)} · ${HAND.n} delivered · ${HAND.open} still waiting \\(not in the median\\)`));
    // The agent's read says the same.
    const o = await cmd(page, 'ospeli_records_overview', { days: 30 }, 'records-manager');
    assert.deepEqual([o.kpis[0].value, o.kpis[0].p90, o.kpis[0].n, o.kpis[0].open], [HAND.median, HAND.p90, HAND.n, HAND.open]);
    assert.deepEqual(o.counts.map((c) => c.count), [HAND.waiting[0], HAND.out[0], HAND.backlog[0], HAND.missing[0]]);
    // The guide: F11 to search; R9 and R6 over 60 minutes, marked first.
    assert.match(await page.locator('.mod-records [data-rule="missing-search"]').textContent(), /Folder F11, cannot find for 4 days/);
    assert.match(await page.locator('.mod-records [data-rule="long-wait"]').textContent(), /Request R9 for Folder F13.*Request R6 for Folder F8/s);
    assert.deepEqual(await page.locator('.mod-records [data-test="waiting"] .rec-over').evaluateAll((xs) => xs.map((x) => x.dataset.request)), [rq(9), rq(6)]);
    if (width < 500) assert.deepEqual(await phoneProblems(page), []);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---- the records clerk's full task, on two small phones ----
for (const width of [360, 390]) {
  test(`the records clerk's full task on a ${width} px touch phone: oldest request sent, back and filed, cannot find then found, a folder asked for someone`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width === 360 ? 640 : 844, clock: CLOCK, touch: true });
    await setRole(page, 'records-clerk');
    await page.waitForFunction(() => document.querySelector('.mod-records')?.dataset.role === 'records-clerk' && Number(document.querySelector('.mod-records').dataset.drawn || 0) > 0);
    assert.equal(await page.evaluate(() => location.hash), '#/records', 'opens on Records');
    const check = async (what) => {
      assert.ok(await noSideways(page) <= 0, `${what}: no sideways scroll`);
      assert.deepEqual(await phoneProblems(page), [], `${what}: targets 44 px and text 15 px`);
    };
    await check('first screen');
    const { places } = await cmd(page, 'ospeli_records_requests', {}, 'records-clerk');
    const seq0 = await page.evaluate(async () => (await window.ospeli.core.events()).reduce((m, e) => Math.max(m, e.seq), 0));
    // 1. The oldest request whose folder is on the shelf: open it from the list, send it where it was asked for.
    const r = (await waiting(page)).find((x) => x.folderState === 'filed');
    await tap(page, `.mod-records [data-test="waiting"] [data-request="${r.request}"] [data-test="open-${r.folder}"]`);
    await page.waitForSelector(`.mod-records [data-test="folder"][data-folder="${r.folder}"]`);
    await tap(page, '[data-test="send-open"]');
    await tap(page, `[data-test="send-form"] [data-test="pick-${r.to}"]`);
    await check('the "Sent to" form open');
    assert.equal(await notCovered(page, '[data-test="save-sent"]'), true, 'the save button is not covered');
    await tap(page, '[data-test="save-sent"]');
    await said(page, /Saved\./);
    assert.ok(!(await waiting(page)).some((x) => x.request === r.request), 'the request closed');
    // 2. It comes back: "Back in library: to file", then "Filed on shelf".
    await tap(page, '[data-test="back"]');
    await page.waitForSelector('[data-test="folder"][data-state="to-file"]');
    await tap(page, '[data-test="filed"]');
    await page.waitForSelector('[data-test="folder"][data-state="filed"]');
    assert.match(await page.locator('[data-test="folder"] [data-test="moves"]').textContent(), /Filed on shelf.*Back in library: to file.*Sent to /s, 'newest first');
    // 3. Folder F1 is not where the record says: Cannot find, the places to check, Found in the library, filed.
    await find(page, 1);
    await tap(page, '[data-test="cannot-find"]');
    await page.waitForSelector('[data-test="folder"][data-state="missing"] [data-test="check-places"] li');
    await check('Cannot find');
    await tap(page, '[data-test="found-open"]');
    await tap(page, '[data-test="found-form"] [data-test="pick-dept-records"]');
    assert.equal(await notCovered(page, '[data-test="save-found"]'), true, 'the save button is not covered');
    await tap(page, '[data-test="save-found"]');
    await page.waitForSelector('[data-test="folder"][data-state="to-file"]');
    await tap(page, '[data-test="filed"]');
    await page.waitForSelector('[data-test="folder"][data-state="filed"]');
    // 4. Ask for a folder for someone (a nurse on the phone): Folder F2 at the second place.
    await page.locator('.mod-records [data-test="ask-more"] summary').tap();
    await page.locator('.mod-records [data-test="ask-folder"]').fill('2');
    await tap(page, `.mod-records [data-test="ask-to-${places[1].id}"]`);
    await tap(page, '.mod-records [data-test="ask-by-h1"]');
    await check('the ask form open');
    await tap(page, '.mod-records [data-test="save-ask"]');
    await page.waitForSelector(`.mod-records [data-test="waiting"] [data-folder="${fo(2)}"]`);
    // Every step recorded the role, never a person, and nothing about what is in a folder.
    const log = await page.evaluate(() => window.ospeli.core.events({ type: ['records.folder-moved', 'records.folder-missing', 'records.folder-found', 'records.request-made'] }));
    const today = log.filter((e) => e.seq > seq0);
    assert.equal(today.length, 7, 'sent, back, filed, cannot find, found, filed, asked');
    for (const e of today) {
      assert.equal(e.actorRole, 'records-clerk');
      assert.deepEqual(Object.keys(e.data).filter((x) => !['folder', 'from', 'to', 'step', 'request', 'neededBy'].includes(x)), [], 'ids and picks only');
    }
    await check('end of the task');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
