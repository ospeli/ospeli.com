// Community care (module community, area E2): the main personas' whole task on a phone, at 360 and
// 390 px, written by the test-hardening lane (swarm 4 Dec 2026, lane C run 2). For each width:
//   - the community nurse works the North round to the end: Done, No answer at the door, Patient asked
//     to cancel and Not reached, until every stop has a final status; the measures then move as the log says;
//   - the clinic coordinator gives every missed visit on the queue a next step, until the queue is empty;
//   - the community services manager reads the five measure tiles on the phone, with the guide on and off;
//   - mid-round, the page is reloaded with no network: the round picked, the stops already saved and
//     a stop saved with no network are all still there after a second reload with no network;
//   - "Arrived" tapped by mistake (on the current stop, and on a stop further down) is undone: the stop
//     goes back, both stay in the log, the count and the measures are as before, and a reload keeps it.
// Added in lane C run 4 (after ed89584, real Undo for Done and every cancel; Journey entry), at
// 360 by 640 and 390 by 844:
//   - a wrong Done goes back to Arrived; a wrong "Patient asked to cancel", "Not reached" and "No answer"
//     go back to visit; nothing erased; then an offline reload keeps every undo, and an Undo made with
//     no network survives a second offline reload;
//   - after five minutes the nurse's Undo goes, a line names the clinic coordinator, who can still undo;
//   - from a first open: a department, Journey, "Community care" under "Leave and move" opens the module,
//     and as community nurse the round's main button is on the first screen.
// Every measure tile, the "Today" lines, the missed queue line and the round's count are checked
// against a recount made here, straight from the stored event log, without the module's own code
// (logic.js, commands.js) or the shared slots code. Synthetic data only: the example site is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: both rounds running
const WIDTHS = [360, 390];
const MIN = 60e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-community.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/community/${screen}` : '#/community';
  await page.evaluate((target) => {
    const x = document.querySelector('.cm');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/community/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.cm');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.cm button, .cm a, .cm summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.cm *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const eventsOf = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), subject);
const roundData = (page) => run(page, 'ospeli_community_round', { limit: 20 }, 'community-nurse');

async function pickRound(page, round) {
  await page.locator(`[data-round="${round}"]`).tap();
  await page.waitForSelector(`[data-round="${round}"][aria-pressed="true"]`);
}
const stopSel = (id) => `[data-appointment="${id}"]`;
// Tap Arrived on a stop the way a person does: wait until the button is there and free, tap, and
// wait for the stop to show it.
async function arrive(page, id) {
  const sel = `${stopSel(id)} [data-test="arrived"]:not([disabled])`;
  await page.waitForSelector(sel, { timeout: 15000 });
  await page.locator(sel).tap();
  await page.waitForSelector(`${stopSel(id)}[data-stop="arrived"]`, { timeout: 15000 });
}
// Done waits out the three-second "Saved" lock after Arrived.
async function finish(page, id) {
  const sel = `${stopSel(id)} [data-test="done"]:not([disabled])`;
  await page.waitForSelector(sel, { timeout: 15000 });
  await page.locator(sel).tap();
  await page.waitForSelector(`${stopSel(id)}[data-stop="done"]`, { timeout: 15000 });
}
// Could not visit: open the box, pick the reason, check what the confirm says it will save, save.
async function notVisited(page, id, pick, word) {
  const row = page.locator(stopSel(id));
  if (!(await row.locator('[data-test="not-visited"][open]').count())) await row.locator('[data-test="not-visited"] summary').tap();
  const confirm = `${stopSel(id)} [data-test="not-visited-confirm"]`;
  assert.ok(await page.locator(confirm).isDisabled(), 'no reason is chosen in advance');
  await row.locator(`[data-pick="${pick}"]`).tap();
  await page.waitForSelector(`${confirm}:not([disabled])`, { timeout: 15000 });
  assert.equal(await page.locator(confirm).textContent(), `Save: ${word}`);
  await page.locator(confirm).tap();
  await page.waitForSelector(`${stopSel(id)}[data-stop="not-visited"]`, { timeout: 15000 });
}
async function reloadOffline(page) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForSelector('.cm [data-test="round"]', { timeout: 60000 });
}

// ---------------------------------------------------------------- the independent recount
// Read straight from the stored event log (core.events) and the site's offset from UTC. Nothing from
// the module's logic.js or commands.js, nor the shared core/slots.js, is used: the rules are re-stated
// here from the measure definitions on the page ("What it counts") so a slip in that code shows as a
// difference.
const LOG_TYPES = ['session.planned', 'session.held', 'session.cancelled', 'session.reduced', 'appointment.booked', 'appointment.moved', 'appointment.arrived',
  'appointment.called', 'appointment.finished', 'appointment.seen-no-times', 'appointment.no-show', 'appointment.step-undone', 'appointment.cancelled', 'community.missed-next-step',
  'community.missed-next-step-undone'];
const ROUND = 'home-visit-round';
const OUTREACH = 'outreach-day';
const ROUND_NAMES = { 'round-north': 'North round', 'round-east': 'East round' };
const NEXT_STEPS = ['Book again', 'Try contact again (outside Ospeli)', 'Return to the clinician to decide', 'Closed by the clinician'];
const WINDOW_WORKING_DAYS = 2; // example setting shown on the missed queue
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
  const local = (ms) => new Date(ms + offset * MIN).toISOString();
  const localDay = (ms) => local(ms).slice(0, 10);
  const midnight = (date) => Date.parse(`${date}T00:00:00.000Z`) - offset * MIN;
  const sessions = new Map(); const allSessions = new Set(); const visits = new Map(); const picks = new Map(); const rebookAt = new Map(); const replans = new Map();
  const isOpenSession = (s) => s && (s.state === 'planned' || s.state === 'reduced');
  for (const e of events) {
    const d = e.data; const t = Date.parse(e.at); const v = visits.get(e.subject);
    switch (e.type) {
      case 'session.planned':
        if (allSessions.has(e.subject) || !/^\d{4}-\d\d-\d\d$/.test(d.date || '') || !/^\d\d:\d\d$/.test(d.start || '')) break;
        allSessions.add(e.subject);
        if (d.sessionType === ROUND || d.sessionType === OUTREACH) {
          const start = Date.parse(`${d.date}T${d.start}:00.000Z`) - offset * MIN;
          sessions.set(e.subject, { id: e.subject, type: d.sessionType, service: d.service ?? null, date: d.date, startWord: d.start, start, end: start + d.minutes * MIN,
            capacity: d.capacity, plannedCapacity: d.capacity, state: 'planned', reason: null, visits: [] });
        }
        break;
      case 'session.held': case 'session.cancelled': {
        const s = sessions.get(e.subject);
        if (isOpenSession(s)) Object.assign(s, e.type === 'session.held' ? { state: 'held' } : { state: 'cancelled', reason: d.reason ?? null });
        break;
      }
      case 'session.reduced': {
        const s = sessions.get(e.subject);
        if (!isOpenSession(s)) break;
        if (Number.isInteger(d.capacity) && d.capacity < s.capacity) s.capacity = d.capacity;
        Object.assign(s, { state: 'reduced', reason: d.reason ?? null });
        break;
      }
      case 'appointment.booked': {
        if (!allSessions.has(d.sessionId)) break;
        if (d.rebookOf && !rebookAt.has(d.rebookOf)) rebookAt.set(d.rebookOf, t);
        const s = sessions.get(d.sessionId);
        if (s && !visits.has(e.subject)) {
          const x = { id: e.subject, session: s, type: d.sessionType ?? s.type, order: d.visitOrder ?? null, state: 'booked', arrived: null, closed: null, noShowReason: null, cancelBy: null, cancelReason: null,
            booked: t, replanOf: d.requestRef?.module === 'community' ? d.requestRef.id : null };
          visits.set(e.subject, x); s.visits.push(x);
          // Slice 2: a re-plan from the missed queue is a booking linked by requestRef { module: 'community' }.
          if (x.replanOf) replans.set(x.replanOf, [...(replans.get(x.replanOf) || []), x]);
        }
        break;
      }
      case 'appointment.moved': {
        const to = sessions.get(d.sessionId);
        if (v && v.state === 'booked' && to && to !== v.session) { v.session.visits = v.session.visits.filter((x) => x !== v); to.visits.push(v); v.session = to; }
        if (v && v.state === 'booked' && to) v.order = d.visitOrder ?? null;
        break;
      }
      case 'appointment.arrived': if (v?.state === 'booked') Object.assign(v, { state: 'arrived', arrived: t }); break;
      case 'appointment.called': if (v?.state === 'arrived') v.state = 'called'; break;
      case 'appointment.finished': if (v?.state === 'called') Object.assign(v, { state: 'finished', closed: t, noTimes: false }); break;
      case 'appointment.seen-no-times': if (v && (v.state === 'arrived' || v.state === 'called')) Object.assign(v, { state: 'finished', closed: t, noTimes: true }); break;
      case 'appointment.no-show': if (v?.state === 'booked') Object.assign(v, { state: 'no-show', closed: t, noShowReason: d.reason ?? null }); break;
      case 'appointment.step-undone':
        if (!v || v.state !== d.undo) break;
        if (d.undo === 'arrived') Object.assign(v, { state: 'booked', arrived: null });
        else if (d.undo === 'called') v.state = 'arrived';
        else if (d.undo === 'no-show' && isOpenSession(v.session)) Object.assign(v, { state: 'booked', closed: null, noShowReason: null });
        // #269 (ed89584): on a home-visit round only, while the round is not marked held, a wrong Done
        // goes back to "called" (then "called" back to Arrived), and a cancel made before arrival, whose
        // place was not given to another booking, goes back to visit.
        else if (d.undo === 'finished' && v.type === ROUND && !v.noTimes && isOpenSession(v.session)) Object.assign(v, { state: 'called', closed: null });
        else if (d.undo === 'cancelled' && v.type === ROUND && !v.arrived && !rebookAt.has(v.id) && isOpenSession(v.session)) Object.assign(v, { state: 'booked', closed: null, cancelBy: null, cancelReason: null });
        break;
      case 'appointment.cancelled':
        if (v && ['booked', 'arrived', 'called'].includes(v.state)) Object.assign(v, { state: 'cancelled', closed: t, cancelBy: d.by ?? null, cancelReason: d.reason ?? null });
        break;
      case 'community.missed-next-step':
        if (NEXT_STEPS.includes(d.step)) picks.set(e.subject, [...(picks.get(e.subject) || []), { step: d.step, t }]);
        break;
      case 'community.missed-next-step-undone': {
        // Slice 2: an Undo takes back the latest pick, if it is the step named.
        const l = picks.get(e.subject) || [];
        if (l.length && l.at(-1).step === d.step) picks.set(e.subject, l.slice(0, -1));
        break;
      }
      default: break;
    }
  }
  const inError = (x) => x.state === 'cancelled' && x.cancelReason === 'Booked in error';
  const firstStep = (x) => {
    const replan = (replans.get(x.id) || []).filter((y) => !inError(y)).at(-1);
    const all = [(picks.get(x.id) || [])[0]?.t, rebookAt.get(x.id), replan?.booked].filter((y) => y != null);
    return all.length ? Math.min(...all) : null;
  };
  const since = now - 28 * DAY;
  const inP = (ms) => ms != null && ms >= since && ms < now;
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : 'None yet');
  const all = [...visits.values()];
  // A missed visit: no answer or another miss, or not reached by the round (the site's cancel), #305.
  const isMissed = (x) => x.state === 'no-show' || (x.state === 'cancelled' && x.cancelBy === 'site' && x.cancelReason === 'Not reached: round ran out of time');
  // 1. Visits completed as planned (rounds that started in the period; today counts as it goes).
  const b1 = { byPatient: 0, noAnswer: 0, notReached: 0, otherMissed: 0, stillOpen: 0 }; let done1 = 0; let planned1 = 0;
  for (const x of all) {
    const s = x.session;
    if (s.type !== ROUND || !inP(s.start) || s.state === 'cancelled') continue;
    if (x.state === 'cancelled' && x.cancelReason === 'Booked in error') continue;
    if (x.state === 'cancelled' && x.cancelBy === 'patient' && !x.arrived) { b1.byPatient++; continue; }
    planned1++;
    if (x.state === 'finished' && localDay(x.closed) === s.date) done1++;
    else if (x.state === 'no-show') { if (x.noShowReason === 'No answer at the door') b1.noAnswer++; else b1.otherMissed++; }
    else if (x.state === 'cancelled' && x.cancelReason === 'Not reached: round ran out of time') b1.notReached++;
    else if (['booked', 'arrived', 'called'].includes(x.state)) b1.stillOpen++;
  }
  // 2. Sessions held as planned (rounds and outreach days; still running or to come left out).
  let held2 = 0; let planned2 = 0; const b2 = { byReason: {}, reduced: 0, notMarked: 0, running: 0 };
  for (const s of sessions.values()) {
    if (!inP(s.start)) continue;
    const open = isOpenSession(s);
    if (open && s.end > now) { b2.running++; continue; }
    planned2++;
    if (s.state === 'held') held2++;
    if (s.state === 'cancelled') b2.byReason[s.reason || 'No reason'] = (b2.byReason[s.reason || 'No reason'] || 0) + 1;
    if (s.capacity != null && s.plannedCapacity != null && s.capacity < s.plannedCapacity) b2.reduced++;
    if (open) b2.notMarked++;
  }
  // 3. Missed visits with a next step by the end of the second working day after the miss.
  const addWorking = (date, n) => {
    let dd = date; let left = n;
    while (left > 0) { dd = new Date(Date.parse(`${dd}T00:00:00.000Z`) + DAY).toISOString().slice(0, 10); const w = new Date(`${dd}T00:00:00.000Z`).getUTCDay(); if (w >= 1 && w <= 5) left--; }
    return dd;
  };
  let inTime3 = 0; let counted3 = 0; const b3 = { withinWindow: 0, late: 0, none: 0 };
  for (const x of all) {
    if (!isMissed(x) || !inP(x.closed)) continue;
    const deadline = midnight(addWorking(localDay(x.closed), WINDOW_WORKING_DAYS)) + DAY;
    const f = firstStep(x); const fm = f != null && f < now ? f : null;
    if (fm != null && fm < deadline) { counted3++; inTime3++; continue; }
    if (deadline > now) { b3.withinWindow++; continue; }
    counted3++;
    if (fm != null) b3.late++; else b3.none++;
  }
  // 4. Missed home visits: missed out of due in the period, not counting those cancelled before their day.
  let missed4 = 0; let due4 = 0; let notReached4 = 0;
  for (const x of all) {
    if (x.type !== ROUND || !inP(x.session.start)) continue;
    if (x.state === 'cancelled' && !x.arrived && x.closed < midnight(x.session.date)) continue;
    due4++;
    if (isMissed(x)) missed4++;
    if (isMissed(x) && x.state === 'cancelled') notReached4++;
  }
  // 5. Re-planned visits done (slice 2): re-plans not undone, on rounds that started in the period and have run.
  let done5 = 0; let counted5 = 0; const b5 = { notDone: 0, stillToCome: 0 };
  for (const x of all) {
    if (!x.replanOf || x.type !== ROUND || inError(x) || !inP(x.session.start)) continue;
    if (isOpenSession(x.session) && x.session.end > now) { b5.stillToCome++; continue; }
    counted5++;
    if (x.state === 'finished' && localDay(x.closed) === x.session.date) done5++; else b5.notDone++;
  }
  // The missed queue (oldest first, guide aside), today's sessions and each round's count.
  const queue = all.filter((x) => isMissed(x) && firstStep(x) == null).sort((a, b) => a.closed - b.closed || (a.id < b.id ? -1 : 1));
  const today = localDay(now);
  const counts = (s) => {
    const c = s.visits.filter((x) => !(x.state === 'cancelled' && x.cancelReason === 'Booked in error'));
    return { stops: c.length, done: c.filter((x) => x.state === 'finished').length, notVisited: c.filter((x) => x.state === 'no-show' || x.state === 'cancelled').length,
      toVisit: c.filter((x) => ['booked', 'arrived', 'called'].includes(x.state)).length };
  };
  const todays = [...sessions.values()].filter((s) => s.date === today).sort((a, b) => a.start - b.start);
  const stateName = { planned: 'Planned', reduced: 'Reduced', held: 'Held', cancelled: 'Cancelled' };
  return {
    counts: { done1, planned1, ...b1, held2, planned2, running2: b2.running, inTime3, counted3, ...b3, missed4, due4, done5, counted5, ...b5, queue: queue.length },
    tiles: {
      'visits-completed': { value: pct(done1, planned1), beside: `${done1} of ${planned1} visits. Not done: ${b1.noAnswer} no answer, ${b1.notReached} not reached, ${b1.otherMissed} other, ${b1.stillOpen} still to visit. Patient asked to cancel (left out): ${b1.byPatient}.` },
      'sessions-held': { value: pct(held2, planned2), beside: `${held2} of ${planned2} sessions. ${Object.entries(b2.byReason).map(([r, n]) => `Cancelled, ${r}: ${n}`).join('. ') || 'None cancelled'}. Reduced: ${b2.reduced}. Not marked held: ${b2.notMarked}. Running or to come (left out): ${b2.running}.` },
      'missed-with-next-step': { value: pct(inTime3, counted3), beside: `${inTime3} of ${counted3} missed visits. Late: ${b3.late}. None yet: ${b3.none}. Still inside the window (left out): ${b3.withinWindow}.` },
      'missed-home-visits': { value: pct(missed4, due4), beside: `${missed4} of ${due4} home visits due. Not reached (in the count): ${notReached4}.` },
      'replanned-done': { value: pct(done5, counted5), beside: `${done5} of ${counted5} re-planned visits. Not done: ${b5.notDone}. Still to come (left out): ${b5.stillToCome}.` },
    },
    queueLine: `Missed queue: ${queue.length} waiting for a next step${queue.length ? `, the oldest for ${Math.floor((now - queue[0].closed) / DAY)} days` : ''}.`,
    today: Object.fromEntries(todays.map((s) => {
      const c = counts(s);
      const name = s.type === ROUND ? ROUND_NAMES[s.service] || 'Home-visit round' : 'Outreach day';
      return [s.id, `${name} ${s.startWord} to ${local(s.end).slice(11, 16)} ${stateName[s.state] || s.state}: ${c.done} of ${c.stops} done, ${c.notVisited} not visited, ${c.toVisit} to visit.${s.reason ? ` ${s.reason}.` : ''}`];
    })),
    roundCount: Object.fromEntries(todays.filter((s) => s.type === ROUND).map((s) => { const c = counts(s); return [s.id, `${c.done} of ${c.stops} done${c.notVisited ? ` · ${c.notVisited} not visited` : ''}`]; })),
  };
}

const readSummary = (page) => page.evaluate(() => ({
  tiles: Object.fromEntries([...document.querySelectorAll('.cm [data-kpi]')].map((e) => [e.dataset.kpi,
    { value: e.querySelector('.cm-kpi-value')?.textContent ?? null, beside: e.querySelector(':scope > p.meta')?.textContent ?? null }])),
  queueLine: document.querySelector('.cm [data-test="queue-line"]')?.textContent ?? null,
  today: Object.fromEntries([...document.querySelectorAll('.cm [data-test="today"] li[data-session]')].map((li) => [li.dataset.session, li.textContent])),
}));
function compare(shown, want) {
  const diffs = [];
  for (const [id, w] of Object.entries(want.tiles)) {
    const got = shown.tiles[id];
    if (!got) { diffs.push(`${id}: no tile`); continue; }
    if (got.value !== w.value) diffs.push(`${id}: tile shows ${got.value}, recount ${w.value}`);
    if (got.beside !== w.beside) diffs.push(`${id}: tile says "${got.beside}", recount "${w.beside}"`);
  }
  if (Object.keys(shown.tiles).length !== 5) diffs.push(`${Object.keys(shown.tiles).length} tiles shown, 5 expected (slice 2 added "Re-planned visits done")`);
  if (shown.queueLine !== want.queueLine) diffs.push(`queue line: shown "${shown.queueLine}", recount "${want.queueLine}"`);
  for (const [id, w] of Object.entries(want.today)) if (shown.today[id] !== w) diffs.push(`today ${id}: shown "${shown.today[id]}", recount "${w}"`);
  if (Object.keys(shown.today).length !== Object.keys(want.today).length) diffs.push(`${Object.keys(shown.today).length} sessions shown today, recount ${Object.keys(want.today).length}`);
  return diffs;
}
// The summary shown, against the recount. A screen drawn a moment before the last write is asked
// again for up to ten seconds before the difference is reported.
async function summaryEqualsRecount(page, when) {
  await page.waitForSelector('.cm [data-kpi="missed-home-visits"] .cm-kpi-value');
  const end = Date.now() + 10000;
  let diffs; let want;
  for (;;) {
    want = recount(await storedLog(page));
    diffs = compare(await readSummary(page), want);
    if (!diffs.length || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.deepEqual(diffs, [], `${when}: each tile and line equals the recount from the stored log`);
  return want.counts;
}
async function openSummary(page, role) {
  await asRole(page, role, 'summary');
  await page.waitForSelector('.cm [data-kpi="missed-home-visits"] .cm-kpi-value');
}
// The round's count on the nurse's screen, against the recount.
async function roundCountEqualsRecount(page, sessionId, when) {
  const end = Date.now() + 10000;
  let got; let want;
  for (;;) {
    got = await page.locator(`[data-session="${sessionId}"] [data-test="count"]`).textContent();
    want = recount(await storedLog(page)).roundCount[sessionId];
    if (got === want || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.equal(got, want, `${when}: the round's count equals the recount`);
  return got;
}

