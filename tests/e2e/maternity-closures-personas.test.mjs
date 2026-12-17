// Maternity slice 2 (#264), closures to admissions: the main persona's whole task, end to end, on
// the narrow phones (360 and 390 px). The person who records a closure is the charge midwife
// (midwife-in-charge). The checks the module kit asks of a persona test:
//   - the full task, start to finish (close with a reason and who decided, a slip taken back with
//     Undo, a real closure, reopen, a reopening taken back, reopen), with no sideways scroll and
//     the phone rules (44 px targets, 15 px text);
//   - Undo takes the step back as a new event, nothing erased;
//   - a closure saved with no connection is still there after a reload with no connection;
//   - "Unit closure hours" on the screen equals a recount made here, in the test, straight from
//     the closure events stored on the device (not with the module's code), and, with closures
//     built by hand at known times, equals the number worked out by hand.
// Places, times and counts only: no clinical detail. Fictional data only (the synthetic example hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, assertFitsFirstScreen } from './helpers.mjs';
import { roleById } from '../../web/app/core/model.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T14:00:00Z';
const MIN = 60e3; const HOUR = 3600e3; const DAY = 86400e3;
const STARTED = 'maternity.closure-started'; const ENDED = 'maternity.closure-ended'; const BACK = 'maternity.closure-taken-back';
const name = (id) => roleById(id).name;

