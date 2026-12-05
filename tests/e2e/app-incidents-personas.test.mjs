// Incidents, risk and actions (module incidents, area C2): the main personas' whole task on a phone, at
// 360 and 390 px, written by the test-hardening lane (swarm 4 Dec 2026, lane C run 3). For each width:
//   - the whole loop: a transport assistant reports a broken stand on the phone; the operations manager
//     reviews it, raises a follow-up action for the facilities technician and closes the report as
//     "actions raised"; the facilities technician finds the action under "My actions", starts it and
//     marks it done; the numbers then move as the log says;
//   - the operations manager reads the five measure tiles, the open reports line and the actions line
//     on the phone, with the guide on and off;
//   - offline: a report sent with no network, and an action started with no network, are both still
//     there after a reload with no network, and the manager can review the report with no network;
//   - Undo of the front line's main action (Send report) and of the action owner's main action (Mark
//     done): offered on the screen, both entries kept, the numbers as before, a reload keeps it.
// Every tile and line is checked against a recount made here, straight from the stored event log,
// without the module's own code (logic.js, commands.js) or the shared core/actions.js: the rules are
// re-stated from the definitions on the tiles, so a slip in that code shows as a difference.
// Operations only, no clinical content. Synthetic data only: the example site is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // Friday 14:00 at the example site (as in app-incidents.test.mjs)
const WIDTHS = [360, 390];
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-incidents.test.mjs)
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => {
    const x = document.querySelector('.mod-incidents');
    if (x) x.dataset.stale = 'true';
    const want = `#/incidents${s ? `/${s}` : ''}`;
    if (location.hash === want) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = want;
  }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-incidents'); return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s) && x.querySelector('[data-test="not-for"]'); }, [role, screen]);
  await page.waitForFunction(() => !document.querySelector('.mod-incidents .inc-report, .mod-incidents .inc-actions, .mod-incidents .inc-review, .mod-incidents .inc-risks')?.matches(':empty'));
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-incidents button, .mod-incidents a, .mod-incidents select, .mod-incidents summary, .mod-incidents input, .mod-incidents textarea')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-incidents *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && el.tagName !== 'OPTION' && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); await l.tap(); };
const eventsOf = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), subject);

// The front line's report, the way a person does it on the phone. Returns the new report's id.
async function sendReport(page, { type = 'equipment', near = 'happened', place = 'ward-a1', when = 'now', immediate = 'out-of-use', note = 'Drip stand wheel broken by the lifts' } = {}) {
  await tap(page, `[data-test="pick-type"] [data-pick="${type}"]`);
  await tap(page, `[data-test="pick-near"] [data-pick="${near}"]`);
  await page.selectOption('[data-test="pick-place"]', place);
  await tap(page, `[data-test="pick-when"] [data-pick="${when}"]`);
  if (immediate) await tap(page, `[data-test="pick-immediate"] [data-pick="${immediate}"]`);
  if (note) await page.fill('[data-test="note"]', note);
  assert.equal(await page.locator('[data-test="send"]').textContent(), 'Send report');
  await tap(page, '[data-test="send"]');
  await page.waitForSelector('[data-test="receipt"]', { timeout: 15000 });
  const ref = await page.locator('[data-test="receipt-ref"]').textContent();
  assert.match(ref, /^INC-\d{5}$/);
  return ref.toLowerCase();
}
// The operations manager's review on the phone: open the row's panel, pick, save, wait for the log.
async function reviewOnScreen(page, id, impact = 'moderate', factor = 'equipment') {
  const row = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
  await row.waitFor({ timeout: 15000 });
  if (!(await row.locator('[data-test="open-review"][open]').count())) await row.locator('[data-test="open-review"] > summary').tap();
  await row.locator(`[data-test="pick-impact"] [data-pick="${impact}"]`).tap();
  await row.locator(`[data-test="pick-factors"] [data-pick="${factor}"]`).tap();
  await row.locator('[data-test="save-review"]').tap();
  await waitUntil(page, async (i) => (await window.ospeli.core.events({ subject: i })).some((e) => e.type === 'incidents.reviewed'), id);
  await page.waitForSelector(`[data-test="incident-row"][data-id="${id}"].st-reviewed`, { timeout: 15000 });
}