// ---------------------------------------------------------------- the community nurse: the whole round
for (const width of WIDTHS) {
  test(`the community nurse on a ${width} px touch phone works the North round to the end (Done, no answer, patient asked to cancel, not reached), and the measures match a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'community-manager');
    const before = await summaryEqualsRecount(page, `${width} px, before`);
    await asRole(page, 'community-nurse');
    assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'round', 'the nurse opens on today\'s round');
    await pickRound(page, 'round-north');
    const north = (await roundData(page)).sessions.find((s) => s.round === 'round-north');
    assert.ok(north, 'a North round today');
    const open = north.stops.filter((s) => s.stop === 'to-visit');
    assert.ok(open.length >= 7, `seven stops or more still to visit (${open.length})`);
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    await roundCountEqualsRecount(page, north.sessionId, `${width} px, start of the round`);
    // The plan for the rest of the round, stop by stop, in visit order.
    const plan = ['done', 'done', 'no-answer', 'done', 'patient-cancelled', 'done', 'not-reached'];
    const words = { 'no-answer': 'No answer at the door', 'patient-cancelled': 'Patient asked to cancel', 'not-reached': 'Not reached: round ran out of time' };
    for (let i = 0; i < open.length; i++) {
      const id = open[i].appointmentId;
      const what = plan[i] || 'done';
      // Each stop in turn is the current one, with its one big button.
      await page.waitForSelector(`${stopSel(id)}[data-test="current-stop"]`, { timeout: 15000 });
      if (what === 'done') {
        assert.ok(await page.locator(`${stopSel(id)} [data-test="arrived"]`).evaluate((b) => b.classList.contains('cm-main')), `stop ${open[i].order}: Arrived is the big button`);
        await arrive(page, id);
        await finish(page, id);
        assert.deepEqual((await eventsOf(page, id)).filter(([t]) => t.startsWith('appointment.')).map(([t, r]) => `${t} ${r}`),
          ['appointment.booked clinic-coordinator', 'appointment.arrived community-nurse', 'appointment.called community-nurse', 'appointment.finished community-nurse'], `stop ${open[i].order}: one event per step`);
        assert.match(await page.locator(`${stopSel(id)} .cm-times`).textContent(), /^Arrived \d\d:\d\d · Done \d\d:\d\d$/);
      } else {
        await notVisited(page, id, what, words[what]);
        assert.match(await page.locator(`${stopSel(id)} .cm-st`).first().textContent(), new RegExp(`Not visited: ${words[what]}`));
      }
      await roundCountEqualsRecount(page, north.sessionId, `${width} px, after stop ${open[i].order}`);
    }
    // Every stop has a final status: the screen says so, and no stop has Arrived or Done left.
    await page.waitForSelector(`[data-session="${north.sessionId}"] [data-test="round-done"]`);
    assert.equal(await page.locator(`[data-session="${north.sessionId}"] [data-test="current-stop"]`).count(), 0, 'no current stop left');
    assert.equal(await page.locator(`[data-session="${north.sessionId}"] [data-test="arrived"], [data-session="${north.sessionId}"] [data-test="done"]`).count(), 0, 'nothing left to tap');
    const doneN = north.counts.done + plan.filter((p) => p === 'done').length + Math.max(0, open.length - plan.length);
    assert.equal(await page.locator(`[data-session="${north.sessionId}"] [data-test="count"]`).textContent(), `${doneN} of ${north.counts.stops} done · 3 not visited`);
    assert.deepEqual(await phoneProblems(page), [], `${width} px, end of the round: targets and text`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The measures: as the log says, and moved by what the nurse did.
    await openSummary(page, 'community-manager');
    const after = await summaryEqualsRecount(page, `${width} px, after the round`);
    const doneHere = doneN - north.counts.done;
    assert.equal(after.done1, before.done1 + doneHere, 'visits completed: the stops marked Done');
    assert.equal(after.planned1, before.planned1 - 1, 'visits completed: the patient\'s cancel is left out');
    assert.equal(after.byPatient, before.byPatient + 1);
    assert.equal(after.noAnswer, before.noAnswer + 1);
    assert.equal(after.notReached, before.notReached + 1);
    assert.equal(after.stillOpen, before.stillOpen - open.length);
    assert.equal(after.missed4, before.missed4 + 2, 'missed home visits: two more, the no answer and the not reached (#305)');
    assert.equal(after.due4, before.due4, 'missed home visits: a cancel on the day is still due');
    assert.equal(after.queue, before.queue + 2, 'the no answer and the not reached are on the coordinator\'s queue (#305)');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the clinic coordinator: the missed queue emptied
for (const width of WIDTHS) {
  test(`the clinic coordinator on a ${width} px touch phone gives every missed visit a next step until the queue is empty, and the measures match a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'clinic-coordinator');
    const before = await summaryEqualsRecount(page, `${width} px, before`);
    assert.ok(before.queue >= 2, `the example queue has missed visits waiting (${before.queue})`);
    await asRole(page, 'clinic-coordinator');
    assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'missed', 'the coordinator opens on the missed queue');
    await page.waitForSelector('[data-test="missed-item"]');
    assert.equal(await page.locator('[data-test="missed-item"]').count(), before.queue, 'every missed visit with no next step is on the queue');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    const cycle = ['Book again', 'Try contact again (outside Ospeli)', 'Closed by the clinician'];
    const picked = [];
    for (let i = 0; i < before.queue; i++) {
      const first = page.locator('[data-test="missed-item"]').first();
      const id = await first.getAttribute('data-appointment');
      const flagged = await first.locator('[data-test="suggestion"]').count();
      const step = flagged ? 'Return to the clinician to decide' : cycle[i % cycle.length];
      const save = first.locator('[data-test="next-step-confirm"]');
      assert.ok(await save.isDisabled(), 'no next step chosen in advance');
      await first.locator(`[data-pick="${step}"]`).tap();
      assert.equal(await save.textContent(), `Save: ${step}`);
      await save.tap();
      await waitUntil(page, (a) => !document.querySelector(`[data-test="missed-item"][data-appointment="${a}"]`), id);
      assert.deepEqual((await eventsOf(page, id)).at(-1), ['community.missed-next-step', 'clinic-coordinator']);
      picked.push([id, step]);
    }
    await page.waitForSelector('[data-test="no-missed"]');
    assert.match(await page.locator('[data-test="missed-line"]').textContent(), /^0 missed visits with no next step yet\./);
    // Each one is listed under "Next steps in the last seven days" with the pick.
    const recent = page.locator('[data-test="recent"]');
    if (!(await page.locator('[data-test="recent"][open]').count())) await recent.locator('summary').tap();
    // Slice 2: each row also has its Undo button, so the words are read from the row's words.
    for (const [id, step] of picked) assert.match(await recent.locator(`li[data-appointment="${id}"] [data-test="recent-words"]`).textContent(), new RegExp(`: ${step.replace(/[()]/g, '\\$&')}, \\d\\d:\\d\\d$`));
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The measures: the queue is empty and no missed visit in the period is left without a step.
    await openSummary(page, 'clinic-coordinator');
    const after = await summaryEqualsRecount(page, `${width} px, after`);
    assert.equal(after.queue, 0);
    assert.equal(after.none, 0, 'no missed visit has "none yet"');
    assert.equal(after.withinWindow, 0, 'the one inside its window now has its step');
    assert.equal(after.inTime3 - before.inTime3, before.withinWindow, 'a step inside the window counts as in time');
    assert.equal(after.late, before.late + before.none, 'a step after the window counts as late');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the community services manager on a phone