// ---------------------------------------------------------------- screen helpers
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mat button, .mat a, .mat select, .mat summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mat *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
async function checkPhone(page, label) {
  const o = await noSideways(page);
  assert.ok(o <= 0, `${label}: scrolls sideways by ${o} px`);
  assert.deepEqual(await phoneProblems(page), [], `${label}: phone rules`);
}
const ready = (page, role) => page.waitForFunction((r) => { const x = document.querySelector('.mat'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="closures"] [data-kpi="closure-hours"]'); }, role);
async function asMidwife(page) {
  await setRole(page, 'midwife-in-charge');
  await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'midwife-in-charge');
  await page.evaluate(() => { if (location.hash !== '#/maternity') { const x = document.querySelector('.mat'); if (x) x.dataset.stale = 'true'; location.hash = '#/maternity'; } });
  await ready(page, 'midwife-in-charge');
}
// Open the page again (away and back), so it is drawn at the page's clock now.
async function reopenPage(page) {
  await page.evaluate(() => { document.querySelector('.mat').dataset.stale = 'true'; location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate(() => { location.hash = '#/maternity'; });
  await ready(page, 'midwife-in-charge');
}
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const waitSaved = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="saved"]')?.textContent || ''), re.source);
const bannerCount = (page) => page.locator('[data-test="closed-banner"]').count();
const text = async (page, sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const closureEvents = (page) => page.evaluate(async (types) => (await window.ospeli.core.events({ type: types }))
  .sort((a, b) => a.seq - b.seq).map(({ seq, type, subject, actorRole, at, data }) => ({ seq, type, subject, actorRole, at, data })), [STARTED, ENDED, BACK]);
const siteOffset = (page) => page.evaluate(async () => (await window.ospeli.core.listEntities()).find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
const clockAt = (iso, off) => new Date(Date.parse(iso) + off * MIN).toISOString().slice(11, 16);

// The full close form, the way a person fills it in: nothing picked in advance, Save says what is missing.
async function closeUnit(page, reason, who, label) {
  await tap(page, '[data-test="close-open"]');
  const save = page.locator('[data-test="close-save"]');
  assert.equal(await save.isDisabled(), true, `${label}: nothing is picked in advance`);
  assert.match(await save.textContent(), /Pick why/);
  assert.equal(await page.locator('[data-test="close-form"] [aria-pressed="true"]').count(), 0, `${label}: no reason or role picked for the person`);
  await tap(page, `[data-test="close-reason"] [data-value="${reason}"]`);
  assert.match(await save.textContent(), /Pick who decided/);
  await tap(page, `[data-test="close-who"] [data-value="${who}"]`);
  assert.equal(await save.isDisabled(), false);
  await checkPhone(page, `${label}: the close form`);
  await tap(page, '[data-test="close-save"]');
  await page.waitForSelector('[data-test="closed-banner"]');
}

// ---------------------------------------------------------------- the recount
// Written here from the measure's published definition, reading only the stored events of one
// unit in the order saved: a start while closed and an end while open are ignored; a take-back
// names the latest step not already taken back: a start taken back is a slip (left out, counted
// beside); an end taken back means the closure runs on. Each closure runs from its start to its
// end, or to now while in force, cut to the period.
function readClosures(events, unitId) {
  const list = []; const steps = [];
  const open = () => list.findLast((c) => !c.slip && c.to == null) || null;
  for (const e of events) {
    if (e.subject !== unitId) continue;
    if (e.type === STARTED) { if (open()) continue; const c = { from: e.at, to: null, slip: false, reason: e.data?.reason, decidedBy: e.data?.decidedBy }; list.push(c); steps.push({ seq: e.seq, c, what: 'start', back: false }); }
    if (e.type === ENDED) { const c = open(); if (!c) continue; c.to = e.at; steps.push({ seq: e.seq, c, what: 'end', back: false }); }
    if (e.type === BACK) { const s = steps.findLast((x) => !x.back); if (!s || s.seq !== e.data?.seq) continue; s.back = true; if (s.what === 'start') s.c.slip = true; else s.c.to = null; }
  }
  return list;
}
function recount(events, unitId, nowMs, days = 7) {
  const lo = nowMs - days * DAY;
  let hours = 0; let n = 0; let slips = 0;
  const list = readClosures(events, unitId);
  for (const c of list) {
    const from = Date.parse(c.from);
    if (c.slip) { if (from >= lo && from < nowMs) slips++; continue; }
    const a = Math.max(lo, from); const b = Math.min(nowMs, c.to ? Date.parse(c.to) : nowMs);
    if (b <= a) continue;
    hours += (b - a) / HOUR; n++;
  }
  const period = (nowMs - lo) / HOUR;
  const current = list.findLast((c) => !c.slip && c.to == null) || null;
  return { hours, period, n, slips, current, value: `${Math.round((hours / period) * 100)}%`, list };
}
const kpiLine = (r) => `${Math.round(r.hours)} of ${Math.round(r.period)} hours closed; ${r.n} ${r.n === 1 ? 'closure' : 'closures'}${r.slips ? `; ${r.slips} taken back as a slip, left out` : ''}.`;

// Freeze the clock a moment from now, open the page again, and compare the measure, the banner
// and the newest log row with the recount made at the same time.
async function matchesRecount(page, unitId, label) {
  const nowMs = (await page.evaluate(() => Date.now())) + 1000;
  await page.clock.setFixedTime(nowMs);
  await reopenPage(page);
  const want = recount(await closureEvents(page), unitId, nowMs);
  const tag = (x) => `${label}: ${x}`;
  assert.equal(await text(page, '[data-kpi="closure-hours"] .mat-kpi-val'), want.value, tag('Unit closure hours value'));
  assert.equal(await text(page, '[data-kpi="closure-hours"] .meta'), kpiLine(want), tag('Unit closure hours counts'));
  assert.equal(await bannerCount(page), want.current ? 1 : 0, tag('the banner shows only while closed'));
  return { want, nowMs };
}
const unitId = async (page) => (await closureEvents(page)).find((e) => e.type === STARTED).subject;

// ---------------------------------------------------------------- the charge midwife's full task
for (const width of [360, 390]) {
  test(`charge midwife on a ${width} px phone: closes the unit with a reason and who decided, takes a slip back, closes for real, reopens, takes the reopening back, reopens; the log and "Unit closure hours" equal a recount from the stored events`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/maternity' });
    await asMidwife(page);
    await checkPhone(page, 'board on arrival');
    const off = await siteOffset(page);
    assert.equal(await bannerCount(page), 0, 'the example hospital starts open to admissions');
    assert.equal(await text(page, '[data-test="closure-state"]'), 'Open to admissions.');
    const before = await closureEvents(page);
    const unit = await unitId(page);

    // A slip: the wrong reason. Undo takes it back as a new event; nothing is erased.
    await closeUnit(page, 'infection-control', 'ops-manager', 'slip');
    await waitSaved(page, /Saved: closed to admissions \(infection control measures\)/);
    await checkPhone(page, 'the banner and the saved line');
    const slip = (await closureEvents(page)).at(-1);
    assert.deepEqual([slip.type, slip.subject, slip.actorRole, Object.keys(slip.data).sort()], [STARTED, unit, 'midwife-in-charge', ['decidedBy', 'reason']], 'the closure records a role and two picks, no name');
    assert.deepEqual(slip.data, { reason: 'infection-control', decidedBy: 'ops-manager' });
    assert.equal(await text(page, '[data-test="closed-banner"]'),
      `Closed to admissions since ${clockAt(slip.at, off)} Why: Infection control measures. Decided by: ${name('ops-manager')}. Reopen to admissions`, 'the banner says since when, why and who decided');
    const bb = await page.locator('[data-test="closed-banner"]').boundingBox();
    const arrival = await page.locator('[data-test="new-arrival"]').boundingBox();
    assert.ok(bb.y < arrival.y, 'banner above the arrival button, both on the first screen');
    assertFitsFirstScreen(arrival, 800, 'banner above the arrival button, both on the first screen');
    await tap(page, '[data-test="undo"]');
    await waitSaved(page, /closure taken back/);
    await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
    let evs = await closureEvents(page);
    assert.deepEqual(evs.slice(0, before.length), before, 'nothing before is changed');
    assert.deepEqual(evs.slice(before.length).map((e) => [e.type, e.actorRole, e.data?.seq ?? null]), [[STARTED, 'midwife-in-charge', null], [BACK, 'midwife-in-charge', slip.seq]], 'Undo adds one event naming the slip');
    assert.equal(await text(page, '[data-test="closure-state"]'), 'Open to admissions.');

    // The real closure, kept for two hours: Undo is gone after its 10 minutes.
    await closeUnit(page, 'staffing', 'midwife-in-charge', 'real closure');
    await waitSaved(page, /Saved: closed to admissions \(not enough staff on shift\)/);
    const real = (await closureEvents(page)).at(-1);
    await page.clock.fastForward('02:00:00');
    await reopenPage(page);
    assert.equal(await page.locator('[data-test="undo"]').count(), 0, 'no Undo two hours later');
    assert.equal(await text(page, '[data-test="closed-banner"] .mat-closed-head'), `Closed to admissions since ${clockAt(real.at, off)}`);
    assert.equal(await page.locator('[data-test="close-open"]').count(), 0, 'no second close while closed');
    await checkPhone(page, 'closed, two hours on');

    // Reopen, a slip: Undo puts the closure back from the same start; then reopen for real.
    await tap(page, '[data-test="reopen"]');
    await waitSaved(page, /open to admissions again/);
    await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
    const end1 = (await closureEvents(page)).at(-1);
    assert.equal(end1.type, ENDED);
    await tap(page, '[data-test="undo"]');
    await waitSaved(page, /still closed/);
    await page.waitForSelector('[data-test="closed-banner"]');
    assert.equal(await text(page, '[data-test="closed-banner"] .mat-closed-head'), `Closed to admissions since ${clockAt(real.at, off)}`, 'closed since the same time');
    assert.deepEqual((await closureEvents(page)).at(-1).data?.seq, end1.seq, 'the take-back names the reopening');
    await tap(page, '[data-test="reopen"]');
    await waitSaved(page, /open to admissions again/);
    await page.waitForFunction(() => !document.querySelector('[data-test="closed-banner"]'));
    await checkPhone(page, 'open again');

    // The log and the measure.
    const { want } = await matchesRecount(page, unit, `charge midwife at ${width} px`);
    assert.ok(want.n >= 1 && want.slips === 1, 'the recount has the closure and the slip');
    const row = await text(page, '[data-test="closures-log"] [data-test="closure"]');
    const end = (await closureEvents(page)).at(-1);
    const hrs = (Date.parse(end.at) - Date.parse(real.at)) / HOUR;
    assert.equal(row, `${new Date(Date.parse(real.at) + off * MIN).toISOString().slice(0, 10)} ${clockAt(real.at, off)} to ${clockAt(end.at, off)} · ${Math.round(hrs * 10) / 10} h Not enough staff on shift. Decided by: ${name('midwife-in-charge')}.`, 'the newest log row');
    assert.equal(await page.locator('[data-test="closures-log"] [data-test="closure"]').filter({ hasText: 'Infection control' }).count(), 0, 'the slip is not in the log');
    await checkPhone(page, 'board opened again');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- with no connection
test('with no connection on a 390 px phone, a closure saved by the charge midwife is kept through a reload, she reopens after the reload, and that is kept too', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/maternity' });
  await asMidwife(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller) || (location.reload(), false), null, { timeout: 20000 });
  await page.waitForSelector('html[data-ready="true"]');
  await ready(page, 'midwife-in-charge');
  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'the phone has no connection');
  const off = await siteOffset(page);

  await closeUnit(page, 'neonatal-full', 'bed-manager', 'offline');
  await waitSaved(page, /Saved: closed to admissions \(neonatal care spaces full\)/);
  const start = (await closureEvents(page)).at(-1);
  const unit = start.subject;

  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await ready(page, 'midwife-in-charge');
  assert.equal(await bannerCount(page), 1, 'still closed after the reload with no connection');
  assert.equal(await text(page, '[data-test="closed-banner"]'),
    `Closed to admissions since ${clockAt(start.at, off)} Why: Neonatal care spaces full. Decided by: ${name('bed-manager')}. Reopen to admissions`);
  assert.match(await text(page, '[data-test="closures-log"] [data-test="closure"]'), new RegExp(`^\\S+ ${clockAt(start.at, off)} to now · .*Neonatal care spaces full\\. Decided by: ${name('bed-manager')}\\.$`), 'the log shows it running to now');
  await checkPhone(page, 'offline after reload, closed');

  await page.clock.fastForward('01:30:00');
  await reopenPage(page);
  await tap(page, '[data-test="reopen"]');
  await waitSaved(page, /open to admissions again/);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await ready(page, 'midwife-in-charge');
  assert.equal(await bannerCount(page), 0, 'the reopening is kept after a reload with no connection');
  const end = (await closureEvents(page)).at(-1);
  assert.equal(end.type, ENDED);
  assert.match(await text(page, '[data-test="closures-log"] [data-test="closure"]'), new RegExp(`^\\S+ ${clockAt(start.at, off)} to ${clockAt(end.at, off)} · 1\\.5 h Neonatal care spaces full`));

  await matchesRecount(page, unit, 'offline');
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no connection at the end');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});

// ---------------------------------------------------------------- hand-built closures, a number worked out by hand
test('"Unit closure hours" from closures built by hand at known times: 13 of 168 hours, 3 closures, 1 slip, 8%, on a 390 px phone', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/maternity' });
  await asMidwife(page);
  const unit = await unitId(page);
  // Four days on, the example hospital's own closures (the latest drawn about five days back,
  // a few hours long) are all outside the last 7 days, so only the closures built here count.
  const nowMs = Math.floor(((await page.evaluate(() => Date.now())) + 4 * DAY) / MIN) * MIN;
  await page.clock.setFixedTime(nowMs);
  const at = (h) => new Date(nowMs - h * HOUR).toISOString();
  const seedInWeek = recount(await closureEvents(page), unit, nowMs);
  assert.equal(seedInWeek.n + seedInWeek.slips, 0, 'no closure of the example hospital in the last 7 days');
  // By hand: A 40 h to 34 h ago (6 h); B a slip at 30 h ago, taken back; C 20 h ago, reopened at 18 h,
  // the reopening taken back, reopened at 16 h (4 h); D 3 h ago, still closed (3 h).
  // 6 + 4 + 3 = 13 hours closed of 7 x 24 = 168 hours: 7.7%, shown as 8%; 3 closures; 1 slip.
  await page.evaluate(async ([u, steps]) => {
    const core = window.ospeli.core; let last = null;
    for (const [type, h, data, role] of steps) {
      const rec = await core.appendEvent({ type, subject: u, actorRole: role, at: new Date(Date.now() - h * 3600e3).toISOString(), data: data === 'LAST' ? { seq: last.seq } : data });
      last = rec;
    }
  }, [unit, [
    [STARTED, 40, { reason: 'staffing', decidedBy: 'midwife-in-charge' }, 'midwife-in-charge'], [ENDED, 34, null, 'midwife-in-charge'],
    [STARTED, 30, { reason: 'other', decidedBy: 'coo' }, 'bed-manager'], [BACK, 29.9, 'LAST', 'bed-manager'],
    [STARTED, 20, { reason: 'no-birthing-room', decidedBy: 'bed-manager' }, 'bed-manager'], [ENDED, 18, null, 'bed-manager'], [BACK, 17.9, 'LAST', 'bed-manager'], [ENDED, 16, null, 'midwife-in-charge'],
    [STARTED, 3, { reason: 'neonatal-full', decidedBy: 'ops-manager' }, 'midwife-in-charge'],
  ]]);
  await reopenPage(page);
  const off = await siteOffset(page);

  assert.equal(await text(page, '[data-kpi="closure-hours"] .mat-kpi-val'), '8%', 'worked out by hand: 13 / 168 = 7.7%');
  assert.equal(await text(page, '[data-kpi="closure-hours"] .meta'), '13 of 168 hours closed; 3 closures; 1 taken back as a slip, left out.', 'worked out by hand');
  const want = recount(await closureEvents(page), unit, nowMs);
  assert.deepEqual([want.hours, want.period, want.n, want.slips], [13, 168, 3, 1], 'the test\'s own recount agrees with the hand count');
  assert.equal(await text(page, '[data-test="closed-banner"]'), `Closed to admissions since ${clockAt(at(3), off)} Why: Neonatal care spaces full. Decided by: ${name('ops-manager')}. Reopen to admissions`, 'D is in force');
  const rows = await page.locator('[data-test="closures-log"] [data-test="closure"]').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(rows.map((r) => r.replace(/^\S+ /, '')), [
    `${clockAt(at(3), off)} to now · 3 h Neonatal care spaces full. Decided by: ${name('ops-manager')}.`,
    `${clockAt(at(20), off)} to ${clockAt(at(16), off)} · 4 h No birthing room free. Decided by: ${name('bed-manager')}.`,
    `${clockAt(at(40), off)} to ${clockAt(at(34), off)} · 6 h Not enough staff on shift. Decided by: ${name('midwife-in-charge')}.`,
  ], 'the log, newest first, the slip left out, the undone reopening not shown');
  // No Undo is offered for a closure this person did not just record on this screen.
  assert.equal(await page.locator('[data-test="undo"]').count(), 0);
  await checkPhone(page, 'hand-built closures');
  assert.deepEqual(errors, []);
  await context.close();
});