// ---------------------------------------------------------------- the independent recount
// Read straight from the stored event log (core.events) and the site's offset from UTC. Nothing from
// the module's logic.js or commands.js, nor core/actions.js, is used.
const LOG_TYPES = ['incidents.reported', 'incidents.reviewed', 'incidents.closed', 'incidents.risk-added', 'incidents.risk-reviewed', 'incidents.risk-closed',
  'action.created', 'action.updated', 'action.status', 'action.due-set', 'action.source-linked', 'action.checked'];
const storedLog = (page) => page.evaluate(async (types) => {
  const core = window.ospeli.core;
  const [evs, ents] = await Promise.all([core.events({ type: types }), core.listEntities()]);
  return {
    events: evs.map((e) => ({ type: e.type, subject: e.subject, at: e.at, role: e.actorRole, data: e.data || {} })),
    offset: ents.find((e) => e.type === 'site' && Number.isFinite(e.utcOffsetMinutes))?.utcOffsetMinutes ?? 0,
    now: Date.now(),
  };
}, LOG_TYPES);

const INCIDENT_TYPES = ['elevator', 'equipment', 'stock-out', 'move-held-up', 'fall', 'building', 'systems', 'security', 'spill', 'other'];
const IMPACTS = ['none', 'minor', 'moderate', 'major'];
const CLOSE = ['actions-raised', 'no-further-action', 'duplicate', 'mistake'];
const RISK_CLOSE = ['controlled', 'gone', 'merged', 'mistake'];
const isDate = (x) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && new Date(`${x}T00:00:00.000Z`).toISOString().slice(0, 10) === x;
const score = (x) => Number.isInteger(x) && x >= 1 && x <= 5;

