// Mental health and long-stay beds (module longstay, area A9 slice 1, ospeli/ospeli#309): the main
// persona's whole task, end to end, on small phones (Swarm Lane C run 7, 4 Dec 2026). Adds what
// app-longstay.test.mjs does not cover:
//   - the mental health ward nurse on a 360 px and a 390 px touch phone does a shift's updates: a new
//     admission into a free bed; a planned date and the named wait for a patient already in; leave
//     out and back from leave; a patient leaving, then Undo of that slip. After every step the ward's
//     counts line, and the Ward board's six counts and three measure tiles, equal a recount from the
//     stored event log, done here in the test without the module's logic.js;
//   - Undo writes an "undone" step and erases nothing, is offered only within 10 minutes, and puts
//     the counts back; past the due-back time the card says "not yet recorded back" in the same look
//     as any leave line (no alert colour), beside "Ospeli does not alert anyone";
//   - leave recorded with no network is still there after a reload with no network, with the same
//     counts, and "back from leave" still saves after the reload.
// Synthetic data only: the fictional example hospital's two fictional wards (M1, M2).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T19:00:00Z';
const ROLE = 'mh-nurse';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const netNoise = (errors) => errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e));

async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => {
    const x = document.querySelector('.mod-longstay');
    if (x) x.dataset.stale = 'true';
    const target = `#/longstay/${s}`;
    if (location.hash === target) location.hash = '#/longstay/_'; // the same screen again: draw it again
    location.hash = target;
  }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-longstay'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, screen]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-longstay')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  await l.tap();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-longstay')?.dataset.drawn || 0) > was, n);
}
const board = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, 'ospeli_longstay_board', { limit: 200 }, { type: 'human', role: 'mh-nurse' });
});
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-longstay button, .mod-longstay a, .mod-longstay summary, .mod-longstay input, .mod-longstay select')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-longstay *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return [...new Set(out)].slice(0, 10);
});

// ---- an independent recount from the stored event log ----
// Written here from the definitions the screen shows ("How it is worked out"), without the
// module's logic.js, so a mistake in the module's own sums shows up as a difference.
const WARDS = [{ id: 'm1', name: 'Ward M1 (adult mental health)', beds: 12 }, { id: 'm2', name: 'Ward M2 (rehabilitation and long-stay)', beds: 10 }];
const BED_LIST = WARDS.flatMap((u) => Array.from({ length: u.beds }, (_, i) => ({ id: `ls-${u.id}-bed-${String(i + 1).padStart(2, '0')}`, unit: u.id })));
const TYPES = ['code.opened', 'code.closed', 'longstay.admitted', 'longstay.planned-set', 'longstay.planned-cleared', 'longstay.wait-set', 'longstay.wait-cleared',
  'longstay.leave-out', 'longstay.leave-back', 'longstay.left', 'longstay.bed-closed', 'longstay.bed-reopened', 'longstay.undone'];
const DAY = 864e5; const HOUR = 36e5;
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const site = (await core.listEntities()).find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  return { events: await core.events({ type: types }), offset: site?.utcOffsetMinutes ?? 0, now: core.now() };
}, TYPES);
// "Past it from the midnight after the date (site time)."
const pastFrom = (date, offset) => Date.parse(`${date}T00:00:00Z`) + DAY - offset * 60e3;

