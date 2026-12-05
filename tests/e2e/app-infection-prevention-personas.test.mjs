// Infection prevention operations (module ipc, area C3): the main personas' whole task by touch on a
// phone, at 360x640 and 390x844, written by the test-hardening lane (swarm 4 Dec 2026, lane C run 4).
// For each size:
//   - the ward nurse does a full audit round: picks the area, counts a hand hygiene round with the two
//     big buttons (a mistaken tap taken back), saves it, adds a follow-up action, does an environment
//     round, and changes an isolation room as seen;
//   - the infection prevention lead reads the four measures, the areas by month and the rounds on the
//     phone, asks for a round from the guide, checks an audit action that was done, and turns the
//     guide off and on (the same figures);
//   - the page is reloaded with no network mid-task: the saved round, the room and the area picked
//     are still there, and a round saved with no network survives a second reload;
//   - Undo: the tally's "take back the last tap" takes back the right tap, and an infection prevention
//     nurse takes back her own round just saved: that round, and only that one, leaves every measure.
// Every tile, the areas table, the rounds list, the guide's suggestions, the area's month line and the
// rooms line are checked against a recount made here, straight from the stored event log, without the
// module's own code (logic.js, commands.js) or the shared slots code.
// The four tests named "#296 panel blocker 1-4" were red on purpose at e97866b (the expert panel's
// blockers on ospeli/ospeli#296) and are green from module/infection-prevention 6bb9997; their bodies are
// unchanged. A test named "KNOWN DEFECT" is red on purpose and turns green when the defect is fixed. Operations only (rounds, audits, rooms,
// actions): nothing about a patient, no clinical judgement. Synthetic data only: the site is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-17T14:00:00Z'; // a Tuesday morning at the example site, day 17 of the month
const SIZES = [[360, 640], [390, 844]];
const MIN = 60e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-ipc.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/ipc/${screen}` : '#/ipc';
  await page.evaluate((target) => {
    const x = document.querySelector('.ipc');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/ipc/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.ipc');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
// Touch targets at least 44 px each way, and text at least 15 px.
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ipc button, .ipc a, .ipc summary, .ipc select, .ipc input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
    if (r.width && r.width < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.width)} px wide`);
  }
  for (const el of document.querySelectorAll('.ipc *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
async function phoneOk(page, where) {
  assert.deepEqual(await phoneProblems(page), [], `${where}: targets at least 44 px and text at least 15 px`);
  const o = await noSideways(page);
  assert.ok(o <= 0, `${where}: scrolls sideways by ${o} px`);
}
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const ofType = (page, type) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).map((e) => ({ subject: e.subject, role: e.actorRole, data: e.data })), type);
const textOf = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);

async function pickArea(page, areaId) {
  await page.selectOption('[data-test="area"]', areaId);
  await page.waitForSelector('[data-test="area-month"]');
}
async function tap(page, sel) {
  await page.waitForSelector(`${sel}:not([disabled])`, { timeout: 15000 });
  await page.locator(`${sel}:not([disabled])`).first().tap();
}
// Save the hand hygiene round counted on the screen and return the round written.
async function saveRound(page) {
  const n = (await ofType(page, 'ipc.round-recorded')).length;
  await tap(page, '[data-test="save-round"]');
  await page.waitForSelector('[data-test="saved"]', { timeout: 15000 });
  const all = await ofType(page, 'ipc.round-recorded');
  assert.equal(all.length, n + 1, 'one round written');
  return all.at(-1);
}
async function reloadPage(page, ready = '.ipc [data-test="area"]') {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForSelector(ready, { timeout: 60000 });
}
// The app's offline copy: the service worker in charge of the page.
async function offlineReady(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}

// ---------------------------------------------------------------- the independent recount
// Read straight from the stored event log (core.events) and the site's entities. The rules are
// re-stated here from the measure definitions on the page ("What it counts") and the module's
// example lists, so a slip in the module's code shows as a difference.
const LOG_TYPES = ['ipc.round-recorded', 'ipc.round-voided', 'ipc.room-state', 'ipc.round-asked', 'ipc.guide-set'];
const AREA_DEPTS = ['dept-emergency', 'dept-theatres', 'dept-outpatients']; // the departments audited (example list)
const ROOMS = [...['a1', 'a2', 'a3', 'b1', 'b2', 'c1'].flatMap((w) => [1, 2].map((n) => ({ id: `iso-${w}-${n}`, place: `ward-${w}` }))),
  { id: 'iso-ed-1', place: 'dept-emergency' }, { id: 'iso-ed-2', place: 'dept-emergency' }];
const ITEMS = { sink: 'Hand-wash sink clear, with soap and paper towels', 'hand-rub': 'Alcohol hand rub at the point of care', 'gloves-aprons': 'Gloves and aprons stocked',
  sharps: 'Sharps bins closed and below the fill line', waste: 'Waste in the right bags, bins not overfull', 'clean-used': 'Clean and used items kept apart',
  equipment: 'Shared equipment cleaned and marked clean', surfaces: 'Floors and surfaces visibly clean' };
const RESULTS = ['met', 'not-met', 'not-seen'];
const VOIDS = ['Entered by mistake', 'Wrong area', 'Counted twice'];
const STATES = ['free', 'in-use', 'cleaning', 'closed'];
const CLOSES = ['Ventilation fault', 'Door or seal fault', 'Repair work', 'Deep clean', 'Other'];
const ASKS = ['Not audited this month', 'Asked by the infection prevention lead', 'Repeat after a low score', 'Follow-up after an action'];
const ASK_FROM_DAY = 10;
const PERIOD_DAYS = 28;
const ROUNDS_SHOWN = 60;

const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, role: e.actorRole, data: e.data || {} })),
    entities: ents.filter((e) => ['site', 'ward', 'department'].includes(e.type)).map((e) => ({ id: e.id, type: e.type, utcOffsetMinutes: e.utcOffsetMinutes ?? null })),
    now: Date.now(),
  };
}, LOG_TYPES);

