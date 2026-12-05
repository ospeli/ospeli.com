// Staffing and rosters (module staffing, area C1, issue ospeli/ospeli#282): what slice 1 built after the
// persona tests (cover taken back, sheets, open gaps by unit), checked by the test-hardening lane (swarm
// lane C run 5, 4 Dec 2026). On two phones held in the hand, by touch: 360 x 640 and 390 x 844.
//   - the staffing coordinator marks a gap covered from the staff pool, then takes the cover back
//     ("Marked covered by mistake") in two taps: both stay in the log, the gap is open again, every
//     measure and the open gaps by unit are as before the cover, a reload keeps it;
//   - with no network: the same cover and take-back, then a reload with no network keeps both;
//   - no screen: raise, cover, take back, cover again (and the same on a running shift): the overview
//     read's measures, its by-unit rows and its open gaps by unit (most first) equal a recount from the
//     stored event log at every step; then the unit manager's tiles at 360 x 640 equal the same recount.
//
// The recount reads the stored events and the site's offset only; nothing from the module's code. The
// rules are re-stated from the measure definitions and the command summaries ("Take back the last cover
// marked on a gap ... every measure is as if the cover had not been marked").
//
// Counts by staff role only: no names. Synthetic data only: the example hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site, as in the persona tests
const PHONES = [[360, 640], [390, 844]];
const MIN = 60e3;
const HOUR = 36e5;
const DAY = 864e5;
const UI = 8000;
const KPI_NAMES = { fill: 'Fill rate', unfilled: 'Unfilled hours', before: 'Gaps covered before the shift', time: 'Time to cover a gap' };

