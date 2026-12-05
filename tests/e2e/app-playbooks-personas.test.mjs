// Playbooks (module playbooks, area X2, slice 1: the one-page monthly report): the main persona's
// whole task on a phone, at 360 and 390 px, written by the test-hardening lane (swarm 4 Dec 2026,
// lane C run 3). The persona is the operations manager (the brief's front-line persona; the
// pack's REPORT_ROLES), getting the month's page ready before the monthly meeting. For each width:
//   - the whole task: this month so far, then November for Outpatients; read the four figures and
//     how each is worked out; take the guide's words, pick who and by when, save one action (a
//     double tap saves once); the action shows on the report;
//   - every figure on the page, for every department, this month and last, with the guide on and
//     off, equals a recount made here from the stored event log;
//   - offline: an action saved online, and one saved with no network, are both on November's report
//     after reloads with no network, and the figures still equal the recount;
//   - a reload keeps the month and department the person picked;
//   - an action saved by mistake is taken back on the report page, and both entries stay in the log.
// The recount reads the stored event log (core.events), the site's offset from UTC and the process
// maps setting, and uses none of the module's own code (logic.js, commands.js) nor the shared
// slots or actions code: the rules are re-stated here from the written definitions on the page
// ("How each figure is worked out"), so a slip in that code shows as a difference. Lane B's unit
// tests recount from a hand-built log; these recount the example site's log, in the browser.
// Fixed clock; the example site is fictional (synthetic data only).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T18:00:00Z'; // Friday 14:00 at the example site (UTC-4): December is running
const WIDTHS = [360, 390];
const PERSONA = 'ops-manager';
const MIN = 60e3;

// ---------------------------------------------------------------- page helpers (as in app-playbooks.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mod-playbooks');
    if (x) x.dataset.stale = 'true';
    if (location.hash === '#/playbooks') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/playbooks';
  });
  await ready(page, role);
}
const ready = (page, role) => page.waitForFunction((r) => {
  const x = document.querySelector('.mod-playbooks');
  return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('[data-test="not-for"]') && x.querySelector('[data-test="guide"]');
}, role, { timeout: 60000 });
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-playbooks button, .mod-playbooks a, .mod-playbooks select, .mod-playbooks input, .mod-playbooks summary')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-playbooks *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && el.tagName !== 'OPTION' && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
// Pick a month or a department the way a person does, and wait for the report to be drawn for it.
async function pickMonth(page, month) {
  await page.locator('[data-test="pick-month"]').selectOption(month);
  await page.waitForFunction((m) => document.querySelector('.mod-playbooks')?.dataset.month === m, month);
}
async function pickDepartment(page, dept) {
  await page.locator('[data-test="pick-department"]').selectOption(dept);
  await page.waitForFunction((d) => document.querySelector('.mod-playbooks')?.dataset.department === d, dept);
}
// Fill the action form and save it with one tap. Returns once the report lists `rows` actions.
async function agreeAction(page, { what, who, when, rows }) {
  if (what != null) await page.locator('[data-test="action-what"]').fill(what);
  await page.locator('[data-test="action-who"]').selectOption(who);
  await page.locator('[data-test="action-when"]').fill(when);
  assert.equal(await page.locator('[data-test="save-action"]').textContent(), 'Save the action');
  await tap(page, '[data-test="save-action"]');
  await page.waitForFunction((n) => document.querySelectorAll('[data-test="report-sheet"] [data-test="action"]').length === n, rows, { timeout: 15000 });
}
async function reloadOffline(page, role) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await ready(page, role);
}
async function offlineCopyInCharge(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}

