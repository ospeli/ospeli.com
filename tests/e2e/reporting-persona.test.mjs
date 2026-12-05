// Performance reporting (module reporting, area D4): the personas' whole task in a browser, end to end.
// The operations manager prepares last week's flow report and marks it as a draft; the COO adds a
// note and marks it checked. Covered here, beside app-reporting.test.mjs:
//   - the whole task at 360 and 390 px on a touch screen (no sideways scroll, 44 px targets, 15 px text)
//   - offline: a draft and a check made with no network are still there after a reload with no network
//   - undo: a report marked checked by mistake can be taken back by a person, by touch at 360 and 390 px,
//     offline across reloads, with the history in site time (and the guide switch,
//     turned off and on, puts back the same flags and values)
//   - recount: every figure on the checked report (this period and the period before, on the page,
//     in the read, in the CSV and frozen in the check) equals a recount from the stored event log,
//     written here from each measure's definition, not with the app's own calculation.
// Synthetic data only: Example General Hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-26T18:00:00Z'; // Thursday 26 Nov 2026, 14:00 at the example site (UTC-4)
const NOTE = 'Read against the bed board and the work order list';
const OK_ERRORS = /net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/;

async function open(page, role) {
  await setRole(page, role);
  await page.evaluate(() => {
    const x = document.querySelector('.rp');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/reporting') location.hash = '#/reporting/_';
    location.hash = '#/reporting';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.rp'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="flow-report"]'); }, role);
}
async function pick(page, period) {
  await page.locator(`[data-period="${period}"]`).tap();
  await page.waitForFunction((p) => document.querySelector(`[data-period="${p}"]`)?.getAttribute('aria-pressed') === 'true', period);
}
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const statusText = (page) => page.locator('[data-test="report-status"]').textContent();
const waitStatus = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="report-status"]')?.textContent || ''), re.source);
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.rp button, .rp a, .rp summary, .rp input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.rp *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const reportEvents = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('reporting.report-')).map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, data: e.data })));

// The operations manager's part, then the COO's, the way each does it on the page.
async function draftAndCheck(page) {
  await open(page, 'ops-manager');
  await pick(page, 'last-week');
  assert.match(await page.locator('.rp-period-line').textContent(), /Week from Monday 16 Nov 2026/);
  await page.locator('[data-cmd="ospeli_reporting_report_draft"]').tap();
  await waitStatus(page, /Draft, waiting to be checked/);
  assert.match(await statusText(page), /drafted by Operations manager/);
  await open(page, 'coo');
  await pick(page, 'last-week');
  await page.locator('#rp-note').fill(NOTE);
  await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
  await waitStatus(page, /^Checked by COO, /);
}