// Replay the log in order. onGap(fromMs, toMs, beds) is called for each stretch of time between steps.
function replay(events, { untilMs = Infinity, onGap = null } = {}) {
  const undone = new Set(events.filter((e) => e.type === 'longstay.undone').map((e) => e.data.seq));
  const beds = new Map(BED_LIST.map((b) => [b.id, { ...b, closed: false, code: null, leave: false }]));
  const stays = new Map();
  let last = -Infinity;
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const t = Date.parse(e.at);
    if (t >= untilMs) break;
    if (undone.has(e.seq) || e.type === 'longstay.undone') continue;
    if (onGap && t > last) onGap(last, t, beds);
    last = Math.max(last, t);
    const d = e.data || {};
    const s = stays.get(e.subject);
    const bed = s?.state === 'in' ? beds.get(s.bed) : null;
    if (e.type === 'code.opened' && d.kind === 'longstay-stay' && !s) stays.set(e.subject, { code: e.subject, state: 'waiting', bed: null, planned: null, wait: null, leftAt: null });
    else if (e.type === 'code.closed' && s?.state === 'waiting') s.state = 'ended';
    else if (e.type === 'longstay.bed-closed') { const b = beds.get(e.subject); if (b && !b.code) b.closed = true; }
    else if (e.type === 'longstay.bed-reopened') { const b = beds.get(e.subject); if (b) b.closed = false; }
    else if (e.type === 'longstay.admitted' && s?.state === 'waiting') { const b = beds.get(d.bedId); if (b && !b.closed && !b.code) { Object.assign(s, { state: 'in', bed: b.id }); Object.assign(b, { code: s.code, leave: false }); } }
    else if (e.type === 'longstay.planned-set' && bed && d.date) s.planned = d.date;
    else if (e.type === 'longstay.planned-cleared' && bed) Object.assign(s, { planned: null, wait: null });
    else if (e.type === 'longstay.wait-set' && bed && s.planned) s.wait = d.waitType;
    else if (e.type === 'longstay.wait-cleared' && bed) s.wait = null;
    else if (e.type === 'longstay.leave-out' && bed) bed.leave = true;
    else if (e.type === 'longstay.leave-back' && bed) bed.leave = false;
    else if (e.type === 'longstay.left' && bed) { Object.assign(bed, { code: null, leave: false }); Object.assign(s, { state: 'left', leftAt: e.at }); }
  }
  return { beds, stays, last };
}
function countsOf(beds, unit = null) {
  const all = [...beds.values()].filter((b) => !unit || b.unit === unit);
  const open = all.filter((b) => !b.closed);
  return { open: open.length, occupied: open.filter((b) => b.code).length, onLeave: open.filter((b) => b.code && b.leave).length, free: open.filter((b) => !b.code).length, closed: all.length - open.length };
}
function recount({ events, offset, now }) {
  const nowMs = Date.parse(now);
  const { beds, stays } = replay(events, { untilMs: nowMs + 1 });
  const inNow = [...stays.values()].filter((s) => s.state === 'in');
  const delayed = inNow.filter((s) => s.planned && pastFrom(s.planned, offset) <= nowMs);
  // Bed occupancy, last 30 days: occupied bed-hours (a bed on leave is held) over open bed-hours.
  const since = nowMs - 30 * DAY; const until = nowMs + 1;
  let occ = 0; let open = 0;
  const add = (from, to, bs) => { const a = Math.max(from, since); const z = Math.min(to, until); if (z <= a) return; for (const b of bs.values()) { if (b.closed) continue; open += (z - a) / HOUR; if (b.code) occ += (z - a) / HOUR; } };
  const end = replay(events, { untilMs: until, onGap: add });
  add(end.last, until, end.beds);
  // Delayed discharge days, last 30 days: from the midnight after the planned date to leaving (or now).
  let days = 0; let patients = 0;
  for (const s of end.stays.values()) {
    if (!s.planned || !s.bed) continue;
    const a = Math.max(pastFrom(s.planned, offset), since); const z = Math.min(s.leftAt ? Date.parse(s.leftAt) : until, until);
    if (z > a) { days += (z - a) / DAY; patients += 1; }
  }
  const pct = (v) => `${Math.round(v * 100)}%`;
  return {
    counts: countsOf(beds), delayedNow: delayed.length,
    wards: Object.fromEntries(WARDS.map((u) => { const c = countsOf(beds, u.id); return [u.id, `${u.name}: ${c.occupied} of ${c.open} open beds occupied · on leave ${c.onLeave} · free ${c.free}${c.closed ? ` · closed ${c.closed}` : ''}`]; })),
    tiles: {
      'ls-occupancy': open ? pct(occ / open) : 'None yet',
      'ls-delay-days': patients ? `${Math.round(days * 10) / 10} days` : 'None yet',
      'ls-delay-days-patients': `${patients} patients.`,
      'ls-delayed-now': inNow.length ? pct(delayed.length / inNow.length) : 'None yet',
      'ls-delayed-now-line': `${delayed.length} of ${inNow.length} patients now.`,
    },
  };
}
const shownBoard = (page) => page.evaluate(() => {
  const n = (t) => Number(document.querySelector(`.mod-longstay [data-test="${t}"] b`)?.textContent);
  const tile = (id) => document.querySelector(`.mod-longstay [data-kpi="${id}"]`);
  const val = (id) => tile(id)?.querySelector('.ls-kpi-value')?.textContent;
  const line = (id) => tile(id)?.querySelector('.ls-kpi-value + .meta')?.textContent || '';
  return {
    counts: { open: n('open'), occupied: n('occupied'), onLeave: n('on-leave'), free: n('free'), closed: n('closed') }, delayedNow: n('delayed'),
    tiles: { 'ls-occupancy': val('ls-occupancy'), 'ls-delay-days': val('ls-delay-days'), 'ls-delay-days-patients': (/^\d+ patients\./.exec(line('ls-delay-days')) || [''])[0],
      'ls-delayed-now': val('ls-delayed-now'), 'ls-delayed-now-line': line('ls-delayed-now') },
  };
});
// Stop the page's clock, draw the Ward board again and recount at that same moment, so the screen
// and the recount use one "now". The role and clock are put back after.
async function boardMatchesLog(page, what) {
  const t = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(t + 1000));
  await go(page, ROLE, 'board');
  const want = recount(await storedLog(page));
  const shown = await shownBoard(page);
  assert.deepEqual(shown.counts, want.counts, `${what}: the Ward board's counts equal a recount from the event log`);
  assert.equal(shown.delayedNow, want.delayedNow, `${what}: "past planned date" equals a recount from the event log`);
  for (const id of Object.keys(want.tiles)) assert.equal(shown.tiles[id], want.tiles[id], `${what}: the "${id}" measure equals a recount from the event log`);
  await page.clock.resume();
  return want;
}
// The ward's counts line on Update ward equals the recount (redraws may still be on their way).
async function wardLineMatchesLog(page, unit, what) {
  let shown; let want;
  for (let i = 0; i < 30; i++) {
    want = recount(await storedLog(page)).wards[unit];
    shown = await page.locator('.mod-longstay [data-test="counts-line"]').textContent();
    if (shown === want) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(shown, want, `${what}: the ward's counts line equals a recount from the event log`);
}

for (const width of [360, 390]) {
  test(`the mental health ward nurse on a ${width} px phone: admit, planned date and wait, leave out and back, left, Undo; counts and measures equal the event log after each step`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width === 360 ? 640 : 844, touch: true, clock: CLOCK });
    await go(page, ROLE, 'ward');
    assert.equal(await page.getAttribute('.mod-longstay', 'data-screen'), 'ward', 'the nurse opens on Update ward');
    const was = await boardMatchesLog(page, 'first open');
    await go(page, ROLE, 'ward');
    await wardLineMatchesLog(page, 'm1', 'first open');
    assert.ok(await noSideways(page) <= 0, `Update ward scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text on Update ward at ${width} px`);
    let b = await board(page);

    // 1. A new admission from the community into a free bed on Ward M1.
    const free = b.beds.find((x) => x.unitId === 'm1' && !x.closed && !x.code);
    assert.ok(free, 'Ward M1 has a free bed');
    const fs = `[data-bed="${free.id}"]`;
    await tap(page, `${fs} [data-test="admit-open"]`);
    assert.equal(await page.locator(`${fs} [data-test="save-admit"]`).isDisabled(), true, 'nothing picked in advance');
    assert.ok(await noSideways(page) <= 0, `the admit form scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text in the admit form at ${width} px`);
    await tap(page, `${fs} [data-test="pick-community"]`);
    await tap(page, `${fs} [data-test="save-admit"]`);
    b = await board(page);
    const code = b.beds.find((x) => x.id === free.id).code;
    assert.match(code || '', /^pc-\d+$/, 'the bed has a patient code');
    await wardLineMatchesLog(page, 'm1', 'after the admission');

    // 2. A patient already in, with no planned date: the team's date (5 days ago) and the wait.
    const other = b.beds.find((x) => x.unitId === 'm1' && x.code && x.code !== code && !x.plannedDate && !x.leave);
    assert.ok(other, 'Ward M1 has a patient with no planned date');
    const os = `[data-bed="${other.id}"]`;
    const date = new Date(Date.parse(`${b.today}T00:00:00Z`) - 5 * DAY).toISOString().slice(0, 10);
    await tap(page, `${os} [data-test="plan-open"]`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text in the planned date form at ${width} px`);
    await page.locator(`${os} [data-test="plan-date"]`).fill(date);
    await page.locator(`${os} [data-test="plan-date"]`).dispatchEvent('change');
    await tap(page, `${os} [data-test="save-plan"]`);
    await tap(page, `${os} [data-test="plan-open"]`);
    await tap(page, `${os} [data-test="pick-placement"]`);
    await tap(page, `${os} [data-test="save-wait"]`);
    assert.match(await page.locator(os).textContent(), /past it 4 days · waiting for a placement/);
    b = await board(page);
    assert.equal(b.delays.find((x) => x.code === other.code)?.waitType, 'placement', 'stored as past its date, waiting for a placement');

    // 3. Leave out for that patient (home, due back in 4 hours), then back from leave.
    await tap(page, `${os} [data-test="leave-open"]`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text in the leave form at ${width} px`);
    assert.ok(await noSideways(page) <= 0, `the leave form scrolls sideways at ${width} px`);
    await tap(page, `${os} [data-test="pick-home"]`);
    await tap(page, `${os} [data-test="pick-h4"]`);
    await tap(page, `${os} [data-test="save-leave"]`);
    assert.match(await page.locator(`${os} [data-test="leave-line"]`).textContent(), /On leave: home · due back/);
    await wardLineMatchesLog(page, 'm1', 'with the patient on leave');
    const mid = await boardMatchesLog(page, 'with the patient on leave');
    assert.equal(mid.counts.onLeave, was.counts.onLeave + 1, 'one more on leave (held)');
    assert.equal(mid.counts.occupied, was.counts.occupied + 1, 'one more occupied: the admission (a bed on leave stays occupied)');
    await go(page, ROLE, 'ward');
    await tap(page, `${os} [data-test="leave-back"]`);
    assert.equal(await page.locator(`${os} [data-test="leave-line"]`).count(), 0, 'back on the ward');

    // 4. The new patient leaves (home): the bed is free again. Then Undo of that slip.
    const cs = `[data-bed="${free.id}"]`;
    await tap(page, `${cs} [data-test="left-open"]`);
    await tap(page, `${cs} [data-test="pick-home"]`);
    await tap(page, `${cs} [data-test="save-left"]`);
    assert.match(await page.locator(`${cs} .ls-state`).textContent(), /Free/);
    await wardLineMatchesLog(page, 'm1', 'after the patient left');
    const n0 = await page.evaluate(() => window.ospeli.core.eventCount());
    await tap(page, '[data-test="recent"] [data-test="undo"]');
    assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n0 + 1, 'Undo adds one step and erases nothing');
    const undo = (await page.evaluate(() => window.ospeli.core.events({ type: 'longstay.undone' }))).at(-1);
    assert.equal(undo.data.undid, 'longstay.left');
    assert.equal(undo.actorRole, ROLE, 'the role that undid is recorded');
    assert.equal((await board(page)).beds.find((x) => x.id === free.id).code, code, 'the patient is back in the bed');
    await wardLineMatchesLog(page, 'm1', 'after Undo');

    // After the whole task: every count and measure equals the recount.
    const end = await boardMatchesLog(page, 'after the whole task');
    assert.equal(end.counts.occupied, was.counts.occupied + 1, 'one more occupied bed: the admission stands');
    assert.equal(end.counts.onLeave, was.counts.onLeave, 'on leave: as before');
    assert.equal(end.delayedNow, was.delayedNow + 1, 'one more past the planned date');
    assert.ok(await noSideways(page) <= 0, `the Ward board scrolls sideways at ${width} px`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the mental health ward nurse on a 390 px phone: Undo is offered for 10 minutes only; past the due-back time the card says so as a plain fact', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await go(page, ROLE, 'ward');
  const was = await boardMatchesLog(page, 'first open');
  await go(page, ROLE, 'ward');
  const b = await board(page);
  const bed = b.beds.find((x) => x.unitId === 'm1' && x.code && !x.leave);
  const sel = `[data-bed="${bed.id}"]`;
  await tap(page, `${sel} [data-test="leave-open"]`);
  await tap(page, `${sel} [data-test="pick-family"]`);
  await tap(page, `${sel} [data-test="pick-h8"]`);
  await tap(page, `${sel} [data-test="save-leave"]`);
  assert.equal(await page.locator(`${sel} [data-test="undo"]`).count(), 1, 'Undo is offered straight after');
  // Undo now: the leave is gone and the counts are as before; both steps stay in the record.
  await tap(page, `${sel} [data-test="undo"]`);
  assert.equal(await page.locator(`${sel} [data-test="leave-line"]`).count(), 0, 'Undo: not on leave');
  const kept = await page.evaluate(async (c) => (await window.ospeli.core.events({ type: ['longstay.leave-out', 'longstay.undone'] })).filter((e) => e.subject === c).map((e) => e.type), bed.code);
  assert.deepEqual(kept.slice(-2), ['longstay.leave-out', 'longstay.undone'], 'the step and the undo both stay in the record');
  const after = await boardMatchesLog(page, 'after Undo');
  assert.deepEqual(after.counts, was.counts, 'Undo puts the counts back');
  // Out again, and 11 minutes pass: Undo is no longer offered.
  await go(page, ROLE, 'ward');
  await tap(page, `${sel} [data-test="leave-open"]`);
  await tap(page, `${sel} [data-test="pick-family"]`);
  await tap(page, `${sel} [data-test="pick-h8"]`);
  await tap(page, `${sel} [data-test="save-leave"]`);
  assert.equal(await page.locator(`${sel} [data-test="undo"]`).count(), 1);
  const onTime = await page.evaluate((s) => { const el = document.querySelector(`${s} [data-test="leave-line"]`); return { colour: getComputedStyle(el).color, back: getComputedStyle(el).backgroundColor }; }, sel);
  await page.clock.runFor(11 * 60e3);
  await go(page, 'mh-ward-manager', 'ward');
  await go(page, ROLE, 'ward');
  assert.equal(await page.locator(`${sel} [data-test="undo"]`).count(), 0, 'no Undo after 10 minutes');
  assert.equal(await page.locator(`${sel} [data-test="leave-back"]`).count(), 1, 'back from leave is the way to change it now');
  // Past the due-back time (8 hours): a plain fact, no alert colour, and the site's own policy line.
  await page.clock.runFor(8 * 3600e3);
  await go(page, ROLE, 'ward');
  assert.match(await page.locator(`${sel} [data-test="leave-line"]`).textContent(), /not yet recorded back$/);
  const late = await page.evaluate((s) => { const el = document.querySelector(`${s} [data-test="leave-line"]`); return { colour: getComputedStyle(el).color, back: getComputedStyle(el).backgroundColor }; }, sel);
  assert.deepEqual(late, onTime, 'not yet recorded back keeps the same look as any leave line: no alert colour');
  assert.match(await page.locator('.mod-longstay .ls-leave-note').textContent(), /does not alert anyone/);
  assert.deepEqual(errors, []);
  await context.close();
});

