// Public health operations (module public-health, area E3): the outreach worker's whole task on a
// phone, at 360 and 390 px, written by the test-hardening lane (swarm lane C, run 2, 4 Dec 2026).
// For each width:
//   - the outreach worker records today's session as held (vials opened and doses given per vaccine)
//     and the cold box reading at the end of the outreach day; the programme manager's measures then
//     move as the log says they should;
//   - the immunisation programme manager reads the three measures on a phone, with the guide on and off;
//   - with no network, a session report is saved, the page is reloaded with no network, the report is
//     still there with its Undo, and the worker finishes the task (a reading) and reloads again;
//   - a report and a reading made by mistake are undone: both slips and both undos stay in the log,
//     the counts and measures go back to what they were, and a reload keeps it.
// And once, at 390 px: after Save, the first "Undo this report" on the screen undoes the session just
// saved (Critic finding 1 on ospeli/ospeli#270).
// Every measure tile shown is checked against a recount made here, straight from the stored event
// log, without the module's own code (logic.js, commands.js). Synthetic data only: the example site
// and its sessions, devices and counts are fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T18:00:00Z'; // Tuesday 14:00 at the example site: a fixed session and an outreach session today
const WIDTHS = [360, 390];
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-public-health.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/public-health/${screen}` : '#/public-health';
  await page.evaluate((target) => {
    const x = document.querySelector('.ph');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/public-health/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.ph');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ph button, .ph a, .ph summary, .ph input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.ph *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.tagName === 'INPUT';
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const eventsOf = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).filter((e) => e.type.startsWith('publichealth.')).map((e) => [e.type, e.actorRole]), subject);
const dayLine = (page) => page.locator('[data-test="day-line"]').textContent();
const toRecord = (s) => Number(/(\d+) to record\./.exec(s)[1]);

// The first session of today still to record (a card with its big button).
async function firstToRecord(page) {
  const card = page.locator('[data-test="session"]:has([data-test="report-open"])').first();
  assert.ok(await card.count(), 'a session of today still to record');
  return card.getAttribute('data-session');
}
const card = (page, id) => page.locator(`[data-test="session"][data-session="${id}"]`);
// Record a session as held, by taps and typing, the way the outreach worker does.
// lines: [[itemId, vials, doses]]. Returns the doses given and the doses in the vials opened.
const DOSES_PER_VIAL = { 'vac-bcg': 20, 'vac-opv': 20, 'vac-penta': 1, 'vac-mr': 10, 'vac-td': 10 }; // as printed on the form
async function recordHeld(page, id, lines) {
  const row = card(page, id);
  await row.locator('[data-test="report-open"]').tap();
  await row.locator('[data-test="report-form"]').waitFor();
  await row.locator('[data-outcome="held"]').tap();
  for (const [item, vials, doses] of lines) {
    assert.match(await row.locator(`fieldset[data-item="${item}"] legend`).textContent(), new RegExp(` ${DOSES_PER_VIAL[item]} doses? per vial`), `${item}: doses per vial on the form`);
    await row.locator(`[data-item="${item}"][data-field="vials"]`).fill(String(vials));
    await row.locator(`[data-item="${item}"][data-field="doses"]`).fill(String(doses));
  }
  const given = lines.reduce((n, l) => n + l[2], 0);
  const save = row.locator('[data-test="report-save"]');
  assert.equal(await save.textContent(), `Save: held, ${given} doses given`);
  await save.tap();
  await page.waitForFunction(([s, g]) => document.querySelector(`[data-test="session"][data-session="${s}"] [data-test="report-status"]`)?.textContent.startsWith(`Held: ${g} doses given`), [id, given]);
  return { given, inVials: lines.reduce((n, [item, vials]) => n + vials * DOSES_PER_VIAL[item], 0) };
}
async function recordReading(page, device, celsius) {
  const box = page.locator(`[data-device="${device}"]`);
  await box.locator('[data-test="temp-input"]').fill(String(celsius));
  assert.equal(await box.locator('[data-test="temp-save"]').textContent(), `Save ${celsius} °C`);
  await box.locator('[data-test="temp-save"]').tap();
  await page.waitForFunction(([d, c]) => document.querySelector(`[data-device="${d}"] [data-test="last-reading"]`)?.textContent.startsWith(`${c} °C`), [device, String(celsius)]);
}
async function useOfflineCopy(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 20 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}
async function reloadToday(page) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForSelector('.ph [data-test="day-line"]');
}

// ---------------------------------------------------------------- the independent recount
// Read straight from the stored event log (core.events) and the site's offset from UTC. Nothing from
// the module's logic.js or commands.js is used: the rules are re-stated here from the measure
// definitions on the page ("What it counts") so a slip in the module's code shows as a difference.
const LOG_TYPES = ['session.planned', 'session.held', 'session.cancelled', 'session.reduced',
  'publichealth.session-reported', 'publichealth.report-undone', 'publichealth.temperature-recorded', 'publichealth.reading-undone'];
const DEVICES = ['fridge-1', 'fridge-2', 'coldbox-1', 'coldbox-2'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0,
    now: Date.now(),
  };
}, LOG_TYPES);

export function recount({ events, offset, now }, days = 28) {
  const sessions = new Map();
  const readings = new Map(DEVICES.map((d) => [d, []]));
  for (const e of events) {
    const d = e.data;
    const s = sessions.get(e.subject);
    switch (e.type) {
      case 'session.planned':
        if (d.sessionType === 'immunisation' && !sessions.has(e.subject)) {
          const start = Date.parse(`${d.date}T${d.start}:00.000Z`) - offset * MIN;
          sessions.set(e.subject, { id: e.subject, start, end: start + (d.minutes ?? 0) * MIN, state: 'planned', reason: null, report: null });
        }
        break;
      case 'session.held': if (s && (s.state === 'planned' || s.state === 'reduced')) s.state = 'held'; break;
      case 'session.cancelled': if (s && (s.state === 'planned' || s.state === 'reduced')) Object.assign(s, { state: 'cancelled', reason: d.reason ?? null }); break;
      case 'session.reduced': if (s && (s.state === 'planned' || s.state === 'reduced')) Object.assign(s, { state: 'reduced', reason: d.reason ?? null }); break;
      case 'publichealth.session-reported':
        // One report per session at a time; a second one before an undo does not count.
        if (s && !s.report && (d.outcome === 'held' || d.outcome === 'not-held')) {
          s.report = { outcome: d.outcome, reason: d.outcome === 'not-held' ? d.reason ?? null : null, lines: d.outcome === 'held' ? d.lines || [] : [] };
        }
        break;
      case 'publichealth.report-undone': if (s) s.report = null; break;
      case 'publichealth.temperature-recorded': if (readings.has(e.subject) && Number.isFinite(d.celsius)) readings.get(e.subject).push({ c: d.celsius, at: Date.parse(e.at) }); break;
      case 'publichealth.reading-undone': {
        // Undo takes back the device's latest reading only.
        const list = readings.get(e.subject);
        if (list?.length && list.at(-1).at === Date.parse(d.readingAt)) list.pop();
        break;
      }
      default: break;
    }
  }
  const since = now - days * DAY;
  const until = now;
  const outcome = (s) => (s.report ? s.report.outcome : s.state === 'held' ? 'held' : s.state === 'cancelled' ? 'not-held' : null);
  const inP = (t) => t >= since && t < until;
  // 1. Sessions held as planned: held / planned, sessions whose planned start is in the period.
  // A session still running at the end of the period with nothing recorded is left out and counted beside.
  let planned = 0; let held = 0; let notHeld = 0; let running = 0; const byReason = {}; const nothingIds = [];
  // 2. Open vial wastage: (doses in vials opened - doses given) / doses in vials opened, sessions held in the period with counts.
  let inVials = 0; let given = 0; let counted = 0; let noCounts = 0;
  for (const s of sessions.values()) {
    if (!inP(s.start)) continue;
    const o = outcome(s);
    if (!o && s.end > until) { running++; continue; }
    planned++;
    if (!o) nothingIds.push(s.id);
    if (o === 'held') {
      held++;
      if (!s.report) { noCounts++; continue; }
      counted++;
      for (const l of s.report.lines) { inVials += l.vialsOpened * DOSES_PER_VIAL[l.itemId]; given += l.dosesGiven; }
    } else if (o === 'not-held') {
      notHeld++;
      const r = s.report?.reason || s.reason || 'No reason recorded';
      byReason[r] = (byReason[r] || 0) + 1;
    }
  }
  // 3. Cold chain excursion time: from the first reading outside 2 to 8 °C to the next reading back inside, ended in the period.
  let hours = 0; let excursions = 0; let longest = 0; let open = 0;
  const ok = (c) => c >= 2 && c <= 8;
  for (const list of readings.values()) {
    const sorted = [...list].sort((a, b) => a.at - b.at);
    let startAt = null;
    for (const r of sorted) {
      if (!ok(r.c)) { if (startAt == null) startAt = r.at; continue; }
      if (startAt == null) continue;
      if (inP(r.at)) { const h = (r.at - startAt) / HOUR; hours += h; excursions++; longest = Math.max(longest, h); }
      startAt = null;
    }
    if (startAt != null && startAt < until) open++;
  }
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : 'None yet');
  const r1 = (x) => Math.round(x * 10) / 10;
  return {
    counts: { planned, held, notHeld, nothing: planned - held - notHeld, running, nothingIds, inVials, given, counted, excursions, open, readings: [...readings.values()].reduce((n, l) => n + l.length, 0) },
    tiles: {
      'sessions-held': { value: pct(held, planned), beside: `${held} of ${planned} sessions held; ${notHeld} not held, ${planned - held - notHeld} with nothing recorded.${running ? ` ${running} still running, left out.` : ''}`, reasons: Object.entries(byReason).map(([r, n]) => `${r} ${n}`) },
      'open-vial-wastage': { value: pct(inVials - given, inVials), beside: `${inVials - given} of ${inVials} doses in opened vials not given, over ${counted} sessions.${noCounts ? ` ${noCounts} held with no counts left out.` : ''}` },
      'excursion-time': { value: excursions ? `${r1(hours)} h` : 'None yet', beside: `${excursions} excursion${excursions === 1 ? '' : 's'} ended in the period${excursions ? `; longest ${r1(longest)} h` : ''}. ${open} still out of range.` },
    },
  };
}

const readTiles = (page) => page.locator('[data-kpi]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.kpi,
  { value: e.querySelector('.ph-kpi-value')?.textContent ?? null, beside: e.querySelector(':scope > p.meta')?.textContent ?? null }])));
function compare(tiles, want) {
  const diffs = [];
  for (const [id, w] of Object.entries(want.tiles)) {
    const got = tiles[id];
    if (!got) { diffs.push(`${id}: no tile`); continue; }
    if (got.value !== w.value) diffs.push(`${id}: tile shows ${got.value}, recount ${w.value}`);
    if (id === 'sessions-held') {
      if (!got.beside.startsWith(w.beside)) diffs.push(`${id}: tile says "${got.beside}", recount "${w.beside}"`);
      for (const r of w.reasons) if (!got.beside.includes(r)) diffs.push(`${id}: "${r}" missing from "${got.beside}"`);
    } else if (got.beside !== w.beside) diffs.push(`${id}: tile says "${got.beside}", recount "${w.beside}"`);
  }
  if (Object.keys(tiles).length !== 3) diffs.push(`${Object.keys(tiles).length} tiles shown, 3 expected`);
  return diffs;
}
// The tiles shown, against the recount. A tile drawn a moment before the last write is asked again
// for up to ten seconds before the difference is reported.
async function tilesEqualRecount(page, when) {
  await page.waitForSelector('[data-kpi="excursion-time"] .ph-kpi-value');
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
async function openReview(page) {
  await asRole(page, 'immunisation-manager', 'review');
  await page.waitForSelector('[data-kpi="excursion-time"] .ph-kpi-value');
}

// The outreach worker's lines for today's session: measles-rubella 3 vials, 24 doses; oral polio 1 vial, 17 doses.
const LINES = [['vac-mr', 3, 24], ['vac-opv', 1, 17]];

// ---------------------------------------------------------------- the outreach worker
for (const width of WIDTHS) {
  test(`the outreach worker on a ${width} px touch phone records today's session as held and the cold box reading, and the measures match a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/public-health' });
    await openReview(page);
    const before = await tilesEqualRecount(page, `${width} px, before`);
    await asRole(page, 'outreach-worker');
    assert.equal(await page.locator('.ph').getAttribute('data-screen'), 'today', 'the outreach worker opens on today');
    assert.deepEqual(await phoneProblems(page), [], `${width} px: targets at least 44 px and text at least 15 px`);
    const line0 = await dayLine(page);
    const id = await firstToRecord(page);
    const { given, inVials } = await recordHeld(page, id, LINES);
    assert.equal(given, 41);
    assert.equal(inVials, 50);
    const row = card(page, id);
    assert.match(await row.locator('[data-test="report-status"]').textContent(), /^Held: 41 doses given from 50 in the vials opened \(recorded \d\d:\d\d\)$/);
    assert.deepEqual(await row.locator('.ph-counts li').allTextContents(), ['Oral polio vaccine: 1 vial opened, 17 doses given', 'Measles-rubella vaccine: 3 vials opened, 24 doses given'], 'the counts, in the programme\'s vaccine order');
    assert.equal(await row.locator('[data-test="report-open"]').count(), 0, 'nothing more to record for this session');
    await page.waitForFunction((was) => document.querySelector('[data-test="day-line"]')?.textContent !== was, line0);
    assert.equal(toRecord(await dayLine(page)), toRecord(line0) - 1, 'one fewer session to record');
    // The cold box at the end of the outreach day, in range.
    await recordReading(page, 'coldbox-1', 5.5);
    assert.match(await page.locator('[data-device="coldbox-1"] [data-test="last-reading"]').textContent(), /^5.5 °C at \d\d:\d\d · In range$/);
    assert.deepEqual(await eventsOf(page, id), [['publichealth.session-reported', 'outreach-worker']], 'one report, by role');
    assert.deepEqual((await eventsOf(page, 'coldbox-1')).at(-1), ['publichealth.temperature-recorded', 'outreach-worker']);
    assert.deepEqual(await phoneProblems(page), [], `${width} px after the task: phone rules`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    // The manager's measures: one more session held, 9 of 50 more doses in opened vials not given.
    await openReview(page);
    const after = await tilesEqualRecount(page, `${width} px, after`);
    assert.equal(after.held, before.held + 1, 'sessions held: one more');
    assert.equal(after.nothing, before.nothing - 1, 'one fewer with nothing recorded');
    assert.equal(after.inVials, before.inVials + 50, 'wastage: 50 more doses in opened vials');
    assert.equal(after.given, before.given + 41, 'wastage: 41 more doses given');
    assert.equal(after.readings, before.readings + 1, 'one more reading');
    assert.equal(after.excursions, before.excursions, 'an in-range reading ends no excursion');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the review');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the immunisation programme manager on a phone
for (const width of WIDTHS) {
  test(`the immunisation programme manager on a ${width} px touch phone reads three measure tiles that each equal a recount of the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/public-health' });
    await openReview(page);
    assert.equal(await page.locator('.ph').getAttribute('data-screen'), 'review', 'the manager opens on the review');
    const counts = await tilesEqualRecount(page, `${width} px, guide on`);
    assert.ok(counts.planned > 0 && counts.held > 0 && counts.notHeld > 0 && counts.inVials > 0 && counts.excursions > 0, `the example month has something to count: ${JSON.stringify(counts)}`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
    assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
    assert.deepEqual(await tilesEqualRecount(page, `${width} px, guide off`), counts, 'the same figures with the guide off');
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: made with no network, kept after a reload with no network
for (const width of WIDTHS) {
  test(`at ${width} px with no network, a session report is saved, kept with its Undo after a reload with no network, and the task is finished and kept after another`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/public-health' });
    await asRole(page, 'outreach-worker');
    await useOfflineCopy(page);
    await context.setOffline(true);
    await reloadToday(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
    const id = await firstToRecord(page);
    await recordHeld(page, id, LINES);
    const status = await card(page, id).locator('[data-test="report-status"]').textContent();
    const line = await dayLine(page);
    const logBefore = await eventsOf(page, id);
    // Mid-task: reload, still with no network.
    await reloadToday(page);
    assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
    assert.equal(await card(page, id).locator('[data-test="report-status"]').textContent(), status, 'the report is still shown');
    assert.equal(await card(page, id).locator('[data-test="undo-report"]').count(), 1, 'Undo is still offered');
    assert.equal(await dayLine(page), line, 'the day line is the same');
    assert.deepEqual(await eventsOf(page, id), logBefore, 'the stored log is the same after the reload');
    // The rest of the task, still offline: the cold box reading. Then another reload.
    await recordReading(page, 'coldbox-1', 4.8);
    await reloadToday(page);
    assert.match(await page.locator('[data-device="coldbox-1"] [data-test="last-reading"]').textContent(), /^4.8 °C at \d\d:\d\d · In range$/);
    assert.equal(await card(page, id).locator('[data-test="report-status"]').textContent(), status);
    // The measures, offline, still equal a recount of the stored log.
    await openReview(page);
    await tilesEqualRecount(page, `${width} px, offline after reload`);
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- undo of the main action
for (const width of WIDTHS) {
  test(`at ${width} px a report and a reading made by mistake are undone: both stay in the log, the counts and measures go back, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/public-health' });
    await openReview(page);
    const before = await tilesEqualRecount(page, `${width} px, before the slip`);
    await asRole(page, 'outreach-worker');
    const line0 = await dayLine(page);
    const id = await firstToRecord(page);
    await recordHeld(page, id, LINES);
    // A reading slip: 9.5 °C (out of range) saved by mistake.
    const box = page.locator('[data-device="coldbox-1"]');
    const lastBefore = await box.locator('[data-test="last-reading"]').textContent();
    await recordReading(page, 'coldbox-1', 9.5);
    assert.match(await box.locator('[data-test="last-reading"]').textContent(), /Out of range \(2 to 8 °C\)/);
    // The slips are seen at once: Undo is on the session's card and on the device.
    const undoReport = card(page, id).locator('[data-test="undo-report"]');
    assert.equal(await undoReport.textContent(), 'Undo this report');
    await undoReport.tap();
    await page.waitForSelector(`[data-test="session"][data-session="${id}"] [data-test="report-open"]`);
    assert.equal(await card(page, id).locator('[data-test="report-status"]').textContent(), 'Nothing recorded yet');
    assert.equal(await card(page, id).locator('[data-test="undo-report"]').count(), 0, 'no second Undo');
    const undoReading = box.locator('[data-test="undo-reading"]');
    assert.equal(await undoReading.textContent(), 'Undo 9.5 °C');
    await undoReading.tap();
    await page.waitForFunction((was) => document.querySelector('[data-device="coldbox-1"] [data-test="last-reading"]')?.textContent === was, lastBefore);
    assert.equal(await dayLine(page), line0, 'the day line is back as it was');
    assert.deepEqual(await eventsOf(page, id), [['publichealth.session-reported', 'outreach-worker'], ['publichealth.report-undone', 'outreach-worker']], 'the report and its undo both stay in the log');
    assert.deepEqual((await eventsOf(page, 'coldbox-1')).slice(-2), [['publichealth.temperature-recorded', 'outreach-worker'], ['publichealth.reading-undone', 'outreach-worker']], 'the reading and its undo both stay in the log');
    // A reload keeps the undo.
    await reloadToday(page);
    assert.equal(await card(page, id).locator('[data-test="report-status"]').textContent(), 'Nothing recorded yet');
    assert.equal(await card(page, id).locator('[data-test="report-open"]').count(), 1, 'the session can be recorded again');
    assert.equal(await box.locator('[data-test="last-reading"]').textContent(), lastBefore);
    // The measures are as before the slips.
    await openReview(page);
    const after = await tilesEqualRecount(page, `${width} px, after Undo`);
    assert.deepEqual(after, before, 'every count is as before the slips');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- the first Undo on the screen (Critic finding 1, ospeli/ospeli#270)
test('at 390 px, right after Save, the first "Undo this report" on the screen undoes the session just saved, not another one', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  const id = await firstToRecord(page);
  await recordHeld(page, id, LINES);
  // A worker who just saved and sees a slip taps the first Undo on the screen.
  const first = page.locator('[data-test="undo-report"]').first();
  const owner = await first.evaluate((b) => b.closest('[data-session]')?.dataset.session);
  await first.tap();
  // waitUntil, not waitForFunction: an async check makes waitForFunction go on at once (#133).
  await waitUntil(page, async () => (await window.ospeli.core.events({ type: ['publichealth.report-undone'] })).length > 0);
  const undone = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['publichealth.report-undone'] })).map((e) => e.subject));
  assert.deepEqual(undone, [id], `only the session just saved is undone (undone: ${undone.join(', ')})`);
  assert.equal(owner, id, `the first Undo on the screen belongs to the session just saved (${id}), not to ${owner}`);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- run 4 retest (swarm lane C, 4 Dec 2026)
// Each claim in the module's fix commit (13ec01a, ospeli/ospeli#270) that the tests above and
// app-public-health.test.mjs do not already play, on the two phones the Critic uses.
const PHONES = [[390, 844], [360, 640]];
// Where a control sits on the screen, and whether a finger on its middle lands on it (not on the dock).
const onScreen = (loc) => loc.evaluate((b) => {
  const r = b.getBoundingClientRect();
  const dock = document.querySelector('.dock')?.getBoundingClientRect().top ?? innerHeight;
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { inView: r.top >= 0 && r.bottom <= dock, reachable: Boolean(hit && (hit === b || b.contains(hit))) };
});
// The "Undo this report" buttons a person can see right now, top first, with the session each belongs to.
const undosInView = (page) => page.locator('[data-test="undo-report"]').evaluateAll((els) => {
  const dock = document.querySelector('.dock')?.getBoundingClientRect().top ?? innerHeight;
  return els.map((b) => [b.closest('[data-session]').dataset.session, b.getBoundingClientRect()])
    .filter(([, r]) => r.bottom > 0 && r.top < dock).sort((a, b) => a[1].top - b[1].top).map(([s]) => s);
});

// Critic finding 1, as the worker sees it: after Save, the Undo they can see is for the session just saved.
// (Test 9 checks the order of the cards; this checks the screen the worker is looking at after the tap.)
for (const [width, height] of PHONES) {
  test(`at ${width} by ${height}, right after Save, the first "Undo this report" in view is the one for the session just saved`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/public-health' });
    await asRole(page, 'outreach-worker');
    const id = await firstToRecord(page);
    await recordHeld(page, id, LINES);
    await page.waitForTimeout(300); // let the page settle after the redraw
    const seen = await undosInView(page);
    assert.ok(seen.length > 0, 'an Undo is in view right after Save');
    assert.equal(seen[0], id, `the first Undo in view belongs to the session just saved (${id}), not to ${seen[0]} (in view: ${seen.join(', ')})`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Critic finding 1, the safety net: right after a Save, the other session's Undo (an older report in its
// 30-minute window) asks first and names its place; "Keep it" writes nothing and the saved report stays.
test('at 360 by 640, right after Save, tapping the other session\'s Undo asks first and names it; "Keep it" leaves both reports', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  const id = await firstToRecord(page);
  await recordHeld(page, id, LINES);
  const other = page.locator(`[data-test="session"]:not([data-session="${id}"]) [data-test="undo-report"]`).first();
  assert.equal(await other.count(), 1, 'another session\'s report is still in its undo window');
  const otherId = await other.evaluate((b) => b.closest('[data-session]').dataset.session);
  const place = await page.locator(`[data-session="${otherId}"] h2`).evaluate((h) => h.firstChild.textContent);
  const before = await page.evaluate(() => window.ospeli.core.eventCount());
  await other.scrollIntoViewIfNeeded();
  await other.tap();
  const ask = page.locator(`[data-session="${otherId}"] [data-test="undo-confirm"]`);
  await ask.waitFor();
  assert.match(await ask.textContent(), new RegExp(`This report for ${place} was recorded at \\d\\d:\\d\\d, not just now on this phone\\. Undo it\\?`));
  const keep = ask.locator('[data-test="undo-report-keep"]');
  assert.deepEqual(await onScreen(keep), { inView: true, reachable: true }, '"Keep it" can be tapped where it is');
  await keep.tap();
  await page.waitForSelector(`[data-session="${otherId}"] [data-test="undo-report"]`);
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), before, '"Keep it" writes nothing');
  const undone = await page.evaluate(async () => (await window.ospeli.core.events({ type: ['publichealth.report-undone'] })).length);
  assert.equal(undone, 0, 'neither report was undone');
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic finding 2 on the small phone: a freezing cold box reading by taps only (the "Below zero" switch,
// then the digits of a keypad with no minus key), with every control reachable above the dock.
test('at 360 by 640 a below-zero cold box reading is entered by taps only, is stored below zero and opens an excursion', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/public-health' });
  await asRole(page, 'outreach-worker');
  const box = page.locator('[data-device="coldbox-1"]');
  const below = box.locator('[data-test="temp-below"]');
  await below.scrollIntoViewIfNeeded();
  assert.deepEqual(await onScreen(below), { inView: true, reachable: true }, 'the "Below zero" switch can be tapped where it is');
  await below.tap();
  await page.waitForFunction(() => document.querySelector('[data-device="coldbox-1"] [data-test="temp-below"]')?.getAttribute('aria-pressed') === 'true');
  await box.locator('[data-test="temp-input"]').tap();
  await page.keyboard.type('1.5');
  const save = box.locator('[data-test="temp-save"]');
  assert.equal(await save.textContent(), 'Save -1.5 °C');
  await save.scrollIntoViewIfNeeded();
  assert.deepEqual(await onScreen(save), { inView: true, reachable: true }, 'Save can be tapped where it is');
  assert.deepEqual(await phoneProblems(page), []);
  await save.tap();
  await page.waitForFunction(() => document.querySelector('[data-device="coldbox-1"] [data-test="last-reading"]')?.textContent.startsWith('-1.5 °C'));
  assert.match(await box.locator('[data-test="last-reading"]').textContent(), /Out of range \(2 to 8 °C\)/);
  const saved = await page.evaluate(async () => (await window.ospeli.core.events({ subject: 'coldbox-1' })).filter((e) => e.type === 'publichealth.temperature-recorded').at(-1).data.celsius);
  assert.equal(saved, -1.5);
  assert.equal(await noSideways(page), 0);
  // The manager's excursion tile still equals the recount, with the reading below zero in the log.
  await openReview(page);
  const counts = await tilesEqualRecount(page, '360 by 640, after a reading below zero');
  assert.ok(counts.open >= 1, 'the excursion is still open');
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic finding 3: with a session still running, "Sessions held as planned" leaves it out and says so
// beside the figure; every session the figure counts as "nothing recorded" is on Today for the worker to
// record (one look-back for the list, the guide and the measure); once the running session is recorded
// as held, it counts.
const RUNNING_CLOCK = '2026-11-10T17:20:00Z'; // the outreach session today runs until 18:00 UTC
for (const [width, height] of PHONES) {
  test(`at ${width} by ${height} a session still running is left out of "Sessions held as planned" and said beside it; every "nothing recorded" session is on Today`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: RUNNING_CLOCK, path: '#/public-health' });
    await openReview(page);
    const before = await tilesEqualRecount(page, `${width} px, a session running`);
    assert.equal(before.running, 1, 'the recount finds one session still running');
    assert.match((await readTiles(page))['sessions-held'].beside, / 1 still running, left out\./);
    assert.ok(before.nothing > 0, 'the example history has sessions with nothing recorded');
    // The worker is asked about every one of them on Today.
    await asRole(page, 'outreach-worker');
    for (const id of before.nothingIds) {
      assert.equal(await page.locator(`:is([data-test="session"], [data-test="waiting"])[data-session="${id}"] [data-test="report-open"]`).count(), 1, `${id} (counted as nothing recorded) can be recorded from Today (today's cards or "Earlier sessions with nothing recorded")`);
    }
    // The running session, recorded as held, now counts and is no longer "running".
    const running = page.locator('[data-test="session"]:has([data-test="report-open"])');
    const ids = await running.evaluateAll((els) => els.map((e) => e.dataset.session));
    const today = ids.find((x) => !before.nothingIds.includes(x));
    assert.ok(today, 'the running session is on Today');
    await recordHeld(page, today, LINES);
    await openReview(page);
    const after = await tilesEqualRecount(page, `${width} px, the running session recorded`);
    assert.deepEqual([after.running, after.planned - before.planned, after.held - before.held], [0, 1, 1]);
    assert.doesNotMatch((await readTiles(page))['sessions-held'].beside, /still running/);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