export function recount({ events, offset, now }, { role = null, days = 30 } = {}) {
  const localDay = (ms) => new Date(ms + offset * MIN).toISOString().slice(0, 10);
  const today = localDay(now);
  const since = now - days * DAY;
  const inc = new Map(); const risks = new Map(); const acts = new Map();
  for (const e of events) {
    const d = e.data; const t = Date.parse(e.at);
    if (e.type.startsWith('incidents.') && !e.type.startsWith('incidents.risk-')) {
      if (!/^inc-\d{5,}$/.test(e.subject)) continue;
      const x = inc.get(e.subject);
      if (e.type === 'incidents.reported') {
        if (!x && INCIDENT_TYPES.includes(d.type) && typeof d.placeId === 'string') inc.set(e.subject, { id: e.subject, near: d.nearMiss === true, at: t, firstReview: null, state: 'new', closeReason: null });
      } else if (x && x.state !== 'closed' && e.type === 'incidents.reviewed' && IMPACTS.includes(d.impact)) {
        if (x.firstReview == null) x.firstReview = t;
        x.state = 'reviewed';
      } else if (x && x.state !== 'closed' && e.type === 'incidents.closed' && CLOSE.includes(d.reason)) {
        Object.assign(x, { state: 'closed', closeReason: d.reason });
      }
    } else if (e.type.startsWith('incidents.risk-')) {
      if (!/^rsk-\d{5,}$/.test(e.subject)) continue;
      const r = risks.get(e.subject);
      if (e.type === 'incidents.risk-added') {
        if (!r && score(d.likelihood) && score(d.impact) && isDate(d.reviewBy)) risks.set(e.subject, { open: true, dues: [{ date: d.reviewBy, met: null }] });
      } else if (r && r.open && e.type === 'incidents.risk-reviewed' && score(d.likelihood) && score(d.impact) && isDate(d.reviewBy)) {
        const last = r.dues.at(-1);
        if (last.met == null) last.met = localDay(t);
        r.dues.push({ date: d.reviewBy, met: null });
      } else if (r && r.open && e.type === 'incidents.risk-closed' && RISK_CLOSE.includes(d.reason)) {
        r.open = false;
      }
    } else if (e.type.startsWith('action.')) {
      const a = acts.get(e.subject);
      if (e.type === 'action.created') {
        if (!a) acts.set(e.subject, { id: e.subject, owner: d.ownerRole, status: 'open', due: d.dueDate ?? null, sources: [{ kind: d.sourceKind, id: d.sourceId }] });
      } else if (!a) continue;
      else if (e.type === 'action.status') a.status = d.status;
      else if (e.type === 'action.due-set') a.due = d.dueDate ?? null;
      else if (e.type === 'action.source-linked') a.sources.push({ kind: d.kind, id: d.id });
      else if (e.type === 'action.updated' && d.ownerRole) a.owner = d.ownerRole;
    }
  }
  // 1-3. Reports in the last 30 days, each event once (duplicates and mistakes left out).
  const counted = [...inc.values()].filter((x) => !(x.state === 'closed' && (x.closeReason === 'duplicate' || x.closeReason === 'mistake')) && x.at >= since && x.at < now);
  const near = counted.filter((x) => x.near).length;
  const hours = counted.filter((x) => x.firstReview != null).map((x) => Math.max(0, x.firstReview - x.at) / HOUR).sort((a, b) => a - b);
  const mid = Math.floor(hours.length / 2);
  const median = hours.length ? (hours.length % 2 ? hours[mid] : (hours[mid - 1] + hours[mid]) / 2) : null;
  // 4. Open follow-up actions raised from a report or a risk on the register, past their due date.
  const ours = [...acts.values()].filter((a) => a.sources.some((s) => s.kind === 'incident' || (s.kind === 'other' && /^rsk-\d{5,}$/.test(s.id || ''))));
  const openActs = ours.filter((a) => a.status === 'open' || a.status === 'in-progress');
  const late = openActs.filter((a) => a.due && a.due < today);
  // 5. Risk review dates in the period that were met or have passed.
  const from = localDay(since); const to = localDay(now);
  let met = 0; let decided = 0;
  for (const r of risks.values()) {
    for (const d of r.dues) {
      if (d.date < from || d.date >= to) continue;
      if (!r.open && d.met == null) continue;
      if (d.met == null && d.date >= today) continue;
      decided++;
      if (d.met != null && d.met <= d.date) met++;
    }
  }
  const pct = (n, of) => (of ? Math.round((100 * n) / of) : null);
  const tile = (value, unit, n) => ({ value: value == null ? '–' : `${value}${unit === '%' ? ' %' : ''}`, n: n == null ? null : `n = ${n}` });
  const openInc = [...inc.values()].filter((x) => x.state !== 'closed');
  const fresh = openInc.filter((x) => x.state === 'new').length;
  const mine = openActs.filter((a) => a.owner === role);
  return {
    today,
    counts: { reported: counted.length, near, reviewed: hours.length, open: openActs.length, late: late.length, met, decided, openReports: openInc.length, fresh },
    tiles: {
      'incidents-reported': tile(counted.length, 'reports', null),
      'incidents-near-miss-share': tile(pct(near, counted.length), '%', counted.length),
      'incidents-median-hours-to-review': tile(median == null ? null : Math.round(median * 10) / 10, 'hours', counted.length),
      'incidents-actions-overdue-share': tile(pct(late.length, openActs.length), '%', openActs.length),
      'incidents-risks-reviewed-on-time': tile(pct(met, decided), '%', decided),
    },
    heading: `Open reports (${openInc.length})`,
    waitLine: `${fresh} ${fresh === 1 ? 'waits' : 'wait'} for review`,
    actionsLine: `${late.length} ${late.length === 1 ? 'action is' : 'actions are'} overdue of ${openActs.length} open.`,
    mine: { open: String(mine.length), overdue: String(mine.filter((a) => a.due && a.due < today).length) },
    all: { open: String(openActs.length), overdue: String(late.length) },
  };
}