export function recount({ events, entities, now }) {
  const off = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const local = (ms) => new Date(ms + off * MIN);
  const today = local(now).toISOString().slice(0, 10);
  const [y, m, d] = today.split('-').map(Number);
  const monthStart = (yy, mm) => Date.UTC(yy, mm - 1, 1) - off * MIN; // mm from 1; Date.UTC rolls the year
  const thisMonth = [monthStart(y, m), monthStart(y, m + 1)];
  const lastMonth = [monthStart(y, m - 1), monthStart(y, m)];
  const period = [now - PERIOD_DAYS * DAY, now];
  const areas = [...entities.filter((e) => e.type === 'ward').map((e) => e.id), ...entities.filter((e) => e.type === 'department' && AREA_DEPTS.includes(e.id)).map((e) => e.id)];
  const plain = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(s);
  const whole = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;

  const rounds = new Map(); const rooms = new Map(); const asks = []; let guide = true;
  for (const e of events) {
    const t = Date.parse(e.at); const x = e.data;
    if (e.type === 'ipc.round-recorded') {
      if (!/^ipc-\d{5,}$/.test(e.subject) || rounds.has(e.subject) || !plain(x.areaId)) continue;
      if (x.audit === 'hand-hygiene') {
        if (!whole(x.opportunities, 1, 200) || !whole(x.done, 0, x.opportunities) || !whole(x.minutes, 1, 240)) continue;
        rounds.set(e.subject, { id: e.subject, kind: 'hh', area: x.areaId, t, role: e.role, opp: x.opportunities, done: x.done, min: x.minutes, voided: null });
      } else if (x.audit === 'environment') {
        const items = Object.keys(ITEMS).filter((i) => RESULTS.includes(x.items?.[i])).map((i) => [i, x.items[i]]);
        const met = items.filter(([, v]) => v === 'met').length; const notMet = items.filter(([, v]) => v === 'not-met').length;
        if (!met && !notMet) continue;
        rounds.set(e.subject, { id: e.subject, kind: 'env', area: x.areaId, t, role: e.role, items, met, notMet, notSeen: items.length - met - notMet, voided: null });
      }
    } else if (e.type === 'ipc.round-voided') {
      const r = rounds.get(e.subject);
      if (r && !r.voided && VOIDS.includes(x.reason)) r.voided = x.reason;
    } else if (e.type === 'ipc.room-state') {
      if (!ROOMS.some((r) => r.id === e.subject) || !STATES.includes(x.state)) continue;
      if (x.state === 'closed' && !CLOSES.includes(x.reason)) continue;
      rooms.set(e.subject, { state: x.state, reason: x.state === 'closed' ? x.reason : null });
    } else if (e.type === 'ipc.round-asked') {
      if (!/^ask-\d{5,}$/.test(e.subject) || asks.some((a) => a.id === e.subject) || !plain(x.areaId) || !['hand-hygiene', 'environment'].includes(x.audit) || !ASKS.includes(x.reason)) continue;
      asks.push({ id: e.subject, area: x.areaId, audit: x.audit === 'hand-hygiene' ? 'hh' : 'env', t });
    } else if (e.type === 'ipc.guide-set' && typeof x.on === 'boolean') guide = x.on;
  }
  const live = [...rounds.values()].filter((r) => !r.voided);
  const within = (r, [a, b]) => r.t >= a && r.t < b;
  const pct = (n, dd) => (dd ? `${Math.round((n / dd) * 100)}%` : 'None yet');
  const ofWords = (n, dd) => (dd ? `${n} of ${dd} (${pct(n, dd)})` : 'No round yet');
  const hh = (span, area = null) => {
    const rs = live.filter((r) => r.kind === 'hh' && within(r, span) && (!area || r.area === area));
    const hour = (r) => local(r.t).getUTCHours(); const wd = (r) => local(r.t).getUTCDay();
    return { n: rs.reduce((s, r) => s + r.done, 0), d: rs.reduce((s, r) => s + r.opp, 0), rounds: rs.length, minutes: rs.reduce((s, r) => s + r.min, 0),
      night: rs.filter((r) => hour(r) >= 19 || hour(r) < 7).length, weekend: rs.filter((r) => wd(r) === 0 || wd(r) === 6).length };
  };
  const envOf = (span, area = null) => {
    const rs = live.filter((r) => r.kind === 'env' && within(r, span) && (!area || r.area === area));
    const failed = new Map();
    for (const r of rs) for (const [i, v] of r.items) if (v === 'not-met') failed.set(i, (failed.get(i) || 0) + 1);
    return { n: rs.reduce((s, r) => s + r.met, 0), d: rs.reduce((s, r) => s + r.met + r.notMet, 0), rounds: rs.length, notSeen: rs.reduce((s, r) => s + r.notSeen, 0), failed: [...failed] };
  };
  // Isolation rooms in service now: rooms of this site with a recorded state, not closed.
  const siteRooms = ROOMS.filter((r) => entities.some((e) => e.id === r.place));
  const st = siteRooms.map((r) => rooms.get(r.id)?.state ?? null);
  const room = { free: st.filter((s) => s === 'free').length, inUse: st.filter((s) => s === 'in-use').length, cleaning: st.filter((s) => s === 'cleaning').length,
    closed: st.filter((s) => s === 'closed').length, notRecorded: st.filter((s) => s == null).length };
  room.inService = st.length - room.closed - room.notRecorded;
  // Areas with a hand hygiene round this calendar month (the site's calendar).
  const audited = new Set(live.filter((r) => r.kind === 'hh' && within(r, thisMonth)).map((r) => r.area));
  const notAudited = areas.filter((a) => !audited.has(a));
  // A round asked for stays open until a round of that audit in that area at or after it.
  const openAsks = asks.filter((a) => !live.some((r) => r.area === a.area && r.kind === a.audit && r.t >= a.t));
  const askedHh = new Set(openAsks.filter((a) => a.audit === 'hh').map((a) => a.area));

  const H = hh(period); const E = envOf(period);
  const most = [...E.failed].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([i, n]) => `${ITEMS[i]} (${n})`).join(', ');
  return {
    counts: { hh: [H.n, H.d, H.rounds], env: [E.n, E.d, E.rounds], rooms: room, audited: audited.size, areas: areas.length, live: live.length, all: rounds.size },
    tiles: {
      'hand-hygiene-compliance': { value: pct(H.n, H.d), beside: `${H.n} of ${H.d} opportunities; ${H.rounds} rounds, ${H.minutes} min watched; ${H.night} at night, ${H.weekend} at a weekend.` },
      'environment-score': { value: pct(E.n, E.d), beside: `${E.n} of ${E.d} items met in ${E.rounds} rounds; ${E.notSeen} not seen.${most ? ` Most often not met: ${most}.` : ''}` },
      'isolation-room-availability': { value: pct(room.free, room.inService), beside: `${room.free} of ${room.inService} in service now; ${room.closed} closed, ${room.notRecorded} not recorded.` },
      'areas-audited': { value: pct(audited.size, areas.length), beside: `${audited.size} of ${areas.length} areas this month.` },
    },
    byArea: Object.fromEntries(areas.map((a) => {
      const h1 = hh(thisMonth, a); const h0 = hh(lastMonth, a); const e1 = envOf(thisMonth, a);
      return [a, [ofWords(h1.n, h1.d), ofWords(h0.n, h0.d), ofWords(e1.n, e1.d)]];
    })),
    areaMonth: Object.fromEntries(areas.map((a) => {
      const h1 = hh(thisMonth, a); const e1 = envOf(thisMonth, a);
      return [a, `This month: hand hygiene ${ofWords(h1.n, h1.d)}; environment ${ofWords(e1.n, e1.d)}.`];
    })),
    roundsShown: Math.min(ROUNDS_SHOWN, [...rounds.values()].filter((r) => r.t >= period[0]).length),
    voidedShown: [...rounds.values()].filter((r) => r.t >= period[0] && r.voided).length,
    guide: { on: guide, notAudited: guide && d >= ASK_FROM_DAY ? notAudited.filter((a) => !askedHh.has(a)).length : 0,
      noRoomFree: guide && (room.inService > 0 || room.closed > 0) && room.free === 0 ? 1 : 0 },
    roomsLine: `Free now: ${room.free} of ${room.inService} in service. ${room.inUse} in use, ${room.cleaning} being cleaned, ${room.closed} closed${room.notRecorded ? `, ${room.notRecorded} not recorded yet` : ''}.`,
    roomState: Object.fromEntries(siteRooms.map((r) => [r.id, rooms.get(r.id)?.state ?? ''])),
  };
}