for (const width of [360, 390]) {
  test(`the operations manager prepares last week's flow report and the COO signs it off on a ${width} px phone`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '' });
    await open(page, 'ops-manager');
    await pick(page, 'last-week');
    assert.ok((await page.locator('[data-test="flow-report"]').boundingBox()).y < 780, 'the flow report starts on the first screen');
    assert.match(await statusText(page), /Not started/);
    assert.ok(await sideways(page) <= 0, 'no sideways scroll before the draft');
    assert.deepEqual(await phoneProblems(page), [], 'phone rules for the operations manager');
    await page.locator('[data-cmd="ospeli_reporting_report_draft"]').tap();
    await waitStatus(page, /Draft, waiting to be checked/);
    assert.equal(await page.locator('[data-cmd="ospeli_reporting_report_draft"]').count(), 0, 'Mark as draft is gone once drafted');
    await open(page, 'coo');
    await pick(page, 'last-week');
    assert.match(await statusText(page), /Draft, waiting to be checked \(drafted by Operations manager, /);
    assert.deepEqual(await phoneProblems(page), [], 'phone rules for the COO');
    await page.locator('#rp-note').fill(NOTE);
    await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
    await waitStatus(page, /^Checked by COO, /);
    assert.match(await page.locator('[data-test="flow-report"]').textContent(), new RegExp(`Note: ${NOTE}`));
    assert.equal(await page.locator('[data-cmd="ospeli_reporting_report_check"]').count(), 0, 'nothing left to check');
    assert.ok(await sideways(page) <= 0, 'no sideways scroll once checked');
    // The log holds one draft by the operations manager and one check by the COO, with the note.
    const evs = await reportEvents(page);
    assert.deepEqual(evs.map((e) => [e.type, e.actorRole]), [['reporting.report-drafted', 'ops-manager'], ['reporting.report-checked', 'coo']]);
    assert.equal(evs[1].data.note, NOTE);
    assert.equal(evs[1].subject, 'report-site-main-w-2026-11-16');
    // The operations manager sees the same checked report on the same device.
    await open(page, 'ops-manager');
    await pick(page, 'last-week');
    assert.match(await statusText(page), /^Checked by COO, /);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('offline: a report drafted and checked with no network is still drafted and checked after a reload with no network', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/reporting' });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller)).catch(async () => {
    await page.reload(); await page.waitForSelector('html[data-ready="true"]');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  });
  await context.setOffline(true);
  await draftAndCheck(page);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await open(page, 'coo');
  await pick(page, 'last-week');
  assert.match(await statusText(page), /^Checked by COO, /, 'the check made offline survives a reload offline');
  assert.match(await page.locator('[data-test="flow-report"]').textContent(), new RegExp(`Note: ${NOTE}`), 'and so does its note');
  const evs = await reportEvents(page);
  assert.deepEqual(evs.map((e) => e.type), ['reporting.report-drafted', 'reporting.report-checked'], 'the draft and the check are each in the log once');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !OK_ERRORS.test(e)), []);
  await context.close();
});

test('undo: a report marked checked by mistake can be taken back by a person, and the log keeps both steps', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await draftAndCheck(page);
  // A way back must exist: a button on the page that takes the check back, and the command behind it.
  const known = new Set(['ospeli_reporting_report_draft', 'ospeli_reporting_report_check', 'ospeli_reporting_guide_set']);
  const cmds = await page.locator('.rp [data-cmd^="ospeli_reporting_"]').evaluateAll((els) => els.map((e) => e.dataset.cmd));
  const back = cmds.filter((c) => !known.has(c));
  const listed = await page.evaluate(async () => (await import('/app/core/commands.js')).listCommands().map((c) => c.name).filter((n) => n.startsWith('ospeli_reporting_')));
  assert.ok(back.length > 0,
    `EXPECTED a person can take back a check made by mistake (a button on the page next to the checked status). SAW no such button: buttons ${JSON.stringify(cmds)}; reporting commands ${JSON.stringify(listed)}`);
  await page.locator(`.rp [data-cmd="${back[0]}"]`).tap();
  await waitStatus(page, /Draft, waiting to be checked/);
  const evs = await reportEvents(page);
  assert.equal(evs.filter((e) => e.type === 'reporting.report-checked').length, 1, 'the check stays in the log; the undo is a step of its own');
  assert.ok(evs.length >= 3, 'the undo is recorded as its own event');
  assert.deepEqual(errors, []);
  await context.close();
});

