// Maternity and children's flow (module maternity): the personas' whole task, end to end, on the
// narrow phones (360 and 390 px), with the four checks the module kit asks of a persona test:
//   - the main task, start to finish, with no sideways scroll and the phone rules (44 px targets,
//     15 px text) for the front-line roles;
//   - Undo of the main action (an arrival, a count) puts the board and the measures back;
//   - what was saved with no connection is still there after a reload with no connection;
//   - every count and measure on the screen equals a recount made here, in the test, straight from
//     the event log stored on the device (not from the module's own functions).
// Personas: the charge midwife (midwife-in-charge), the neonatal unit charge nurse (neonatal-nic)
// and the patient flow coordinator (bed-manager). Places, times and counts only: no clinical detail.
// Fictional data only (the synthetic example hospital).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T14:00:00Z';
const MIN = 60e3; const HOUR = 3600e3; const DAY = 86400e3;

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
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mat');
    if (location.hash === '#/maternity') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/maternity';
  });
  await boardReady(page, role);
}
const boardReady = (page, role) => page.waitForFunction((r) => { const x = document.querySelector('.mat'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="board"]'); }, role);
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const waitSaved = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="saved"]')?.textContent || ''), re.source);
const colCount = async (page, col) => Number(await page.locator(`[data-test="count-${col}"]`).textContent());
const waitCol = (page, col, n) => page.waitForFunction(([c, x]) => Number(document.querySelector(`[data-test="count-${c}"]`)?.textContent) === x, [col, n]);
const stat = async (page, id) => (await page.locator(`[data-test="${id}"] b`).textContent()).trim();
const kpiMeta = (page, id) => page.locator(`[data-kpi="${id}"] .meta`).first().textContent();
// The stored events the module's records are made of (stays and declared counts), in the order saved.
const storedEvents = (page) => page.evaluate(async () => (await window.ospeli.core.events({ type: ['code.opened', 'code.stage', 'code.closed', 'maternity.capacity-declared'] }))
  .sort((a, b) => a.seq - b.seq).map(({ seq, type, subject, actorRole, at, data }) => ({ seq, type, subject, actorRole, at, data })));
const lastOpened = async (page) => (await storedEvents(page)).filter((e) => e.type === 'code.opened').at(-1);
async function checkPhone(page, label, front = true) {
  const o = await noSideways(page);
  assert.ok(o <= 0, `${label}: scrolls sideways by ${o} px`);
  if (front) assert.deepEqual(await phoneProblems(page), [], `${label}: phone rules`);
}

// ---------------------------------------------------------------- the recount
// Written here from the measures' published definitions, reading only the stored events: one stay
// per "code.opened" of kind maternity-stay; its places from "code.stage" (assessment and
// "assessment.back" are the same place); a move to another place taken back to the place before
// within 10 minutes is a correction and counts as never made; two marks in a row in one place are one.
const PLACE = { assessment: 'assessment', 'assessment.back': 'assessment', 'birthing-room': 'birthing-room', postnatal: 'postnatal', 'ready-home': 'ready-home' };
function readStays(events, unitId) {
  const all = new Map();
  for (const e of events) {
    const d = e.data || {};
    const s = all.get(e.subject);
    if (e.type === 'code.opened' && d.kind === 'maternity-stay' && !s) all.set(e.subject, { code: e.subject, unit: d.placeId, openedAt: e.at, marks: [], closedAt: null, reason: null });
    else if (e.type === 'code.stage' && s && !s.closedAt && PLACE[d.stage]) { s.marks.push({ place: PLACE[d.stage], at: e.at, ms: Date.parse(e.at) }); if (d.placeId) s.unit = d.placeId; }
    else if (e.type === 'code.closed' && s && !s.closedAt) { s.closedAt = e.at; s.reason = d.reason ?? null; }
  }
  const stays = [...all.values()].filter((s) => s.unit === unitId);
  for (const s of stays) {
    const kept = [];
    for (let i = 0; i < s.marks.length; i++) {
      const here = s.marks[i]; const then = s.marks[i + 1]; const before = kept[kept.length - 1];
      if (before && here.place === before.place) continue;
      if (before && then && then.place === before.place && then.ms - here.ms <= 10 * MIN) { i++; continue; }
      kept.push(here);
    }
    s.places = kept;
  }
  return stays;
}
const med = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
// The screen's own way of writing a number of minutes and a percentage.
const minutesWords = (x) => {
  if (x == null) return 'Not enough data yet';
  const m = Math.max(0, Math.round(x));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
};
function recount(events, { unitId, nowMs, offsetMinutes }) {
  const lo = nowMs - 7 * DAY;
  const inWeek = (iso) => iso != null && Date.parse(iso) >= lo && Date.parse(iso) < nowMs;
  const stays = readStays(events, unitId);
  const genuine = stays.filter((s) => s.reason !== 'Opened in error');
  // The board now.
  const board = { assessment: 0, 'birthing-room': 0, postnatal: 0, 'ready-home': 0 };
  for (const s of stays) if (!s.closedAt && s.places.length) board[s.places.at(-1).place]++;
  // Measure 1: arrival to leaving the assessment area.
  const waits = []; let stillWaiting = 0;
  for (const s of genuine) {
    if (s.places[0]?.place !== 'assessment') continue;
    const left = s.places[1]?.at ?? s.closedAt;
    if (!left) { stillWaiting++; continue; }
    if (inWeek(left)) waits.push((Date.parse(left) - s.places[0].ms) / MIN);
  }
  // Measure 2: last "ready to go home" to going home.
  const ready = []; let notMarked = 0; let readyNow = 0;
  for (const s of stays) {
    const last = s.places.at(-1);
    if (!s.closedAt) { if (last?.place === 'ready-home') readyNow++; continue; }
    if (s.reason !== 'Went home' || !inWeek(s.closedAt)) continue;
    if (last?.place === 'ready-home') ready.push((Date.parse(s.closedAt) - last.ms) / MIN); else notMarked++;
  }
  // The counts in force, and measure 3: care-space-hours in use over care-space-hours open.
  const ok = (n) => Number.isInteger(n) && n >= 0 && n <= 99;
  const decl = events.filter((e) => e.type === 'maternity.capacity-declared' && e.subject === unitId && ['roomsOpen', 'spacesOpen', 'spacesInUse'].every((k) => ok(e.data?.[k])));
  const latest = decl.at(-1)?.data ?? null;
  const steps = decl.map((e) => ({ ms: Date.parse(e.at), open: e.data.spacesOpen, used: e.data.spacesInUse })).sort((a, b) => a.ms - b.ms);
  let usedH = 0; let openH = 0; let uncounted = 0;
  for (let t = lo; t < nowMs;) {
    const inForce = steps.filter((x) => x.ms <= t).at(-1);
    const next = steps.find((x) => x.ms > t);
    const end = Math.min(nowMs, next ? next.ms : nowMs);
    const h = (end - t) / HOUR;
    if (inForce) { usedH += inForce.used * h; openH += inForce.open * h; } else uncounted += h;
    t = end;
  }
  // Today at the site.
  const localMidnight = Math.floor((nowMs + offsetMinutes * MIN) / DAY) * DAY - offsetMinutes * MIN;
  const today = (iso) => iso != null && Date.parse(iso) >= localMidnight && Date.parse(iso) < nowMs;
  const arrived = genuine.filter((s) => today(s.openedAt)).length;
  const wentHome = genuine.filter((s) => s.closedAt && today(s.closedAt) && s.reason === 'Went home').length;
  const otherwise = genuine.filter((s) => s.closedAt && today(s.closedAt) && s.reason !== 'Went home').length;
  const occ = openH > 0 ? Math.round((usedH / openH) * 1000) / 10 : null;
  return {
    board, latest, arrived, wentHome, otherwise,
    wait: { text: minutesWords(med(waits)), n: waits.length, waiting: stillWaiting },
    ready: { text: minutesWords(med(ready)), n: ready.length, notMarked, waiting: readyNow },
    occupancy: { text: occ == null ? 'Not enough data yet' : `${Math.round(occ)}%`, usedH, openH, uncounted },
  };
}

// Freeze the page's clock a moment from now and open the page again (away and back), so the
// screen and the recount are made at the very same time; then compare every count and measure.
async function matchesRecount(page, role, unitId, label) {
  const nowMs = (await page.evaluate(() => Date.now())) + 1000;
  await page.clock.setFixedTime(nowMs);
  await page.evaluate(() => { document.querySelector('.mat').dataset.stale = 'true'; location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate(() => { location.hash = '#/maternity'; });
  await boardReady(page, role);
  await page.waitForSelector('[data-test="measures"] [data-kpi]');
  const events = await storedEvents(page);
  const offsetMinutes = await page.evaluate(async () => (await window.ospeli.core.listEntities()).find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0);
  const want = recount(events, { unitId, nowMs, offsetMinutes });
  const tag = (x) => `${label}: ${x}`;
  assert.ok(want.wait.n > 0 && want.ready.n > 0 && want.occupancy.openH > 0 && want.latest, tag('the recount has something to count'));
  for (const col of Object.keys(want.board)) assert.equal(await colCount(page, col), want.board[col], tag(`${col} count on the board`));
  assert.equal(await stat(page, 'rooms-in-use'), String(want.board['birthing-room']), tag('birthing rooms in use'));
  assert.equal(await stat(page, 'rooms-open'), String(want.latest.roomsOpen), tag('birthing rooms open'));
  assert.equal(await stat(page, 'spaces-open'), String(want.latest.spacesOpen), tag('care spaces open'));
  assert.equal(await stat(page, 'spaces-in-use'), String(want.latest.spacesInUse), tag('care spaces in use'));
  assert.equal(await stat(page, 'spaces-free'), String(want.latest.spacesOpen - want.latest.spacesInUse), tag('care spaces free'));
  assert.equal((await page.locator('[data-test="today"]').textContent()).trim(),
    `Today: ${want.arrived} arrived, ${want.wentHome} went home, ${want.otherwise} left otherwise.`, tag('today line'));
  const val = (id) => page.locator(`[data-kpi="${id}"] .mat-kpi-val`).textContent();
  assert.equal(await val('assessment-wait'), want.wait.text, tag('assessment wait value'));
  assert.equal(await kpiMeta(page, 'assessment-wait'), `${want.wait.n} left the assessment area; ${want.wait.waiting} waiting there now.`, tag('assessment wait counts'));
  assert.equal(await val('ready-to-left'), want.ready.text, tag('ready to leaving value'));
  assert.equal(await kpiMeta(page, 'ready-to-left'), `${want.ready.n} went home after being marked ready; ${want.ready.notMarked} went home without; ${want.ready.waiting} ready now.`, tag('ready to leaving counts'));
  assert.equal(await val('care-space-occupancy'), want.occupancy.text, tag('occupancy value'));
  const m = (await kpiMeta(page, 'care-space-occupancy')).match(/^([\d.]+) of ([\d.]+) care-space-hours(?:; ([\d.]+) hours before)?/);
  assert.ok(m, tag('occupancy line has its numbers'));
  assert.ok(Math.abs(Number(m[1]) - want.occupancy.usedH) < 0.01, tag(`care-space-hours in use ${m[1]} vs recount ${want.occupancy.usedH}`));
  assert.ok(Math.abs(Number(m[2]) - want.occupancy.openH) < 0.01, tag(`care-space-hours open ${m[2]} vs recount ${want.occupancy.openH}`));
  assert.ok(Math.abs(Number(m[3] ?? 0) - want.occupancy.uncounted) < 0.01, tag('hours before the first count'));
  return want;
}
const unitOfStay = async (page, code) => (await storedEvents(page)).find((e) => e.type === 'code.opened' && e.subject === code).data.placeId;
const anyUnit = async (page) => (await storedEvents(page)).find((e) => e.type === 'code.opened' && e.data?.kind === 'maternity-stay').data.placeId;

// ---------------------------------------------------------------- the charge midwife
for (const width of [360, 390]) {
  test(`charge midwife on a ${width} px phone: a whole stay from arrival to going home, Undo of a slip, and every count and measure equals a recount from the stored events`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK });
    await setRole(page, 'midwife-in-charge');
    await boardReady(page, 'midwife-in-charge');
    await checkPhone(page, 'board on arrival');
    const waitN = async () => Number((await kpiMeta(page, 'assessment-wait')).match(/^(\d+)/)[1]);
    const readyN = async () => Number((await kpiMeta(page, 'ready-to-left')).match(/^(\d+)/)[1]);
    const todayNums = async () => (await page.locator('[data-test="today"]').textContent()).match(/\d+/g).map(Number);
    const start = { a: await colCount(page, 'assessment'), wait: await waitN(), ready: await readyN(), today: await todayNums() };

    // A slip: an arrival recorded by mistake, taken back with Undo. Nothing is erased; the stay is
    // closed as opened in error, and it counts nowhere.
    await tap(page, '[data-test="new-arrival"]');
    await checkPhone(page, 'arrival form');
    await tap(page, '[data-test="arrival-source"] [data-value="walk-in"]');
    await tap(page, '[data-test="arrival-save"]');
    await waitSaved(page, /Saved: new arrival/);
    await waitCol(page, 'assessment', start.a + 1);
    const slip = (await lastOpened(page)).subject;
    await tap(page, '[data-test="undo"]');
    await waitSaved(page, /taken back/);
    await waitCol(page, 'assessment', start.a);
    assert.equal(await page.locator(`.mat [data-code="${slip}"]`).count(), 0, 'the slip is off the board');
    const slipEvents = (await storedEvents(page)).filter((e) => e.subject === slip).map((e) => [e.type, e.actorRole, e.data?.reason ?? e.data?.stage ?? null]);
    assert.deepEqual(slipEvents, [['code.opened', 'midwife-in-charge', null], ['code.stage', 'midwife-in-charge', 'assessment'], ['code.closed', 'midwife-in-charge', 'Opened in error']], 'Undo adds a closing event; nothing is erased');
    assert.deepEqual(await todayNums(), start.today, 'a slip taken back is not an arrival today');
    assert.equal(await waitN(), start.wait, 'a slip taken back is not in the wait measure');

    // The real stay: arrival, a birthing room, a postnatal bed, ready to go home, went home.
    await tap(page, '[data-test="new-arrival"]');
    await tap(page, '[data-test="arrival-source"] [data-value="referral"]');
    await tap(page, '[data-test="arrival-save"]');
    await waitCol(page, 'assessment', start.a + 1);
    const code = (await lastOpened(page)).subject;
    assert.notEqual(code, slip);
    const row = `.mat [data-code="${code}"]`;
    for (const [stage, saved, col] of [['birthing-room', /birthing room/, 'birthing-room'], ['postnatal', /postnatal bed/, 'postnatal'], ['ready-home', /ready to go home/, 'ready-home']]) {
      await tap(page, `${row} .mat-who`);
      await checkPhone(page, `moves open for ${code}`);
      await tap(page, `${row} [data-stage="${stage}"]`);
      await waitSaved(page, saved);
      await page.waitForSelector(`.mat-col-${col} [data-code="${code}"]`);
      await checkPhone(page, `after the move to ${stage}`);
    }
    assert.equal(await waitN(), start.wait + 1, 'leaving the assessment area counts in the wait measure');
    await tap(page, `${row} .mat-who`);
    await tap(page, `${row} [data-test="leave"]`);
    assert.equal(await page.locator(`${row} [data-test="leave-save"]`).isDisabled(), true, 'nothing is chosen in advance');
    await tap(page, `${row} [data-test="leave-panel"] [data-value="Went home"]`);
    await checkPhone(page, 'leave panel');
    await tap(page, `${row} [data-test="leave-save"]`);
    await waitSaved(page, /left the unit \(went home\)/);
    await page.waitForFunction((c) => !document.querySelector(`.mat [data-code="${c}"]`), code);
    assert.equal(await readyN(), start.ready + 1, 'going home after ready counts in the ready-to-leaving measure');
    const t = await todayNums();
    assert.deepEqual([t[0], t[1], t[2]], [start.today[0] + 1, start.today[1] + 1, start.today[2]], 'today: one more arrived and one more went home');
    const stages = (await storedEvents(page)).filter((e) => e.subject === code).map((e) => e.data?.stage ?? e.data?.reason ?? e.type);
    assert.deepEqual(stages.slice(1), ['assessment', 'birthing-room', 'postnatal', 'ready-home', 'Went home']);

    await matchesRecount(page, 'midwife-in-charge', await unitOfStay(page, code), `charge midwife at ${width} px`);
    await checkPhone(page, 'board opened again');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the neonatal unit charge nurse
for (const width of [360, 390]) {
  test(`neonatal unit charge nurse on a ${width} px phone: updates the care space counts, takes them back with Undo, saves again, and the counts and occupancy equal a recount`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/maternity' });
    await asRole(page, 'neonatal-nic');
    await checkPhone(page, 'counts first');
    const order = await page.locator('.mat > *').evaluateAll((els) => els.map((e) => e.dataset.test).filter(Boolean));
    assert.ok(order.indexOf('counts') >= 0 && order.indexOf('counts') < order.indexOf('board'), `the counts come before the board (${order.join(', ')})`);
    const was = { open: Number(await stat(page, 'spaces-open')), used: Number(await stat(page, 'spaces-in-use')) };
    await tap(page, '[data-test="counts-open"]');
    await checkPhone(page, 'counts form');
    await tap(page, '[data-test="plus-spacesInUse"]');
    await tap(page, '[data-test="plus-spacesInUse"]');
    await tap(page, '[data-test="counts-save"]');
    await waitSaved(page, /Saved: counts/);
    await page.waitForFunction((n) => document.querySelector('[data-test="spaces-in-use"] b')?.textContent === String(n), was.used + 2);
    assert.equal(await stat(page, 'spaces-free'), String(was.open - was.used - 2));
    const saved = (await storedEvents(page)).filter((e) => e.type === 'maternity.capacity-declared').at(-1);
    assert.equal(saved.actorRole, 'neonatal-nic', 'the count records a role');
    assert.deepEqual(Object.keys(saved.data).sort(), ['roomsOpen', 'spacesInUse', 'spacesOpen'], 'numbers only, no names');
    // Undo: the counts before are declared again (a new event), and the screen shows them.
    await tap(page, '[data-test="undo"]');
    await waitSaved(page, /counts put back/);
    await page.waitForFunction((n) => document.querySelector('[data-test="spaces-in-use"] b')?.textContent === String(n), was.used);
    assert.equal(await stat(page, 'spaces-open'), String(was.open));
    const back = (await storedEvents(page)).filter((e) => e.type === 'maternity.capacity-declared').at(-1);
    assert.equal(back.data.spacesInUse, was.used);
    assert.ok(back.seq > saved.seq, 'Undo adds an event; nothing is erased');
    // The real change: one fewer open, one more in use.
    await tap(page, '[data-test="counts-open"]');
    await tap(page, '[data-test="minus-spacesOpen"]');
    await tap(page, '[data-test="plus-spacesInUse"]');
    await tap(page, '[data-test="counts-save"]');
    await waitSaved(page, /Saved: counts/);
    await page.waitForFunction((n) => document.querySelector('[data-test="spaces-open"] b')?.textContent === String(n), was.open - 1);
    await checkPhone(page, 'after saving the counts');

    await matchesRecount(page, 'neonatal-nic', await anyUnit(page), `neonatal unit charge nurse at ${width} px`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the patient flow coordinator
test('patient flow coordinator on a 360 px phone: the manager view fits, the counts and measures equal a recount, and switching the guide off changes no number', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 800, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'bed-manager');
  assert.equal(await page.locator('.mat').getAttribute('data-view'), 'manager');
  await checkPhone(page, 'manager view', false);
  const unit = await anyUnit(page);
  const first = await matchesRecount(page, 'bed-manager', unit, 'coordinator, guide on');
  const sw = '[data-test="guide-switch"]';
  if ((await page.locator(sw).getAttribute('aria-pressed')) === 'false') { await tap(page, sw); await waitSaved(page, /switched on/); }
  await tap(page, sw);
  await waitSaved(page, /guide switched off/);
  assert.equal(await page.locator('[data-test="suggestion"]').count(), 0);
  await checkPhone(page, 'guide off', false);
  const second = await matchesRecount(page, 'bed-manager', unit, 'coordinator, guide off');
  assert.deepEqual([second.board, second.wait.n, second.ready.n], [first.board, first.wait.n, first.ready.n], 'the guide switch changes no count');
  await tap(page, sw);
  await waitSaved(page, /guide switched on/);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- with no connection
test('with no connection on a 390 px phone, the charge midwife\'s arrival and move and the neonatal nurse\'s counts are kept through a reload, and the measures still equal a recount', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/maternity' });
  await asRole(page, 'midwife-in-charge');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller) || (location.reload(), false), null, { timeout: 20000 });
  await page.waitForSelector('html[data-ready="true"]');
  await boardReady(page, 'midwife-in-charge');
  await context.setOffline(true);
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'the phone has no connection');

  const a = await colCount(page, 'assessment');
  await tap(page, '[data-test="new-arrival"]');
  await tap(page, '[data-test="arrival-source"] [data-value="transfer-in"]');
  await tap(page, '[data-test="arrival-save"]');
  await waitSaved(page, /Saved: new arrival/);
  await waitCol(page, 'assessment', a + 1);
  const code = (await lastOpened(page)).subject;
  await tap(page, `.mat [data-code="${code}"] .mat-who`);
  await tap(page, `.mat [data-code="${code}"] [data-stage="postnatal"]`);
  await waitSaved(page, /postnatal bed/);

  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await boardReady(page, 'midwife-in-charge');
  assert.equal(await page.locator(`.mat-col-postnatal [data-code="${code}"]`).count(), 1, 'the stay is in a postnatal bed after the reload offline');
  await checkPhone(page, 'offline after reload');

  await asRole(page, 'neonatal-nic');
  const used = Number(await stat(page, 'spaces-in-use'));
  await tap(page, '[data-test="counts-open"]');
  await tap(page, '[data-test="plus-spacesInUse"]');
  await tap(page, '[data-test="counts-save"]');
  await waitSaved(page, /Saved: counts/);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await boardReady(page, 'neonatal-nic');
  assert.equal(await stat(page, 'spaces-in-use'), String(used + 1), 'the count is kept after the reload offline');
  assert.equal(await page.locator(`.mat-col-postnatal [data-code="${code}"]`).count(), 1);

  await matchesRecount(page, 'neonatal-nic', await unitOfStay(page, code), 'offline');
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no connection at the end');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});