for (const width of WIDTHS) {
  test(`the community services manager on a ${width} px touch phone reads five measure tiles, today and the queue line, each equal to a recount of the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'community-manager');
    assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'summary', 'the manager opens on the summary');
    const counts = await summaryEqualsRecount(page, `${width} px, guide on`);
    assert.ok(counts.planned1 > 0 && counts.planned2 > 0 && counts.counted3 > 0 && counts.due4 > 0, `the example month has something to count: ${JSON.stringify(counts)}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    // The guide off: the same figures (the product works the same with the guide off).
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
    assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
    assert.deepEqual(await summaryEqualsRecount(page, `${width} px, guide off`), counts, 'the same counts with the guide off');
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
    assert.deepEqual(await summaryEqualsRecount(page, `${width} px, guide on again`), counts);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: reloaded mid-round with no network
for (const width of WIDTHS) {
  test(`at ${width} px the nurse reloads mid-round with no network: the round picked, the stop done before and a stop saved with no network are all still there after a second reload`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/community' });
    await asRole(page, 'community-nurse');
    // The East round (not the first in the list), so the reload has to remember the pick.
    await pickRound(page, 'round-east');
    const east = (await roundData(page)).sessions.find((s) => s.round === 'round-east');
    const cur = east.stops.find((s) => s.stop === 'arrived') || east.stops.find((s) => s.stop === 'to-visit');
    const nextStop = east.stops.find((s) => s.stop === 'to-visit' && s.appointmentId !== cur.appointmentId);
    assert.ok(cur && nextStop, 'a current stop and one after it');
    // Online: the current stop is finished.
    if (cur.stop === 'to-visit') await arrive(page, cur.appointmentId);
    await finish(page, cur.appointmentId);
    const doneTimes = await page.locator(`${stopSel(cur.appointmentId)} .cm-times`).textContent();
    // The app's offline copy: the service worker in charge of the page.
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    }
    assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
    await context.setOffline(true);
    await reloadOffline(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
    await page.waitForSelector('[data-round="round-east"][aria-pressed="true"]');
    assert.equal(await page.locator(`${stopSel(cur.appointmentId)}`).getAttribute('data-stop'), 'done', 'the stop done before the reload is still done');
    assert.equal(await page.locator(`${stopSel(cur.appointmentId)} .cm-times`).textContent(), doneTimes, 'with the same times');
    await page.waitForSelector(`${stopSel(nextStop.appointmentId)}[data-test="current-stop"]`);
    const countBefore = await roundCountEqualsRecount(page, east.sessionId, `${width} px, offline after the first reload`);
    // Offline: Arrived at the next stop, then reload again with no network.
    await arrive(page, nextStop.appointmentId);
    const arrivedTimes = await page.locator(`${stopSel(nextStop.appointmentId)} .cm-times`).textContent();
    assert.match(arrivedTimes, /^Arrived \d\d:\d\d$/);
    const logBefore = await eventsOf(page, nextStop.appointmentId);
    assert.deepEqual(logBefore.at(-1), ['appointment.arrived', 'community-nurse']);
    await reloadOffline(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await page.waitForSelector('[data-round="round-east"][aria-pressed="true"]');
    assert.equal(await page.locator(stopSel(nextStop.appointmentId)).getAttribute('data-stop'), 'arrived', 'the stop saved with no network is still arrived');
    assert.equal(await page.locator(`${stopSel(nextStop.appointmentId)} .cm-times`).textContent(), arrivedTimes, 'with the same time');
    assert.deepEqual(await eventsOf(page, nextStop.appointmentId), logBefore, 'the stored log is the same after the reload');
    // The task goes on: Done, still with no network.
    await finish(page, nextStop.appointmentId);
    const countAfter = await roundCountEqualsRecount(page, east.sessionId, `${width} px, offline after Done`);
    assert.notEqual(countAfter, countBefore, 'the count moved');
    // The measures, offline, still equal a recount of the stored log.
    await openSummary(page, 'community-manager');
    await summaryEqualsRecount(page, `${width} px, offline`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- undo of Arrived
for (const width of WIDTHS) {
  test(`at ${width} px "Arrived" tapped by mistake, on the current stop and on a stop further down, is undone: the stops go back, both stay in the log, the count and measures are as before, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'community-manager');
    const before = await summaryEqualsRecount(page, `${width} px, before the slips`);
    await asRole(page, 'community-nurse');
    await pickRound(page, 'round-north');
    const north = (await roundData(page)).sessions.find((s) => s.round === 'round-north');
    const toVisit = north.stops.filter((s) => s.stop === 'to-visit');
    assert.ok(toVisit.length >= 3, 'three stops or more to visit');
    const cur = toVisit[0].appointmentId; const later = toVisit[2].appointmentId;
    await page.waitForSelector(`${stopSel(cur)}[data-test="current-stop"]`);
    const count = await roundCountEqualsRecount(page, north.sessionId, `${width} px, before the slips`);
    for (const [id, where] of [[cur, 'the current stop'], [later, 'a stop further down']]) {
      await arrive(page, id);
      // The stop arrived at is now the current one.
      await page.waitForSelector(`${stopSel(id)}[data-test="current-stop"]`);
      const undo = page.locator(`${stopSel(id)} [data-test="undo"]`);
      await undo.waitFor();
      assert.equal(await undo.textContent(), 'Undo "Arrived"', `${where}: Undo is on the stop`);
      await undo.tap();
      await page.waitForSelector(`${stopSel(id)}[data-stop="to-visit"]`, { timeout: 15000 });
      assert.equal(await page.locator(`${stopSel(id)} [data-test="undo"]`).count(), 0, `${where}: no second undo`);
      assert.equal(await page.locator(`${stopSel(id)} .cm-times`).count(), 0, `${where}: no arrived time shown`);
      assert.deepEqual((await eventsOf(page, id)).slice(-2), [['appointment.arrived', 'community-nurse'], ['appointment.step-undone', 'community-nurse']], `${where}: the wrong step and the undo both stay in the log`);
      // The first stop to visit is the current one again.
      await page.waitForSelector(`${stopSel(cur)}[data-test="current-stop"]`);
      assert.equal(await roundCountEqualsRecount(page, north.sessionId, `${width} px, after undo on ${where}`), count, 'the count is as before');
    }
    // A reload keeps the undo.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
    await page.waitForSelector(`${stopSel(cur)}[data-test="current-stop"][data-stop="to-visit"]`);
    assert.equal(await page.locator(stopSel(later)).getAttribute('data-stop'), 'to-visit');
    assert.ok(await page.locator(`${stopSel(cur)} [data-test="arrived"]`).evaluate((b) => b.classList.contains('cm-main')), 'Arrived is the big button again');
    // The measures are as before the slips.
    await openSummary(page, 'community-manager');
    const after = await summaryEqualsRecount(page, `${width} px, after Undo`);
    assert.deepEqual(after, before, 'every count is as before the slips');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- run 4: Undo of Done and of every cancel (ospeli/ospeli#269, ed89584)
// Real phone screens: 360 by 640 and 390 by 844.
const PHONES = [[360, 640], [390, 844]];
const PICK_WORDS = { 'no-answer': 'No answer at the door', 'patient-cancelled': 'Patient asked to cancel', 'not-reached': 'Not reached: round ran out of time' };
// Tap Undo on a stop and wait for the stop to show the state it goes back to.
async function undo(page, id, word, backTo) {
  const sel = `${stopSel(id)} [data-test="undo"]:not([disabled])`;
  await page.waitForSelector(sel, { timeout: 15000 });
  assert.equal(await page.locator(sel).textContent(), `Undo "${word}"`);
  await page.locator(sel).tap();
  await page.waitForSelector(`${stopSel(id)}[data-stop="${backTo}"]`, { timeout: 15000 });
}
// The app's offline copy in charge of the page (as in the offline test above).
async function offlineCopyInCharge(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}
const appointmentTypes = async (page, id) => (await eventsOf(page, id)).filter(([t]) => t.startsWith('appointment.')).map(([t, r]) => `${t} ${r}`);

for (const [width, height] of PHONES) {
  test(`${width} x ${height} touch: a wrong Done goes back to Arrived, and a wrong "Patient asked to cancel", "Not reached" and "No answer" go back to visit; nothing erased; the count and measures equal the recount; an offline reload after Undo (and an Undo made offline) keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'community-manager');
    const before = await summaryEqualsRecount(page, `${width} px, before`);
    await asRole(page, 'community-nurse');
    await pickRound(page, 'round-north');
    const north = (await roundData(page)).sessions.find((s) => s.round === 'round-north');
    const toVisit = north.stops.filter((s) => s.stop === 'to-visit');
    assert.ok(toVisit.length >= 3, 'three stops or more to visit');
    const [a, b, c] = toVisit.map((s) => s.appointmentId);
    const count0 = await roundCountEqualsRecount(page, north.sessionId, `${width} px, start`);
    // 1. Done by mistake: Undo "Done" takes the stop back to Arrived, with the arrival time kept.
    await arrive(page, a);
    await finish(page, a);
    const arrivedAt = (await page.locator(`${stopSel(a)} .cm-times`).textContent()).match(/^Arrived (\d\d:\d\d)/)[1];
    assert.notEqual(await roundCountEqualsRecount(page, north.sessionId, `${width} px, after the wrong Done`), count0, 'the wrong Done is counted');
    await undo(page, a, 'Done', 'arrived');
    assert.equal(await page.locator(`${stopSel(a)} .cm-times`).textContent(), `Arrived ${arrivedAt}`, 'back to Arrived, the arrival time kept, no Done time');
    assert.equal(await page.locator(`${stopSel(a)}[data-test="current-stop"]`).count(), 1, 'the stop is the current one again');
    assert.deepEqual(await appointmentTypes(page, a), ['appointment.booked clinic-coordinator', 'appointment.arrived community-nurse', 'appointment.called community-nurse',
      'appointment.finished community-nurse', 'appointment.step-undone community-nurse', 'appointment.step-undone community-nurse'], 'the wrong Done and its undo both stay in the log');
    assert.equal(await roundCountEqualsRecount(page, north.sessionId, `${width} px, after Undo "Done"`), count0, 'the count is as before');
    // The real Done, once.
    await finish(page, a);
    // 2. Each "could not visit" pick tapped on the wrong stop goes back to visit.
    const logB = ['appointment.booked clinic-coordinator'];
    for (const pick of ['patient-cancelled', 'not-reached', 'no-answer']) {
      await page.waitForSelector(`${stopSel(b)}[data-test="current-stop"]`, { timeout: 15000 });
      await notVisited(page, b, pick, PICK_WORDS[pick]);
      await undo(page, b, 'Not visited', 'to-visit');
      logB.push(`${pick === 'no-answer' ? 'appointment.no-show' : 'appointment.cancelled'} community-nurse`, 'appointment.step-undone community-nurse');
      assert.deepEqual(await appointmentTypes(page, b), logB, `${pick}: the wrong pick and its undo both stay in the log`);
      assert.equal(await page.locator(`${stopSel(b)} [data-test="undo"]`).count(), 0, `${pick}: no second Undo`);
      await roundCountEqualsRecount(page, north.sessionId, `${width} px, after undo of ${pick}`);
    }
    await page.waitForSelector(`${stopSel(b)}[data-test="current-stop"][data-stop="to-visit"]`);
    assert.ok(await page.locator(`${stopSel(b)} [data-test="arrived"]`).evaluate((x) => x.classList.contains('cm-main')), 'Arrived is the big button again');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets and text`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The measures: only the one real Done has moved anything.
    await openSummary(page, 'community-manager');
    const online = await summaryEqualsRecount(page, `${width} px, after the undos`);
    assert.deepEqual(online, { ...before, done1: before.done1 + 1, stillOpen: before.stillOpen - 1 }, 'every count as before, but one more visit done');
    // 3. Offline reload after Undo: every undo is still there.
    await asRole(page, 'community-nurse');
    await offlineCopyInCharge(page);
    await context.setOffline(true);
    await reloadOffline(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
    await page.waitForSelector('[data-round="round-north"][aria-pressed="true"]');
    await page.waitForSelector(`${stopSel(b)}[data-test="current-stop"][data-stop="to-visit"]`);
    assert.equal(await page.locator(stopSel(a)).getAttribute('data-stop'), 'done');
    assert.deepEqual(await appointmentTypes(page, b), logB, 'the stored log is the same after the offline reload');
    // An Undo made with no network, then reloaded again with no network.
    await notVisited(page, b, 'not-reached', PICK_WORDS['not-reached']);
    await undo(page, b, 'Not visited', 'to-visit');
    await arrive(page, c);
    await finish(page, c);
    await undo(page, c, 'Done', 'arrived');
    await reloadOffline(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    await page.waitForSelector('[data-round="round-north"][aria-pressed="true"]');
    assert.equal(await page.locator(stopSel(b)).getAttribute('data-stop'), 'to-visit', 'the offline undo of a cancel is kept');
    assert.equal(await page.locator(stopSel(c)).getAttribute('data-stop'), 'arrived', 'the offline undo of Done is kept');
    assert.equal(await page.locator(`${stopSel(c)}[data-test="current-stop"]`).count(), 1, 'the arrived stop is the current one');
    await roundCountEqualsRecount(page, north.sessionId, `${width} px, offline after the second reload`);
    await openSummary(page, 'community-manager');
    assert.deepEqual(await summaryEqualsRecount(page, `${width} px, offline`), online, 'offline: the same counts as before the offline undos');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// After the nurse's few minutes: Undo goes, a line says who can still undo, and the clinic coordinator can.
for (const [width, height] of PHONES) {
  test(`${width} x ${height} touch: after five minutes the nurse's Undo "Done" goes and a line names the clinic coordinator, who can still undo it; the measures equal the recount`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/community' });
    await openSummary(page, 'community-manager');
    const before = await summaryEqualsRecount(page, `${width} px, before`);
    await asRole(page, 'community-nurse');
    await pickRound(page, 'round-north');
    const north = (await roundData(page)).sessions.find((s) => s.round === 'round-north');
    const a = north.stops.find((s) => s.stop === 'to-visit').appointmentId;
    await arrive(page, a);
    await finish(page, a);
    await page.waitForSelector(`${stopSel(a)} [data-test="undo"]`);
    await page.clock.fastForward('06:00');
    // Drawn again (as a nurse coming back to the page does).
    await asRole(page, 'community-nurse', 'round');
    await pickRound(page, 'round-north');
    // The closed stop has folded into "Earlier stops"; a person opens it.
    const earlier = page.locator(`[data-session="${north.sessionId}"] [data-test="earlier"]`);
    if (await earlier.count() && !(await earlier.evaluate((d) => d.open))) await earlier.locator('summary').tap();
    await page.waitForSelector(`${stopSel(a)} [data-test="undo-note"]`);
    assert.equal(await page.locator(`${stopSel(a)} [data-test="undo"]`).count(), 0, 'no Undo for the nurse after five minutes');
    assert.equal(await page.locator(`${stopSel(a)} [data-test="undo-note"]`).textContent(), 'Tapped by mistake? The clinic coordinator can undo "Done" today, until the round is marked held.');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets and text`);
    // The coordinator, on the round screen.
    await asRole(page, 'clinic-coordinator', 'round');
    await pickRound(page, 'round-north');
    const e2 = page.locator(`[data-session="${north.sessionId}"] [data-test="earlier"]`);
    if (await e2.count() && !(await e2.evaluate((d) => d.open))) await e2.locator('summary').tap();
    await undo(page, a, 'Done', 'arrived');
    assert.deepEqual((await eventsOf(page, a)).slice(-2), [['appointment.step-undone', 'clinic-coordinator'], ['appointment.step-undone', 'clinic-coordinator']], 'the undo is the coordinator\'s');
    await roundCountEqualsRecount(page, north.sessionId, `${width} px, after the coordinator's undo`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await openSummary(page, 'community-manager');
    const after = await summaryEqualsRecount(page, `${width} px, after`);
    assert.deepEqual(after, before, 'every count as before the wrong Done (the stop is arrived, still to visit)');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- run 4: the Journey entry, from a first open
for (const [width, height] of PHONES) {
  test(`${width} x ${height} touch, first open: a department, then Journey, then "Community care" under "Leave and move" opens the module; as community nurse the round's main button is on the first screen`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, department: null });
    await page.waitForSelector('#dept-sheet[open]');
    const drawn = await page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
    await page.locator('#dept-sheet [data-dept="wards"]').tap();
    // Wait for the shell to draw the page again for the department and its role, as chooseDepartment()
    // in helpers.mjs does, then a second (a person reads the "Role set to" message). In Chromium's touch
    // emulation a dock tap within about a second of the sheet closing sometimes gives touchstart and
    // touchend but no click; on a settled page it never did (8 of 8). Reported on #269, not confirmed on a real phone.
    await page.waitForFunction((was) => !document.querySelector('#dept-sheet[open]') && document.documentElement.dataset.role === 'ward-nurse'
      && Number(document.documentElement.dataset.drawn || 0) > was, drawn);
    await page.waitForTimeout(1000);
    await page.locator('#dock [data-dock="journey"]').tap();
    await page.waitForSelector('#main .journey');
    const stage = page.locator('#main .journey .j-leave');
    assert.equal(await stage.locator('h2').textContent(), 'Leave and move');
    const chip = stage.locator('a[data-module="community"]');
    assert.equal(await chip.count(), 1, 'one Community care chip under "Leave and move"');
    assert.equal((await chip.textContent()).trim(), 'Community care');
    assert.ok((await chip.evaluate((x) => x.getBoundingClientRect().height)) >= 44, 'the chip is 44 px or more');
    assert.equal(await page.locator('#main .journey [data-test="coming-later"] a[data-module="community"]').count(), 0, 'not under "Coming later"');
    await chip.scrollIntoViewIfNeeded();
    await chip.tap();
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/community');
    await page.waitForSelector('.cm [data-test="guide"]');
    assert.equal(await page.locator('.cm button[data-cmd^="ospeli_slots"]').count(), 0, 'a ward nurse reads the summary and has no round button');
    // The community nurse (role chosen under Me), back by Journey.
    await setRole(page, 'community-nurse');
    await page.locator('#dock [data-dock="journey"]').tap();
    await page.waitForSelector('#main .journey .j-leave a[data-module="community"]');
    await page.locator('#main .journey .j-leave a[data-module="community"]').scrollIntoViewIfNeeded();
    await page.locator('#main .journey .j-leave a[data-module="community"]').tap();
    await page.waitForSelector('.cm[data-screen="round"] [data-test="current-stop"] .cm-main');
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = await page.locator('[data-test="current-stop"] .cm-main').first().boundingBox();
    const dockTop = await page.evaluate(() => { const d = document.querySelector('#dock'); const x = d?.getBoundingClientRect(); return x && x.height && getComputedStyle(d).position === 'fixed' ? x.top : window.innerHeight; });
    assert.ok(box.y >= 0, `main button ${Math.round(box.y)} to ${Math.round(box.y + box.height)} px, dock from ${Math.round(dockTop)} px`);
    assertFitsFirstScreen(box, dockTop, `main button ${Math.round(box.y)} to ${Math.round(box.y + box.height)} px, dock from ${Math.round(dockTop)} px`, { edge: 'the dock' });
    assert.deepEqual(await phoneProblems(page), []);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