test('undo of the guide switch: turned off and on again at 360 px, the same flags and the same values come back', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, touch: true, clock: CLOCK, path: '' });
  await open(page, 'ops-manager');
  await pick(page, 'this-week');
  const flags = () => page.locator('[data-test="too-few"]').evaluateAll((els) => els.map((e) => e.dataset.kpi));
  const values = () => page.locator('[data-test="value"]').allTextContents();
  const [f0, v0] = [await flags(), await values()];
  await page.locator('[data-cmd="ospeli_reporting_guide_set"]').tap();
  await page.waitForFunction(() => /Guide: off/.test(document.querySelector('[data-test="guide"] h2')?.textContent || ''));
  assert.deepEqual(await flags(), []);
  await page.locator('[data-cmd="ospeli_reporting_guide_set"]').tap();
  await page.waitForFunction(() => /Guide: on/.test(document.querySelector('[data-test="guide"] h2')?.textContent || ''));
  assert.deepEqual(await flags(), f0, 'the same flags');
  assert.deepEqual(await values(), v0, 'the same values');
  assert.ok(await sideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---- an independent recount, written from each measure's definition ----
const HOUR = 3600e3;
const MINUTE = 60e3;
const t = (iso) => Date.parse(iso);
function medianOf(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
// events: every event, any order. beds: inpatient bed count. { since, until }: ISO bounds.
function recount(events, beds, { since, until }, offsetMinutes) {
  const S = t(since); const U = t(until);
  const log = [...events].sort((a, b) => t(a.at) - t(b.at) || (a.seq ?? 0) - (b.seq ?? 0)).filter((e) => t(e.at) < U);
  const inside = (e) => t(e.at) >= S && t(e.at) < U;
  const out = {};
  // Bed occupancy: patients admitted and not discharged by the end, out of every inpatient bed.
  const inHospital = new Set();
  for (const e of log) { if (e.type === 'patient.admitted') inHospital.add(e.subject); if (e.type === 'patient.discharged') inHospital.delete(e.subject); }
  out.occupancy = { value: beds ? (inHospital.size / beds) * 100 : null, numerator: inHospital.size, denominator: beds };
  // Average length of stay: mean of admission to discharge, in days, for discharges in the period.
  const admittedAt = new Map(); const stays = [];
  for (const e of log) {
    if (e.type === 'patient.admitted') admittedAt.set(e.subject, t(e.at));
    if (e.type === 'patient.discharged' && inside(e) && admittedAt.has(e.subject)) stays.push((t(e.at) - admittedAt.get(e.subject)) / (24 * HOUR));
  }
  const staySum = stays.reduce((a, b) => a + b, 0);
  out.alos = { value: stays.length ? staySum / stays.length : null, numerator: staySum, denominator: stays.length };
  // Waiting for a bed: from the first decision to admit to a ward bed or leaving the ED, hours inside the period.
  const waits = new Map();
  for (const e of log) {
    if (e.type === 'ae.decision-to-admit' && !waits.has(e.subject)) waits.set(e.subject, { from: t(e.at), to: null });
    const w = waits.get(e.subject);
    if (w && w.to == null && t(e.at) >= w.from && (e.type === 'patient.admitted' || e.type === 'ae.departed')) w.to = t(e.at);
  }
  let hours = 0; let counted = 0;
  for (const w of waits.values()) {
    const part = Math.max(0, Math.min(w.to ?? U, U) - Math.max(w.from, S)) / HOUR;
    if (part > 0 || w.to == null) { hours += part; counted += 1; }
  }
  out['patient-hours-waiting-bed'] = { value: waits.size ? hours : null, numerator: null, denominator: counted };
  // Decision to admit to ward bed: median hours for patients admitted in the period after a decision to admit.
  const decided = new Map(); const toBed = [];
  for (const e of log) {
    if (e.type === 'ae.decision-to-admit') decided.set(e.subject, t(e.at));
    if (e.type === 'patient.admitted' && inside(e) && decided.has(e.subject)) toBed.push((t(e.at) - decided.get(e.subject)) / HOUR);
  }
  out['decision-to-bed'] = { value: medianOf(toBed), numerator: null, denominator: toBed.length };
  // Bed turnaround: median minutes from a bed vacated to that bed cleaned, cleanings in the period.
  const vacatedAt = new Map(); const turns = [];
  for (const e of log) {
    if (e.type === 'bed.vacated') vacatedAt.set(e.subject, t(e.at));
    if (e.type === 'bed.cleaned' && vacatedAt.has(e.subject)) { if (inside(e)) turns.push((t(e.at) - vacatedAt.get(e.subject)) / MINUTE); vacatedAt.delete(e.subject); }
  }
  out['bed-turnaround'] = { value: medianOf(turns), numerator: null, denominator: turns.length };
  // Discharge timing: share of the period's discharges before 12:00 site time.
  const discharges = log.filter((e) => e.type === 'patient.discharged' && inside(e));
  const morning = discharges.filter((e) => new Date(t(e.at) + offsetMinutes * MINUTE).getUTCHours() < 12).length;
  out['discharge-timing'] = { value: discharges.length ? (morning / discharges.length) * 100 : null, numerator: morning, denominator: discharges.length };
  // Open and late work orders at the end: reported, not completed; late past 4 h urgent, 24 h high, 72 h routine.
  const open = new Map();
  for (const e of log) {
    if (e.type === 'asset.fault-reported' && e.data?.workOrder) open.set(e.data.workOrder, { at: t(e.at), priority: e.data.priority });
    if (e.type === 'workorder.completed') open.delete(e.subject);
  }
  const limit = { urgent: 4, high: 24, routine: 72 };
  const late = [...open.values()].filter((w) => U - w.at > (limit[w.priority] ?? 72) * HOUR).length;
  out['open-work-orders'] = { value: open.size, numerator: open.size, denominator: null };
  out['overdue-work-orders'] = { value: late, numerator: late, denominator: null };
  return out;
}
const DECIMALS = { occupancy: 0, alos: 1, 'patient-hours-waiting-bed': 0, 'decision-to-bed': 1, 'bed-turnaround': 0, 'discharge-timing': 0, 'open-work-orders': 0, 'overdue-work-orders': 0 };
const UNIT_WORD = { '%': '%', days: ' days', hours: ' h', minutes: ' min', count: '' };
const shown = (id, unit, v) => (v == null ? 'No data' : `${v.toFixed(DECIMALS[id])}${UNIT_WORD[unit]}`);
const near = (a, b) => (a == null || b == null ? a === b : Math.abs(a - b) < 1e-9);
function csvRows(csv) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (q) { if (c === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\r') { /* skip */ } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  return rows;
}

test('every figure on the checked report, and the period before, equals a recount from the stored event log (page, read, CSV and the frozen check)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await draftAndCheck(page);
  const stored = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const wards = new Set((await core.listEntities('ward')).map((w) => w.id));
    const beds = (await core.listEntities('bed')).filter((b) => wards.has(b.parentId)).length;
    const offset = (await core.listEntities('site')).find((s) => s.id === 'site-main').utcOffsetMinutes;
    const keep = /^(patient\.(admitted|discharged)|ae\.(decision-to-admit|departed)|bed\.(vacated|cleaned)|asset\.fault-reported|workorder\.completed|reporting\.report-checked)$/;
    const events = (await core.events()).filter((e) => keep.test(e.type)).map((e) => ({ type: e.type, subject: e.subject, at: e.at, seq: e.seq, data: e.data }));
    return { beds, offset, events };
  });
  assert.equal(stored.offset, -240);
  assert.equal(stored.beds, 120, 'six wards of twenty beds');
  // Period bounds worked out by hand: Monday midnight at UTC-4 is 04:00 UTC.
  const BOUNDS = {
    'last-week': { since: '2026-11-16T04:00:00.000Z', until: '2026-11-23T04:00:00.000Z', before: { since: '2026-11-09T04:00:00.000Z', until: '2026-11-16T04:00:00.000Z' } },
    'this-week': { since: '2026-11-23T04:00:00.000Z', before: { since: '2026-11-16T04:00:00.000Z', until: '2026-11-23T04:00:00.000Z' } },
    'this-month': { since: '2026-11-01T04:00:00.000Z', before: { since: '2026-10-01T04:00:00.000Z', until: '2026-11-01T04:00:00.000Z' } },
  };
  const misses = [];
  for (const period of ['last-week', 'this-week', 'this-month']) {
    await pick(page, period);
    const rep = await run(page, 'ospeli_reporting_report_get', { siteId: 'site-main', period }, 'coo');
    const b = BOUNDS[period];
    assert.equal(rep.period.since, b.since, `${period} starts where worked out by hand`);
    if (b.until) assert.equal(rep.period.until, b.until);
    assert.deepEqual([rep.period.before.since, rep.period.before.until], [b.before.since, b.before.until]);
    const now = recount(stored.events.filter((e) => !e.type.startsWith('reporting.')), stored.beds, rep.period, stored.offset);
    const was = recount(stored.events.filter((e) => !e.type.startsWith('reporting.')), stored.beds, rep.period.before, stored.offset);
    const csv = csvRows(rep.csv);
    const col = (name) => csv[0].indexOf(name);
    assert.equal(rep.measures.length, 8, 'eight measures on the report');
    for (const m of rep.measures) {
      const mine = now[m.id]; const mineBefore = was[m.id];
      assert.ok(mine, `a recount for ${m.id}`);
      if (!near(m.value, mine.value)) misses.push(`${period} ${m.id} value: read ${m.value}, recount ${mine.value}`);
      if (!near(m.denominator, mine.denominator)) misses.push(`${period} ${m.id} out of: read ${m.denominator}, recount ${mine.denominator}`);
      if (mine.numerator != null && !near(m.numerator, mine.numerator)) misses.push(`${period} ${m.id} counted: read ${m.numerator}, recount ${mine.numerator}`);
      if (!near(m.before.value, mineBefore.value)) misses.push(`${period} ${m.id} period before: read ${m.before.value}, recount ${mineBefore.value}`);
      // On the page, as a person reads it.
      const card = page.locator(`[data-test="measure"][data-kpi="${m.id}"]`);
      const onPage = await card.locator('[data-test="value"]').textContent();
      if (onPage !== shown(m.id, m.unit, mine.value)) misses.push(`${period} ${m.id} on the page: "${onPage}", recount "${shown(m.id, m.unit, mine.value)}"`);
      const beforeLine = await card.locator('[data-test="before"]').textContent();
      if (!beforeLine.startsWith(`Period before: ${shown(m.id, m.unit, mineBefore.value)}`)) misses.push(`${period} ${m.id} period before on the page: "${beforeLine}", recount "${shown(m.id, m.unit, mineBefore.value)}"`);
      // In the CSV a person saves.
      const line = csv.find((r) => r[col('Measure')] === m.name);
      const r2 = (v) => (v == null ? '' : String(Math.round(v * 100) / 100));
      if (line[col('Value')] !== r2(mine.value)) misses.push(`${period} ${m.id} CSV value: "${line[col('Value')]}", recount "${r2(mine.value)}"`);
      if (line[col('Period before: value')] !== r2(mineBefore.value)) misses.push(`${period} ${m.id} CSV period before: "${line[col('Period before: value')]}", recount "${r2(mineBefore.value)}"`);
    }
    if (period === 'last-week') {
      // The figures frozen when the COO checked the report are the recount, to three places.
      const frozen = stored.events.find((e) => e.type === 'reporting.report-checked').data.values;
      for (const [id, v] of Object.entries(frozen)) {
        const want = now[id].value == null ? null : Math.round(now[id].value * 1000) / 1000;
        if (v !== want) misses.push(`frozen ${id}: ${v}, recount ${want}`);
      }
      assert.equal(Object.keys(frozen).length, 8, 'all eight figures frozen with the check');
      assert.deepEqual(rep.changedSinceCheck, [], 'nothing changed since the check');
    }
  }
  assert.deepEqual(misses, [], 'every figure equals the recount');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---- added after the Critic fixes on #262 (cache v254): undo on the page, figures first, site time ----
const HOSPITAL = 'Example General Hospital, whole hospital (all sites)';
const tapTarget = async (loc) => { const b = await loc.boundingBox(); return b && b.height >= 44; };

for (const width of [360, 390]) {
  test(`undo by touch at ${width} px: the COO takes back a check made by mistake, checks again, and the history keeps every step in site time`, async () => {
    // The device clock is in another zone on purpose: every time on the card must read in site time.
    const { context, page, errors } = await openPage(env, { width, height: width === 360 ? 640 : 844, touch: true, clock: CLOCK, path: '', timezoneId: 'Asia/Tokyo' });
    await draftAndCheck(page);
    assert.match(await page.locator('#rp-report-h').textContent(), new RegExp(`Flow report: ${HOSPITAL.replace(/[()]/g, '\\$&')}`), 'the card says whole hospital');
    assert.match(await statusText(page), /^Checked by COO, Thu 26 Nov 2026, 14:00 site time\.$/, 'the check time is site time, not the device clock');
    const undo = page.locator('[data-test="undo"]');
    assert.equal(await undo.textContent(), 'Take back the check');
    assert.ok(await tapTarget(undo), 'Take back the check is at least 44 px tall');
    await undo.tap();
    await waitStatus(page, /^Draft, waiting to be checked \(drafted by Operations manager, Thu 26 Nov 2026, 14:00 site time\)\.$/);
    assert.equal(await page.locator('[data-test="undo"]').textContent(), 'Take back the draft', 'the next step back is the draft');
    assert.equal(await page.locator('.rp-report').getByText(`Note: ${NOTE}`).count(), 0, 'the taken-back check\'s note no longer shows as standing');
    // The history opens on a tap and keeps the taken-back check.
    const summary = page.locator('[data-test="history"] summary');
    assert.equal(await summary.textContent(), 'History: 3 steps');
    assert.ok(await tapTarget(summary), 'the history summary is at least 44 px tall');
    await summary.tap();
    const steps = await page.locator('[data-test="history"] li').allTextContents();
    assert.deepEqual(steps, [
      'Marked as draft by Operations manager, Thu 26 Nov 2026, 14:00 site time.',
      'Marked checked by COO, Thu 26 Nov 2026, 14:00 site time (taken back).',
      'Took back the check by COO, Thu 26 Nov 2026, 14:00 site time.',
    ]);
    assert.ok(await sideways(page) <= 0, 'no sideways scroll with the history open');
    assert.deepEqual(await phoneProblems(page), [], 'phone rules after the undo');
    // The COO checks again, with a different note.
    await page.locator('#rp-note').fill('Second read, after the correction');
    await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
    await waitStatus(page, /^Checked by COO, /);
    assert.match(await page.locator('[data-test="flow-report"]').textContent(), /Note: Second read, after the correction/);
    const evs = await reportEvents(page);
    assert.deepEqual(evs.map((e) => [e.type, e.actorRole]), [
      ['reporting.report-drafted', 'ops-manager'], ['reporting.report-checked', 'coo'], ['reporting.report-undone', 'coo'], ['reporting.report-checked', 'coo']], 'nothing deleted; the undo is a step of its own');
    assert.equal(evs[2].data.step, 'checked');
    assert.equal(evs[1].data.note, NOTE, 'the first check and its note stay in the log');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('offline undo: a check and then a draft taken back with no network stay taken back after each reload with no network', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/reporting' });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller)).catch(async () => {
    await page.reload(); await page.waitForSelector('html[data-ready="true"]');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  });
  await context.setOffline(true);
  await draftAndCheck(page);
  await page.locator('[data-test="undo"]').tap();
  await waitStatus(page, /^Draft, waiting to be checked/);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await open(page, 'coo');
  await pick(page, 'last-week');
  assert.match(await statusText(page), /^Draft, waiting to be checked/, 'the check taken back offline stays taken back after a reload offline');
  assert.equal(await page.locator('[data-test="history"] summary').textContent(), 'History: 3 steps');
  await page.locator('[data-test="undo"]').tap();
  await waitStatus(page, /^Not started/);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await open(page, 'ops-manager');
  await pick(page, 'last-week');
  assert.match(await statusText(page), /^Not started/, 'the draft taken back offline stays taken back too');
  assert.equal(await page.locator('[data-test="undo"]').count(), 0, 'nothing left to take back');
  assert.equal(await page.locator('[data-cmd="ospeli_reporting_report_draft"]').count(), 1, 'the operations manager can draft it again');
  const evs = await reportEvents(page);
  assert.deepEqual(evs.map((e) => [e.type, e.data.step ?? null]), [
    ['reporting.report-drafted', null], ['reporting.report-checked', null], ['reporting.report-undone', 'checked'], ['reporting.report-undone', 'drafted']]);
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !OK_ERRORS.test(e)), []);
  await context.close();
});