const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const gapsRead = (page) => run(page, 'ospeli_staffing_gaps', { limit: 300 }, 'staffing-coordinator');
const overview = (page) => run(page, 'ospeli_staffing_overview', {}, 'unit-manager');
const typed = (page, type) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, data: e.data })), type);
const small = (page, root) => page.evaluate((sel) => {
  const out = [];
  const box = document.querySelector(sel);
  for (const el of box.querySelectorAll('button, a, summary, select, input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${(el.textContent || '').trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  return out;
}, root);

async function openToday(page, role) {
  await setRole(page, role);
  await page.evaluate(() => { location.hash = location.hash === '#/staffing' ? '#/staffing/' : '#/staffing'; });
  await page.waitForFunction(() => /^#\/staffing/.test(document.documentElement.dataset.route || ''));
  const main = page.locator('#main');
  const t0 = Date.now();
  const shown = () => main.getByText('Gaps today and tomorrow').first().isVisible().catch(() => false);
  while (!(await shown()) && Date.now() - t0 < UI) {
    const tab = main.getByRole('link', { name: 'Gaps today and tomorrow' }).or(main.getByRole('tab', { name: 'Gaps today and tomorrow' })).first();
    if (await tab.count()) await tab.tap();
    await page.waitForTimeout(200);
  }
  assert.ok(await shown(), `${role}: the screen "Gaps today and tomorrow" shows`);
}
async function openSummary(page, role) {
  await openToday(page, role);
  const main = page.locator('#main');
  const t0 = Date.now();
  const shown = () => main.getByText('Fill rate by unit').first().isVisible().catch(() => false);
  while (!(await shown()) && Date.now() - t0 < UI) {
    const tab = main.getByRole('link', { name: 'Fill rate by unit' }).or(main.getByRole('tab', { name: 'Fill rate by unit' })).first();
    if (await tab.count()) await tab.tap();
    await page.waitForTimeout(200);
  }
  assert.ok(await shown(), `${role}: the screen "Fill rate by unit" shows`);
}
const card = (page, shiftId) => page.locator(`#main [data-shift="${shiftId}"]`).first();
async function tapIn(scope, name, what) {
  const b = scope.getByRole('button', { name }).first();
  try { await b.waitFor({ state: 'visible', timeout: UI }); } catch { assert.fail(`${what}: no button "${name}"`); }
  await b.tap();
}
async function newEvents(page, type, before) {
  const ok = await waitUntil(page, async ([t, n]) => (await window.ospeli.core.events({ type: t })).length > n, [type, before.length], { timeout: UI }).catch(() => false);
  return ok ? (await typed(page, type)).slice(before.length) : [];
}
// An open sheet must fit the phone's screen or scroll inside it, so its last button can be reached.
async function sheetFits(page, height, what) {
  const dlg = page.locator('dialog[open]').last();
  await dlg.waitFor({ state: 'visible', timeout: UI });
  const m = await dlg.evaluate((d) => { const r = d.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, scrolls: d.scrollHeight > d.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(d).overflowY) }; });
  assert.ok(m.top >= -1 && (m.bottom <= height + 1 || m.scrolls), `${what}: the sheet fits the ${height} px screen or scrolls (top ${m.top}, bottom ${m.bottom})`);
  return dlg;
}
async function pickClear(page) {
  const g = await gapsRead(page);
  const clear = g.shifts.find((s) => s.day === 'tomorrow' && s.shift === 'day' && s.team === 'ward-nursing' && s.openGaps === 0 && s.roles.some((r) => r.grade === 'registered-nurse'));
  const running = g.shifts.find((s) => s.state === 'planned' && s.started && s.team === 'ward-nursing' && s.roles.some((r) => r.grade === 'registered-nurse' && r.needed > r.openGaps));
  assert.ok(clear, 'a ward shift tomorrow with no gap yet (seeded)');
  return { clear, running, read: g };
}

// ---------------------------------------------------------------- the independent recount, with take-backs
const LOG = ['roster.pattern-set', 'roster.planned', 'roster.recorded', 'roster.late-change', 'staffing.gap-raised', 'staffing.gap-covered', 'staffing.gap-closed', 'staffing.gap-cover-taken-back'];
const KINDS = ['own', 'extraHours', 'staffPool', 'agency', 'moved'];
const TEAMS = ['ward-nursing', 'ed-nursing'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0,
    names: Object.fromEntries(ents.filter((e) => e.type === 'ward' || e.type === 'department').map((e) => [e.id, typeof e.name === 'string' ? e.name : e.name?.en ?? e.id])),
    now: new Date(Date.now()).toISOString(),
  };
}, LOG);