// The results screen as shown, against the recount. A screen drawn a moment before the last write is
// asked again for up to ten seconds before the difference is reported.
const readResults = (page) => page.evaluate(() => ({
  tiles: Object.fromEntries([...document.querySelectorAll('.ipc [data-kpi]')].map((e) => [e.dataset.kpi,
    { value: e.querySelector('.ipc-kpi-value')?.textContent ?? null, beside: e.querySelector(':scope > p.meta')?.textContent ?? null }])),
  byArea: Object.fromEntries([...document.querySelectorAll('.ipc [data-test="by-area"] tbody tr[data-area]')].map((tr) => [tr.dataset.area, [...tr.querySelectorAll('td')].map((td) => td.textContent)])),
  roundsShown: document.querySelectorAll('.ipc .ipc-round').length,
  voidedShown: document.querySelectorAll('.ipc .ipc-round.is-voided').length,
  guideOn: document.querySelector('.ipc [data-test="guide"] .meta')?.textContent.startsWith('On.') ?? null,
  notAudited: document.querySelectorAll('.ipc [data-test="suggestions"] [data-rule="area-not-audited"]').length,
  noRoomFree: document.querySelectorAll('.ipc [data-test="suggestions"] [data-rule="no-isolation-room-free"]').length,
}));
function compareResults(shown, want) {
  const diffs = [];
  for (const [id, w] of Object.entries(want.tiles)) {
    const got = shown.tiles[id];
    if (!got) { diffs.push(`${id}: no tile`); continue; }
    if (got.value !== w.value) diffs.push(`${id}: tile shows ${got.value}, recount ${w.value}`);
    if (got.beside !== w.beside) diffs.push(`${id}: tile says "${got.beside}", recount "${w.beside}"`);
  }
  if (Object.keys(shown.tiles).length !== 4) diffs.push(`${Object.keys(shown.tiles).length} tiles shown, 4 expected`);
  for (const [a, w] of Object.entries(want.byArea)) if (JSON.stringify(shown.byArea[a]) !== JSON.stringify(w)) diffs.push(`by area ${a}: shown ${JSON.stringify(shown.byArea[a])}, recount ${JSON.stringify(w)}`);
  if (Object.keys(shown.byArea).length !== Object.keys(want.byArea).length) diffs.push(`${Object.keys(shown.byArea).length} areas in the table, recount ${Object.keys(want.byArea).length}`);
  if (shown.roundsShown !== want.roundsShown) diffs.push(`rounds listed: ${shown.roundsShown}, recount ${want.roundsShown}`);
  if (shown.voidedShown !== want.voidedShown) diffs.push(`rounds taken back: ${shown.voidedShown}, recount ${want.voidedShown}`);
  if (shown.guideOn !== want.guide.on) diffs.push(`guide on: shown ${shown.guideOn}, log ${want.guide.on}`);
  if (shown.notAudited !== want.guide.notAudited) diffs.push(`guide "no hand hygiene round this month": ${shown.notAudited} shown, recount ${want.guide.notAudited}`);
  if (shown.noRoomFree !== want.guide.noRoomFree) diffs.push(`guide "no isolation room free": ${shown.noRoomFree} shown, recount ${want.guide.noRoomFree}`);
  return diffs;
}
async function untilEqual(page, read, compare, when) {
  const end = Date.now() + 10000;
  let diffs; let want;
  for (;;) {
    want = recount(await storedLog(page));
    diffs = compare(await read(page), want);
    if (!diffs.length || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.deepEqual(diffs, [], `${when}: each figure on the screen equals the recount from the stored log`);
  return want;
}
async function openResults(page, role) {
  await asRole(page, role, 'results');
  await page.waitForSelector('.ipc [data-kpi="areas-audited"] .ipc-kpi-value');
}
const resultsEqualRecount = (page, when) => untilEqual(page, readResults, compareResults, when);
// The ward's month line on the audit screen.
const areaMonthEqualsRecount = (page, areaId, when) => untilEqual(page, (p) => textOf(p, '[data-test="area-month"]'),
  (shown, want) => (shown === want.areaMonth[areaId] ? [] : [`${areaId}: shown "${shown}", recount "${want.areaMonth[areaId]}"`]), when);
// The rooms line and each room's state on the rooms screen.
const roomsEqualRecount = (page, when) => untilEqual(page, (p) => p.evaluate(() => ({
  line: document.querySelector('[data-test="rooms-line"]')?.textContent ?? null,
  states: Object.fromEntries([...document.querySelectorAll('.ipc [data-room]')].map((li) => [li.dataset.room, li.dataset.state])),
})), (shown, want) => [
  ...(shown.line === want.roomsLine ? [] : [`rooms line: shown "${shown.line}", recount "${want.roomsLine}"`]),
  ...(JSON.stringify(shown.states) === JSON.stringify(want.roomState) ? [] : [`room states: shown ${JSON.stringify(shown.states)}, recount ${JSON.stringify(want.roomState)}`]),
], when);

// ---------------------------------------------------------------- the ward nurse: a full audit round
for (const [width, height] of SIZES) {
  test(`the ward nurse on a ${width}x${height} touch phone does a full audit round (hand hygiene counted with a tap taken back, saved, a follow-up action, an environment round, a room changed), and each count equals a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/ipc' });
    await openResults(page, 'ipc-lead');
    const before = await resultsEqualRecount(page, `${width} px, before`);
    await asRole(page, 'ward-nurse');
    assert.equal(await page.locator('.ipc').getAttribute('data-screen'), 'audit', 'the ward nurse opens on the audit round');
    await page.waitForSelector('[data-test="pick-area"]');
    await phoneOk(page, `${width} px, audit before an area`);
    await pickArea(page, 'ward-a1');
    await areaMonthEqualsRecount(page, 'ward-a1', `${width} px, ward A1 before the round`);
    // Hand hygiene: Done and Missed by touch; the last Done was a slip and is taken back.
    await tap(page, '[data-audit="hand-hygiene"]');
    await phoneOk(page, `${width} px, hand hygiene form`);
    const done = page.locator('[data-test="tally-done"]');
    const box = await done.boundingBox();
    assert.ok(box.y + box.height <= height, `the Done button is on the first screen (bottom at ${Math.round(box.y + box.height)} of ${height})`);
    for (const k of ['done', 'done', 'missed', 'done', 'done', 'done', 'missed', 'done']) await page.locator(`[data-test="tally-${k}"]`).tap();
    assert.equal(await textOf(page, '[data-test="tally-undo"]'), 'Take back the last tap (Done)');
    await page.locator('[data-test="tally-undo"]').tap();
    assert.equal(await textOf(page, '[data-test="tally-line"]'), '7 opportunities: 5 done, 2 missed (71%)');
    assert.equal(await textOf(page, '[data-test="save-round"]'), 'Pick how long you watched', 'no minutes picked in advance');
    await page.locator('[data-minutes="30"]').tap();
    assert.equal(await textOf(page, '[data-test="save-round"]'), 'Save round: 5 of 7 done');
    await phoneOk(page, `${width} px, round counted`);
    const hhRound = await saveRound(page);
    assert.deepEqual([hhRound.role, hhRound.data], ['ward-nurse', { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 7, done: 5, minutes: 30 }]);
    assert.equal(await textOf(page, '[data-test="score"]'), 'Hand hygiene: 5 of 7 (71%)');
    assert.equal(await page.locator('[data-test="saved"]').getAttribute('data-round'), hhRound.subject);
    await areaMonthEqualsRecount(page, 'ward-a1', `${width} px, ward A1 after the hand hygiene round`);
    // A follow-up action from the round: what (never who), a role, a date.
    await page.locator('[data-test="add-action"] > summary').tap();
    await page.locator('[data-test="action-title"]').fill('Refill the hand rub at the bay entrance');
    await page.selectOption('[data-test="action-owner"]', 'ward-nurse');
    await page.locator('[data-test="action-due"]').fill('2026-11-20');
    await phoneOk(page, `${width} px, follow-up action form`);
    const nActs = (await ofType(page, 'action.created')).length;
    await tap(page, '[data-test="save-action"]');
    await waitUntil(page, (n) => window.ospeli.core.events({ type: 'action.created' }).then((e) => e.length > n), nActs);
    const act = (await ofType(page, 'action.created')).at(-1);
    assert.deepEqual([act.role, act.data.ownerRole, act.data.sourceKind, act.data.sourceId, act.data.dueDate, act.data.placeId], ['ward-nurse', 'ward-nurse', 'audit', hhRound.subject, '2026-11-20', 'ward-a1']);
    // An environment round in the same area.
    await page.locator('[data-test="new-round"]').tap();
    await tap(page, '[data-audit="environment"]');
    for (const [item, res] of [['sink', 'met'], ['hand-rub', 'met'], ['sharps', 'not-met'], ['waste', 'not-seen'], ['clean-used', 'not-met'], ['surfaces', 'met']]) {
      await page.locator(`[data-item="${item}"] [data-result="${res}"]`).tap();
    }
    assert.equal(await textOf(page, '[data-test="save-round"]'), 'Save round: 3 of 5 met');
    await phoneOk(page, `${width} px, environment form`);
    const envRound = await saveRound(page);
    assert.deepEqual([envRound.role, envRound.data], ['ward-nurse', { audit: 'environment', areaId: 'ward-a1', items: { sink: 'met', 'hand-rub': 'met', sharps: 'not-met', waste: 'not-seen', 'clean-used': 'not-met', surfaces: 'met' } }]);
    assert.equal(await textOf(page, '[data-test="score"]'), 'Environment: 3 of 5 (60%)');
    await areaMonthEqualsRecount(page, 'ward-a1', `${width} px, ward A1 after the environment round`);
    // An isolation room changed as seen.
    await page.locator('.ipc-tabs [data-screen="rooms"]').tap();
    await page.waitForSelector('[data-test="rooms-line"]');
    await roomsEqualRecount(page, `${width} px, rooms before`);
    await phoneOk(page, `${width} px, rooms`);
    const room = page.locator('[data-room="iso-a1-2"]');
    const was = await room.getAttribute('data-state');
    const to = was === 'in-use' ? 'cleaning' : 'in-use';
    await tap(page, `[data-room="iso-a1-2"] [data-to="${to}"]`);
    await page.waitForSelector(`[data-room="iso-a1-2"][data-state="${to}"]`);
    assert.deepEqual((await ofType(page, 'ipc.room-state')).filter((e) => e.subject === 'iso-a1-2').at(-1), { subject: 'iso-a1-2', role: 'ward-nurse', data: { state: to } });
    await roomsEqualRecount(page, `${width} px, rooms after`);
    await phoneOk(page, `${width} px, rooms after the change`);
    // The lead's measures moved as the log says.
    await openResults(page, 'ipc-lead');
    const after = await resultsEqualRecount(page, `${width} px, after the nurse's round`);
    assert.deepEqual(after.counts.hh, [before.counts.hh[0] + 5, before.counts.hh[1] + 7, before.counts.hh[2] + 1], 'hand hygiene: 5 of 7 more, one round more');
    assert.deepEqual(after.counts.env, [before.counts.env[0] + 3, before.counts.env[1] + 5, before.counts.env[2] + 1], 'environment: 3 of 5 more, one round more');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the infection prevention lead on a phone
for (const [width, height] of SIZES) {
  test(`the infection prevention lead on a ${width}x${height} touch phone reads the measures, areas and rounds (each equal to a recount of the log), asks for a round from the guide, checks a done action, and sees the same figures with the guide off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/ipc' });
    // An audit action done on the ward, for the lead to check.
    const r = await run(page, 'ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'environment', items: { sharps: 'not-met', sink: 'met' } }, 'ward-nurse');
    const a = await run(page, 'ospeli_actions_create', { title: 'Swap the sharps bin in the treatment room', ownerRole: 'ward-nurse', source: { kind: 'audit', id: r.roundId }, placeId: 'ward-a2' }, 'ward-nurse');
    assert.equal((await run(page, 'ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'ward-nurse')).status, 'done');
    await asRole(page, 'ipc-lead');
    assert.equal(await page.locator('.ipc').getAttribute('data-screen'), 'results', 'the lead opens on the results');
    await page.waitForSelector('.ipc [data-kpi="areas-audited"] .ipc-kpi-value');
    const first = await resultsEqualRecount(page, `${width} px, on opening`);
    assert.ok(first.counts.hh[1] > 0 && first.counts.env[1] > 0 && first.counts.rooms.inService + first.counts.rooms.closed > 0, `the example month has something to count: ${JSON.stringify(first.counts)}`);
    assert.ok(first.guide.notAudited >= 1, 'the guide names an area with no hand hygiene round this month');
    await phoneOk(page, `${width} px, results`);
    // Ask for a round where the guide says none was done this month.
    const nAsks = (await ofType(page, 'ipc.round-asked')).length;
    await tap(page, '[data-rule="area-not-audited"] [data-test="ask-round"]');
    await waitUntil(page, (n) => window.ospeli.core.events({ type: 'ipc.round-asked' }).then((e) => e.length > n), nAsks);
    const asked = (await ofType(page, 'ipc.round-asked')).at(-1);
    assert.deepEqual([asked.role, asked.data.audit, asked.data.reason, asked.data.sourceRule], ['ipc-lead', 'hand-hygiene', 'Not audited this month', 'area-not-audited']);
    const afterAsk = await resultsEqualRecount(page, `${width} px, after asking for a round`);
    assert.equal(afterAsk.guide.notAudited, first.guide.notAudited - 1, 'that area leaves the guide\'s list');
    // Check the action the ward did.
    const row = page.locator(`[data-action="${a.actionId}"]`);
    await row.waitFor();
    await tap(page, `[data-action="${a.actionId}"] [data-result="worked"]`);
    await page.waitForFunction((id) => document.querySelector(`[data-action="${id}"]`)?.textContent.includes('checked: worked'), a.actionId);
    assert.deepEqual((await ofType(page, 'action.checked')).filter((e) => e.subject === a.actionId).map((e) => [e.role, e.data.result]), [['ipc-lead', 'worked']]);
    await phoneOk(page, `${width} px, results after the check`);
    // The guide off: the same figures, no suggestion; then on again.
    await tap(page, '[data-test="guide-switch"]');
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
    assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
    const off = await resultsEqualRecount(page, `${width} px, guide off`);
    assert.deepEqual(off.counts, afterAsk.counts, 'the same counts with the guide off');
    await tap(page, '[data-test="guide-switch"]');
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
    assert.deepEqual((await resultsEqualRecount(page, `${width} px, guide on again`)).counts, afterAsk.counts);
    await phoneOk(page, `${width} px, results at the end`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: reloaded mid-task with no network
for (const [width, height] of SIZES) {
  test(`at ${width}x${height} the ward nurse reloads mid-task with no network: the area, the saved round and the room are still there, and a round saved with no network survives a second reload`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/ipc' });
    await asRole(page, 'ward-nurse');
    await pickArea(page, 'ward-a3');
    await tap(page, '[data-audit="hand-hygiene"]');
    for (let i = 0; i < 4; i++) await page.locator('[data-test="tally-done"]').tap();
    await page.locator('[data-test="tally-missed"]').tap();
    await page.locator('[data-minutes="20"]').tap();
    const online = await saveRound(page);
    await page.locator('.ipc-tabs [data-screen="rooms"]').tap();
    await page.waitForSelector('[data-test="rooms-line"]');
    const was = await page.locator('[data-room="iso-a3-2"]').getAttribute('data-state');
    const to = was === 'cleaning' ? 'free' : 'cleaning';
    await tap(page, `[data-room="iso-a3-2"] [data-to="${to}"]`);
    await page.waitForSelector(`[data-room="iso-a3-2"][data-state="${to}"]`);
    await page.locator('.ipc-tabs [data-screen="audit"]').tap();
    await page.waitForSelector('[data-test="area-month"]');
    await offlineReady(page);
    await context.setOffline(true);
    await reloadPage(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
    assert.equal(await page.locator('[data-test="area"]').inputValue(), 'ward-a3', 'the area picked is remembered');
    const m1 = await areaMonthEqualsRecount(page, 'ward-a3', `${width} px, offline after the first reload`);
    assert.equal((await ofType(page, 'ipc.round-recorded')).filter((e) => e.subject === online.subject).length, 1, 'the round saved before is still in the log, once');
    // With no network, the task goes on: a second round counted and saved.
    await tap(page, '[data-audit="hand-hygiene"]');
    for (let i = 0; i < 3; i++) await page.locator('[data-test="tally-done"]').tap();
    for (let i = 0; i < 2; i++) await page.locator('[data-test="tally-missed"]').tap();
    await page.locator('[data-minutes="10"]').tap();
    await phoneOk(page, `${width} px, offline round counted`);
    const offRound = await saveRound(page);
    assert.deepEqual(offRound.data, { audit: 'hand-hygiene', areaId: 'ward-a3', opportunities: 5, done: 3, minutes: 10 });
    assert.equal(await textOf(page, '[data-test="score"]'), 'Hand hygiene: 3 of 5 (60%)');
    await reloadPage(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    assert.equal(await page.locator('[data-test="area"]').inputValue(), 'ward-a3');
    const m2 = await areaMonthEqualsRecount(page, 'ward-a3', `${width} px, offline after the second reload`);
    assert.notEqual(m2.areaMonth['ward-a3'], m1.areaMonth['ward-a3'], 'the month line moved with the round saved offline');
    assert.equal((await ofType(page, 'ipc.round-recorded')).filter((e) => e.subject === offRound.subject).length, 1, 'the round saved with no network is in the log, once');
    await page.locator('.ipc-tabs [data-screen="rooms"]').tap();
    await page.waitForSelector('[data-test="rooms-line"]');
    assert.equal(await page.locator('[data-room="iso-a3-2"]').getAttribute('data-state'), to, 'the room changed before is still changed');
    await roomsEqualRecount(page, `${width} px, rooms offline`);
    await phoneOk(page, `${width} px, rooms offline`);
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

test('#296 panel blocker 1 (red at e97866b, fixed at 6bb9997): a hand hygiene count in progress is lost when the page reloads; at 390x844 offline, 6 Done and 1 Missed should still be there with the area and audit picked', async () => {
  const { context, page } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  await pickArea(page, 'ward-b1');
  await offlineReady(page);
  await tap(page, '[data-audit="hand-hygiene"]');
  for (let i = 0; i < 6; i++) await page.locator('[data-test="tally-done"]').tap();
  await page.locator('[data-test="tally-missed"]').tap();
  assert.equal(await textOf(page, '[data-test="tally-line"]'), '7 opportunities: 6 done, 1 missed (86%)');
  await context.setOffline(true);
  await reloadPage(page);
  assert.equal(await page.locator('[data-test="area"]').inputValue(), 'ward-b1', 'the area is remembered');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ audit: document.querySelector('[data-audit][aria-pressed="true"]')?.dataset.audit ?? null, line: document.querySelector('[data-test="tally-line"]')?.textContent ?? null }));
  assert.deepEqual(after, { audit: 'hand-hygiene', line: '7 opportunities: 6 done, 1 missed (86%)' }, 'the count in progress survives the reload');
  // Once fixed: a saved round clears the draft.
  await page.locator('[data-minutes="20"]').tap();
  await saveRound(page);
  await reloadPage(page);
  assert.equal(await page.locator('[data-test="tally-line"]').count(), 0, 'after Save, no draft comes back');
  await context.setOffline(false);
  await context.close();
});

// ---------------------------------------------------------------- Undo of a person's own last action
for (const [width, height] of SIZES) {
  test(`at ${width}x${height} Undo takes back the right thing: the tally's last tap (Missed, then Done) with nothing written, and the infection prevention nurse's own round just saved, which alone leaves every measure`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/ipc' });
    await openResults(page, 'ipc-nurse');
    const before = await resultsEqualRecount(page, `${width} px, before`);
    await asRole(page, 'ipc-nurse', 'audit');
    await pickArea(page, 'ward-c1');
    const monthBefore = await textOf(page, '[data-test="area-month"]');
    const nLog = (await storedLog(page)).events.length;
    await tap(page, '[data-audit="hand-hygiene"]');
    for (const k of ['done', 'missed', 'done', 'done', 'missed']) await page.locator(`[data-test="tally-${k}"]`).tap();
    assert.equal(await textOf(page, '[data-test="tally-line"]'), '5 opportunities: 3 done, 2 missed (60%)');
    assert.equal(await textOf(page, '[data-test="tally-undo"]'), 'Take back the last tap (Missed)', 'Undo names the last tap');
    await page.locator('[data-test="tally-undo"]').tap();
    assert.equal(await textOf(page, '[data-test="tally-line"]'), '4 opportunities: 3 done, 1 missed (75%)', 'the Missed is taken back, not a Done');
    assert.equal(await textOf(page, '[data-test="tally-undo"]'), 'Take back the last tap (Done)');
    await page.locator('[data-test="tally-undo"]').tap();
    assert.equal(await textOf(page, '[data-test="tally-line"]'), '3 opportunities: 2 done, 1 missed (67%)', 'then the Done before it');
    assert.equal((await storedLog(page)).events.length, nLog, 'nothing is written while counting');
    await phoneOk(page, `${width} px, after taking back taps`);
    await page.locator('[data-minutes="20"]').tap();
    const mine = await saveRound(page);
    assert.deepEqual([mine.role, mine.data], ['ipc-nurse', { audit: 'hand-hygiene', areaId: 'ward-c1', opportunities: 3, done: 2, minutes: 20 }]);
    assert.notEqual(await textOf(page, '[data-test="area-month"]'), monthBefore, 'the round counts in the month line');
    // Results: take back her own round, the newest one.
    await openResults(page, 'ipc-nurse');
    const withRound = await resultsEqualRecount(page, `${width} px, with the round`);
    assert.equal(withRound.counts.live, before.counts.live + 1);
    const rowSel = `.ipc-round[data-round="${mine.subject}"]`;
    await page.waitForSelector(rowSel);
    assert.equal(await page.locator('.ipc-round').first().getAttribute('data-round'), mine.subject, 'her round is at the top of the list');
    await page.locator(`${rowSel} [data-test="void"] > summary`).tap();
    await phoneOk(page, `${width} px, take back open`);
    await tap(page, `${rowSel} [data-cmd="ospeli_ipc_round_void"]:text-is("Entered by mistake")`);
    await page.waitForSelector(`${rowSel}.is-voided`, { timeout: 15000 });
    assert.match(await page.locator(rowSel).textContent(), /taken back: Entered by mistake/);
    const voids = await ofType(page, 'ipc.round-voided');
    assert.deepEqual(voids.at(-1), { subject: mine.subject, role: 'ipc-nurse', data: { reason: 'Entered by mistake' } }, 'the void names her round');
    assert.equal(voids.filter((v) => v.subject === mine.subject).length, 1);
    const after = await resultsEqualRecount(page, `${width} px, after taking it back`);
    assert.deepEqual(after.tiles, before.tiles, 'every tile is as before the round');
    assert.deepEqual(after.byArea, before.byArea, 'every area is as before the round');
    assert.equal(after.voidedShown, before.voidedShown + 1, 'one more round shown as taken back, and only that one');
    assert.equal(await page.locator(`${rowSel} [data-test="void"]`).count(), 0, 'no second take back');
    // A reload keeps it, and the ward's month line is as before.
    await reloadPage(page, '.ipc [data-kpi="areas-audited"] .ipc-kpi-value');
    await page.waitForSelector(`${rowSel}.is-voided`);
    await asRole(page, 'ipc-nurse', 'audit');
    await pickArea(page, 'ward-c1');
    assert.equal(await textOf(page, '[data-test="area-month"]'), monthBefore, 'the month line is as before the round');
    await areaMonthEqualsRecount(page, 'ward-c1', `${width} px, ward C1 after taking it back`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('#296 panel blocker 2 (red at e97866b, fixed at 6bb9997): the ward nurse has no Undo after Save; at 390x844 the saved card should offer "Take back this round", and taking it back returns the area\'s hand hygiene count to its value before', async () => {
  const { context, page } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  await pickArea(page, 'ward-a2');
  const monthBefore = await textOf(page, '[data-test="area-month"]');
  await tap(page, '[data-audit="hand-hygiene"]');
  for (let i = 0; i < 3; i++) await page.locator('[data-test="tally-done"]').tap();
  await page.locator('[data-test="tally-missed"]').tap();
  await page.locator('[data-minutes="10"]').tap();
  const mine = await saveRound(page);
  const takeBack = page.locator('[data-test="saved"] [data-cmd="ospeli_ipc_round_void"], [data-test="saved"] summary:text-is("Take back this round")');
  assert.ok(await takeBack.count() > 0, 'the saved card offers "Take back this round"');
  if (await page.locator('[data-test="saved"] summary:text-is("Take back this round")').count()) await page.locator('[data-test="saved"] summary:text-is("Take back this round")').tap();
  await tap(page, '[data-test="saved"] [data-cmd="ospeli_ipc_round_void"]');
  await waitUntil(page, (id) => window.ospeli.core.events({ type: 'ipc.round-voided' }).then((e) => e.some((x) => x.subject === id)), mine.subject);
  await page.waitForFunction((t) => document.querySelector('[data-test="area-month"]')?.textContent === t, monthBefore);
  await areaMonthEqualsRecount(page, 'ward-a2', 'after the ward nurse takes back her round');
  await context.close();
});

test('#296 panel blocker 3 (red at e97866b, fixed at 6bb9997): a ward nurse can take back a round the infection prevention nurse recorded; it should be refused and nothing written', async () => {
  const { context, page } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  const theirs = await run(page, 'ospeli_ipc_round_record', { areaId: 'ward-a1', audit: 'hand-hygiene', opportunities: 10, done: 6, minutes: 20 }, 'ipc-nurse');
  assert.equal(theirs.status, 'done');
  const out = await run(page, 'ospeli_ipc_round_void', { roundId: theirs.roundId, reason: 'Entered by mistake' }, 'ward-nurse');
  const voids = (await ofType(page, 'ipc.round-voided')).filter((v) => v.subject === theirs.roundId);
  assert.deepEqual({ refused: Boolean(out.error), written: voids.length }, { refused: true, written: 0 }, `ward nurse taking back the IPC nurse's round: ${JSON.stringify(out)}`);
  await context.close();
});

test('#296 panel blocker 4 (red at e97866b, fixed at 6bb9997): the infection prevention lead cannot add a follow-up action from a round on the results; at 1280 px a round row should offer it and write action.created for that round', async () => {
  const { context, page } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/ipc' });
  await openResults(page, 'ipc-lead');
  const row = page.locator('.ipc-round:not(.is-voided)').first();
  const roundId = await row.getAttribute('data-round');
  const add = row.locator('[data-cmd="ospeli_actions_create"], summary:has-text("follow-up action")');
  assert.ok(await add.count() > 0, `round ${roundId} offers "Add a follow-up action" on the results`);
  const n = (await ofType(page, 'action.created')).length;
  if (await row.locator('summary:has-text("follow-up action")').count()) await row.locator('summary:has-text("follow-up action")').first().click();
  await row.locator('input[type="text"]').first().fill('Repeat the round at the night shift change');
  await row.locator('select').first().selectOption('ipc-nurse');
  await row.locator('[data-cmd="ospeli_actions_create"]').click();
  await waitUntil(page, (k) => window.ospeli.core.events({ type: 'action.created' }).then((e) => e.length > k), n);
  const act = (await ofType(page, 'action.created')).at(-1);
  assert.deepEqual([act.role, act.data.sourceKind, act.data.sourceId], ['ipc-lead', 'audit', roundId]);
  await page.waitForFunction(() => document.querySelector('[data-test="actions"]')?.textContent.includes('Repeat the round at the night shift change'));
  await context.close();
});

// ---------------------------------------------------------------- lane C run 6: tests for lane B run 6's new behaviour
// Added after module/infection-prevention 6bb9997 fixed the four panel blockers above. The tests above are
// unchanged. These cover what the fix added and nothing tested yet: the count in progress is kept per role
// (one person's draft never shows to, or is wiped by, another role on the same phone) and holds counts and
// picks only; the saved card's "Take back this round" by touch, with its words after; the follow-up action
// from a round row on the results with a due date; and every figure recounted from a hand-built event log
// whose answers are written here by hand.
// KNOWN DEFECT (red): the count in progress is one draft per phone, not per role, and is restored only when
// the screen opens on the draft's own area. web/app/modules/ipc/view.js:31 and :42 keep one key
// ('ospeli-ipc-draft') that any role's next tap overwrites; view.js:134 restores the draft only if the
// remembered area is the draft's, and picking that area again (view.js:227, keepDraft with no audit
// picked) removes it. So a ward nurse's count is lost when someone else uses the shared phone.

test('KNOWN DEFECT (lane C run 6, #296 blocker 1 follow-up: one draft per phone, not per role): the count in progress is kept per role and holds counts and picks only: at 360x640 the ward nurse\'s 4 Done and 2 Missed survive the infection prevention nurse using the same phone, and never show to her', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  await pickArea(page, 'ward-b2');
  await tap(page, '[data-audit="hand-hygiene"]');
  for (const k of ['done', 'done', 'missed', 'done', 'missed', 'done']) await page.locator(`[data-test="tally-${k}"]`).tap();
  await page.locator('[data-minutes="30"]').tap();
  const line = '6 opportunities: 4 done, 2 missed (67%)';
  assert.equal(await textOf(page, '[data-test="tally-line"]'), line);
  // What is kept on the phone: counts, picks, the area and the role. Nothing else, and no name.
  const kept = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('ospeli-ipc')).map((k) => [k, localStorage.getItem(k)])));
  const draft = JSON.parse(kept['ospeli-ipc-draft'] ?? 'null');
  assert.ok(draft, 'a draft is kept on the phone while counting');
  assert.deepEqual(Object.keys(draft).sort(), ['area', 'audit', 'done', 'items', 'minutes', 'missed', 'role', 'taps']);
  assert.deepEqual([draft.role, draft.area, draft.audit, draft.done, draft.missed, draft.minutes], ['ward-nurse', 'ward-b2', 'hand-hygiene', 4, 2, 30]);
  const nLog = (await storedLog(page)).events.length;
  // The infection prevention nurse picks up the same phone: she does not see the ward nurse's count, and
  // picking an area and an audit of her own must not wipe it.
  await asRole(page, 'ipc-nurse', 'audit');
  await page.waitForSelector('[data-test="area-month"]');
  assert.equal(await page.locator('[data-test="tally-line"]').count(), 0, 'the IPC nurse does not see the ward nurse\'s count');
  await pickArea(page, 'ward-c1');
  await tap(page, '[data-audit="environment"]');
  await page.locator('[data-result="met"]').first().tap();
  await reloadPage(page);
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('[data-test="area"]').inputValue(), 'ward-c1', 'the phone remembers the last area picked');
  await pickArea(page, 'ward-b2');
  await page.waitForTimeout(300);
  const back = await page.evaluate(() => ({ audit: document.querySelector('[data-audit][aria-pressed="true"]')?.dataset.audit ?? null, line: document.querySelector('[data-test="tally-line"]')?.textContent ?? null }));
  assert.deepEqual(back, { audit: 'hand-hygiene', line }, 'the ward nurse\'s count is still there after another role used the phone');
  assert.equal((await storedLog(page)).events.length, nLog, 'nothing is written while counting');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the saved card\'s "Take back this round" by touch at 360x640: a picked reason, the card says it is taken back and leaves every measure, no second take back, and the month line and the log agree', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  await pickArea(page, 'ward-b1');
  const monthBefore = await textOf(page, '[data-test="area-month"]');
  await tap(page, '[data-audit="hand-hygiene"]');
  for (const k of ['done', 'missed', 'done']) await page.locator(`[data-test="tally-${k}"]`).tap();
  await page.locator('[data-minutes="10"]').tap();
  const mine = await saveRound(page);
  assert.notEqual(await textOf(page, '[data-test="area-month"]'), monthBefore);
  await page.locator('[data-test="take-back"] > summary').tap();
  await phoneOk(page, '360 px, take back open on the saved card');
  await tap(page, '[data-test="saved"] [data-cmd="ospeli_ipc_round_void"]:text-is("Wrong area")');
  await page.waitForSelector('[data-test="taken-back"]', { timeout: 15000 });
  assert.equal(await textOf(page, '[data-test="taken-back"]'), 'Hand hygiene: 2 of 3 (67%), taken back (Wrong area). It leaves every measure.');
  assert.equal(await page.locator('[data-test="saved"] [data-cmd="ospeli_ipc_round_void"]').count(), 0, 'no second take back');
  const voids = (await ofType(page, 'ipc.round-voided')).filter((v) => v.subject === mine.subject);
  assert.deepEqual(voids, [{ subject: mine.subject, role: 'ward-nurse', data: { reason: 'Wrong area' } }]);
  await page.waitForFunction((t) => document.querySelector('[data-test="area-month"]')?.textContent === t, monthBefore);
  await areaMonthEqualsRecount(page, 'ward-b1', '360 px, after the saved card take back');
  await phoneOk(page, '360 px, taken back');
  await page.locator('[data-test="new-round"]').tap();
  await page.waitForSelector('[data-audit="hand-hygiene"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the infection prevention lead adds a follow-up action from a round row on a 390x844 phone, with a due date: it names that round and its area, the row counts it as open, and a round taken back offers no action', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await openResults(page, 'ipc-lead');
  const row = page.locator('.ipc-round:not(.is-voided)').first();
  const roundId = await row.getAttribute('data-round');
  const rowSel = `.ipc-round[data-round="${roundId}"]`;
  const area = (await ofType(page, 'ipc.round-recorded')).find((e) => e.subject === roundId).data.areaId;
  const openBefore = (await ofType(page, 'action.created')).filter((a) => a.data.sourceId === roundId).length;
  await page.locator(`${rowSel} [data-test="round-action"] > summary`).tap();
  await page.locator(`${rowSel} input[type="text"]`).fill('Hand rub at every bed space');
  await page.locator(`${rowSel} select`).selectOption('support-supervisor');
  await page.locator(`${rowSel} input[type="date"]`).fill('2026-11-24');
  await phoneOk(page, '390 px, action form on a round row');
  assert.equal(await textOf(page, `${rowSel} [data-cmd="ospeli_actions_create"]`), 'Save the action');
  await tap(page, `${rowSel} [data-cmd="ospeli_actions_create"]`);
  await waitUntil(page, ([id, k]) => window.ospeli.core.events({ type: 'action.created' }).then((e) => e.filter((x) => x.data?.sourceId === id).length > k), [roundId, openBefore]);
  const act = (await ofType(page, 'action.created')).filter((a) => a.data.sourceId === roundId).at(-1);
  assert.equal(act.role, 'ipc-lead');
  assert.deepEqual([act.data.sourceKind, act.data.ownerRole, act.data.dueDate, act.data.placeId, act.data.title], ['audit', 'support-supervisor', '2026-11-24', area, 'Hand rub at every bed space']);
  await page.waitForFunction((s) => /actions: \d+ open/.test(document.querySelector(s)?.textContent || ''), rowSel);
  // A round taken back is out of every measure: no action is offered from it.
  const voided = page.locator('.ipc-round.is-voided');
  if (await voided.count()) assert.equal(await voided.first().locator('[data-test="round-action"]').count(), 0, 'a taken-back round offers no action');
  await phoneOk(page, '390 px, after the action');
  assert.deepEqual(errors, []);
  await context.close();
});