test('after an undo and a second check at 360 px: the figures at a glance, the second frozen check and the CSV all equal a recount from the stored event log', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '' });
  await draftAndCheck(page);
  await page.locator('[data-test="undo"]').tap();
  await waitStatus(page, /^Draft, waiting to be checked/);
  await page.locator('[data-cmd="ospeli_reporting_report_check"]').tap();
  await waitStatus(page, /^Checked by COO, /);
  const stored = await page.evaluate(async () => {
    const core = window.ospeli.core;
    const wards = new Set((await core.listEntities('ward')).map((w) => w.id));
    const beds = (await core.listEntities('bed')).filter((b) => wards.has(b.parentId)).length;
    const offset = (await core.listEntities('site')).find((s) => s.id === 'site-main').utcOffsetMinutes;
    const keep = /^(patient\.(admitted|discharged)|ae\.(decision-to-admit|departed)|bed\.(vacated|cleaned)|asset\.fault-reported|workorder\.completed|reporting\.report-checked)$/;
    const events = (await core.events()).filter((e) => keep.test(e.type)).map((e) => ({ type: e.type, subject: e.subject, at: e.at, seq: e.seq, data: e.data }));
    return { beds, offset, events };
  });
  const flow = stored.events.filter((e) => !e.type.startsWith('reporting.'));
  const checks = stored.events.filter((e) => e.type === 'reporting.report-checked');
  assert.equal(checks.length, 2, 'both checks are in the log');
  const misses = [];
  for (const period of ['last-week', 'this-week', 'this-month']) {
    await pick(page, period);
    const rep = await run(page, 'ospeli_reporting_report_get', { siteId: 'site-main', period }, 'coo');
    const now = recount(flow, stored.beds, rep.period, stored.offset);
    const was = recount(flow, stored.beds, rep.period.before, stored.offset);
    // The figures at a glance, first on the card, as a person reads them on a small phone.
    const glance = page.locator('[data-test="glance"]');
    assert.ok((await glance.locator('li').first().boundingBox()).y < 640, `${period}: a figure on the first 360x640 screen`);
    for (const m of rep.measures) {
      const li = glance.locator(`li[data-kpi="${m.id}"]`);
      const v = await li.locator('[data-test="glance-value"]').textContent();
      if (v !== shown(m.id, m.unit, now[m.id].value)) misses.push(`${period} ${m.id} at a glance: "${v}", recount "${shown(m.id, m.unit, now[m.id].value)}"`);
      const line = await li.textContent();
      if (!line.includes(` was ${shown(m.id, m.unit, was[m.id].value)}`)) misses.push(`${period} ${m.id} at a glance, period before: "${line}", recount "${shown(m.id, m.unit, was[m.id].value)}"`);
    }
    const csv = csvRows(rep.csv);
    const col = (name) => csv[0].indexOf(name);
    for (const row of csv.slice(1)) {
      if (row[col('Site')] !== HOSPITAL) misses.push(`${period} CSV site: "${row[col('Site')]}"`);
      const m = rep.measures.find((x) => x.name === row[col('Measure')]);
      const r2 = (v) => (v == null ? '' : String(Math.round(v * 100) / 100));
      if (row[col('Value')] !== r2(now[m.id].value)) misses.push(`${period} ${m.id} CSV value: "${row[col('Value')]}", recount "${r2(now[m.id].value)}"`);
    }
    if (period === 'last-week') {
      assert.deepEqual([csv[1][col('First day (site time)')], csv[1][col('Last day (site time)')]], ['16 Nov 2026', '22 Nov 2026'], 'last week runs Monday 16 to Sunday 22 Nov, site time');
      assert.equal(csv[1][col('Checked at')], checks[1].at, 'the CSV carries the check that stands, the second one');
      for (const [i, c] of checks.entries()) {
        for (const [id, v] of Object.entries(c.data.values)) {
          const want = now[id].value == null ? null : Math.round(now[id].value * 1000) / 1000;
          if (v !== want) misses.push(`check ${i + 1} frozen ${id}: ${v}, recount ${want}`);
        }
      }
      assert.deepEqual(rep.changedSinceCheck, [], 'nothing changed since the second check');
    }
  }
  assert.deepEqual(misses, [], 'every figure equals the recount');
  assert.ok(await sideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