const readReview = (page) => page.evaluate(() => {
  const box = document.querySelector('.mod-incidents .inc-review');
  const sec = [...box.querySelectorAll('section.section')].find((s) => /^Open reports/.test(s.querySelector('h2')?.textContent || ''));
  return {
    tiles: Object.fromEntries([...box.querySelectorAll('[data-test="kpis"] [data-kpi]')].map((e) => [e.dataset.kpi,
      { value: e.querySelector('b')?.textContent ?? null, n: e.querySelector('span.meta')?.textContent ?? null }])),
    heading: sec?.querySelector('h2')?.textContent ?? null,
    line: sec?.querySelector(':scope > p.meta')?.textContent ?? null,
  };
});
function compareReview(shown, want) {
  const diffs = [];
  for (const [id, w] of Object.entries(want.tiles)) {
    const got = shown.tiles[id];
    if (!got) { diffs.push(`${id}: no tile`); continue; }
    if (got.value !== w.value) diffs.push(`${id}: tile shows ${got.value}, recount ${w.value}`);
    if (got.n !== w.n) diffs.push(`${id}: tile says "${got.n}", recount "${w.n}"`);
  }
  if (Object.keys(shown.tiles).length !== 5) diffs.push(`${Object.keys(shown.tiles).length} tiles shown, 5 expected`);
  if (shown.heading !== want.heading) diffs.push(`heading: shown "${shown.heading}", recount "${want.heading}"`);
  if (!shown.line?.startsWith(want.waitLine)) diffs.push(`open reports line: shown "${shown.line}", recount starts "${want.waitLine}"`);
  if (!shown.line?.endsWith(want.actionsLine)) diffs.push(`open reports line: shown "${shown.line}", recount ends "${want.actionsLine}"`);
  return diffs;
}
// The manager's numbers shown, against the recount. A screen drawn a moment before the last write is
// asked again for up to ten seconds before the difference is reported.
async function reviewEqualsRecount(page, when) {
  await page.waitForSelector('.mod-incidents [data-test="kpis"] [data-kpi="incidents-risks-reviewed-on-time"]');
  const end = Date.now() + 10000;
  let diffs; let want;
  for (;;) {
    want = recount(await storedLog(page));
    diffs = compareReview(await readReview(page), want);
    if (!diffs.length || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.deepEqual(diffs, [], `${when}: each tile and line equals the recount from the stored log`);
  return want.counts;
}
// The counts on the actions screen ("My actions" for an owner role, every action for a lead).
async function actionsEqualRecount(page, role, lead, when) {
  const end = Date.now() + 10000;
  let got; let want;
  for (;;) {
    got = { open: await page.locator('[data-test="actions-open"]').textContent(), overdue: await page.locator('[data-test="actions-overdue"]').textContent() };
    const r = recount(await storedLog(page), { role });
    want = lead ? r.all : r.mine;
    if ((got.open === want.open && got.overdue === want.overdue) || Date.now() > end) break;
    await page.waitForTimeout(250);
  }
  assert.deepEqual(got, want, `${when}: the open and overdue counts equal the recount`);
  return got;
}
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00.000Z`) + n * DAY).toISOString().slice(0, 10);
const actionFrom = (page, incidentId) => page.evaluate(async (i) => (await window.ospeli.core.events({ type: ['action.created'] })).find((e) => e.data?.sourceKind === 'incident' && e.data?.sourceId === i)?.subject ?? null, incidentId);

// ---------------------------------------------------------------- the whole loop: report, review, action, done
for (const width of WIDTHS) {
  test(`at ${width} px on a touch phone: a transport assistant reports a broken stand, the operations manager reviews it and raises an action, the facilities technician starts it and marks it done; the numbers match a recount of the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'ops-manager', 'review');
      const before = await reviewEqualsRecount(page, `${width} px, before`);
      // 1. The transport assistant reports, phone first.
      await asRole(page, 'porter');
      assert.equal(await page.locator('.mod-incidents').getAttribute('data-screen'), 'report', 'the front line opens on the report form');
      assert.deepEqual(await phoneProblems(page), [], `${width} px: report form targets at least 44 px and text at least 15 px`);
      const t0 = Date.now();
      const id = await sendReport(page);
      assert.ok(Date.now() - t0 < 60e3, 'reported in under a minute');
      assert.deepEqual(await eventsOf(page, id), [['incidents.reported', 'porter']], 'one event, the role kept, no name');
      assert.deepEqual(await phoneProblems(page), [], `${width} px: receipt targets and text`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the receipt');
      // 2. The operations manager reviews it on the phone, raises an action for the facilities technician, closes the report.
      await asRole(page, 'ops-manager', 'review');
      const mid = await reviewEqualsRecount(page, `${width} px, after the report`);
      assert.equal(mid.reported, before.reported + 1, 'Reports made: one more');
      assert.equal(mid.fresh, before.fresh + 1, 'one more waits for review');
      assert.ok(await page.locator(`[data-test="incident-row"][data-id="${id}"].st-new`).count(), 'the new report is on the manager\'s list');
      await reviewOnScreen(page, id, 'moderate', 'equipment');
      const { today } = recount(await storedLog(page));
      const due = addDays(today, 7);
      const row = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
      if (!(await row.locator('[data-test="open-review"][open]').count())) await row.locator('[data-test="open-review"] > summary').tap();
      await row.locator('[data-test="action-title"]').fill('Replace the stand wheel');
      await row.locator('[data-test="action-owner"]').selectOption('estates-tech');
      await row.locator('[data-test="action-due"]').fill(due);
      await row.locator('[data-test="action-due"]').dispatchEvent('change');
      assert.equal(await row.locator('[data-test="raise-action"]').textContent(), 'Raise action');
      await row.locator('[data-test="raise-action"]').tap();
      await page.waitForFunction((i) => /1 open action of 1/.test(document.querySelector(`[data-test="incident-row"][data-id="${i}"]`)?.textContent || ''), id, { timeout: 15000 });
      const aid = await actionFrom(page, id);
      assert.ok(aid, 'the action is on the core action object, raised from the report');
      const again = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
      if (!(await again.locator('[data-test="pick-close"]').isVisible())) await again.locator('[data-test="open-review"] > summary').tap();
      await again.locator('[data-test="pick-close"] [data-pick="actions-raised"]').tap();
      await again.locator('[data-test="close"]').tap();
      await page.waitForFunction((i) => !document.querySelector(`[data-test="incident-row"][data-id="${i}"]`), id, { timeout: 15000 });
      assert.deepEqual(await eventsOf(page, id), [['incidents.reported', 'porter'], ['incidents.reviewed', 'ops-manager'], ['incidents.closed', 'ops-manager']]);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the manager\'s screen');
      // 3. The facilities technician: "My actions", Start, Mark done.
      await asRole(page, 'estates-tech', 'actions');
      const arow = page.locator(`[data-test="action-row"][data-id="${aid}"]`);
      await arow.waitFor({ timeout: 15000 });
      assert.match(await arow.textContent(), new RegExp(`Replace the stand wheel.*due ${due}.*not started.*Report ${id.toUpperCase()}`));
      assert.deepEqual(await phoneProblems(page), [], `${width} px: actions screen targets and text`);
      const startCounts = await actionsEqualRecount(page, 'estates-tech', false, `${width} px, the technician's actions`);
      await arow.locator('[data-test="start"]').tap();
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      assert.match(await page.locator(`[data-test="action-row"][data-id="${aid}"]`).textContent(), /in progress/);
      await page.locator(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`).tap();
      await page.waitForFunction((a) => !document.querySelector(`[data-test="action-row"][data-id="${a}"]`), aid, { timeout: 15000 });
      assert.deepEqual(await eventsOf(page, aid), [['action.created', 'ops-manager'], ['action.status', 'estates-tech'], ['action.status', 'estates-tech']], 'one event per step');
      const endCounts = await actionsEqualRecount(page, 'estates-tech', false, `${width} px, after Mark done`);
      assert.equal(Number(endCounts.open), Number(startCounts.open) - 1, 'one fewer open action for the technician');
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the actions screen');
      // 4. The numbers moved as the log says.
      await asRole(page, 'ops-manager', 'review');
      const after = await reviewEqualsRecount(page, `${width} px, after the loop`);
      assert.equal(after.reported, before.reported + 1);
      assert.equal(after.near, before.near, 'it happened: not a near miss');
      assert.equal(after.reviewed, before.reviewed + 1, 'one more reviewed report');
      assert.equal(after.open, before.open, 'the action was raised and done: open actions as before');
      assert.equal(after.openReports, before.openReports, 'the report was closed');
      assert.equal(after.fresh, before.fresh);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- the operations manager reads the numbers on a phone
for (const width of WIDTHS) {
  test(`the operations manager on a ${width} px touch phone reads five measure tiles, the open reports line and the actions line, each equal to a recount of the stored log, with the guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'ops-manager');
      assert.equal(await page.locator('.mod-incidents').getAttribute('data-screen'), 'review', 'the manager opens on the reports and numbers');
      const counts = await reviewEqualsRecount(page, `${width} px, guide on`);
      assert.ok(counts.reported > 0 && counts.reviewed > 0 && counts.open > 0 && counts.decided > 0, `the example month has something to count: ${JSON.stringify(counts)}`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      await tap(page, '[data-test="guide-switch"]');
      await page.waitForSelector('[data-test="guide-off"]', { timeout: 15000 });
      assert.equal(await page.locator('[data-test="guide"] [data-rule]').count(), 0, 'no suggestions while off');
      assert.deepEqual(await reviewEqualsRecount(page, `${width} px, guide off`), counts, 'the same counts with the guide off');
      await tap(page, '[data-test="guide-switch"]');
      await page.waitForSelector('[data-test="guide"] [data-rule]', { timeout: 15000 });
      assert.deepEqual(await reviewEqualsRecount(page, `${width} px, guide on again`), counts);
      // The leads' view of every open action equals the same recount.
      await asRole(page, 'ops-manager', 'actions');
      await actionsEqualRecount(page, 'ops-manager', true, `${width} px, every open action`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- offline: report and action with no network
async function takeOffline(page, context) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
  await context.setOffline(true);
}
async function reloadOffline(page) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await page.waitForSelector('.mod-incidents [data-test="not-for"]', { timeout: 60000 });
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'no network');
}
for (const width of WIDTHS) {
  test(`at ${width} px with no network: a report sent and an action started are still there after a reload with no network, and the manager reviews the report offline`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'porter');
      await takeOffline(page, context);
      await reloadOffline(page);
      // The transport assistant reports with no network.
      await asRole(page, 'porter', 'report');
      const id = await sendReport(page, { type: 'elevator', near: 'near', place: 'ward-a1', when: 'today', immediate: 'told-lead', note: 'Doors closing too fast on the ground floor' });
      const log = await eventsOf(page, id);
      assert.deepEqual(log, [['incidents.reported', 'porter']]);
      await reloadOffline(page);
      assert.deepEqual(await eventsOf(page, id), log, 'the stored log is the same after the reload');
      // The form is ready for the next report (the app is usable).
      await asRole(page, 'porter', 'report');
      assert.match(await page.locator('[data-test="send"]').textContent(), /Choose what happened/);
      // The operations manager, still offline, sees it and reviews it.
      await asRole(page, 'ops-manager', 'review');
      await page.waitForSelector(`[data-test="incident-row"][data-id="${id}"].st-new`, { timeout: 15000 });
      await reviewEqualsRecount(page, `${width} px, offline`);
      await reviewOnScreen(page, id, 'none', 'equipment');
      // The facilities technician starts an action with no network, then a reload with no network.
      await asRole(page, 'estates-tech', 'actions');
      const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
      await row.waitFor({ timeout: 15000 });
      const aid = await row.getAttribute('data-id');
      await row.locator('[data-test="start"]').tap();
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      const alog = await eventsOf(page, aid);
      assert.deepEqual(alog.at(-1), ['action.status', 'estates-tech']);
      await reloadOffline(page);
      await asRole(page, 'estates-tech', 'actions');
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      assert.match(await page.locator(`[data-test="action-row"][data-id="${aid}"]`).textContent(), /in progress/, 'still in progress after the reload');
      assert.deepEqual(await eventsOf(page, aid), alog, 'the stored log is the same after the reload');
      await actionsEqualRecount(page, 'estates-tech', false, `${width} px, offline`);
      // The report's review survived too, and the numbers still equal the recount.
      await asRole(page, 'ops-manager', 'review');
      await page.waitForSelector(`[data-test="incident-row"][data-id="${id}"].st-reviewed`, { timeout: 15000 });
      await reviewEqualsRecount(page, `${width} px, offline after the reloads`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      await context.setOffline(false);
      assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- Undo of the personas' main actions
// The app's own pattern for a one-tap step (job screens, lab, clinic arrivals): an "Undo" button on the
// screen right after the tap (data-test="undo"). Looked for in the module and in the app's toast.
const undoButton = (page) => page.locator('.mod-incidents [data-test="undo"], .mod-incidents button:text-matches("^Undo", "i"), #toast button:text-matches("^Undo", "i")').first();
async function undoOffered(page, what) {
  const u = undoButton(page);
  try { await u.waitFor({ state: 'visible', timeout: 5000 }); } catch {
    assert.fail(`DEFECT: no Undo after ${what}. A slip cannot be taken back by the person who made it`);
  }
  return u;
}

for (const width of WIDTHS) {
  test(`at ${width} px "Send report" tapped by mistake is undone by the transport assistant: Undo is on the receipt, both entries are kept, Reports made is as before, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'ops-manager', 'review');
      const before = await reviewEqualsRecount(page, `${width} px, before the slip`);
      await asRole(page, 'porter');
      const id = await sendReport(page, { type: 'spill', near: 'happened', place: 'dept-emergency', when: 'now', immediate: 'made-safe', note: null });
      const undo = await undoOffered(page, '"Send report" (the receipt shows only "Report another" and "Done"; only a lead can close it as "Reported by mistake")');
      await undo.tap();
      await waitUntil(page, async (i) => (await window.ospeli.core.events({ subject: i })).length > 1, id);
      const log = await eventsOf(page, id);
      assert.deepEqual(log[0], ['incidents.reported', 'porter'], 'the report stays in the log');
      assert.equal(log.at(-1)[1], 'porter', 'the undo is recorded with the role that sent it');
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await asRole(page, 'ops-manager', 'review');
      assert.equal(await page.locator(`[data-test="incident-row"][data-id="${id}"]`).count(), 0, 'the undone report is not waiting for review');
      const after = await reviewEqualsRecount(page, `${width} px, after Undo`);
      assert.deepEqual(after, before, 'every count is as before the slip');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`at ${width} px "Mark done" tapped by mistake is undone by the facilities technician: Undo is offered, the action is in progress again, both entries are kept, the numbers are as before, and a reload keeps it`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'ops-manager', 'review');
      const before = await reviewEqualsRecount(page, `${width} px, before the slip`);
      await asRole(page, 'estates-tech', 'actions');
      const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
      await row.waitFor({ timeout: 15000 });
      const aid = await row.getAttribute('data-id');
      await row.locator('[data-test="start"]').tap();
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      const mine = await actionsEqualRecount(page, 'estates-tech', false, `${width} px, started`);
      await page.locator(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`).tap();
      await page.waitForFunction((a) => !document.querySelector(`[data-test="action-row"][data-id="${a}"]`), aid, { timeout: 15000 });
      const undo = await undoOffered(page, '"Mark done" (the row goes and only a lead may open a done action again)');
      await undo.tap();
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      const log = await eventsOf(page, aid);
      assert.equal(log.filter(([t]) => t === 'action.status').length, 3, 'Start, Mark done and the undo all stay in the log');
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
      await asRole(page, 'estates-tech', 'actions');
      await page.waitForSelector(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`, { timeout: 15000 });
      assert.deepEqual(await actionsEqualRecount(page, 'estates-tech', false, `${width} px, after Undo`), mine, 'the counts are as before the slip');
      await asRole(page, 'ops-manager', 'review');
      const after = await reviewEqualsRecount(page, `${width} px, after Undo`);
      assert.deepEqual(after, before, 'every count is as before the slip');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