// A hand-built log: the seed's audit events are swapped for these through the app's own import, and every
// figure is checked against numbers worked out by hand here (and against the recount above).
test('every measure recounted from a hand-built event log at 390x844: the four tiles, the areas table, the rounds list, the guide and a month line equal numbers worked out by hand', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  const ids = await page.evaluate(async () => (await window.ospeli.core.listEntities()).filter((e) => ['ward', 'department', 'site'].includes(e.type)).map((e) => ({ id: e.id, type: e.type, off: e.utcOffsetMinutes ?? null })));
  const wards = ids.filter((e) => e.type === 'ward').map((e) => e.id).sort();
  assert.deepEqual(wards, ['ward-a1', 'ward-a2', 'ward-a3', 'ward-b1', 'ward-b2', 'ward-c1'], 'the example site\'s wards');
  const depts = AREA_DEPTS.filter((d) => ids.some((e) => e.id === d));
  assert.deepEqual(depts, AREA_DEPTS);
  const off = ids.find((e) => e.type === 'site' && e.off != null)?.off ?? 0;
  const at = (local) => new Date(Date.parse(`${local}:00Z`) - off * MIN).toISOString(); // site wall clock to a time stamp
  const E = (type, subject, local, data, actorRole = 'ward-nurse') => ({ type, subject, actorRole, at: at(local), data });
  const hand = [
    E('ipc.round-recorded', 'ipc-00001', '2026-11-10T10:00', { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 10, done: 8, minutes: 20 }),
    E('ipc.round-recorded', 'ipc-00002', '2026-11-14T21:00', { audit: 'hand-hygiene', areaId: 'ward-a2', opportunities: 10, done: 5, minutes: 30 }, 'ipc-nurse'), // Saturday night
    E('ipc.round-recorded', 'ipc-00003', '2026-11-12T10:00', { audit: 'hand-hygiene', areaId: 'ward-b1', opportunities: 4, done: 4, minutes: 10 }),
    E('ipc.round-voided', 'ipc-00003', '2026-11-12T10:05', { reason: 'Counted twice' }),
    E('ipc.round-recorded', 'ipc-00004', '2026-10-25T10:00', { audit: 'hand-hygiene', areaId: 'ward-a1', opportunities: 10, done: 6, minutes: 20 }), // a Sunday, last month, in the 28 days
    E('ipc.round-recorded', 'ipc-00005', '2026-10-05T10:00', { audit: 'hand-hygiene', areaId: 'dept-emergency', opportunities: 20, done: 20, minutes: 45 }, 'ae-nic'), // last month, before the 28 days
    E('ipc.round-recorded', 'ipc-00006', '2026-11-11T10:00', { audit: 'environment', areaId: 'ward-a1', items: { sink: 'met', 'hand-rub': 'met', sharps: 'not-met', waste: 'not-seen' } }),
    E('ipc.round-recorded', 'ipc-00007', '2026-11-13T10:00', { audit: 'environment', areaId: 'ward-b2', items: { sharps: 'not-met', surfaces: 'met', equipment: 'not-met' } }, 'ipc-nurse'),
    E('ipc.room-state', 'iso-a1-1', '2026-11-16T08:00', { state: 'free' }),
    E('ipc.room-state', 'iso-a1-2', '2026-11-16T08:00', { state: 'in-use' }),
    E('ipc.room-state', 'iso-a2-1', '2026-11-16T08:00', { state: 'closed', reason: 'Deep clean' }),
    E('ipc.room-state', 'iso-b1-1', '2026-11-16T08:00', { state: 'cleaning' }),
    E('ipc.room-state', 'iso-ed-1', '2026-11-16T08:00', { state: 'free' }),
  ];
  const loaded = await page.evaluate(async ([list, types]) => {
    const core = window.ospeli.core;
    const file = await core.exportData();
    const kept = file.events.filter((e) => !types.includes(e.type));
    const t0 = new Date().toISOString();
    file.events = [...kept, ...list.map((e) => ({ ...e, recordedAt: e.at < t0 ? e.at : t0 }))].map((e, i) => ({ ...e, seq: i + 1 }));
    await core.importData(file, 'ipc-lead');
    return (await core.events({ type: types })).length;
  }, [hand, LOG_TYPES]);
  assert.equal(loaded, hand.length, 'the audit log is now exactly the hand-built one');
  await reloadPage(page, 'html[data-ready="true"]');
  assert.equal((await ofType(page, 'ipc.round-recorded')).length, 7, 'no audit history is added back on reload');
  await openResults(page, 'ipc-lead');
  const shown = await readResults(page);
  const nAreas = wards.length + depts.length;
  // Worked out by hand. Hand hygiene, last 28 days (from 20 Oct): rounds 1, 2 and 4 (3 is taken back, 5 is
  // too old): 8 + 5 + 6 = 19 of 10 + 10 + 10 = 30, 63%; 20 + 30 + 20 = 70 min; round 2 at night; rounds 2
  // and 4 at a weekend. Environment: met 2 + 1 = 3 of checked 3 + 3 = 6, 50%; one not seen; sharps not met
  // twice, shared equipment once. Rooms: free a1-1 and ed-1 (2) of 4 in service; a2-1 closed; 14 - 5 = 9
  // not recorded. Areas audited this month: ward A1 and ward A2.
  assert.deepEqual(shown.tiles, {
    'hand-hygiene-compliance': { value: '63%', beside: '19 of 30 opportunities; 3 rounds, 70 min watched; 1 at night, 2 at a weekend.' },
    'environment-score': { value: '50%', beside: '3 of 6 items met in 2 rounds; 1 not seen. Most often not met: Sharps bins closed and below the fill line (2), Shared equipment cleaned and marked clean (1).' },
    'isolation-room-availability': { value: '50%', beside: '2 of 4 in service now; 1 closed, 9 not recorded.' },
    'areas-audited': { value: `${Math.round((2 / nAreas) * 100)}%`, beside: `2 of ${nAreas} areas this month.` },
  });
  assert.deepEqual(shown.byArea['ward-a1'], ['8 of 10 (80%)', '6 of 10 (60%)', '2 of 3 (67%)']);
  assert.deepEqual(shown.byArea['ward-a2'], ['5 of 10 (50%)', 'No round yet', 'No round yet']);
  assert.deepEqual(shown.byArea['ward-b1'], ['No round yet', 'No round yet', 'No round yet'], 'a round taken back counts for nothing');
  assert.deepEqual(shown.byArea['ward-b2'], ['No round yet', 'No round yet', '1 of 3 (33%)']);
  assert.deepEqual(shown.byArea['dept-emergency'], ['No round yet', '20 of 20 (100%)', 'No round yet']);
  assert.equal(Object.keys(shown.byArea).length, nAreas);
  assert.deepEqual([shown.roundsShown, shown.voidedShown], [6, 1], 'rounds 1, 2, 3, 4, 6 and 7 listed; round 3 taken back');
  assert.deepEqual([shown.guideOn, shown.notAudited, shown.noRoomFree], [true, nAreas - 2, 0], 'day 17: every area but A1 and A2 is suggested; a room is free');
  // The recount above agrees with the hand numbers too.
  await resultsEqualRecount(page, '390 px, hand-built log');
  await phoneOk(page, '390 px, results from the hand-built log');
  await asRole(page, 'ward-nurse');
  await pickArea(page, 'ward-a1');
  assert.equal(await textOf(page, '[data-test="area-month"]'), 'This month: hand hygiene 8 of 10 (80%); environment 2 of 3 (67%).');
  // Undo by role on the hand-built log: the ward nurse cannot take back the IPC nurse's round 2; the IPC
  // lead can, and the tile drops to rounds 1 and 4 only: 8 + 6 = 14 of 20, 70%; 40 min; none at night.
  // Round 1 is 7 days old: past the take-back window, refused even to the lead.
  const refused = await run(page, 'ospeli_ipc_round_void', { roundId: 'ipc-00002', reason: 'Entered by mistake' }, 'ward-nurse');
  assert.equal(refused.error, 'forbidden', JSON.stringify(refused));
  const old = await run(page, 'ospeli_ipc_round_void', { roundId: 'ipc-00001', reason: 'Wrong area' }, 'ipc-lead');
  assert.equal(old.error, 'conflict', JSON.stringify(old));
  const ok = await run(page, 'ospeli_ipc_round_void', { roundId: 'ipc-00002', reason: 'Wrong area' }, 'ipc-lead');
  assert.equal(ok.status, 'done', JSON.stringify(ok));
  assert.deepEqual((await ofType(page, 'ipc.round-voided')).map((v) => v.subject), ['ipc-00003', 'ipc-00002'], 'only the lead\'s take back is written');
  await openResults(page, 'ipc-lead');
  await page.waitForFunction(() => document.querySelector('.ipc [data-kpi="hand-hygiene-compliance"] .ipc-kpi-value')?.textContent === '70%');
  assert.equal(await textOf(page, '.ipc [data-kpi="hand-hygiene-compliance"] > p.meta'), '14 of 20 opportunities; 2 rounds, 40 min watched; 0 at night, 1 at a weekend.');
  await resultsEqualRecount(page, '390 px, hand-built log after the lead takes back round 2');
  assert.deepEqual(errors, []);
  await context.close();
});