function recount({ events, offset, now }) {
  const patterns = new Map(); const shifts = new Map(); const gaps = new Map();
  for (const e of events) {
    const d = e.data;
    if (e.type === 'roster.pattern-set') { if (TEAMS.includes(d.team)) patterns.set(e.subject, { placeId: d.placeId }); continue; }
    if (e.type === 'roster.planned') {
      const p = patterns.get(d.patternId);
      if (p && !shifts.has(e.subject)) shifts.set(e.subject, { placeId: p.placeId, start: Date.parse(d.startAt), end: Date.parse(d.endAt), roles: d.roles.map((r) => ({ ...r })), counted: null, now: null });
      continue;
    }
    if (e.type === 'roster.recorded') {
      const s = shifts.get(e.subject);
      if (s && !s.counted) { s.counted = Date.parse(e.at); s.now = Object.fromEntries(d.roles.map((r) => [r.staffRole, Object.fromEntries(KINDS.map((k) => [k, r[k] || 0]))])); }
      continue;
    }
    if (e.type === 'roster.late-change') { const s = shifts.get(e.subject); if (s?.now?.[d.staffRole]) s.now[d.staffRole][d.cover] += d.change; continue; }
    const t = Date.parse(e.at);
    if (e.type === 'staffing.gap-raised') {
      const s = shifts.get(d.shiftId);
      if (s && !gaps.has(e.subject) && (!s.counted || t < s.counted)) gaps.set(e.subject, { shift: s, count: d.count, raised: t, covers: [], coveredAt: null, closed: false });
      continue;
    }
    const g = gaps.get(e.subject);
    if (!g || g.closed || (g.shift.counted && t >= g.shift.counted)) continue;
    const covered = () => g.covers.reduce((n, c) => n + c, 0);
    if (e.type === 'staffing.gap-covered') { g.covers.push(d.count); if (covered() >= g.count && g.coveredAt == null) g.coveredAt = t; }
    // A take-back: the last cover no longer counts, as if it had not been marked; the gap is open again.
    if (e.type === 'staffing.gap-cover-taken-back' && g.covers.length) { g.covers.pop(); g.coveredAt = null; }
    if (e.type === 'staffing.gap-closed' && covered() < g.count) g.closed = true;
    g.left = g.closed ? 0 : g.count - covered();
  }
  for (const g of gaps.values()) if (g.left == null) g.left = g.count;
  const t = Date.parse(now);
  const today = new Date(t + offset * MIN).toISOString().slice(0, 10);
  const tomorrowEnd = Date.parse(`${today}T00:00:00.000Z`) + 2 * DAY - offset * MIN;
  const from = new Date(Date.parse(`${today}T00:00:00.000Z`) - 27 * DAY).toISOString().slice(0, 10);
  const since = Date.parse(`${from}T00:00:00.000Z`) - offset * MIN;
  const inP = (s) => s.start >= since && s.start < t;
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const one = (x) => Math.round(x * 10) / 10;
  const measures = (keep) => {
    let needed = 0; let filled = 0; let missing = 0;
    for (const s of shifts.values()) {
      if (!s.now || !inP(s) || !keep(s)) continue;
      const h = (s.end - s.start) / HOUR;
      for (const r of s.roles) {
        const there = KINDS.reduce((n, k) => n + s.now[r.staffRole][k], 0);
        needed += r.needed; filled += Math.min(there, r.needed); missing += Math.max(0, r.needed - there) * h;
      }
    }
    const mine = [...gaps.values()].filter((g) => !g.closed && inP(g.shift) && keep(g.shift));
    const early = mine.filter((g) => g.coveredAt != null && g.coveredAt < g.shift.start).length;
    const times = [...gaps.values()].filter((g) => g.coveredAt != null && g.coveredAt >= since && g.coveredAt < t && keep(g.shift)).map((g) => (g.coveredAt - g.raised) / HOUR).sort((a, b) => a - b);
    const m = times.length ? (times.length % 2 ? times[(times.length - 1) / 2] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
    // Open now: gaps on this unit's shifts that start before the end of tomorrow, have not ended and are not counted.
    const openNow = [...gaps.values()].filter((g) => keep(g.shift) && !g.shift.counted && g.shift.start < tomorrowEnd && g.shift.end > t).reduce((n, g) => n + g.left, 0);
    return { fill: pct(filled, needed), filled, needed, unfilled: one(missing), before: pct(early, mine.length), early, raised: mine.length, time: m == null ? null : one(m), covered: times.length, openNow };
  };
  const units = [...new Set([...shifts.values()].filter(inP).map((s) => s.placeId))];
  return { all: measures(() => true), byUnit: Object.fromEntries(units.map((u) => [u, measures((s) => s.placeId === u)])) };
}

async function overviewEqualsRecount(page, where) {
  const ov = await overview(page);
  const r = recount({ ...(await storedLog(page)), now: ov.asOf });
  const k = (id) => ov.kpis.find((x) => x.id === id);
  assert.equal(k('staffing-fill-rate').value, r.all.fill, `${where}: fill rate`);
  assert.equal(k('staffing-unfilled-hours').value, r.all.unfilled, `${where}: unfilled hours`);
  assert.equal(k('staffing-covered-before-start').value, r.all.before, `${where}: gaps covered before the shift`);
  assert.equal(k('staffing-covered-before-start').denominator, r.all.raised, `${where}: gaps counted`);
  assert.equal(k('staffing-time-to-cover').value, r.all.time, `${where}: time to cover`);
  assert.equal(k('staffing-time-to-cover').numerator, r.all.covered, `${where}: gaps covered`);
  assert.deepEqual(ov.byUnit.map((u) => u.placeId).sort(), Object.keys(r.byUnit).sort(), `${where}: the same units`);
  for (const u of ov.byUnit) {
    const m = r.byUnit[u.placeId];
    assert.deepEqual([u.fillRate, u.unfilledHours, u.gapsRaised, u.coveredBeforeStart, u.openGaps], [m.fill, m.unfilled, m.raised, m.early, m.openNow], `${where}: ${u.placeId} (fill, unfilled, raised, covered before, open now)`);
  }
  const open = ov.byUnit.map((u) => u.openGaps);
  assert.deepEqual(open, [...open].sort((a, b) => b - a), `${where}: units with the most gaps open now come first`);
  return { ov, r };
}

async function shownNumber(page, label) {
  return page.evaluate((name) => {
    const main = document.querySelector('#main');
    const all = [...main.querySelectorAll('*')].filter((el) => el.getClientRects().length && (el.innerText || '').split(name).length === 2 && /\d/.test((el.innerText || '').replace(name, '')));
    const hit = all.find((el) => !all.some((o) => o !== el && el.contains(o)));
    if (!hit) return null;
    const m = /(-?\d+(?:[.,]\d+)?)/.exec(hit.innerText.replace(name, ''));
    return m ? m[1].replace(',', '.') : null;
  }, label);
}
function sameAsShown(shown, value) {
  if (shown == null || value == null) return shown == null && value == null;
  const dec = (shown.split('.')[1] || '').length;
  return Math.abs(Number(shown) - value) <= 0.5 * 10 ** -dec + 1e-9;
}

// ---------------------------------------------------------------- cover, then take it back, by touch
for (const [width, height] of PHONES) {
  test(`at ${width} x ${height} by touch the coordinator marks a gap covered, then takes the cover back in two taps: both in the log, the gap open again, the measures as before, a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK });
    const { clear } = await pickClear(page);
    const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
    assert.equal(made.status, 'done', 'a gap to cover (raised as the nurse in charge would)');
    const ov0 = await overview(page);
    const open0 = (await gapsRead(page)).counts.openGaps;

    await openToday(page, 'staffing-coordinator');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    let crd = card(page, clear.shiftId);
    await crd.waitFor({ state: 'visible', timeout: UI });
    const covBefore = await typed(page, 'staffing.gap-covered');
    await tapIn(crd, /^mark covered/i, 'mark covered');
    let dlg = await sheetFits(page, height, 'the cover sheet');
    assert.deepEqual(await small(page, 'dialog[open]'), [], 'the cover sheet\'s buttons are 44 px tall');
    await tapIn(dlg, /staff pool/i, 'the staff pool pick');
    await tapIn(dlg, /^save/i, 'save the cover');
    const cov = await newEvents(page, 'staffing.gap-covered', covBefore);
    assert.equal(cov.length, 1, 'one cover saved');
    assert.equal(cov[0].subject, made.gapId);
    crd = card(page, clear.shiftId);
    await waitUntil(page, (id) => /covered/i.test(document.querySelector(`#main [data-gap="${id}"]`)?.innerText || ''), made.gapId, { timeout: UI });
    const ovCovered = await overview(page);
    assert.equal(ovCovered.kpis.find((x) => x.id === 'staffing-time-to-cover').numerator, ov0.kpis.find((x) => x.id === 'staffing-time-to-cover').numerator + 1, 'the cover counts while it stands');

    // Take it back: tap 1 opens the sheet, tap 2 is the reason and saves.
    const backBefore = await typed(page, 'staffing.gap-cover-taken-back');
    await tapIn(crd, /take back the cover/i, 'take back the cover');
    dlg = await sheetFits(page, height, 'the take-back sheet');
    assert.deepEqual(await small(page, 'dialog[open]'), [], 'the take-back sheet\'s buttons are 44 px tall');
    await tapIn(dlg, /marked covered by mistake/i, 'the reason');
    const back = await newEvents(page, 'staffing.gap-cover-taken-back', backBefore);
    assert.equal(back.length, 1, 'one take-back saved, in two taps');
    assert.equal(back[0].subject, made.gapId);
    assert.deepEqual(back[0].data, { reason: 'Marked covered by mistake' });
    assert.equal(back[0].actorRole, 'staffing-coordinator', 'saved as the role, never a person');
    assert.equal((await typed(page, 'staffing.gap-covered')).filter((e) => e.subject === made.gapId).length, 1, 'the cover stays in the log beside the take-back');
    assert.equal(await page.locator('dialog[open]').count(), 0, 'the sheet is closed after the save');

    await waitUntil(page, (id) => document.querySelector(`#main [data-gap="${id}"]`)?.dataset.state === 'open', made.gapId, { timeout: UI });
    assert.match(await page.locator(`#main [data-gap="${made.gapId}"]`).innerText(), /\bopen\b/i, 'the gap shows as open again');
    assert.equal((await gapsRead(page)).counts.openGaps, open0, 'open gaps as before the cover');
    const ov1 = await overview(page);
    assert.deepEqual(ov1.kpis.map((x) => [x.id, x.value, x.numerator, x.denominator]), ov0.kpis.map((x) => [x.id, x.value, x.numerator, x.denominator]), 'every measure as if the cover had not been marked');
    assert.deepEqual(ov1.byUnit.map((u) => [u.placeId, u.openGaps]), ov0.byUnit.map((u) => [u.placeId, u.openGaps]), 'open gaps by unit as before');

    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await openToday(page, 'staffing-coordinator');
    await page.locator(`#main [data-gap="${made.gapId}"]`).waitFor({ state: 'visible', timeout: UI });
    assert.equal(await page.locator(`#main [data-gap="${made.gapId}"]`).getAttribute('data-state'), 'open', 'still open after a reload');
    await overviewEqualsRecount(page, `${width} x ${height}, after the take-back`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the same with no network, and a reload with no network
for (const [width, height] of PHONES) {
  test(`at ${width} x ${height} by touch with no network a cover is marked and taken back, and after a reload with no network both are kept and the gap is open`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/staffing' });
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
    const { clear } = await pickClear(page);
    const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
    assert.equal(made.status, 'done');
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await openToday(page, 'staffing-coordinator');
    const crd = card(page, clear.shiftId);
    await crd.waitFor({ state: 'visible', timeout: UI });
    const covBefore = await typed(page, 'staffing.gap-covered');
    await tapIn(crd, /^mark covered/i, 'mark covered, offline');
    let dlg = await sheetFits(page, height, 'the cover sheet, offline');
    await tapIn(dlg, /staff pool/i, 'the staff pool pick');
    await tapIn(dlg, /^save/i, 'save the cover');
    assert.equal((await newEvents(page, 'staffing.gap-covered', covBefore)).length, 1, 'the cover is saved with no network');
    const backBefore = await typed(page, 'staffing.gap-cover-taken-back');
    await tapIn(card(page, clear.shiftId), /take back the cover/i, 'take back, offline');
    dlg = await sheetFits(page, height, 'the take-back sheet, offline');
    await tapIn(dlg, /cover fell through/i, 'the reason');
    const back = await newEvents(page, 'staffing.gap-cover-taken-back', backBefore);
    assert.equal(back.length, 1, 'the take-back is saved with no network');
    assert.deepEqual(back[0].data, { reason: 'The cover fell through' });
    const logBefore = [await typed(page, 'staffing.gap-covered'), await typed(page, 'staffing.gap-cover-taken-back')];

    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await openToday(page, 'staffing-coordinator');
    await page.locator(`#main [data-gap="${made.gapId}"]`).waitFor({ state: 'visible', timeout: UI });
    assert.equal(await page.locator(`#main [data-gap="${made.gapId}"]`).getAttribute('data-state'), 'open', 'the gap is open after the reload');
    assert.deepEqual([await typed(page, 'staffing.gap-covered'), await typed(page, 'staffing.gap-cover-taken-back')], logBefore, 'the stored log is the same after the reload');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the measures recounted from the log through take-backs
test('raise, cover, take back, cover again (tomorrow and on a running shift): the overview\'s measures, by-unit rows and open gaps by unit equal a recount from the log at every step; the unit manager\'s tiles at 360 x 640 agree', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK });
  const { r: r0 } = await overviewEqualsRecount(page, 'as seeded');
  const { clear, running } = await pickClear(page);
  const a = await run(page, 'ospeli_staffing_gap_raise', { shiftId: clear.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
  assert.equal(a.status, 'done');
  assert.ok(running, 'a ward shift running now and not counted yet (seeded)');
  let b = null;
  if (running) {
    b = await run(page, 'ospeli_staffing_gap_raise', { shiftId: running.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
    assert.equal(b.status, 'done', `a gap on the running shift ${running.shiftId} (not counted yet)`);
  }
  await overviewEqualsRecount(page, 'after the raises');
  await page.clock.fastForward(90 * MIN);
  for (const g of [a, b].filter(Boolean)) assert.equal((await run(page, 'ospeli_staffing_gap_cover', { gapId: g.gapId, cover: 'staffPool' }, 'staffing-coordinator')).state, 'covered');
  await page.clock.fastForward(MIN);
  const { r: r1 } = await overviewEqualsRecount(page, 'after the covers');
  assert.equal(r1.all.covered, r0.all.covered + (b ? 2 : 1), 'the covers count');
  await page.clock.fastForward(30 * MIN);
  for (const g of [a, b].filter(Boolean)) {
    const out = await run(page, 'ospeli_staffing_gap_uncover', { gapId: g.gapId, reason: 'The cover fell through' }, 'staffing-coordinator');
    assert.equal(out.state, 'open', `${g.gapId} open again`);
  }
  await page.clock.fastForward(MIN);
  const { r: r2 } = await overviewEqualsRecount(page, 'after the take-backs');
  assert.equal(r2.all.covered, r0.all.covered, 'taken-back covers no longer count');
  assert.equal(r2.all.fill, r0.all.fill);
  const again = await run(page, 'ospeli_staffing_gap_uncover', { gapId: a.gapId, reason: 'Marked covered by mistake' }, 'staffing-coordinator');
  assert.ok(again.error, 'nothing left to take back is refused');
  await page.clock.fastForward(60 * MIN);
  for (const g of [a, b].filter(Boolean)) assert.equal((await run(page, 'ospeli_staffing_gap_cover', { gapId: g.gapId, cover: 'agency' }, 'staffing-coordinator')).state, 'covered');
  await page.clock.fastForward(MIN);
  const { r: r3 } = await overviewEqualsRecount(page, 'after the second covers');
  assert.equal(r3.all.covered, r0.all.covered + (b ? 2 : 1), 'counted once each, from the cover that stands');

  await openSummary(page, 'unit-manager');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll at 360 x 640');
  const log = await storedLog(page);
  const r = recount(log);
  for (const [k, name] of Object.entries(KPI_NAMES)) {
    const shown = await shownNumber(page, name);
    assert.ok(sameAsShown(shown, r.all[k]), `the tile "${name}" shows ${shown}, the recount is ${r.all[k]}`);
  }
  for (const [pid, m] of Object.entries(r.byUnit)) {
    const shown = await shownNumber(page, log.names[pid] || pid);
    assert.ok(sameAsShown(shown, m.fill), `fill rate for ${log.names[pid] || pid} shows ${shown}, the recount is ${m.fill}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