// ---------------------------------------------------------------- the independent recount
const LOG_TYPES = ['session.planned', 'appointment.booked', 'appointment.moved', 'appointment.arrived', 'appointment.called', 'appointment.finished',
  'appointment.seen-no-times', 'appointment.no-show', 'appointment.step-undone', 'appointment.cancelled', 'feedback.logged', 'playbooks.guide-set',
  'action.created', 'action.updated', 'action.status', 'action.due-set'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents, maps] = await Promise.all([core.events({ type: types }), core.listEntities(), core.getMeta('process-maps', null)]);
  return {
    events: evs.map((e) => ({ seq: e.seq, type: e.type, subject: e.subject, actorRole: e.actorRole, at: e.at, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0,
    walks: (Array.isArray(maps?.maps) ? maps.maps : []).filter((m) => m?.walk).map((m) => ({ id: m.id, department: m.walk.department ?? null })),
    // When the site's records start, read from every stored entry, not only the types above: the
    // first clinic entry (any session.* or appointment.*) or feedback entry ("records start" in the
    // definitions; the example site has no walk, checked in recount()).
    recordsFrom: (await core.events()).filter((e) => /^(session|appointment)\./.test(e.type) || e.type === 'feedback.logged')
      .reduce((m, e) => (m == null || Date.parse(e.at) < m ? Date.parse(e.at) : m), null),
    now: Date.now(),
  };
}, LOG_TYPES);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const KINDS = ['complaint', 'concern', 'compliment', 'card'];
const iso = (ms) => new Date(ms).toISOString();
// The two periods, from the definition on the page: the site's calendar month against the month
// before; while the month runs, the month so far against the same length of time from the start
// of the month before (never past its end). Coverage (#289, panel B2 and Critic 1): a period is
// covered when the site's records start on or before its first day (site dates); a period before
// the records start is never read as zero, and a period that ends before they start has no figures.
function periodsOf(month, { now, offset, recordsFrom }) {
  const [y, m] = month.split('-').map(Number);
  const start = (yy, mm) => Date.UTC(yy, mm - 1, 1) - offset * MIN;
  const since = start(y, m); const end = start(y, m + 1);
  const partial = now < end; const until = partial ? now : end;
  const pSince = start(y, m - 1); const pEnd = since;
  const pUntil = partial ? Math.min(pEnd, pSince + (until - since)) : pEnd;
  const prevMonth = iso(Date.UTC(y, m - 2, 1)).slice(0, 7);
  const day = (ms) => { const d = new Date(ms - 1 + offset * MIN); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
  const name = (mm) => `${MONTHS[Number(mm.slice(5)) - 1]} ${mm.slice(0, 4)}`;
  const siteDate = (ms) => iso(ms + offset * MIN).slice(0, 10);
  const fromDay = recordsFrom == null ? null : day(recordsFrom + 1);
  const covers = (ms) => recordsFrom != null && siteDate(recordsFrom) <= siteDate(ms);
  const none = recordsFrom == null || recordsFrom >= until;
  const base = partial ? `${name(month)}, 1 to ${day(until)} (month so far)` : name(month);
  return {
    since, until, pSince, pUntil, none, covered: covers(since), prevCovered: covers(pSince), fromDay,
    label: !none && covers(since) ? base : none ? `${base} (no records${fromDay ? `: they start on ${fromDay}` : ''})` : `${base} (records from ${fromDay})`,
    prevLabel: partial ? `${name(prevMonth)}, 1 to ${day(pUntil)} (the same days)` : name(prevMonth),
  };
}
// Appointments with the session's place, step times and state, re-stated from the clinic records.
function appointmentsOf(events) {
  const sessions = new Map(); const appts = new Map();
  for (const e of events) {
    const d = e.data; const a = appts.get(e.subject);
    switch (e.type) {
      case 'session.planned': if (!sessions.has(e.subject)) sessions.set(e.subject, { placeId: d.placeId ?? null, date: d.date }); break;
      case 'appointment.booked': if (sessions.has(d.sessionId) && !appts.has(e.subject)) appts.set(e.subject, { session: d.sessionId, state: 'booked', arrived: null, called: null, closed: null }); break;
      case 'appointment.moved': if (a && a.state === 'booked' && sessions.has(d.sessionId)) a.session = d.sessionId; break;
      case 'appointment.arrived': if (a?.state === 'booked') Object.assign(a, { state: 'arrived', arrived: e.at }); break;
      case 'appointment.called': if (a?.state === 'arrived') Object.assign(a, { state: 'called', called: e.at }); break;
      case 'appointment.finished': if (a?.state === 'called') Object.assign(a, { state: 'finished', closed: e.at }); break;
      case 'appointment.seen-no-times': if (a && (a.state === 'arrived' || a.state === 'called')) Object.assign(a, { state: 'finished', closed: e.at }); break;
      case 'appointment.no-show': if (a?.state === 'booked') Object.assign(a, { state: 'no-show', closed: e.at }); break;
      case 'appointment.cancelled': if (a && ['booked', 'arrived', 'called'].includes(a.state)) Object.assign(a, { state: 'cancelled', closed: e.at }); break;
      case 'appointment.step-undone':
        if (!a || a.state !== d.undo) break;
        if (d.undo === 'arrived') Object.assign(a, { state: 'booked', arrived: null });
        else if (d.undo === 'called') Object.assign(a, { state: 'arrived', called: null });
        else Object.assign(a, { state: 'booked', closed: null });
        break;
      default: break;
    }
  }
  return [...appts.values()].map((a) => ({ ...a, placeId: sessions.get(a.session).placeId, date: sessions.get(a.session).date }));
}
function figuresIn(log, appts, dept, since, until) {
  const inP = (t) => t != null && Date.parse(t) >= since && Date.parse(t) < until;
  let seen = 0; let left = 0; let called = 0; let longest = null;
  for (const a of appts) {
    if (a.placeId !== dept) continue;
    if (a.state === 'finished' && inP(a.closed)) seen += 1;
    if (a.state === 'cancelled' && a.arrived && inP(a.closed)) left += 1;
    if (a.arrived && a.called && inP(a.called)) {
      called += 1;
      const m = Math.max(0, Math.round((Date.parse(a.called) - Date.parse(a.arrived)) / MIN));
      if (!longest || m > longest.minutes || (m === longest.minutes && a.called < longest.called)) longest = { minutes: m, date: a.date, called: a.called };
    }
  }
  let feedback = 0;
  for (const e of log.events) if (e.type === 'feedback.logged' && e.data.serviceId === dept && KINDS.includes(e.data.kind) && inP(e.data.receivedAt || e.at)) feedback += 1;
  return { values: { 'longest-wait': longest ? longest.minutes : null, 'patients-seen': seen, 'left-unseen': left, 'feedback-received': feedback }, longest, called, feedback };
}
// The change in words, from the page's rule: a clinic count at a department with no booked clinic
// sessions is "not counted"; a period before that starts before the records do is "no fair
// comparison" (never "Up 291 from 0"); otherwise up, down or the same.
function changeWords(now, before, unit, { noRecordsBefore = null, notCounted = false } = {}) {
  if (notCounted) return 'Not counted here: no booked clinic sessions';
  if (noRecordsBefore) return `No records before ${noRecordsBefore}: no fair comparison`;
  if (now == null && before == null) return 'No figure either time';
  if (now == null) return `No figure this time (${before} ${unit} before)`;
  if (before == null) return 'No figure before to compare';
  if (now === before) return `The same as before (${before} ${unit})`;
  return now > before ? `Up ${now - before} from ${before} ${unit}` : `Down ${before - now} from ${before} ${unit}`;
}
const UNITS = { 'longest-wait': 'minutes', 'patients-seen': 'patients', 'left-unseen': 'patients', 'feedback-received': 'items' };
// The report's actions for a month and department, as the page should list them.
function actionsOf(log, month, dept) {
  const out = new Map();
  for (const e of log.events) {
    const d = e.data;
    if (e.type === 'action.created' && d.sourceKind === 'report' && d.sourceId === `rep-${month.replace('-', '')}` && d.placeId === dept) {
      out.set(e.subject, { title: d.title, ownerRole: d.ownerRole, dueDate: d.dueDate ?? null, status: 'open' });
    }
    const a = out.get(e.subject);
    if (!a) continue;
    if (e.type === 'action.status') a.status = d.status;
    if (e.type === 'action.due-set') a.dueDate = d.dueDate;
    if (e.type === 'action.updated') for (const k of ['title', 'ownerRole']) if (d[k] != null) a[k] = d[k];
  }
  return [...out.values()];
}
export function recount(log, month, dept) {
  assert.deepEqual(log.walks.filter((w) => `dept-${w.department}` === dept), [], 'the recount covers clinics and feedback; the example site has no process walk here');
  const p = periodsOf(month, log);
  const appts = appointmentsOf(log.events);
  const now = figuresIn(log, appts, dept, p.since, p.until);
  const before = figuresIn(log, appts, dept, p.pSince, p.pUntil);
  // No records: no figures (null, never 0). A clinic count where no clinic session was ever booked: null.
  const blank = (f) => { for (const k of Object.keys(f.values)) f.values[k] = null; f.longest = null; };
  if (p.none) blank(now);
  if (!p.prevCovered) blank(before);
  const sessions = log.events.some((e) => e.type === 'session.planned' && e.data.placeId === dept);
  if (!sessions) for (const f of [now, before]) for (const k of ['patients-seen', 'left-unseen']) f.values[k] = null;
  let guideOn = true;
  for (const e of log.events) if (e.type === 'playbooks.guide-set' && typeof e.data.on === 'boolean') guideOn = e.data.on;
  return { p, now, before, guideOn, sessions, actions: actionsOf(log, month, dept) };
}

// What the page shows, read as text.
const screen = (page) => page.evaluate(() => {
  const root = document.querySelector('.mod-playbooks');
  const t = (sel, el = root) => el.querySelector(sel)?.textContent ?? null;
  const figs = {};
  for (const f of root.querySelectorAll('[data-test^="fig-"]')) figs[f.dataset.test.slice(4)] = { value: t('.pb-value', f), where: t('[data-test="where"]', f), change: t('.pb-change', f) };
  return {
    month: root.dataset.month, department: root.dataset.department, title: t('[data-test="report-sheet"] h2'), meta: t('.pb-meta'), figs,
    rest: t('[data-test="report-sheet"] .pb-rest'), care: !!root.querySelector('[data-test="report-sheet"] [data-test="care"]'), actions: [...root.querySelectorAll('[data-test="report-sheet"] [data-test="action"]')].map((x) => x.textContent),
    noAction: !!root.querySelector('[data-test="no-action"]'), suggestions: root.querySelectorAll('[data-test="suggestion"]').length,
    guideOff: /guide is off/.test(t('[data-test="guide"]') || ''),
  };
});
const roleName = (page, id) => page.evaluate(async (r) => (await import('/app/core/model.js')).roleById(r)?.name, id);
// Every figure, the period words, the "Rests on" line and the action list equal the recount.
async function screenEqualsRecount(page, label) {
  const s = await screen(page);
  const log = await storedLog(page);
  const r = recount(log, s.month, s.department);
  const deptName = await page.locator('[data-test="pick-department"] option:checked').textContent();
  assert.equal(s.title, `${deptName}: ${r.p.label}`, `${label}: the title names the department and the period`);
  assert.ok(s.meta.startsWith(`Compared with ${r.p.prevLabel}.`), `${label}: compared with ${r.p.prevLabel} (${s.meta})`);
  for (const [id, unit] of Object.entries(UNITS)) {
    const v = r.now.values[id]; const b = r.before.values[id];
    const f = s.figs[id];
    assert.ok(f, `${label}: the figure ${id} is shown`);
    const notCounted = !r.sessions && (id === 'patients-seen' || id === 'left-unseen');
    assert.equal(f.value, v == null ? (notCounted ? 'Not counted' : 'None recorded') : `${v} ${unit === 'minutes' ? 'min' : unit}`, `${label}: ${id} this period`);
    const words = changeWords(v, b, unit, { noRecordsBefore: r.p.prevCovered ? null : r.p.fromDay, notCounted });
    const tail = id === 'longest-wait' && r.before.longest ? ` (` : '';
    assert.ok(f.change.startsWith(words + tail), `${label}: ${id} beside the period before: "${f.change}" should start "${words}"`);
    if (!r.p.prevCovered) assert.doesNotMatch(f.change, / from 0 /, `${label}: ${id} is never compared with a period the records do not cover as if it were 0`);
  }
  // Few records: said on the sheet when fewer than 20 waits were measured (the page's example setting).
  assert.equal(s.care, r.now.called < 20, `${label}: the "read with care" line shows when, and only when, fewer than 20 waits rest under the longest wait`);
  const w = s.figs['longest-wait'].where;
  if (r.now.longest) assert.ok(w && w.startsWith('Where: ') && w.includes(` on ${r.now.longest.date}: from arrived to called in`), `${label}: where the longest wait was (${w})`);
  else assert.equal(w, null, `${label}: no "where" without a wait`);
  assert.equal(s.rest, `Rests on: ${r.now.called} patients called with a wait, 0 process walks, ${r.now.feedback} feedback item${r.now.feedback === 1 ? '' : 's'}.`, `${label}: what the figures rest on`);
  // The actions agreed on this month's report, as the log has them.
  const want = [];
  for (const a of r.actions) {
    const status = { open: 'Open', 'in-progress': 'In progress', done: 'Done', dropped: 'Dropped' }[a.status];
    want.push(`${a.title} · Who: ${await roleName(page, a.ownerRole)} · By: ${a.dueDate || 'no date'} · ${status}`);
  }
  assert.deepEqual(s.actions.map((x) => x.replace(/ \(overdue\)$/, '')), want, `${label}: the actions listed`);
  assert.equal(s.noAction, want.length === 0, `${label}: "No action recorded" only when there is none`);
  assert.equal(s.guideOff, !r.guideOn, `${label}: the guide is as the log says`);
  return { s, r };
}

// ---------------------------------------------------------------- 1. the whole task
for (const width of WIDTHS) {
  test(`at ${width} px the operations manager gets November's report for Outpatients ready and agrees one action from the guide's words; a double tap saves once`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true });
    try {
      await asRole(page, PERSONA);
      // First screen: this month so far, for the busiest department (the device's department, wards, has no place here).
      let { s } = await screenEqualsRecount(page, `${width} px, first screen`);
      assert.equal(s.month, '2026-12');
      assert.match(s.title, /December 2026, 1 to 4 December \(month so far\)$/);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(await phoneProblems(page), [], 'phone rules on the first screen');
      // Another department first (a look at Imaging), then Outpatients, then November.
      await pickDepartment(page, 'dept-imaging');
      await screenEqualsRecount(page, `${width} px, Imaging this month`);
      await pickDepartment(page, 'dept-outpatients');
      await pickMonth(page, '2026-11');
      ({ s } = await screenEqualsRecount(page, `${width} px, Outpatients November`));
      // The example site's records start on 4 November: November says so in its title (#289 B2).
      assert.equal(s.title, 'Outpatients: November 2026 (records from 4 November)');
      assert.ok(s.noAction, 'no action yet');
      // How each figure is worked out: four definitions, each with its source.
      await tap(page, '[data-test="definitions"] summary');
      const defs = await page.locator('[data-test="definitions"] dd').allTextContents();
      assert.equal(defs.length, 4);
      for (const d of defs) assert.match(d, /Source: local definition/);
      // The guide suggests words; the person takes them and decides who and by when.
      assert.ok(s.suggestions >= 1, 'the guide has a suggestion from the longest wait');
      assert.equal(await page.locator('[data-test="save-action"]').isDisabled(), true, 'nothing chosen in advance');
      await tap(page, '[data-test="use-words"]');
      const words = await page.locator('[data-test="action-what"]').inputValue();
      assert.match(words, /wait/);
      assert.match(await page.locator('[data-test="save-action"]').textContent(), /^Add who does it, by when$/);
      await page.locator('[data-test="action-who"]').selectOption('outpatient-manager');
      await page.locator('[data-test="action-when"]').fill('2026-12-18');
      assert.equal(await page.locator('[data-test="save-action"]').textContent(), 'Save the action');
      // A double tap on Save saves one action.
      await page.locator('[data-test="save-action"]').scrollIntoViewIfNeeded();
      await page.evaluate(() => { const b = document.querySelector('[data-test="save-action"]'); b.click(); b.click(); });
      await page.waitForSelector('[data-test="report-sheet"] [data-test="action"]');
      await page.waitForTimeout(600);
      ({ s } = await screenEqualsRecount(page, `${width} px, after the action`));
      assert.deepEqual(s.actions, [`${words} · Who: Outpatient manager · By: 2026-12-18 · Open`]);
      const log = await storedLog(page);
      const created = log.events.filter((e) => e.type === 'action.created');
      assert.equal(created.length, 1, 'one action written for a double tap');
      assert.equal(created[0].actorRole, PERSONA, 'the role is recorded, never a person');
      assert.deepEqual([created[0].data.sourceKind, created[0].data.sourceId, created[0].data.placeId], ['report', 'rep-202611', 'dept-outpatients']);
      // The form is empty again and says what is missing.
      assert.equal(await page.locator('[data-test="action-what"]').inputValue(), '');
      assert.equal(await page.locator('[data-test="save-action"]').isDisabled(), true);
      // December's report has no action: the action belongs to November.
      await pickMonth(page, '2026-12');
      ({ s } = await screenEqualsRecount(page, `${width} px, December after the action`));
      assert.ok(s.noAction);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(await phoneProblems(page), [], 'phone rules after the action');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 2. every figure equals the recount
for (const width of WIDTHS) {
  test(`at ${width} px every figure for every department, this month and last, equals a recount from the stored event log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true });
    try {
      await asRole(page, PERSONA);
      const depts = await page.locator('[data-test="pick-department"] option').evaluateAll((os) => os.map((o) => o.value));
      assert.ok(depts.includes('dept-outpatients') && depts.length >= 2, 'departments to pick from');
      let nonZero = 0;
      for (const guide of ['on', 'off']) {
        if (guide === 'off') {
          await tap(page, '[data-test="guide-switch"]');
          await page.waitForFunction(() => /guide is off/.test(document.querySelector('[data-test="guide"]')?.textContent || ''));
        }
        for (const month of ['2026-12', '2026-11']) {
          await pickMonth(page, month);
          for (const d of depts) {
            await pickDepartment(page, d);
            const { r, s } = await screenEqualsRecount(page, `${width} px, guide ${guide}, ${month}, ${d}`);
            if (guide === 'off') assert.equal(s.suggestions, 0, 'no suggestion with the guide off');
            nonZero += Object.values(r.now.values).filter((v) => v).length;
          }
        }
      }
      assert.ok(nonZero > 4, 'the recount is not of empty months only');
      // The guide on again: the figures do not move.
      await tap(page, '[data-test="guide-switch"]');
      await page.waitForFunction(() => !/guide is off/.test(document.querySelector('[data-test="guide"]')?.textContent || ''));
      await pickDepartment(page, 'dept-outpatients');
      await page.waitForSelector('[data-test="suggestion"]');
      await screenEqualsRecount(page, `${width} px, guide on again`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 3. offline reload
for (const width of WIDTHS) {
  test(`at ${width} px with no network: an action saved before and one saved offline are both on November's report after reloads, and the figures still equal the recount`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
    try {
      await asRole(page, PERSONA);
      await pickMonth(page, '2026-11');
      await agreeAction(page, { what: 'Walk one eye clinic visit from arrival to called in', who: 'outpatient-manager', when: '2026-12-18', rows: 1 });
      await offlineCopyInCharge(page);
      await context.setOffline(true);
      await reloadOffline(page, PERSONA);
      assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
      // The page opens on this month; November is one pick away and holds the action.
      if ((await screen(page)).month !== '2026-11') await pickMonth(page, '2026-11');
      if ((await screen(page)).department !== 'dept-outpatients') await pickDepartment(page, 'dept-outpatients');
      let { s } = await screenEqualsRecount(page, `${width} px, offline after the first reload`);
      assert.equal(s.actions.length, 1, 'the action saved online is still there');
      // A second action, saved with no network, then reload again with no network.
      await agreeAction(page, { what: 'Add a second check-in desk on eye clinic mornings', who: 'clinic-receptionist', when: '2026-12-31', rows: 2 });
      await reloadOffline(page, PERSONA);
      assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
      if ((await screen(page)).month !== '2026-11') await pickMonth(page, '2026-11');
      if ((await screen(page)).department !== 'dept-outpatients') await pickDepartment(page, 'dept-outpatients');
      ({ s } = await screenEqualsRecount(page, `${width} px, offline after the second reload`));
      assert.equal(s.actions.length, 2, 'both actions are there');
      assert.ok(s.actions.some((x) => x.startsWith('Add a second check-in desk on eye clinic mornings · Who: Clinic receptionist · By: 2026-12-31 · Open')));
      // Still usable with no network: the definitions open and the guide switches.
      await tap(page, '[data-test="definitions"] summary');
      assert.equal(await page.locator('[data-test="definitions"] dd').count(), 4);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      await context.setOffline(false);
      assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 4. a reload keeps the pick
for (const width of WIDTHS) {
  test(`at ${width} px a reload keeps the month and department the person picked, so the action just agreed is still on the screen`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true });
    try {
      await asRole(page, PERSONA);
      await pickDepartment(page, 'dept-outpatients');
      await pickMonth(page, '2026-11');
      await agreeAction(page, { what: 'Walk one eye clinic visit from arrival to called in', who: 'outpatient-manager', when: '2026-12-18', rows: 1 });
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await ready(page, PERSONA);
      const s = await screen(page);
      assert.deepEqual([s.month, s.department], ['2026-11', 'dept-outpatients'],
        `after a reload the page shows ${s.month} for ${s.department}, not the November report for Outpatients the person was on: "${s.noAction ? 'No action recorded for this month yet' : s.actions[0]}"`);
      assert.equal(s.actions.length, 1);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 5. taking back an action saved by mistake
for (const width of WIDTHS) {
  test(`at ${width} px an action saved by mistake is taken back on the report page: it no longer shows as agreed, both entries stay in the log, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true, department: 'outpatients' });
    try {
      await asRole(page, PERSONA);
      await pickMonth(page, '2026-11');
      const { r: before } = await screenEqualsRecount(page, `${width} px, before the slip`);
      // The slip: the wrong owner picked, saved.
      await agreeAction(page, { what: 'Walk one eye clinic visit from arrival to called in', who: 'porter', when: '2026-12-18', rows: 1 });
      const id = (await storedLog(page)).events.find((e) => e.type === 'action.created').subject;
      // The way back on this page: an Undo, or a take-back of the action (the shared action object
      // drops an action with the reason "Raised by mistake"; nothing is erased).
      const back = page.locator('.mod-playbooks button[data-cmd="ospeli_actions_status"], .mod-playbooks [data-test="undo-action"], .mod-playbooks button')
        .filter({ hasText: /undo|take (it )?back|raised by mistake|drop/i });
      assert.ok(await back.count() > 0, 'the report page offers no way to take back an action saved by mistake (no Undo, no drop): the persona is stuck with it on the printed page');
      await back.first().scrollIntoViewIfNeeded();
      await back.first().tap();
      const reason = page.locator('.mod-playbooks').getByText('Raised by mistake', { exact: true });
      if (await reason.count()) {
        await reason.first().tap();
        const confirm = page.locator('.mod-playbooks button[data-cmd="ospeli_actions_status"]:not([disabled])');
        if (await confirm.count()) await confirm.last().tap();
      }
      await waitUntil(page, async (a) => (await window.ospeli.core.events({ subject: a })).some((e) => e.type === 'action.status'), id);
      const log = await storedLog(page);
      const mine = log.events.filter((e) => e.subject === id).map((e) => e.type);
      assert.deepEqual(mine.slice(0, 1), ['action.created'], 'the first entry is kept');
      assert.ok(mine.includes('action.status'), 'taking it back is a new entry; nothing erased');
      const { s } = await screenEqualsRecount(page, `${width} px, after taking it back`);
      assert.ok(s.actions.every((x) => !/ · Open$/.test(x)), 'the action no longer shows as open');
      assert.deepEqual(recount(log, '2026-11', 'dept-outpatients').now.values, before.now.values, 'the figures are as before');
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await ready(page, PERSONA);
      await pickMonth(page, '2026-11');
      const after = await screenEqualsRecount(page, `${width} px, after a reload`);
      assert.ok(after.s.actions.every((x) => !/ · Open$/.test(x)), 'a reload keeps it taken back');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