async function offlineCopy(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload({ timeout: 120000 });
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in place');
}
// A reload reads the whole example hospital again; on a busy test machine that can pass 30 seconds.
async function reloadOffline(page) {
  await page.reload({ timeout: 120000 });
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await page.waitForFunction(() => { const x = document.querySelector('.mod-longstay'); return x && x.dataset.screen === 'ward' && Number(x.dataset.drawn || 0) > 0; }, null, { timeout: 120000 });
}

test('the mental health ward nurse on a 390 px phone: leave recorded with no network is still there after a reload with no network, and back from leave saves after it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await go(page, ROLE, 'ward');
  await offlineCopy(page);
  await go(page, ROLE, 'ward');
  await context.setOffline(true);
  const b = await board(page);
  const bed = b.beds.find((x) => x.unitId === 'm1' && x.code && !x.leave);
  const sel = `[data-bed="${bed.id}"]`;
  assert.equal(await page.locator(`${sel} [data-test="leave-open"]`).isDisabled(), false, 'leave can be recorded with no network');
  await tap(page, `${sel} [data-test="leave-open"]`);
  await tap(page, `${sel} [data-test="pick-community"]`);
  await tap(page, `${sel} [data-test="pick-h2"]`);
  await tap(page, `${sel} [data-test="save-leave"]`);
  const line = await page.locator(`${sel} [data-test="leave-line"]`).textContent();
  assert.match(line, /On leave: out in the community · due back/);
  const counts = await page.locator('.mod-longstay [data-test="counts-line"]').textContent();
  await reloadOffline(page);
  assert.equal(await page.getAttribute('.mod-longstay', 'data-role'), ROLE, 'the role is kept');
  assert.equal(await page.locator(`${sel} [data-test="leave-line"]`).textContent(), line, 'still on leave after the reload');
  assert.equal(await page.locator('.mod-longstay [data-test="counts-line"]').textContent(), counts, 'the counts are the same after the reload');
  await wardLineMatchesLog(page, 'm1', 'after the offline reload');
  await tap(page, `${sel} [data-test="leave-back"]`);
  assert.equal(await page.locator(`${sel} [data-test="leave-line"]`).count(), 0, 'back from leave saves offline after the reload');
  await context.setOffline(false);
  assert.deepEqual(netNoise(errors), []);
  await context.close();
});
