// Incidents, risk and actions (module incidents, area C2), on the panel's base `module/incidents-run4`:
// more of the main personas' tasks on a phone, at 360 and 390 px, by touch. Written by the
// test-hardening lane (swarm 4 Dec 2026, lane C run 6), next to the lane C file
// app-incidents-personas.test.mjs (kept as it is). Added here:
//   - the reporter's whole task from Now (Journey, the Incidents chip, the form, the receipt, Report another);
//   - the manager's whole task (review, raise an action, close as "actions raised"; after the owner marks it
//     done, record "did it work"); no row says who reported;
//   - offline: Send report and its Undo with no network, then a reload with no network;
//   - the five tiles and both lines against numbers worked out by hand from a log built here;
//   - a double tap on Start writes one "in progress" and never "done";
//   - a ward nurse does not see the site's reports;
//   - a clinical note is refused with where clinical incidents go (#304), and an equipment note still passes.
// Operations only, no clinical content kept. Synthetic data only: the example site is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // as in the other incidents tests
const WIDTHS = [360, 390];
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 864e5;

// ---------------------------------------------------------------- page helpers (as in app-incidents-personas.test.mjs)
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
const eventsOf = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole, e.data?.status ?? e.data?.reason ?? null]), subject);
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return { ok: true, out: await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }) }; } catch (e) { return { ok: false, code: e.code, message: e.message }; }
}, [name, input, role]);
const reportCount = (page) => page.evaluate(async () => (await window.ospeli.core.events({ type: ['incidents.reported'] })).length);

async function fillReport(page, { type = 'equipment', near = 'happened', place = 'ward-a1', when = 'now', immediate = 'out-of-use', note = null } = {}) {
  await tap(page, `[data-test="pick-type"] [data-pick="${type}"]`);
  await tap(page, `[data-test="pick-near"] [data-pick="${near}"]`);
  await page.selectOption('[data-test="pick-place"]', place);
  await tap(page, `[data-test="pick-when"] [data-pick="${when}"]`);
  if (immediate) await tap(page, `[data-test="pick-immediate"] [data-pick="${immediate}"]`);
  if (note != null) await page.fill('[data-test="note"]', note);
}
async function sendReport(page, opts = {}) {
  await fillReport(page, opts);
  assert.equal(await page.locator('[data-test="send"]').textContent(), 'Send report');
  await tap(page, '[data-test="send"]');
  await page.waitForSelector('[data-test="receipt"]', { timeout: 15000 });
  const ref = await page.locator('[data-test="receipt-ref"]').textContent();
  assert.match(ref, /^INC-\d{5}$/);
  return ref.toLowerCase();
}
// The manager's numbers as shown: five tiles and the open reports section.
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
const reviewCounts = async (page) => {
  const r = await cmd(page, 'ospeli_incidents_overview', {}, 'ops-manager');
  assert.ok(r.ok, r.message);
  return Object.fromEntries(r.out.kpis.map((k) => [k.id, k.value]));
};

