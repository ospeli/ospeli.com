// Operating rooms (module theatres, area A4): the main personas' whole task on a phone, at 360 and
// 390 px, written by the test-hardening lane (swarm 4 Dec 2026). For each width:
//   - the theatre coordinator takes a case out of theatre and runs the next case from "Patient sent
//     for" to "Left recovery", with the checklist; the measures then move as the log says they should;
//   - the theatre nurse records the three checklist pauses and stamps a patient out of theatre;
//   - the theatre manager reads the five measures on the phone, with the guide on and off;
//   - with no network, a stamp is made, the page is reloaded with no network, and the stamp is still there;
//   - "In theatre" tapped by mistake is undone: the case goes back, both stay in the log, a reload keeps it.
// Every measure tile shown is checked against a recount made here, straight from the stored event
// log, without the module's own code (logic.js). Synthetic data only: the example hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning lists running
const WIDTHS = [360, 390];
const MIN = 60e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-theatres.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/theatres/${screen}` : '#/theatres';
  await page.evaluate((target) => {
    const x = document.querySelector('.th');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/theatres/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.th');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const eventsOf = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), subject);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.th button, .th a, .th summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.th *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const today = (page, role = 'theatre-coordinator') => run(page, 'ospeli_theatres_today', { limit: 50 }, role);
async function pickTheatre(page, theatre) {
  await page.locator(`[data-theatre="${theatre}"]`).tap();
  await page.waitForSelector(`[data-theatre="${theatre}"][aria-pressed="true"]`);
}
// Tap a case's stamp the way a person does: wait until the button for that step is there and free
// (after a stamp the case's next button waits three seconds), tap it, and wait for the step to move on.
async function stamp(page, appointmentId, step) {
  const sel = `[data-appointment="${appointmentId}"] [data-test="stamp"][data-step="${step}"]:not([disabled])`;
  await page.waitForSelector(sel, { timeout: 30000 });
  await page.locator(sel).tap();
  await page.waitForFunction(([a, s]) => {
    const b = document.querySelector(`[data-appointment="${a}"] [data-test="stamp"]`);
    return !b || b.dataset.step !== s;
  }, [appointmentId, step], { timeout: 30000 });
}
// Record a checklist pause as done, unless it is already recorded done.
async function pauseDone(page, appointmentId, pause) {
  const sel = `[data-appointment="${appointmentId}"] [data-test="checklist"] [data-pause="${pause}"][data-done="true"]`;
  await page.waitForSelector(sel);
  if ((await page.locator(sel).getAttribute('aria-pressed')) === 'true') return;
  await page.waitForSelector(`${sel}:not([disabled])`);
  await page.locator(sel).tap();
  await page.waitForSelector(`${sel}[aria-pressed="true"]`);
}

// ---------------------------------------------------------------- the independent recount
// Read straight from the stored event log (core.events) and the site's offset from UTC. Nothing from
// the module's logic.js or commands.js is used: the rules are re-stated here from the measure
// definitions on the page ("What it counts") so a slip in the module's code shows as a difference.
const LOG_TYPES = ['session.planned', 'session.held', 'session.cancelled', 'appointment.booked', 'appointment.moved', 'appointment.arrived', 'appointment.called',
  'appointment.finished', 'appointment.seen-no-times', 'appointment.no-show', 'appointment.step-undone', 'appointment.cancelled', 'theatres.checklist-recorded'];
// "Usually avoidable by the site": the example setting shown on the cancellations tile.
const AVOIDABLE = ['No ward bed', 'No critical care bed', 'List ran out of time', 'Team not available', 'Kit or equipment not ready', 'Theatre not available', 'Paperwork not ready'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0,
    now: Date.now(),
  };
}, LOG_TYPES);

export function recount({ events, offset, now }) {
  const lists = new Map(); const cases = new Map(); const checks = new Map();
  for (const e of events) {
    const d = e.data; const t = Date.parse(e.at);
    const c = cases.get(e.subject);
    switch (e.type) {
      case 'session.planned':
        if (/^theatre-\d+$/.test(d.sessionType) && !lists.has(e.subject)) {
          const start = Date.parse(`${d.date}T${d.start}:00.000Z`) - offset * MIN;
          lists.set(e.subject, { id: e.subject, date: d.date, start, end: start + d.minutes * MIN, minutes: d.minutes, state: 'open', closedAt: null, cases: [] });
        }
        break;
      case 'session.held': case 'session.cancelled': {
        const l = lists.get(e.subject);
        if (l && l.state === 'open') Object.assign(l, { state: e.type === 'session.held' ? 'held' : 'cancelled', closedAt: t });
        break;
      }
      case 'appointment.booked': {
        const l = lists.get(d.sessionId);
        if (l && !cases.has(e.subject)) { const x = { id: e.subject, list: l, state: 'booked', arrived: null, called: null, finished: null, cancelledAt: null, reason: null }; cases.set(e.subject, x); l.cases.push(x); }
        break;
      }
      case 'appointment.moved': {
        const to = lists.get(d.sessionId);
        if (c && c.state === 'booked' && to && to !== c.list) { c.list.cases = c.list.cases.filter((x) => x !== c); to.cases.push(c); c.list = to; }
        break;
      }
      case 'appointment.arrived': if (c?.state === 'booked') Object.assign(c, { state: 'arrived', arrived: t }); break;
      case 'appointment.called': if (c?.state === 'arrived') Object.assign(c, { state: 'called', called: t }); break;
      case 'appointment.finished': if (c?.state === 'called') Object.assign(c, { state: 'finished', finished: t }); break;
      case 'appointment.seen-no-times': if (c && (c.state === 'arrived' || c.state === 'called')) Object.assign(c, { state: 'finished', noTimes: true }); break;
      case 'appointment.no-show': if (c?.state === 'booked') c.state = 'no-show'; break;
      case 'appointment.step-undone':
        if (c && d.undo === 'arrived' && c.state === 'arrived') Object.assign(c, { state: 'booked', arrived: null });
        else if (c && d.undo === 'called' && c.state === 'called') Object.assign(c, { state: 'arrived', called: null });
        else if (c && d.undo === 'no-show' && c.state === 'no-show' && c.list.state === 'open') c.state = 'booked';
        // "Out of theatre" undone (the operating lists allow it while the list is open): back in theatre, no out time.
        else if (c && d.undo === 'finished' && c.state === 'finished' && !c.noTimes && c.list.state === 'open') Object.assign(c, { state: 'called', finished: null });
        break;
      case 'appointment.cancelled':
        if (c && ['booked', 'arrived', 'called'].includes(c.state)) Object.assign(c, { state: 'cancelled', cancelledAt: t, reason: d.reason ?? null });
        break;
      case 'theatres.checklist-recorded':
        if (['sign-in', 'time-out', 'sign-out'].includes(d.pause) && typeof d.done === 'boolean') {
          if (!checks.has(e.subject)) checks.set(e.subject, {});
          checks.get(e.subject)[d.pause] = d.done;
        }
        break;
      default: break;
    }
  }
  const since = now - 28 * DAY;
  const inP = (t) => t != null && t >= since && t < now;
  const ended = [...lists.values()].filter((l) => inP(l.start) && l.end <= now);
  // 1. Utilisation
  let used = 0; let planned = 0; let unused = 0; let early = 0; let late = 0; let noOut = 0;
  for (const l of ended) {
    if (l.state === 'cancelled' && l.closedAt <= l.start - 7 * DAY) { early++; continue; }
    planned += l.minutes;
    if (l.state === 'cancelled') { late++; continue; }
    if (!l.cases.some((x) => x.called)) unused++;
    for (const x of l.cases) {
      if (!x.called) continue;
      if (!x.finished) { noOut++; continue; }
      const a = Math.max(x.called, l.start); const b = Math.min(x.finished, l.end);
      if (b > a) used += (b - a) / MIN;
    }
  }
  // 2. On-time starts
  let held = 0; let onTime = 0;
  for (const l of ended) {
    if (l.state === 'cancelled') continue;
    const calls = l.cases.filter((x) => x.called).map((x) => x.called);
    if (!calls.length) continue;
    held++;
    if ((Math.min(...calls) - l.start) / MIN <= 15) onTime++;
  }
  // 3. Cancellations on the day
  let listed = 0; let cancelled = 0; let avoidable = 0; const byReason = {};
  for (const l of ended) {
    if (l.state === 'cancelled') continue;
    const midnight = Date.parse(`${l.date}T00:00:00.000Z`) - offset * MIN;
    for (const x of l.cases) {
      if (x.state === 'cancelled' && (x.reason === 'Booked in error' || x.cancelledAt < midnight)) continue;
      listed++;
      if (x.state !== 'cancelled') continue;
      cancelled++;
      if (AVOIDABLE.includes(x.reason)) avoidable++;
      byReason[x.reason || 'Other'] = (byReason[x.reason || 'Other'] || 0) + 1;
    }
  }
  // 4. Turnaround: out of theatre to the next patient in theatre, same list, for next patients in theatre in the period.
  const gaps = []; let gapNoOut = 0;
  for (const l of lists.values()) {
    const inOrder = l.cases.filter((x) => x.called).sort((a, b) => a.called - b.called);
    for (let i = 1; i < inOrder.length; i++) {
      if (!inOrder[i - 1].finished) { if (inP(l.start)) gapNoOut++; continue; }
      if (inP(inOrder[i].called)) gaps.push(Math.max(0, (inOrder[i].called - inOrder[i - 1].finished) / MIN));
    }
  }
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median = !gaps.length ? null : gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  // 5. Checklist recorded complete
  let out = 0; let complete = 0; let notDone = 0; let missing = 0;
  for (const x of cases.values()) {
    if (!inP(x.finished)) continue;
    out++;
    const v = ['sign-in', 'time-out', 'sign-out'].map((p) => checks.get(x.id)?.[p]);
    if (v.every((y) => y === true)) complete++; else if (v.some((y) => y === false)) notDone++; else missing++;
  }
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : 'None yet');
  return {
    counts: { used: Math.round(used), planned, onTime, held, cancelled, listed, gaps: gaps.length, out, complete },
    tiles: {
      'session-utilisation': { value: pct(used, planned), beside: `${Math.round(used)} of ${planned} planned minutes used. ${unused} unused, ${late} given back late (counted), ${early} given back early (left out).${noOut ? ` ${noOut} cases with no out time left out.` : ''}` },
      'on-time-starts': { value: pct(onTime, held), beside: `${onTime} of ${held} lists on time; ${held - onTime} late starts.` },
      'on-the-day-cancellations': { value: pct(cancelled, listed), beside: `${cancelled} of ${listed} cases; ${avoidable} for reasons usually avoidable (example setting).`, reasons: Object.entries(byReason).map(([r, n]) => `${r} ${n}`) },
      'theatre-turnaround': { value: median == null ? 'None yet' : `${Math.round(median)} min`, beside: `${gaps.length} gaps between cases.${gapNoOut ? ` ${gapNoOut} left out (no out time).` : ''}` },
      'checklist-recorded': { value: pct(complete, out), beside: `${complete} of ${out} cases; ${notDone} with a pause recorded not done, ${missing} with a pause not recorded.` },
    },
  };
}

const readTiles = (page) => page.locator('[data-kpi]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.kpi,
  { value: e.querySelector('.th-kpi-value')?.textContent ?? null, beside: e.querySelector(':scope > p.meta')?.textContent ?? null }])));
// The tiles shown, against the recount. A tile drawn a moment before the last write is asked again
// for up to ten seconds before the difference is reported.
function compare(tiles, want) {
  const diffs = [];
  for (const [id, w] of Object.entries(want.tiles)) {
    const got = tiles[id];
    if (!got) { diffs.push(`${id}: no tile`); continue; }
    if (got.value !== w.value) diffs.push(`${id}: tile shows ${got.value}, recount ${w.value}`);
    const besideWant = w.beside;
    if (id === 'on-the-day-cancellations') {
      if (!got.beside.startsWith(besideWant)) diffs.push(`${id}: tile says "${got.beside}", recount "${besideWant}"`);
      for (const r of w.reasons) if (!got.beside.includes(r)) diffs.push(`${id}: "${r}" missing from "${got.beside}"`);
    } else if (got.beside !== besideWant) diffs.push(`${id}: tile says "${got.beside}", recount "${besideWant}"`);
  }
  if (Object.keys(tiles).length !== 5) diffs.push(`${Object.keys(tiles).length} tiles shown, 5 expected`);
  return diffs;
}
async function tilesEqualRecount(page, when) {
  await page.waitForSelector('[data-kpi="checklist-recorded"] .th-kpi-value');
  const end = Date.now() + 10000;
  let diffs; let want;
  for (;;) {
    const tiles = await readTiles(page);
    want = recount(await storedLog(page));
    diffs = compare(tiles, want);
    if (!diffs.length || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.deepEqual(diffs, [], `${when}: each tile equals the recount from the stored log`);
  return want.counts;
}
async function openReview(page, role) {
  await asRole(page, role, 'review');
  await page.waitForSelector('[data-kpi="checklist-recorded"] .th-kpi-value');
}

// Lists today with a patient in theatre now, and the cases after that patient.
const runningLists = (t) => t.lists.filter((l) => l.state !== 'cancelled').map((l) => {
  const i = l.cases.findIndex((c) => c.state === 'called');
  return i < 0 ? null : { list: l, inTheatre: l.cases[i], after: l.cases.slice(i + 1) };
}).filter(Boolean);

// ---------------------------------------------------------------- the theatre coordinator
for (const width of WIDTHS) {
  test(`the theatre coordinator on a ${width} px touch phone takes a patient out of theatre and runs the next case from sent for to left recovery, and the measures match a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/theatres' });
    await openReview(page, 'theatre-coordinator');
    const before = await tilesEqualRecount(page, `${width} px, before`);
    await asRole(page, 'theatre-coordinator', 'today');
    const pick = runningLists(await today(page)).find((x) => x.after[0]?.state === 'booked' && x.after[0]?.next?.step === 'sent-for');
    assert.ok(pick, 'a list with a patient in theatre and the next case not yet sent for');
    const { list, inTheatre } = pick; const next = pick.after[0];
    await pickTheatre(page, list.theatre);
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    assert.equal(await page.locator(`[data-appointment="${inTheatre.appointmentId}"]`).getAttribute('data-test'), 'current-case', 'the patient in theatre is the current case');
    // Out of theatre for the patient in theatre (with the sign-out pause first), then Left recovery.
    await pauseDone(page, inTheatre.appointmentId, 'sign-out');
    await stamp(page, inTheatre.appointmentId, 'finished');
    // The next case is now the current one, with its one big button.
    await page.waitForSelector(`[data-appointment="${next.appointmentId}"][data-test="current-case"] .th-main[data-step="sent-for"]`);
    for (const [step, pause] of [['sent-for', null], ['arrived', 'sign-in'], ['called', 'time-out'], ['finished', 'sign-out'], ['recovery-left', null]]) {
      await stamp(page, next.appointmentId, step);
      if (pause) await pauseDone(page, next.appointmentId, pause);
    }
    await stamp(page, inTheatre.appointmentId, 'recovery-left');
    const row = page.locator(`[data-appointment="${next.appointmentId}"]`);
    assert.match(await row.textContent(), /Left recovery/);
    assert.equal(await row.locator('[data-test="stamp"]').count(), 0, 'nothing left to stamp');
    assert.match(await row.locator('.th-times').textContent(), /Sent for \d\d:\d\d · Arrived \d\d:\d\d · In theatre \d\d:\d\d · Out \d\d:\d\d · Left recovery \d\d:\d\d/);
    const log = await eventsOf(page, next.appointmentId);
    assert.deepEqual(log.filter(([t]) => t.startsWith('appointment.')).map(([t]) => t), ['appointment.booked', 'appointment.arrived', 'appointment.called', 'appointment.finished'], 'one event per stamp');
    assert.ok(log.every(([, r]) => r === 'theatre-coordinator' || r === 'theatre-nurse' || r === 'theatre-manager'), 'every event names a role');
    assert.equal((await eventsOf(page, next.code)).filter(([t]) => t === 'code.stage').length, 3, 'listed, sent for and left recovery on the patient code');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The measures: two more patients out of theatre with the checklist complete, one more gap between cases.
    await openReview(page, 'theatre-coordinator');
    const after = await tilesEqualRecount(page, `${width} px, after`);
    assert.equal(after.out, before.out + 2, 'checklist measure: two more cases out of theatre');
    assert.equal(after.complete, before.complete + 2, 'checklist measure: both recorded complete');
    assert.equal(after.gaps, before.gaps + 1, 'turnaround: one more gap between cases');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the review');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the theatre nurse