// ---------------------------------------------------------------- 1. the reporter's whole task, from Now
for (const width of WIDTHS) {
  test(`reporter at ${width} px by touch: from Now to the form in two taps (Journey, Incidents), report, receipt with Undo, "Report another" gives an empty form; phone rules throughout`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/home' });
    try {
      await setRole(page, 'porter');
      await page.evaluate(() => { location.hash = '#/home'; });
      await page.waitForSelector('#dock [data-dock="journey"]');
      await page.locator('#dock [data-dock="journey"]').tap();
      const chip = page.locator('#main .journey a[data-module="incidents"]');
      await chip.waitFor({ timeout: 15000 });
      await chip.scrollIntoViewIfNeeded();
      await chip.tap();
      await page.waitForSelector('.mod-incidents[data-screen="report"] [data-test="send"]', { timeout: 15000 });
      assert.match(await page.locator('[data-test="not-clinical"]').textContent(), /Operations only.*clinical incident system/, 'the form says operations only before the note');
      assert.deepEqual(await phoneProblems(page), [], `${width} px: the form`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the form');
      const before = await reportCount(page);
      const t0 = Date.now();
      const id = await sendReport(page, { type: 'building', near: 'near', place: 'ward-a1', when: 'today', immediate: null, note: 'Ceiling tile loose by the lifts' });
      assert.ok(Date.now() - t0 < 60e3, 'reported in under a minute');
      assert.equal(await reportCount(page), before + 1, 'one report written');
      assert.deepEqual(await eventsOf(page, id), [['incidents.reported', 'porter', null]], 'one event, the role kept, no name');
      assert.ok(await page.locator('[data-test="receipt"] [data-test="undo"]').isVisible(), 'Undo is on the receipt');
      assert.deepEqual(await phoneProblems(page), [], `${width} px: the receipt`);
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll on the receipt');
      await tap(page, '[data-test="report-another"]');
      await page.waitForSelector('[data-test="send"]');
      assert.match(await page.locator('[data-test="send"]').textContent(), /Choose what happened/, 'the next report starts empty');
      assert.equal(await page.inputValue('[data-test="note"]'), '', 'the last note is not left in the form');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 2. the manager's whole task
for (const width of WIDTHS) {
  test(`operations manager at ${width} px by touch: review a new report, raise an action for the facilities technician, close as "actions raised"; after Mark done, record "did it work"; no row says who reported`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'cleaner');
      const id = await sendReport(page, { type: 'spill', near: 'happened', place: 'ward-a1', when: 'now', immediate: 'made-safe', note: 'Water on the floor by the sluice door' });
      await asRole(page, 'ops-manager', 'review');
      const k0 = await reviewCounts(page);
      const row = page.locator(`[data-test="incident-row"][data-id="${id}"].st-new`);
      await row.waitFor({ timeout: 15000 });
      // The row's own text (the review panel's pick lists, such as "Reported by mistake", left out).
      const txt = await row.evaluate((li) => { const c = li.cloneNode(true); c.querySelectorAll('details').forEach((d) => d.remove()); return c.textContent; });
      assert.ok(!/cleaner|by staff|reported by/i.test(txt), `the row does not say who reported: "${txt}"`);
      assert.deepEqual(await phoneProblems(page), [], `${width} px: the review screen`);
      await row.locator('[data-test="open-review"] > summary').tap();
      await row.locator('[data-test="pick-impact"] [data-pick="minor"]').tap();
      await row.locator('[data-test="pick-factors"] [data-pick="building"]').tap();
      await row.locator('[data-test="save-review"]').tap();
      await page.waitForSelector(`[data-test="incident-row"][data-id="${id}"].st-reviewed`, { timeout: 15000 });
      const r2 = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
      if (!(await r2.locator('[data-test="open-review"][open]').count())) await r2.locator('[data-test="open-review"] > summary').tap();
      await r2.locator('[data-test="action-title"]').fill('Fix the sluice door seal');
      await r2.locator('[data-test="action-owner"]').selectOption('estates-tech');
      await r2.locator('[data-test="raise-action"]').tap();
      await page.waitForFunction((i) => /1 open action of 1/.test(document.querySelector(`[data-test="incident-row"][data-id="${i}"]`)?.textContent || ''), id, { timeout: 15000 });
      const aid = await page.evaluate(async (i) => (await window.ospeli.core.events({ type: ['action.created'] })).find((e) => e.data?.sourceId === i)?.subject, id);
      assert.ok(aid, 'the action is raised from the report');
      const r3 = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
      if (!(await r3.locator('[data-test="pick-close"]').isVisible())) await r3.locator('[data-test="open-review"] > summary').tap();
      await r3.locator('[data-test="pick-close"] [data-pick="actions-raised"]').tap();
      await r3.locator('[data-test="close"]').tap();
      await page.waitForFunction((i) => !document.querySelector(`[data-test="incident-row"][data-id="${i}"]`), id, { timeout: 15000 });
      assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
      const k1 = await reviewCounts(page);
      assert.equal(k1['incidents-reported'], k0['incidents-reported'], 'closing as "actions raised" keeps the report counted');
      // The owner does the work (Start, wait, Mark done).
      await asRole(page, 'estates-tech', 'actions');
      const arow = page.locator(`[data-test="action-row"][data-id="${aid}"]`);
      await arow.waitFor({ timeout: 15000 });
      await arow.locator('[data-test="start"]').tap();
      const done = page.locator(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`);
      await done.waitFor({ timeout: 15000 });
      await page.waitForFunction((a) => !document.querySelector(`[data-test="action-row"][data-id="${a}"] [data-test="mark-done"]`)?.disabled, aid, { timeout: 15000 });
      await done.tap();
      await page.waitForSelector('[data-test="done-receipt"]', { timeout: 15000 });
      // The manager records whether it worked.
      await asRole(page, 'ops-manager', 'actions');
      const crow = page.locator(`[data-test="to-check"] [data-test="check-row"][data-id="${aid}"]`);
      await crow.waitFor({ timeout: 15000 });
      assert.deepEqual(await phoneProblems(page), [], `${width} px: the check step`);
      await crow.locator('[data-test="pick-check"] [data-pick="worked"]').tap();
      await crow.locator('[data-test="save-check"]').tap();
      await page.waitForFunction((a) => !document.querySelector(`[data-test="check-row"][data-id="${a}"]`), aid, { timeout: 15000 });
      const log = await eventsOf(page, aid);
      assert.deepEqual(log.map(([t, r, s]) => [t, r, s]), [['action.created', 'ops-manager', null], ['action.status', 'estates-tech', 'in-progress'], ['action.status', 'estates-tech', 'done'], ['action.checked', 'ops-manager', null]], 'one event per step, each with its role');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 3. offline: Send and Undo, then an offline reload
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
test('at 360 px with no network: a report sent and taken back with Undo stays taken back after a reload with no network, and is counted nowhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, path: '#/incidents' });
  try {
    await asRole(page, 'porter');
    await takeOffline(page, context);
    await reloadOffline(page);
    const k0 = await reviewCounts(page);
    await asRole(page, 'porter', 'report');
    const id = await sendReport(page, { type: 'move-held-up', near: 'happened', place: 'ward-a1', when: 'now', immediate: null });
    await tap(page, '[data-test="receipt"] [data-test="undo"]');
    await page.waitForSelector('[data-test="undone"]', { timeout: 15000 });
    const log = await eventsOf(page, id);
    assert.deepEqual(log, [['incidents.reported', 'porter', null], ['incidents.closed', 'porter', 'mistake']], 'both steps kept, each by the porter');
    await reloadOffline(page);
    assert.deepEqual(await eventsOf(page, id), log, 'the same log after the offline reload');
    assert.deepEqual(await reviewCounts(page), k0, 'every number as before the slip');
    await asRole(page, 'ops-manager', 'review');
    assert.equal(await page.locator(`[data-test="incident-row"][data-id="${id}"]`).count(), 0, 'not on the manager\'s list');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  } finally { await context.close(); }
});

// ---------------------------------------------------------------- 4. the numbers from a log built by hand
// A fresh site with no incidents, risks or actions, then the events below. The expected tiles are worked
// out by hand in the comments, not by any code, so a slip in the module's counting shows here.
test('at 360 px the five tiles, the open reports line and the actions counts equal numbers worked out by hand from a log built here', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 780, touch: true, clock: CLOCK, path: '#/home' });
  try {
    await page.evaluate(async ({ HOUR, DAY }) => {
      const { generateHospital, currentHour } = await import('./core/generator.js');
      const core = window.ospeli.core; await core.reset();
      const { entities, events, meta } = generateHospital({ end: currentHour(Date.parse(core.now())), modules: false });
      await core.putEntities(entities, 'system', 'example site, test');
      await core.appendEvents(events.filter((e) => !/^(incidents|action)\./.test(e.type)), 'system', 'no incidents, risks or actions');
      await core.setMeta('synthetic', true); await core.setMeta('generator', meta); await core.setMeta('setup', 'done');
      const now = Date.parse(core.now());
      const offset = entities.find((e) => e.type === 'site' && Number.isFinite(e.utcOffsetMinutes))?.utcOffsetMinutes ?? 0;
      const day = (ms) => new Date(ms + offset * 60e3).toISOString().slice(0, 10);
      const at = (ms) => new Date(ms).toISOString();
      const rep = (id, t, nearMiss) => ({ type: 'incidents.reported', subject: id, actorRole: 'porter', at: at(t), data: { type: 'equipment', nearMiss, placeId: 'ward-a1', immediate: [] } });
      const rev = (id, t) => ({ type: 'incidents.reviewed', subject: id, actorRole: 'ops-manager', at: at(t), data: { impact: 'minor', factors: ['equipment'] } });
      const list = [
        // Reports in the last 30 days: 90001 (happened, reviewed after 2 h), 90002 (near miss, reviewed after 7 h, closed
        // "actions raised"), 90003 (near miss, not reviewed). 90004 is closed as a mistake: not counted. 90005 is 40 days old.
        rep('inc-90001', now - 10 * DAY, false), rev('inc-90001', now - 10 * DAY + 2 * HOUR),
        rep('inc-90002', now - 5 * DAY, true), rev('inc-90002', now - 5 * DAY + 7 * HOUR),
        { type: 'incidents.closed', subject: 'inc-90002', actorRole: 'ops-manager', at: at(now - 4 * DAY), data: { reason: 'actions-raised' } },
        rep('inc-90003', now - 3 * DAY, true),
        rep('inc-90004', now - 2 * DAY, false),
        { type: 'incidents.closed', subject: 'inc-90004', actorRole: 'porter', at: at(now - 2 * DAY + 60e3), data: { reason: 'mistake' } },
        rep('inc-90005', now - 40 * DAY, false), rev('inc-90005', now - 39 * DAY),
        // Actions: 90001 open, due 3 days ago (overdue); 90002 in progress, due in 5 days; 90003 done.
        { type: 'action.created', subject: 'act-90001', actorRole: 'ops-manager', at: at(now - 4 * DAY), data: { title: 'Replace the stand', ownerRole: 'estates-tech', dueDate: day(now - 3 * DAY), sourceKind: 'incident', sourceId: 'inc-90002' } },
        { type: 'action.created', subject: 'act-90002', actorRole: 'ops-manager', at: at(now - 9 * DAY), data: { title: 'Check the other stands', ownerRole: 'estates-tech', dueDate: day(now + 5 * DAY), sourceKind: 'incident', sourceId: 'inc-90001' } },
        { type: 'action.status', subject: 'act-90002', actorRole: 'estates-tech', at: at(now - 8 * DAY), data: { status: 'in-progress' } },
        { type: 'action.created', subject: 'act-90003', actorRole: 'ops-manager', at: at(now - 9 * DAY), data: { title: 'Label the stand', ownerRole: 'estates-tech', sourceKind: 'incident', sourceId: 'inc-90001' } },
        { type: 'action.status', subject: 'act-90003', actorRole: 'estates-tech', at: at(now - 8 * DAY), data: { status: 'in-progress' } },
        { type: 'action.status', subject: 'act-90003', actorRole: 'estates-tech', at: at(now - 8 * DAY + HOUR), data: { status: 'done' } },
        // Risks: 90001's review fell due 15 days ago and was done 16 days ago (on time; the next is in 10 days,
        // after the period). 90002's review fell due 5 days ago and was never done (missed).
        { type: 'incidents.risk-added', subject: 'rsk-90001', actorRole: 'ops-manager', at: at(now - 25 * DAY), data: { title: 'Lift doors close fast', category: 'equipment', ownerRole: 'ops-manager', likelihood: 3, impact: 2, reviewBy: day(now - 15 * DAY) } },
        { type: 'incidents.risk-reviewed', subject: 'rsk-90001', actorRole: 'ops-manager', at: at(now - 16 * DAY), data: { likelihood: 2, impact: 2, reviewBy: day(now + 10 * DAY) } },
        { type: 'incidents.risk-added', subject: 'rsk-90002', actorRole: 'ops-manager', at: at(now - 20 * DAY), data: { title: 'Stores run short at night', category: 'supplies', ownerRole: 'ops-manager', likelihood: 2, impact: 3, reviewBy: day(now - 5 * DAY) } },
      ];
      await core.appendEvents(list, 'system', 'hand-built incidents log');
    }, { HOUR, DAY });
    await asRole(page, 'ops-manager', 'review');
    await page.waitForSelector('.mod-incidents [data-test="kpis"] [data-kpi="incidents-risks-reviewed-on-time"]');
    const shown = await readReview(page);
    assert.deepEqual(shown.tiles, {
      'incidents-reported': { value: '3', n: null }, // 90001, 90002, 90003
      'incidents-near-miss-share': { value: '67 %', n: 'n = 3' }, // 2 of 3
      'incidents-median-hours-to-review': { value: '4.5', n: 'n = 3' }, // 2 h and 7 h
      'incidents-actions-overdue-share': { value: '50 %', n: 'n = 2' }, // 1 of 2 open
      'incidents-risks-reviewed-on-time': { value: '50 %', n: 'n = 2' }, // 1 of 2 reviews due
    }, 'each tile equals the hand count');
    assert.equal(shown.heading, 'Open reports (3)', '90001, 90003 and 90005 are open');
    assert.match(shown.line, /^1 waits for review/, 'only 90003 is new');
    assert.ok(shown.line.endsWith('1 action is overdue of 2 open.'), `actions line: "${shown.line}"`);
    await asRole(page, 'ops-manager', 'actions');
    assert.deepEqual([await page.locator('[data-test="actions-open"]').textContent(), await page.locator('[data-test="actions-overdue"]').textContent()], ['2', '1'], 'every open action: 2, 1 overdue');
    assert.equal(await page.locator('[data-test="to-check"] [data-test="check-row"][data-id="act-90003"]').count(), 1, 'the done action waits for "did it work"');
    await asRole(page, 'estates-tech', 'actions');
    assert.deepEqual([await page.locator('[data-test="actions-open"]').textContent(), await page.locator('[data-test="actions-overdue"]').textContent()], ['2', '1'], 'the technician\'s own: 2, 1 overdue');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

// ---------------------------------------------------------------- 5. a double tap on Start
for (const width of WIDTHS) {
  test(`facilities technician at ${width} px: a double tap on Start (250 ms) writes one "in progress" and never "done"; a tap on Mark done in its first 2 s does nothing`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK, path: '#/incidents' });
    try {
      await asRole(page, 'estates-tech', 'actions');
      const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
      await row.waitFor({ timeout: 15000 });
      const aid = await row.getAttribute('data-id');
      const open0 = await page.locator('[data-test="actions-open"]').textContent();
      await row.locator('[data-test="start"]').scrollIntoViewIfNeeded();
      const b = await row.locator('[data-test="start"]').boundingBox();
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await page.waitForTimeout(250);
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      const done = page.locator(`[data-test="action-row"][data-id="${aid}"] [data-test="mark-done"]`);
      await done.waitFor({ timeout: 15000 });
      await done.tap({ force: true }).catch(() => {}); // a quick third tap, meant to look, on Mark done itself
      await page.waitForTimeout(2600);
      const steps = (await eventsOf(page, aid)).filter(([t]) => t === 'action.status').map(([, , s]) => s);
      assert.deepEqual(steps, ['in-progress'], 'one "in progress", never "done"');
      assert.match(await page.locator(`[data-test="action-row"][data-id="${aid}"]`).textContent(), /in progress/);
      assert.equal(await page.locator('[data-test="actions-open"]').textContent(), open0, 'still open');
      assert.equal(await page.locator('[data-test="done-receipt"]').count(), 0, 'nothing was marked done');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// ---------------------------------------------------------------- 6. a ward nurse does not see the site's reports
test('ward nurse at 390 px: no review or risk screen, the review address falls back to the form, the list command is refused, and no other report\'s note is on any of her screens', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/incidents' });
  try {
    const all = await cmd(page, 'ospeli_incidents_list', { status: 'all', limit: 500 }, 'ops-manager');
    assert.ok(all.ok, all.message);
    const notes = all.out.incidents.map((x) => x.note).filter((n) => typeof n === 'string' && n.length >= 12);
    assert.ok(notes.length > 0, 'the example site has notes to leak');
    await asRole(page, 'ward-nurse');
    assert.deepEqual(await page.locator('.mod-incidents .inc-tabs a').evaluateAll((as) => as.map((a) => a.dataset.screen)), ['report', 'actions']);
    await page.evaluate(() => { location.hash = '#/incidents/review'; });
    await page.waitForFunction(() => document.querySelector('.mod-incidents')?.dataset.screen === 'report', null, { timeout: 15000 });
    assert.equal(await page.locator('[data-test="incident-row"]').count(), 0, 'no report rows');
    for (const name of ['ospeli_incidents_list', 'ospeli_incidents_overview']) {
      const r = await cmd(page, name, name === 'ospeli_incidents_list' ? { status: 'all' } : {}, 'ward-nurse');
      const leaked = r.ok ? notes.filter((n) => JSON.stringify(r.out).includes(n)) : [];
      assert.ok(!r.ok || (leaked.length === 0 && !(r.out.incidents || []).length), `${name} as ward nurse: ${r.ok ? `answered with ${(r.out.incidents || []).length} reports, ${leaked.length} notes` : 'refused'}`);
    }
    for (const screen of ['report', 'actions']) {
      await asRole(page, 'ward-nurse', screen);
      const text = await page.locator('.mod-incidents').textContent();
      assert.deepEqual(notes.filter((n) => text.includes(n)), [], `no other report's note on ${screen}`);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

// ---------------------------------------------------------------- 7. clinical text in the note (#304)
test('reporter at 390 px: a clinical note is refused with where clinical incidents go, nothing is kept, the form is kept to fix; an equipment note still sends (#304)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/incidents' });
  try {
    await asRole(page, 'ward-nurse');
    const before = await reportCount(page);
    const clinical = [
      'Wrong dose of insulin given to patient, blood sugar dropped',
      'Patient in bed 12 fell and hit head, sent for CT scan',
      'Pressure ulcer found on admission',
      'Patient given the wrong tablets at lunch',
      'Bed 7 patient bleeding from the drip site',
    ];
    await fillReport(page, { type: 'other', near: 'happened', place: 'ward-a1', when: 'now', immediate: null });
    for (const note of clinical) {
      await page.fill('[data-test="note"]', note);
      await tap(page, '[data-test="send"]');
      const toast = page.locator('#toast');
      await page.waitForFunction(() => /clinical incident system/i.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 15000 })
        .catch(() => assert.fail(`DEFECT: "${note}" was not refused with where clinical incidents go`));
      assert.match(await toast.textContent(), /Not saved\..*clinical/i);
      assert.equal(await page.locator('[data-test="receipt"]').count(), 0, `no receipt for "${note}"`);
      assert.equal(await reportCount(page), before, `nothing kept for "${note}"`);
      assert.equal(await page.inputValue('[data-test="note"]'), note, 'the note is kept to fix');
      await page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; });
    }
    // The same through the command, as an agent or another screen would send it.
    for (const note of clinical) {
      const r = await cmd(page, 'ospeli_incidents_report', { type: 'other', nearMiss: false, placeId: 'ward-a1', when: 'now', immediate: [], note }, 'ward-nurse');
      assert.ok(!r.ok && /clinical incident system/.test(r.message), `the command refuses "${note}"`);
    }
    // Equipment words are not clinical.
    await page.fill('[data-test="note"]', 'CT scanner room door sticks; bed lift slow');
    await tap(page, '[data-test="send"]');
    await page.waitForSelector('[data-test="receipt"]', { timeout: 15000 });
    assert.equal(await reportCount(page), before + 1);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