for (const width of WIDTHS) {
  test(`the theatre nurse on a ${width} px touch phone records the three checklist pauses and stamps the patient out of theatre`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/theatres' });
    await openReview(page, 'theatre-manager');
    const before = await tilesEqualRecount(page, `${width} px, before`);
    await asRole(page, 'theatre-nurse');
    assert.equal(await page.locator('.th').getAttribute('data-screen'), 'today', 'the nurse opens on today\'s lists');
    const pick = runningLists(await today(page, 'theatre-nurse'))[0];
    assert.ok(pick, 'a patient in theatre now');
    const id = pick.inTheatre.appointmentId;
    await pickTheatre(page, pick.list.theatre);
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    for (const p of ['sign-in', 'time-out', 'sign-out']) await pauseDone(page, id, p);
    for (const p of ['Sign in', 'Time out', 'Sign out']) assert.match(await page.locator(`[data-appointment="${id}"] [data-test="checklist"]`).textContent(), new RegExp(`${p}[^·]*· Done \\d\\d:\\d\\d \\((Theatre nurse|Theatre coordinator)\\)`));
    await stamp(page, id, 'finished');
    assert.deepEqual((await eventsOf(page, id)).at(-1), ['appointment.finished', 'theatre-nurse']);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The manager's checklist measure moves by one case, recorded complete.
    await openReview(page, 'theatre-manager');
    const after = await tilesEqualRecount(page, `${width} px, after`);
    assert.equal(after.out, before.out + 1);
    assert.equal(after.complete, before.complete + 1);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the theatre manager
for (const width of WIDTHS) {
  test(`the theatre manager on a ${width} px touch phone reads five measure tiles that each equal a recount of the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/theatres' });
    await openReview(page, 'theatre-manager');
    assert.equal(await page.locator('.th').getAttribute('data-screen'), 'review', 'the manager opens on the session review');
    const counts = await tilesEqualRecount(page, `${width} px, guide on`);
    assert.ok(counts.planned > 0 && counts.held > 0 && counts.listed > 0 && counts.gaps > 0 && counts.out > 0, `the example month has something to count: ${JSON.stringify(counts)}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    // The guide off: the same figures (the product works the same with the guide off).
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
    assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
    await tilesEqualRecount(page, `${width} px, guide off`);
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: made with no network, kept after a reload with no network
for (const width of WIDTHS) {
  test(`at ${width} px with no network, a stamp and a checklist pause are saved, and both are still there after a reload with no network`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/theatres' });
    await asRole(page, 'theatre-coordinator', 'today');
    // The app's offline copy: the service worker in charge of the page.
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.waitForSelector('.th [data-test="day-line"]');
    const pick = runningLists(await today(page))[0];
    assert.ok(pick, 'a patient in theatre now');
    const id = pick.inTheatre.appointmentId;
    await pickTheatre(page, pick.list.theatre);
    await pauseDone(page, id, 'sign-out');
    await stamp(page, id, 'finished');
    const out = await page.locator(`[data-appointment="${id}"] .th-times`).textContent();
    assert.match(out, /Out \d\d:\d\d/);
    const logBefore = await eventsOf(page, id);
    // Reload, still with no network.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.waitForSelector('.th [data-test="day-line"]');
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await page.waitForSelector(`[data-theatre="${pick.list.theatre}"][aria-pressed="true"]`); // the theatre picked is remembered
    const row = page.locator(`[data-appointment="${id}"]`);
    assert.equal(await row.locator('.th-times').textContent(), out, 'the out time is still shown');
    assert.match(await row.textContent(), /Out of theatre/);
    assert.equal(await row.locator('[data-pause="sign-out"][data-done="true"]').getAttribute('aria-pressed'), 'true', 'the sign-out pause is still recorded');
    assert.deepEqual(await eventsOf(page, id), logBefore, 'the stored log is the same after the reload');
    assert.deepEqual(logBefore.at(-1), ['appointment.finished', 'theatre-coordinator']);
    // The measures, offline, still equal a recount of the stored log.
    await openReview(page, 'theatre-coordinator');
    await tilesEqualRecount(page, `${width} px, offline after reload`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- undo of the main action
for (const width of WIDTHS) {
  test(`at ${width} px "In theatre" tapped by mistake is undone: the case goes back, both stay in the log, the counts and measures go back, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/theatres' });
    await asRole(page, 'theatre-coordinator', 'today');
    const t0 = await today(page);
    // A list whose patient in theatre is followed by a case not yet in theatre: that patient goes out first.
    const pick = runningLists(t0).find((x) => x.after.some((c) => ['booked', 'arrived'].includes(c.state)));
    assert.ok(pick, 'a list with a patient in theatre and another case to come');
    await pickTheatre(page, pick.list.theatre);
    await stamp(page, pick.inTheatre.appointmentId, 'finished');
    const victim = pick.after.find((c) => ['booked', 'arrived'].includes(c.state));
    const id = victim.appointmentId;
    if (victim.state === 'booked') {
      await page.locator(`[data-appointment="${id}"] [data-test="stamp-skip"]:not([disabled])`).tap(); // already here: "Patient arrived"
      await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="called"]`);
    }
    await openReview(page, 'theatre-coordinator');
    const before = await tilesEqualRecount(page, `${width} px, before In theatre`);
    await asRole(page, 'theatre-coordinator', 'today');
    const dayLine = await page.locator('[data-test="day-line"]').textContent();
    await stamp(page, id, 'called');
    await page.waitForFunction((was) => document.querySelector('[data-test="day-line"]')?.textContent !== was, dayLine);
    const inNow = (s) => Number(/(\d+) in theatre now/.exec(s)[1]);
    assert.equal(inNow(await page.locator('[data-test="day-line"]').textContent()), inNow(dayLine) + 1, 'one more in theatre now');
    // The slip is seen at once: Undo is on the row.
    const undo = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
    await undo.waitFor();
    assert.equal(await undo.textContent(), 'Undo "In theatre"');
    await undo.tap();
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="called"]:not([disabled])`);
    // Undo "In theatre" is gone (an Undo "Patient arrived" may stay while that stamp is under two minutes old).
    assert.equal(await page.locator(`[data-appointment="${id}"] [data-test="undo"]:has-text("In theatre")`).count(), 0, 'no second undo of "In theatre"');
    assert.equal(await page.locator(`[data-appointment="${id}"] .th-st`).textContent(), 'Patient arrived', 'the case is back to arrived');
    assert.doesNotMatch(await page.locator(`[data-appointment="${id}"]`).textContent(), /In theatre \d\d:\d\d/, 'no in-theatre time shown');
    assert.equal(await page.locator('[data-test="day-line"]').textContent(), dayLine, 'the day line is back as it was');
    const log = (await eventsOf(page, id)).slice(-2);
    assert.deepEqual(log, [['appointment.called', 'theatre-coordinator'], ['appointment.step-undone', 'theatre-coordinator']], 'the wrong step and the undo both stay in the log');
    // A reload keeps the undo.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="called"]`);
    assert.equal(await page.locator(`[data-appointment="${id}"] .th-st`).textContent(), 'Patient arrived');
    // The measures are as before the slip.
    await openReview(page, 'theatre-coordinator');
    const after = await tilesEqualRecount(page, `${width} px, after Undo`);
    assert.deepEqual(after, before, 'every count is as before the slip');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ================================================================ after the Critic fixes (#263, Lane A 4 Dec 19:17 ET)
// Added by the test-hardening lane, run 5: the real phone screens (360 x 640 and 390 x 844, by touch),
// the main button on the first screen with finished cases folded, and Undo for "Out of theatre" and
// "Left recovery" (new), with the measures recounted from the stored log and an offline reload.
const SCREENS = [[360, 640], [390, 844]];
async function offlineCopyInCharge(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}
async function reloadToday(page) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForSelector('.th [data-test="day-line"]');
}

for (const [width, height] of SCREENS) {
  test(`${width} x ${height} by touch: in every theatre the current case's main button is whole on the first screen, finished cases fold into one line, nothing scrolls sideways`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/theatres' });
    await asRole(page, 'theatre-coordinator', 'today');
    const t = await today(page);
    const theatres = [...new Set(t.lists.map((l) => l.theatre))];
    assert.ok(theatres.length >= 4, 'four theatres in the example');
    let seen = 0; let folded = 0;
    for (const th of theatres) {
      await pickTheatre(page, th);
      await page.evaluate(() => window.scrollTo(0, 0));
      const main = page.locator('[data-test="current-case"] [data-test="stamp"].th-main').first();
      if (await main.count()) {
        seen++;
        const b = await main.boundingBox();
        // The first screen ends where the fixed dock (Now, Journey, Walk, Maps, Me) begins: a button under it cannot be tapped.
        const [top, bottom] = await page.evaluate(() => [document.querySelector('header')?.getBoundingClientRect().bottom ?? 0, document.querySelector('#dock')?.getBoundingClientRect().top ?? window.innerHeight]);
        assert.ok(b.y >= top && b.y + b.height <= Math.min(height, bottom), `${th}: main button "${(await main.textContent()).trim()}" on the first screen, clear of the header and the dock (button ${Math.round(b.y)} to ${Math.round(b.y + b.height)} px; free space ${Math.round(top)} to ${Math.round(Math.min(height, bottom))} px)`);
        assert.ok(b.height >= 44, `${th}: main button at least 44 px tall`);
      }
      const done = page.locator('[data-test="done-cases"]');
      if (await done.count()) {
        folded++;
        assert.equal(await done.first().evaluate((d) => d.open), false, `${th}: finished cases closed by default`);
        assert.match(await done.first().locator('summary').textContent(), /^Done: \d+ cases?/);
      }
      assert.deepEqual(await phoneProblems(page), [], `${th}: targets at least 44 px and text at least 15 px`);
      assert.ok(await noSideways(page) <= 0, `${th}: no sideways scroll`);
    }
    assert.ok(seen >= 2, `at least two theatres have a case to stamp now (${seen})`);
    assert.ok(folded >= 1, 'at least one list folds its finished cases');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

for (const [width, height] of SCREENS) {
  test(`${width} x ${height} by touch: "Out of theatre" on the wrong case is undone with one tap; the measures go back to a recount of the log; with no network a reload keeps it; then "Left recovery" by mistake is undone too`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/theatres' });
    await asRole(page, 'theatre-coordinator', 'today');
    await offlineCopyInCharge(page);
    await asRole(page, 'theatre-coordinator', 'today');
    const pick = runningLists(await today(page))[0];
    assert.ok(pick, 'a patient in theatre now');
    const id = pick.inTheatre.appointmentId; const code = pick.inTheatre.code;
    await openReview(page, 'theatre-coordinator');
    const before = await tilesEqualRecount(page, `${width} x ${height}, before the slip`);
    await asRole(page, 'theatre-coordinator', 'today');
    await pickTheatre(page, pick.list.theatre);
    const dayLine = await page.locator('[data-test="day-line"]').textContent();
    // The slip, with no network: "Out of theatre" tapped for a patient still in theatre.
    await context.setOffline(true);
    await stamp(page, id, 'finished');
    const undo = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
    await undo.waitFor();
    assert.equal(await undo.textContent(), 'Undo "Out of theatre"');
    assert.ok((await undo.boundingBox()).height >= 44, 'Undo is a 44 px target');
    await undo.tap();
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="finished"]`);
    assert.equal(await page.locator(`[data-appointment="${id}"] .th-st`).textContent(), 'In theatre', 'back in theatre');
    assert.doesNotMatch(await page.locator(`[data-appointment="${id}"]`).textContent(), /Out \d\d:\d\d/, 'no out time shown');
    assert.equal(await page.locator('[data-test="day-line"]').textContent(), dayLine, 'the day line is as before');
    assert.deepEqual((await eventsOf(page, id)).slice(-2), [['appointment.finished', 'theatre-coordinator'], ['appointment.step-undone', 'theatre-coordinator']], 'both stay in the log');
    // Reload with no network: the undo is kept.
    await reloadToday(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="finished"]`);
    assert.equal(await page.locator(`[data-appointment="${id}"] .th-st`).textContent(), 'In theatre');
    // The measures equal a recount, and every count is as before the slip.
    await openReview(page, 'theatre-coordinator');
    assert.deepEqual(await tilesEqualRecount(page, `${width} x ${height}, after Undo "Out of theatre", offline`), before, 'utilisation, turnaround and checklist counts as before the slip');
    await context.setOffline(false);
    // The real "Out of theatre", then "Left recovery" tapped by mistake and undone (a patient code stage).
    await asRole(page, 'theatre-coordinator', 'today');
    await pickTheatre(page, pick.list.theatre);
    await stamp(page, id, 'finished');
    await stamp(page, id, 'recovery-left');
    const undo2 = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
    await page.waitForFunction((a) => document.querySelector(`[data-appointment="${a}"] [data-test="undo"]`)?.textContent === 'Undo "Left recovery"', id);
    assert.equal(await undo2.getAttribute('data-cmd'), 'ospeli_codes_stage_correct');
    await undo2.tap();
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="recovery-left"]`);
    assert.equal(await page.locator(`[data-appointment="${id}"] .th-st`).textContent(), 'Out of theatre');
    const codeLog = (await eventsOf(page, code)).filter(([t]) => t.startsWith('code.stage'));
    assert.deepEqual(codeLog.slice(-2).map(([t]) => t), ['code.stage', 'code.stage-undone'], 'the wrong stage and its undo both stay in the log');
    await reloadToday(page);
    await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="recovery-left"]`);
    await openReview(page, 'theatre-coordinator');
    const after = await tilesEqualRecount(page, `${width} x ${height}, after the real out and Undo "Left recovery"`);
    assert.equal(after.out, before.out + 1, 'one more case out of theatre (the real one), counted once');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

test('360 x 640 by touch: after the 2 minutes the theatre nurse no longer has Undo and is told who can put it right; the theatre coordinator still undoes "Out of theatre", and the measures follow the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'theatre-nurse', 'today');
  const pick = runningLists(await today(page, 'theatre-nurse'))[0];
  assert.ok(pick, 'a patient in theatre now');
  const id = pick.inTheatre.appointmentId;
  await openReview(page, 'theatre-manager');
  const before = await tilesEqualRecount(page, '360 x 640, before');
  await asRole(page, 'theatre-nurse', 'today');
  await pickTheatre(page, pick.list.theatre);
  await stamp(page, id, 'finished');
  await page.locator(`[data-appointment="${id}"] [data-test="undo"]`).waitFor();
  await page.clock.fastForward('03:00');
  await asRole(page, 'theatre-nurse', 'today');
  await page.waitForSelector(`[data-appointment="${id}"]`, { state: 'attached' });
  // The case may now sit in the folded "Done" line: open it to read the row.
  const done = page.locator('[data-test="done-cases"]').first();
  if (await done.count() && !(await done.evaluate((d) => d.open))) await done.locator('summary').tap();
  assert.equal(await page.locator(`[data-appointment="${id}"] [data-test="undo"]`).count(), 0, 'the nurse: no Undo after 2 minutes');
  assert.match(await page.locator(`[data-appointment="${id}"] [data-test="fix-by"]`).textContent(), /theatre coordinator can undo "Out of theatre"/);
  assert.deepEqual(await phoneProblems(page), []);
  await asRole(page, 'theatre-coordinator', 'today');
  const d2 = page.locator('[data-test="done-cases"]').first();
  if (await d2.count() && !(await d2.evaluate((d) => d.open))) await d2.locator('summary').tap();
  const undo = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
  await undo.waitFor();
  assert.equal(await undo.textContent(), 'Undo "Out of theatre"');
  await undo.tap();
  await page.waitForSelector(`[data-appointment="${id}"] [data-test="stamp"][data-step="finished"]`);
  assert.deepEqual((await eventsOf(page, id)).slice(-2), [['appointment.finished', 'theatre-nurse'], ['appointment.step-undone', 'theatre-coordinator']]);
  await openReview(page, 'theatre-manager');
  assert.deepEqual(await tilesEqualRecount(page, '360 x 640, after the coordinator\'s undo'), before);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
