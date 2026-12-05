// IT, digital and cyber (module it, area D3, issue ospeli/ospeli#299): what the first tests
// (app-it.test.mjs, it.test.mjs) leave out, written by the test-hardening lane (swarm lane C run 3,
// 4 Dec 2026). On a touch phone at 360 and 390 px:
//   - offline: the IT service desk picks up and fixes a report with no network, reloads with no
//     network, and the work is still there; the IT and digital lead records a security check with gaps
//     and raises its follow-up with no network, reloads, and both are still there. The app stays usable.
//   - a way back from each persona's main action, on the screen: the desk's "Pick up" (Hand back,
//     "Started by mistake"), the desk's "Fixed", a member of staff's report sent by mistake, the lead's
//     security check recorded by mistake and a follow-up raised by mistake. Where the screen offers no
//     way back the test stays red: that is the defect, named in the assertion.
//   - every number on the lead's measures and guide and on the desk's queue tiles equals a recount made
//     here from the stored event log, after a working afternoon of reports, pick-ups, a hand back, fixes,
//     checks and follow-ups (one dropped), with the guide on and then off.
//   - the lead's whole task on a phone: record a check with gaps for one ward, raise the follow-up with an
//     owner and a due date, see it started, done and checked "Worked", the measure and the guide move, and
//     the desk queue is one tap away; phone rules hold on every step.
//
// The recount reads the stored events (core.events) only. Nothing from the module's logic.js or
// commands.js, nor core/tasks.js or core/actions.js, is used: the rules are re-stated here from the
// measure definitions shown on the screen ("How it is counted"), so a slip in the module shows as a
// difference.
//
// Picks only, roles only: no names, no patient or staff details. Synthetic data only: the example
// hospital is fictional.
//
// Lane B run 6 (#299), when the module got its synthetic history (the Critic's and panel's blocker: a
// cold open had an empty queue): a fresh example hospital now holds about a month of IT reports, three
// of them open, and a few security checks with no gaps. Each assertion that took an empty start for
// granted is now made against what was there before the test's own taps (a baseline from the same
// stored log), and a record is the test's own (the newest), never the first in the log. No assertion is
// dropped or loosened. The recount also knows the sixth kind (a suspicious email) and a check taken back
// (it.check-withdrawn), as the definitions on the screen now say.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const WIDTHS = [360, 390];
const UI = 8000; // how long a person's next step may take to appear
const MIN = 60e3;
const HOUR = 36e5;
const DAY = 864e5;
const URGENT = 'Cannot work at all';
const PROBLEM_KINDS = ['it-login', 'it-printer', 'it-network', 'it-device', 'it-app', 'it-suspicious'];
const netNoise = (e) => /net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e);

// ---------------------------------------------------------------- page helpers
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
async function must(page, name, input, role) {
  const out = await run(page, name, input, role);
  assert.equal(out.status, 'done', `${role} ${name} ${JSON.stringify(input)}: ${out.message || JSON.stringify(out)}`);
  return out;
}
const typed = (page, types) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, at: e.at, data: e.data || {} })), types);

async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/it/${screen}` : '#/it';
  await page.evaluate((target) => {
    const x = document.querySelector('.mod-it');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/it/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.mod-it');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const ready = (page, mark) => page.waitForSelector(`.mod-it [data-test="${mark}"]`, { timeout: UI });
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-it button, .mod-it a, .mod-it summary, .mod-it select, .mod-it input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${(el.textContent || el.id).trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-it *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
// The offline copy in charge: the service worker controls the page (reload until it does).
async function offlineCopyReady(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  for (let i = 0; i < 5 && !(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))); i++) {
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  }
  assert.ok(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'the offline copy is in charge');
}
async function reloadOffline(page) {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  assert.equal(await page.evaluate(() => navigator.onLine), false, 'still no network');
}
// Wait until the log has more events of these types than before; returns the new ones.
async function newEvents(page, types, before, { timeout = UI } = {}) {
  const ok = await waitUntil(page, async ([t, n]) => (await window.ospeli.core.events({ type: t })).length > n, [types, before.length], { timeout }).catch(() => false);
  return ok ? (await typed(page, types)).slice(before.length) : [];
}
// A way back offered on the screen near a record (or in the toast): a button with one of these words.
// Returns the locator, or null when the screen offers none within UI ms.
async function wayBack(page, scope, words) {
  const pick = () => scope.getByRole('button', { name: words }).or(page.locator('#toast').getByRole('button', { name: words })).first();
  const t0 = Date.now();
  while (Date.now() - t0 < UI) {
    const b = pick();
    if (await b.count() && await b.isVisible().catch(() => false)) return b;
    await page.waitForTimeout(200);
  }
  return null;
}
// After a way back is tapped, a reason may be asked for: pick it, then save if a button asks.
async function pickReasonAndSave(page, scope, reason, types, before) {
  const sel = scope.locator('select').filter({ has: page.locator(`option:text-is("${reason}")`) }).first();
  if (await sel.count()) await sel.selectOption({ label: reason });
  const btn = scope.getByRole('button', { name: reason }).or(scope.getByRole('radio', { name: reason })).first();
  if (await btn.count()) await btn.tap();
  let got = await newEvents(page, types, before, { timeout: 1500 });
  if (got.length) return got;
  const save = scope.getByRole('button', { name: /^(save|confirm|done|ok|undo|cancel( the)? report|withdraw|take (it )?back|drop|hand back|open (it )?again|re-?open)\b/i }).last();
  if (await save.count()) await save.tap();
  got = await newEvents(page, types, before);
  return got;
}
const kpiText = (page, id) => page.locator(`[data-kpi="${id}"] > b`).textContent();

// ---------------------------------------------------------------- the independent recount
// Re-stated from the definitions on the screen:
//   Open IT problem reports: reports waiting or being worked on now; fixed and cancelled left out.
//   Time to pick up: reports picked up in the period, median minutes from the report to the pick-up
//     (handed back and picked up again: to the later pick-up), rounded to a whole minute.
//   Time to fix: reports fixed in the period, median hours from the report to "Fixed", one decimal.
//   "Cannot work at all" picked up in time: of those reports made in the period, picked up within
//     30 minutes over those picked up or still waiting past 30 minutes; cancelled before pick-up and
//     still waiting inside the window left out. A whole percent.
//   Security checks with gaps that have a follow-up: checks with "Gaps found" in the period with at least
//     one follow-up action (from that check) not dropped, over checks with gaps. A whole percent.
// The guide: a "Cannot work at all" report waiting more than 30 minutes; 3 or more open reports of one
//   problem at one place in 24 hours; a check with gaps with no follow-up open, in progress or done.
// The queue tiles: open, waiting, "cannot work" (open reports marked "Cannot work at all"), longest wait.
// The period: the last 28 days up to now.
const LOG_TYPES = ['task.requested', 'task.started', 'task.released', 'task.completed', 'task.cancelled', 'task.prioritised',
  'it.check-recorded', 'it.check-withdrawn', 'it.guide-set', 'action.created', 'action.status', 'action.checked', 'action.source-linked'];
const storedLog = (page) => page.evaluate(async (types) => ({
  events: (await window.ospeli.core.events({ type: types })).map((e) => ({ type: e.type, subject: e.subject, at: e.at, actorRole: e.actorRole, data: e.data || {} })),
  now: new Date(Date.now()).toISOString(),
}), LOG_TYPES);

function recount({ events, now }) {
  const reports = new Map(); const checks = new Map(); const actions = new Map();
  let guideOn = true;
  for (const e of events) {
    const d = e.data; const r = reports.get(e.subject);
    const live = r && (r.state === 'waiting' || r.state === 'started');
    switch (e.type) {
      case 'task.requested':
        if (PROBLEM_KINDS.includes(d.kind) && !reports.has(e.subject)) reports.set(e.subject, { id: e.subject, kind: d.kind, place: d.locationId, urgency: d.detail, at: Date.parse(e.at), state: 'waiting', pickedAt: null, fixedAt: null });
        break;
      case 'task.started': if (live && r.state === 'waiting') Object.assign(r, { state: 'started', pickedAt: Date.parse(e.at) }); break;
      case 'task.released': if (live && r.state === 'started') Object.assign(r, { state: 'waiting', pickedAt: null }); break;
      case 'task.completed': if (live) Object.assign(r, { state: 'fixed', fixedAt: Date.parse(e.at), pickedAt: r.pickedAt ?? Date.parse(e.at) }); break;
      case 'task.cancelled': if (live) r.state = 'cancelled'; break;
      case 'it.check-recorded': if (!checks.has(e.subject)) checks.set(e.subject, { id: e.subject, result: d.result, at: Date.parse(e.at) }); break;
      case 'it.check-withdrawn': if (checks.has(e.subject)) checks.get(e.subject).withdrawn = true; break;
      case 'it.guide-set': guideOn = d.on; break;
      case 'action.created': actions.set(e.subject, { id: e.subject, from: d.sourceKind === 'audit' ? [d.sourceId] : [], status: 'open' }); break;
      case 'action.source-linked': if (actions.has(e.subject) && d.kind === 'audit') actions.get(e.subject).from.push(d.id); break;
      case 'action.status': if (actions.has(e.subject)) actions.get(e.subject).status = d.status; break;
      default: break;
    }
  }
  const t = Date.parse(now); const since = t - 28 * DAY;
  const inP = (x) => x != null && x >= since && x < t;
  const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const all = [...reports.values()];
  const open = all.filter((r) => r.state === 'waiting' || r.state === 'started');
  const waiting = open.filter((r) => r.state === 'waiting');
  const picked = all.filter((r) => inP(r.pickedAt)).map((r) => (r.pickedAt - r.at) / MIN);
  const fixed = all.filter((r) => r.state === 'fixed' && inP(r.fixedAt)).map((r) => (r.fixedAt - r.at) / HOUR);
  let num = 0; let den = 0;
  for (const r of all) {
    if (r.urgency !== URGENT || !inP(r.at)) continue;
    if (r.pickedAt != null) { den += 1; if (r.pickedAt <= r.at + 30 * MIN) num += 1; continue; }
    if (r.state === 'cancelled') continue;
    if (t > r.at + 30 * MIN) den += 1;
  }
  for (const [id, c] of [...checks]) if (c.withdrawn) checks.delete(id); // taken back: left out of every count
  const followUps = (c) => [...actions.values()].filter((a) => a.from.includes(c.id));
  const gaps = [...checks.values()].filter((c) => c.result === 'gaps' && inP(c.at));
  const covered = gaps.filter((c) => followUps(c).some((a) => a.status !== 'dropped')).length;
  const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
  const fixedMedian = median(fixed);
  const pickMedian = median(picked);
  const guide = [];
  if (guideOn) {
    const late = waiting.filter((r) => r.urgency === URGENT && t - r.at > 30 * MIN).map((r) => r.id);
    if (late.length) guide.push({ rule: 'urgent-waiting', refs: late });
    const groups = new Map();
    for (const r of open) if (t - r.at <= 24 * HOUR) groups.set(`${r.kind}|${r.place}`, [...(groups.get(`${r.kind}|${r.place}`) || []), r.id]);
    for (const ids of groups.values()) if (ids.length >= 3) guide.push({ rule: 'repeat-place', refs: ids });
    const bare = [...checks.values()].filter((c) => c.result === 'gaps' && !followUps(c).some((a) => ['open', 'in-progress', 'done'].includes(a.status))).map((c) => c.id);
    if (bare.length) guide.push({ rule: 'gaps-no-action', refs: bare });
  }
  return {
    kpis: {
      'it-open-reports': { value: open.length, unit: 'reports' },
      'it-minutes-to-pickup': { value: pickMedian == null ? null : Math.round(pickMedian), unit: 'minutes', n: picked.length },
      'it-hours-to-fix': { value: fixedMedian == null ? null : Math.round(fixedMedian * 10) / 10, unit: 'hours', n: fixed.length },
      'it-urgent-picked-up': { value: pct(num, den), unit: '%', num, den },
      'it-gaps-with-action': { value: pct(covered, gaps.length), unit: '%', num: covered, den: gaps.length },
    },
    queue: { open: open.length, waiting: waiting.length, cannotWork: open.filter((r) => r.urgency === URGENT).length,
      longestWait: waiting.length ? Math.max(...waiting.map((r) => (t - r.at) / MIN)) : null },
    checks: Object.fromEntries([...checks.values()].map((c) => [c.id, { open: followUps(c).filter((a) => a.status === 'open' || a.status === 'in-progress').length, done: followUps(c).filter((a) => a.status === 'done').length }])),
    guideOn, guide,
  };
}
const shown = (k) => (k.value == null ? 'None yet' : k.unit === '%' ? `${k.value}%` : `${k.value} ${k.unit}`);
function waitWords(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const hrs = Math.floor(m / 60);
  if (hrs < 48) return `${hrs} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(hrs / 24)} d ${hrs % 24} h`;
}

// A working afternoon, made through the same commands the screens use, as the people would, with the
// clock moved on between steps. Returns the ids.
async function workingAfternoon(page) {
  const nurse = 'ward-nurse'; const desk = 'it-desk'; const lead = 'it-lead';
  const ff = (m) => page.clock.fastForward(m * MIN);
  const r1 = (await must(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, nurse)).taskId;
  const r2 = (await must(page, 'ospeli_tasks_request', { kind: 'it-app', locationId: 'ward-a2', detail: 'Can wait' }, nurse)).taskId;
  const r3 = (await must(page, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a3', detail: URGENT, priority: 'urgent' }, nurse)).taskId;
  await ff(12);
  await must(page, 'ospeli_tasks_start', { taskId: r1 }, desk);                            // in time
  await ff(40);
  await must(page, 'ospeli_tasks_start', { taskId: r3 }, desk);                            // late
  await ff(5);
  await must(page, 'ospeli_tasks_release', { taskId: r3, reason: 'Called to an urgent job' }, desk);
  await ff(10);
  await must(page, 'ospeli_tasks_start', { taskId: r3 }, desk);                            // counts to this pick-up
  await ff(60);
  await must(page, 'ospeli_tasks_complete', { taskId: r1 }, desk);
  await ff(3);
  const r4 = (await must(page, 'ospeli_tasks_request', { kind: 'it-login', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, nurse)).taskId;
  const r5 = (await must(page, 'ospeli_tasks_request', { kind: 'it-device', locationId: 'ward-a2', detail: 'Can work, but slowly' }, nurse)).taskId;
  const r6 = (await must(page, 'ospeli_tasks_request', { kind: 'it-app', locationId: 'ward-a3', detail: 'Can wait' }, nurse)).taskId;
  await must(page, 'ospeli_tasks_cancel', { taskId: r6, reason: 'Asked for by mistake' }, nurse);
  const c1 = (await must(page, 'ospeli_it_check_record', { area: 'patching', result: 'gaps', placeId: 'ward-a1' }, lead)).checkId;
  const c2 = (await must(page, 'ospeli_it_check_record', { area: 'backups', result: 'gaps' }, lead)).checkId;
  const c3 = (await must(page, 'ospeli_it_check_record', { area: 'screen-lock', result: 'ok' }, lead)).checkId;
  const a1 = (await must(page, 'ospeli_actions_create', { title: 'Patch the computers that missed updates', ownerRole: 'it-desk', source: { kind: 'audit', id: c1 }, placeId: 'ward-a1' }, lead)).actionId;
  const a2 = (await must(page, 'ospeli_actions_create', { title: 'Run a test restore of the backups', ownerRole: 'it-desk', source: { kind: 'audit', id: c2 } }, lead)).actionId;
  await must(page, 'ospeli_actions_status', { actionId: a2, status: 'dropped', reason: 'Not possible now' }, lead);
  await ff(42);
  await must(page, 'ospeli_tasks_complete', { taskId: r3 }, desk);
  return { r1, r2, r3, r4, r5, r6, c1, c2, c3, a1, a2 };
}

// ---------------------------------------------------------------- offline: the desk
for (const width of WIDTHS) {
  test(`at ${width} px the IT service desk picks up and fixes a report with no network, and the work survives reloads with no network`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    await offlineCopyReady(page);
    const base = recount(await storedLog(page)).queue; // the example hospital's own open reports
    const r = (await must(page, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, 'ward-nurse')).taskId;
    await context.setOffline(true);
    await reloadOffline(page);
    await asRole(page, 'it-desk', 'queue');
    await ready(page, 'queue');
    const row = () => page.locator(`[data-task="${r}"]`);
    const startedBefore = await typed(page, ['task.started']);
    await row().locator('[data-cmd="ospeli_tasks_start"]').tap();
    const started = await newEvents(page, ['task.started'], startedBefore);
    assert.equal(started.length, 1, 'picked up with no network');
    assert.equal(started[0].subject, r);
    assert.equal(started[0].actorRole, 'it-desk');
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-started'), r);
    const log1 = await typed(page, LOG_TYPES);
    const age1 = await row().locator('[data-test="age"]').textContent();

    await reloadOffline(page);
    await ready(page, 'queue');
    assert.equal(await page.locator('.mod-it').getAttribute('data-role'), 'it-desk', 'the role is kept');
    assert.equal(await page.locator('.mod-it').getAttribute('data-screen'), 'queue', 'the desk is back on its queue');
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-started'), r, { timeout: UI });
    assert.match(age1, /Being worked on/);
    assert.match(await row().locator('[data-test="age"]').textContent(), /Being worked on/, 'still being worked on after the reload');
    assert.deepEqual(await typed(page, LOG_TYPES), log1, 'the stored log is the same after the reload');
    assert.equal(await page.locator('[data-test="open-count"]').textContent(), String(base.open + 1));

    // Still usable with no network: Fixed works, and that too survives a reload.
    const fixed = row().locator('[data-cmd="ospeli_tasks_complete"]');
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled === false, r, { timeout: UI });
    await fixed.tap();
    await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), r, { timeout: UI });
    await reloadOffline(page);
    await ready(page, 'queue');
    await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), r, { timeout: UI });
    assert.equal(await page.locator('[data-test="open-count"]').textContent(), String(base.open));
    const done = (await typed(page, ['task.completed'])).filter((e) => e.subject === r);
    assert.equal(done.length, 1, 'fixed once, kept after the reload');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !netNoise(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- offline: the lead
for (const width of WIDTHS) {
  test(`at ${width} px the IT and digital lead records a check with gaps and raises its follow-up with no network, and both survive a reload with no network`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    await offlineCopyReady(page);
    await context.setOffline(true);
    await reloadOffline(page);
    await asRole(page, 'it-lead', 'checks');
    await ready(page, 'record-check');
    const checksBefore = await typed(page, ['it.check-recorded']);
    const actsBefore = await typed(page, ['action.created']);
    await page.locator('#it-area').selectOption('backups');
    await page.locator('#it-check-place').selectOption('ward-a2');
    await page.locator('[data-result="gaps"]').tap();
    await page.locator('[data-cmd="ospeli_it_check_record"]').tap();
    await ready(page, 'raise');
    await page.locator('[data-cmd="ospeli_actions_create"]').tap();
    await page.waitForFunction(() => document.querySelector('[data-kpi="it-gaps-with-action"] > b')?.textContent === '100%', null, { timeout: UI });
    const checks = (await typed(page, ['it.check-recorded'])).slice(checksBefore.length);
    const acts = (await typed(page, ['action.created'])).slice(actsBefore.length);
    assert.equal(checks.length, 1, 'the check is saved with no network');
    assert.deepEqual(checks[0].data, { area: 'backups', result: 'gaps', placeId: 'ward-a2' });
    assert.equal(acts.length, 1, 'the follow-up is saved with no network');
    assert.equal(acts[0].data.sourceId, checks[0].subject);
    const id = checks[0].subject;
    const log1 = await typed(page, LOG_TYPES);
    const rowText = await page.locator(`[data-check="${id}"]`).innerText();

    await reloadOffline(page);
    await ready(page, 'checks');
    assert.equal(await page.locator('.mod-it').getAttribute('data-role'), 'it-lead');
    await page.waitForSelector(`[data-check="${id}"] [data-action]`, { timeout: UI });
    assert.equal(await page.locator(`[data-check="${id}"]`).innerText(), rowText, 'the check and its follow-up read the same after the reload');
    assert.match(rowText, /Follow-ups: 1 open, 0 done/);
    assert.equal(await kpiText(page, 'it-gaps-with-action'), '100%');
    assert.deepEqual(await typed(page, LOG_TYPES), log1, 'the stored log is the same after the reload');
    // Still usable: the follow-up can be moved on with no network.
    await page.locator(`[data-check="${id}"] [data-test="action-done"]`).tap();
    await page.waitForFunction((c) => /Follow-ups: 0 open, 1 done/.test(document.querySelector(`[data-check="${c}"]`)?.textContent || ''), id, { timeout: UI });
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await context.setOffline(false);
    assert.deepEqual(errors.filter((e) => !netNoise(e)), []);
    await context.close();
  });
}

// ---------------------------------------------------------------- a way back from each main action (390 px)
test('the desk picks up the wrong report and hands it back as "Started by mistake": it waits in its old place and no pick-up is counted', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const a = (await must(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, 'ward-nurse')).taskId;
  const b = (await must(page, 'ospeli_tasks_request', { kind: 'it-app', locationId: 'ward-a2', detail: 'Can wait' }, 'ward-nurse')).taskId;
  await page.clock.fastForward(5 * MIN);
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  const order0 = await page.locator('.it-job').evaluateAll((els) => els.map((e) => e.dataset.task));
  assert.deepEqual(order0.filter((id) => id === a || id === b), [a, b], 'the urgent one before the one that can wait');
  const r0 = recount(await storedLog(page));
  await page.locator(`[data-task="${a}"] [data-cmd="ospeli_tasks_start"]`).tap();
  await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-started'), a);
  const relBefore = await typed(page, ['task.released']);
  const back = await wayBack(page, page.locator(`[data-task="${a}"]`), /hand back|undo/i);
  assert.ok(back, 'a way back after "Pick up" on the row');
  await back.tap();
  const got = await pickReasonAndSave(page, page.locator(`[data-task="${a}"]`), 'Started by mistake', ['task.released'], relBefore);
  assert.equal(got.length, 1, 'one hand back');
  assert.equal(got[0].subject, a);
  assert.deepEqual(got[0].data, { reason: 'Started by mistake' });
  await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-requested'), a, { timeout: UI });
  const order1 = await page.locator('.it-job').evaluateAll((els) => els.map((e) => e.dataset.task));
  assert.deepEqual(order1, order0, 'back in its old place');
  assert.match(await page.locator(`[data-task="${a}"] [data-test="age"]`).textContent(), /reported 5 min ago/, 'the wait is still counted from the report');
  // Both entries stay in the log; the measure counts no pick-up.
  assert.equal((await typed(page, ['task.started'])).filter((e) => e.subject === a).length, 1);
  const r = recount(await storedLog(page));
  assert.equal(r.kpis['it-minutes-to-pickup'].n, r0.kpis['it-minutes-to-pickup'].n, 'no pick-up counted for it');
  const desk = await run(page, 'ospeli_it_desk', { format: 'short' }, 'it-lead');
  assert.equal(desk.kpis.find((k) => k.id === 'it-minutes-to-pickup').value, r.kpis['it-minutes-to-pickup'].value);
  assert.equal(desk.queue.waiting, r0.queue.waiting);
  assert.equal(desk.queue.waiting, r.queue.waiting);
  assert.deepEqual(errors, []);
  await context.close();
});

test('DEFECT if red: the desk taps "Fixed" on the wrong report and the screen offers a way back', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const a = (await must(page, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: 'Can work, but slowly' }, 'ward-nurse')).taskId;
  await must(page, 'ospeli_tasks_start', { taskId: a }, 'it-desk');
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled === false, a, { timeout: UI });
  const r0 = recount(await storedLog(page));
  await page.locator(`[data-task="${a}"] [data-cmd="ospeli_tasks_complete"]`).tap();
  await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), a, { timeout: UI });
  const before = await typed(page, LOG_TYPES);
  const back = await wayBack(page, page.locator('#main'), /undo|not fixed|re-?open|open (it )?again|back to the queue/i);
  assert.ok(back, 'DEFECT: after "Fixed" the desk has no way back on the screen (no Undo, no reopen; core/task-commands.js has no command to reopen a completed task). A report marked fixed by mistake is gone from the queue and counts in "Time to fix".');
  await back.tap();
  await newEvents(page, LOG_TYPES, before);
  await page.waitForSelector(`[data-task="${a}"]`, { timeout: UI });
  assert.equal((await run(page, 'ospeli_it_desk', { format: 'short' }, 'it-lead')).queue.open, r0.queue.open, 'the report is open again');
  assert.equal(recount(await storedLog(page)).kpis['it-hours-to-fix'].n, r0.kpis['it-hours-to-fix'].n, 'and no fix is counted');
  assert.deepEqual(errors, []);
  await context.close();
});

test('DEFECT if red: a member of staff sends an IT report by mistake and the report screen offers a way to take it back', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'ward-nurse', 'report');
  await ready(page, 'step-what');
  const open0 = recount(await storedLog(page)).queue.open;
  await page.locator('[data-what="it-device"]').tap();
  await page.locator('#it-where').selectOption('ward-a1');
  await page.waitForSelector('[data-test="where-now"]');
  await page.locator('[data-urgency="1"]').tap();
  await ready(page, 'saved');
  await ready(page, 'open-here');
  const req = (await typed(page, ['task.requested'])).at(-1); // the nurse's own report, the newest
  const cancelBefore = await typed(page, ['task.cancelled']);
  const scope = page.locator('.mod-it');
  const back = await wayBack(page, scope, /undo|take (it )?back|withdraw|cancel|sent by mistake|asked for by mistake|not needed/i);
  assert.ok(back, 'DEFECT: after "Sent" the report screen offers no way to take the report back (ospeli_tasks_cancel allows it for the role that asked, with "Asked for by mistake", but the screen has no button). The desk is left to chase a report nobody needs.');
  await back.tap();
  const got = await pickReasonAndSave(page, scope, 'Asked for by mistake', ['task.cancelled'], cancelBefore);
  assert.equal(got.length, 1, 'one report taken back');
  assert.equal(got[0].subject, req.subject);
  assert.equal(got[0].actorRole, 'ward-nurse');
  await page.waitForFunction(() => !document.querySelector('[data-test="open-here"]'), null, { timeout: UI });
  assert.equal((await run(page, 'ospeli_it_desk', { format: 'short' }, 'it-lead')).queue.open, open0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('DEFECT if red: the lead records a security check by mistake and the screen offers a way back', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'it-lead', 'checks');
  await ready(page, 'record-check');
  // Meant "No gaps found", tapped "Gaps found".
  await page.locator('#it-area').selectOption('screen-lock');
  await page.locator('[data-result="gaps"]').tap();
  await page.locator('[data-cmd="ospeli_it_check_record"]').tap();
  await ready(page, 'raise');
  const allChecks = await typed(page, ['it.check-recorded']);
  const chk = allChecks.at(-1); // the lead's own check, the newest
  await page.waitForSelector('[data-rule="gaps-no-action"]', { timeout: UI });
  const before = await typed(page, LOG_TYPES);
  const row = page.locator(`[data-check="${chk.subject}"]`);
  const back = await wayBack(page, row, /undo|recorded (in error|by mistake)|withdraw|take (it )?back|remove|correct|wrong result/i);
  assert.ok(back, `DEFECT: a security check recorded by mistake (${chk.subject}, "Gaps found" instead of "No gaps found") has no way back: no Undo on the screen and no command to withdraw or correct it. It stays in "Security checks with gaps that have a follow-up" and the guide asks for a follow-up nobody needs.`);
  await back.tap();
  const got = await newEvents(page, LOG_TYPES, before);
  assert.ok(got.length >= 1, 'the way back is written to the log beside the check');
  assert.equal((await typed(page, ['it.check-recorded'])).length, allChecks.length, 'the check itself stays in the log');
  await page.waitForFunction(() => !document.querySelector('[data-rule="gaps-no-action"]'), null, { timeout: UI });
  assert.equal(await kpiText(page, 'it-gaps-with-action'), 'None yet', 'a check taken back is not counted');
  assert.deepEqual(errors, []);
  await context.close();
});

test('DEFECT if red: the lead raises a follow-up by mistake and drops it on the screen as "Raised by mistake"', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const c = (await must(page, 'ospeli_it_check_record', { area: 'leavers', result: 'gaps' }, 'it-lead')).checkId;
  await asRole(page, 'it-lead', 'checks');
  await page.waitForSelector(`[data-check="${c}"] [data-test="raise-open"]`, { timeout: UI });
  await page.locator(`[data-check="${c}"] [data-test="raise-open"]`).tap();
  await ready(page, 'raise');
  await page.locator('[data-cmd="ospeli_actions_create"]').tap();
  await page.waitForSelector(`[data-check="${c}"] [data-action]`, { timeout: UI });
  const [made] = await typed(page, ['action.created']);
  const before = await typed(page, ['action.status']);
  const row = page.locator(`[data-action="${made.subject}"]`);
  const back = await wayBack(page, row, /undo|drop|raised by mistake|take (it )?back|remove/i);
  assert.ok(back, 'DEFECT: a follow-up raised by mistake cannot be dropped on the IT screen (ospeli_actions_status allows "dropped" with "Raised by mistake", but the row offers only Started and Done). Marking it Done would count a follow-up that never happened.');
  await back.tap();
  const got = await pickReasonAndSave(page, row, 'Raised by mistake', ['action.status'], before);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0].data, { status: 'dropped', reason: 'Raised by mistake' });
  assert.equal(got[0].actorRole, 'it-lead');
  await page.waitForFunction(() => document.querySelector('[data-kpi="it-gaps-with-action"] > b')?.textContent === '0%', null, { timeout: UI });
  await page.waitForSelector('[data-rule="gaps-no-action"]', { timeout: UI });
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- every number on the screen equals a recount from the log
for (const width of WIDTHS) {
  test(`at ${width} px after a working afternoon, the lead's five measures, the guide and the check rows, and the desk's queue tiles, equal a recount from the stored log; guide on and off`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    const seeded = await storedLog(page);
    const ids = await workingAfternoon(page);
    await asRole(page, 'it-lead', 'checks');
    await ready(page, 'kpis');
    await page.waitForSelector(`[data-check="${ids.c1}"] [data-action]`, { timeout: UI });
    const log = await storedLog(page);
    const r = recount(log);
    // The afternoon as planned (so the recount is not trivially empty): what it added to the example
    // hospital's own history, both counted at the same moment.
    const r0 = recount({ events: seeded.events, now: log.now });
    const counts = (x) => [x.kpis['it-open-reports'].value, x.kpis['it-minutes-to-pickup'].n, x.kpis['it-hours-to-fix'].n, x.kpis['it-urgent-picked-up'].num, x.kpis['it-urgent-picked-up'].den, x.kpis['it-gaps-with-action'].num, x.kpis['it-gaps-with-action'].den];
    assert.deepEqual(counts(r).map((v, i) => v - counts(r0)[i]), [3, 2, 2, 1, 3, 1, 2]);
    for (const [id, k] of Object.entries(r.kpis)) assert.equal(await kpiText(page, id), shown(k), `${id} on the screen equals the recount`);
    // The module's own read says the same.
    const desk = await run(page, 'ospeli_it_desk', {}, 'it-lead');
    for (const k of desk.kpis) assert.equal(k.value, r.kpis[k.id].value, `${k.id}: the desk read equals the recount`);
    // Each check row's follow-up counts.
    for (const [cid, n] of Object.entries(r.checks)) {
      assert.match(await page.locator(`[data-check="${cid}"]`).innerText(), new RegExp(`Follow-ups: ${n.open} open, ${n.done} done`), `${cid} follow-up counts`);
    }
    // The guide's suggestions: the same rules, the same records.
    const rules = await page.locator('[data-test="guide"] [data-rule]').evaluateAll((els) => els.map((e) => ({ rule: e.dataset.rule, text: e.textContent })));
    assert.deepEqual(rules.map((x) => x.rule), r.guide.map((g) => g.rule), 'the guide shows the rules the recount finds');
    for (const g of r.guide) for (const ref of g.refs) assert.ok(rules.find((x) => x.rule === g.rule).text.includes(ref), `${g.rule} names ${ref}`);
    assert.deepEqual(r.guide.map((g) => g.rule), ['urgent-waiting', 'gaps-no-action']);
    assert.deepEqual(r.guide.find((g) => g.rule === 'gaps-no-action').refs, [ids.c2], 'a check whose only follow-up was dropped is bare again');
    assert.deepEqual(await phoneProblems(page), [], 'measures and guide: phone rules');

    // Guide off: no suggestion, the measures unchanged.
    await page.locator('[data-test="guide-switch"]').tap();
    await page.waitForFunction(() => /guide is off/.test(document.querySelector('[data-test="guide"]')?.textContent || ''), null, { timeout: UI });
    const r2 = recount(await storedLog(page));
    assert.equal(r2.guideOn, false);
    assert.equal(await page.locator('[data-test="guide"] [data-rule]').count(), 0);
    for (const [id, k] of Object.entries(r2.kpis)) assert.equal(await kpiText(page, id), shown(k), `${id} with the guide off`);

    // The desk's queue tiles.
    await asRole(page, 'it-desk', 'queue');
    await ready(page, 'queue');
    const tiles = await page.locator('.it-stats .stat').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('b').textContent])));
    const q = recount(await storedLog(page)).queue;
    assert.equal(tiles.open, String(q.open), 'open');
    assert.equal(tiles.waiting, String(q.waiting), 'waiting');
    assert.equal(tiles['cannot work'], String(q.cannotWork), 'cannot work');
    const near = [q.longestWait - 1, q.longestWait, q.longestWait + 1].map(waitWords);
    assert.ok(near.includes(tiles['longest wait']), `longest wait "${tiles['longest wait']}" is about ${waitWords(q.longestWait)}`);
    assert.equal(await page.locator('.it-job').count(), q.open, 'one row per open report');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// The desk's "cannot work" tile and the module's own read agree with the urgency people picked, also after
// a report that can wait has been moved to the front of the queue (ospeli_tasks_set_priority, for the lead).
test('DEFECT if red: at 390 px the desk\'s "cannot work" tile counts reports marked "Cannot work at all", not every report moved to the front', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await must(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, 'ward-nurse');
  const slow = (await must(page, 'ospeli_tasks_request', { kind: 'it-device', locationId: 'ward-a2', detail: 'Can work, but slowly' }, 'ward-nurse')).taskId;
  await must(page, 'ospeli_tasks_set_priority', { taskId: slow, priority: 'urgent' }, 'it-lead');
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  const q = recount(await storedLog(page)).queue;
  const read = await run(page, 'ospeli_it_desk', { format: 'short' }, 'it-desk');
  assert.equal(read.queue.cannotWork, q.cannotWork, 'the module\'s read equals the recount');
  const tile = await page.locator('.it-stats .stat').filter({ hasText: 'cannot work' }).locator('b').textContent();
  assert.equal(tile, String(q.cannotWork), `DEFECT: the queue tile "cannot work" shows ${tile} but ${q.cannotWork} open report(s) say "Cannot work at all": the tile counts priority "urgent" (core tasks_list counts.urgent), so a report moved to the front reads as "cannot work", and the module's own read (queue.cannotWork = ${read.queue.cannotWork}) disagrees with the screen.`);
  assert.deepEqual(errors, []);
  await context.close();
});

// ---------------------------------------------------------------- the lead's whole task on a phone
for (const width of WIDTHS) {
  test(`at ${width} px the IT and digital lead's whole task: a check with gaps for one ward, the follow-up with owner and due date, started, done and checked "Worked"; measure, guide and log move; the queue is one tap away`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    await asRole(page, 'it-lead');
    assert.equal(await page.locator('.mod-it').getAttribute('data-screen'), 'checks', 'the lead opens on the checks');
    await ready(page, 'checks');
    assert.equal(await page.locator('.it-check.r-gaps').count(), 0, 'no check with gaps yet');
    assert.equal(await kpiText(page, 'it-gaps-with-action'), 'None yet');
    // 1. The check: area, ward, result, save.
    const save = page.locator('[data-cmd="ospeli_it_check_record"]');
    assert.equal(await save.isDisabled(), true, 'nothing saved before an area and a result are picked');
    await page.locator('#it-area').selectOption('leavers');
    assert.match(await page.locator('[data-test="record-check"]').innerText(), /ISO\/IEC 27001:2022 Annex A 5\.18/, 'the basis is shown, as a basis only');
    await page.locator('#it-check-place').selectOption('ward-a2');
    await page.locator('[data-result="gaps"]').tap();
    assert.deepEqual(await phoneProblems(page), [], 'record a check: phone rules');
    await save.tap();
    await ready(page, 'raise');
    const chk = (await typed(page, ['it.check-recorded'])).at(-1); // the lead's own check, the newest
    assert.equal(chk.actorRole, 'it-lead');
    assert.deepEqual(chk.data, { area: 'leavers', result: 'gaps', placeId: 'ward-a2' });
    await page.waitForSelector(`[data-rule="gaps-no-action"]`, { timeout: UI });
    assert.equal(await kpiText(page, 'it-gaps-with-action'), '0%');
    // 2. The follow-up: the suggested words, an owner role and a due date.
    const title = page.locator(`#t-${chk.subject}`);
    assert.equal(await title.inputValue(), 'Switch off the accounts of staff who left');
    await page.locator(`#o-${chk.subject}`).selectOption('it-desk');
    await page.locator(`#d-${chk.subject}`).fill('2026-11-20');
    assert.deepEqual(await phoneProblems(page), [], 'raise a follow-up: phone rules');
    await page.locator('[data-cmd="ospeli_actions_create"]').tap();
    await page.waitForSelector(`[data-check="${chk.subject}"] [data-action]`, { timeout: UI });
    const [act] = await typed(page, ['action.created']);
    assert.equal(act.actorRole, 'it-lead');
    assert.deepEqual({ ...act.data }, { ...act.data, title: 'Switch off the accounts of staff who left', ownerRole: 'it-desk', sourceKind: 'audit', sourceId: chk.subject, dueDate: '2026-11-20', placeId: 'ward-a2' });
    await page.waitForFunction(() => document.querySelector('[data-kpi="it-gaps-with-action"] > b')?.textContent === '100%', null, { timeout: UI });
    assert.equal(await page.locator('[data-rule="gaps-no-action"]').count(), 0, 'the suggestion goes');
    const row = page.locator(`[data-action="${act.subject}"]`);
    assert.match(await row.innerText(), /due 2026-11-20/);
    assert.match(await page.locator(`[data-check="${chk.subject}"]`).innerText(), /Follow-ups: 1 open, 0 done/);
    // 3. Started, done, and "did it work?".
    assert.deepEqual(await phoneProblems(page), [], 'follow-up row: phone rules');
    await row.getByRole('button', { name: 'Started' }).tap();
    await page.waitForFunction((a) => /In progress/.test(document.querySelector(`[data-action="${a}"]`)?.textContent || ''), act.subject, { timeout: UI });
    await page.locator(`[data-action="${act.subject}"] [data-test="action-done"]`).tap();
    await page.waitForFunction((c) => /Follow-ups: 0 open, 1 done/.test(document.querySelector(`[data-check="${c}"]`)?.textContent || ''), chk.subject, { timeout: UI });
    await page.locator(`[data-action="${act.subject}"]`).getByRole('button', { name: 'Worked' }).tap();
    await page.waitForFunction((a) => /checked: worked/.test(document.querySelector(`[data-action="${a}"]`)?.textContent || ''), act.subject, { timeout: UI });
    assert.equal(await kpiText(page, 'it-gaps-with-action'), '100%', 'a done follow-up still counts');
    // The log: every step by a person in the lead's role, in order.
    const steps = (await typed(page, ['action.status', 'action.checked'])).filter((e) => e.subject === act.subject);
    assert.deepEqual(steps.map((e) => [e.type, e.data.status || e.data.result, e.actorRole]),
      [['action.status', 'in-progress', 'it-lead'], ['action.status', 'done', 'it-lead'], ['action.checked', 'worked', 'it-lead']]);
    const r = recount(await storedLog(page));
    for (const [id, k] of Object.entries(r.kpis)) assert.equal(await kpiText(page, id), shown(k), `${id} equals the recount`);
    assert.ok(await noSideways(page) <= 0, 'checks: no sideways scroll');
    // 4. The desk queue, one tap away.
    await page.locator('.it-tabs a[data-screen="queue"]').tap();
    await page.waitForFunction(() => document.querySelector('.mod-it')?.dataset.screen === 'queue', null, { timeout: UI });
    await ready(page, 'queue');
    assert.equal(await page.locator('.it-job').count(), recount(await storedLog(page)).queue.open, 'one row per open report');
    assert.ok(await noSideways(page) <= 0, 'queue: no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---------------------------------------------------------------- run 7: the way back the module now claims (#299 run 6)
// Lane B run 6 says: "Fixed" waits 6 s with "Undo: not fixed"; a fix still waiting is kept on the device, so a
// reload or leaving the page saves it and never loses it; a report sent by mistake can be taken back from the
// person's own open rows; a check whose follow-up is open or done cannot be taken back; the "cannot work"
// tile counts the "Cannot work at all" pick. Each claim is checked here against the stored log, with the
// queue tiles recounted from the log after every reload.
const tiles = (page) => page.evaluate(() => [...document.querySelectorAll('.it-stats .stat')].map((s) => [s.querySelector('span').textContent, s.querySelector('b').textContent]));
async function tilesEqualRecount(page, why) {
  const q = recount(await storedLog(page)).queue;
  const want = [['open', String(q.open)], ['waiting', String(q.waiting)], ['cannot work', String(q.cannotWork)]];
  const got = (await tiles(page)).filter(([k]) => k !== 'longest wait');
  assert.deepEqual(got, want, `${why}: the queue tiles equal a recount from the stored log`);
}

for (const width of WIDTHS) {
  test(`at ${width} px the desk taps "Fixed" on the wrong report and taps "Undo: not fixed": after the Undo time nothing is saved, the row is back, and it is still open after a reload with no network`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    await offlineCopyReady(page);
    const r = (await must(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, 'ward-nurse')).taskId;
    await must(page, 'ospeli_tasks_start', { taskId: r }, 'it-desk');
    await context.setOffline(true);
    await asRole(page, 'it-desk', 'queue');
    await ready(page, 'queue');
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled === false, r, { timeout: UI });
    const r0 = recount(await storedLog(page));
    await page.locator(`[data-task="${r}"] [data-cmd="ospeli_tasks_complete"]`).tap();
    await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), r, { timeout: UI });
    const undo = page.locator('[data-test="undo-fixed"]');
    assert.ok(await undo.isVisible(), 'the Undo is in view at once');
    assert.ok((await undo.boundingBox()).height >= 44, 'the Undo is a full-size target');
    assert.deepEqual(await phoneProblems(page), [], 'the Undo bar keeps the phone rules');
    await undo.tap();
    await page.waitForSelector(`[data-task="${r}"]`, { timeout: UI });
    await page.clock.runFor(8000); // well past the Undo time
    await page.waitForTimeout(300);
    assert.equal((await typed(page, ['task.completed'])).filter((e) => e.subject === r).length, 0, 'nothing is saved after the Undo');
    await reloadOffline(page);
    await ready(page, 'queue');
    await page.waitForSelector(`[data-task="${r}"] [data-cmd="ospeli_tasks_complete"]`, { timeout: UI });
    assert.equal((await typed(page, ['task.completed'])).filter((e) => e.subject === r).length, 0, 'and nothing after a reload with no network');
    const r1 = recount(await storedLog(page));
    assert.equal(r1.kpis['it-hours-to-fix'].n, r0.kpis['it-hours-to-fix'].n, 'no fix counted');
    await tilesEqualRecount(page, 'after Undo and a reload with no network');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    assert.deepEqual(errors.filter((e) => !netNoise(e)), []);
    await context.close();
  });

  test(`at ${width} px "Fixed" with no Undo is saved once when the Undo time is up, and a fix still waiting when the page reloads with no network is saved once on reopen; the tiles equal a recount from the log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, touch: true, clock: CLOCK, path: '#/it' });
    await offlineCopyReady(page);
    const a = (await must(page, 'ospeli_tasks_request', { kind: 'it-printer', locationId: 'ward-a1', detail: URGENT, priority: 'urgent' }, 'ward-nurse')).taskId;
    const b = (await must(page, 'ospeli_tasks_request', { kind: 'it-device', locationId: 'ward-a2', detail: 'Can work, but slowly' }, 'ward-nurse')).taskId;
    await must(page, 'ospeli_tasks_start', { taskId: a }, 'it-desk');
    await must(page, 'ospeli_tasks_start', { taskId: b }, 'it-desk');
    await context.setOffline(true);
    await asRole(page, 'it-desk', 'queue');
    await ready(page, 'queue');
    const r0 = recount(await storedLog(page));
    const done = async (t) => (await typed(page, ['task.completed'])).filter((e) => e.subject === t);
    // a: Fixed, then the Undo time runs out.
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled === false, a, { timeout: UI });
    await page.locator(`[data-task="${a}"] [data-cmd="ospeli_tasks_complete"]`).tap();
    await page.waitForSelector('[data-test="undo-bar"]', { timeout: UI });
    assert.equal((await done(a)).length, 0, 'not saved while the Undo shows');
    await page.clock.runFor(7000);
    await waitUntil(page, async (t) => (await window.ospeli.core.events({ type: ['task.completed'] })).some((e) => e.subject === t), a, { timeout: UI });
    await page.waitForFunction(() => !document.querySelector('[data-test="undo-bar"]'), null, { timeout: UI });
    assert.equal((await done(a)).length, 1, 'saved once when the Undo time is up');
    assert.equal((await done(a))[0].actorRole, 'it-desk');
    await tilesEqualRecount(page, 'after the Undo time');
    // b: Fixed, then the page reloads with no network before the Undo time is up.
    await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled === false, b, { timeout: UI });
    await page.locator(`[data-task="${b}"] [data-cmd="ospeli_tasks_complete"]`).tap();
    await page.waitForSelector('[data-test="undo-bar"]', { timeout: UI });
    await reloadOffline(page);
    await ready(page, 'queue').catch(() => ready(page, 'empty'));
    await waitUntil(page, async (t) => (await window.ospeli.core.events({ type: ['task.completed'] })).some((e) => e.subject === t), b, { timeout: UI });
    await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), b, { timeout: UI });
    await page.clock.runFor(7000);
    await page.waitForTimeout(300);
    assert.equal((await done(b)).length, 1, 'the fix left waiting is saved once on reopen, never lost and never twice');
    assert.equal(await page.locator('[data-test="undo-bar"]').count(), 0, 'no Undo left over from before the reload');
    const r1 = recount(await storedLog(page));
    assert.equal(r1.kpis['it-hours-to-fix'].n - r0.kpis['it-hours-to-fix'].n, 2, 'both fixes counted, once each');
    assert.equal(r1.queue.open, r0.queue.open - 2);
    await tilesEqualRecount(page, 'after a reload with no network');
    assert.equal((await run(page, 'ospeli_it_desk', { format: 'short' }, 'it-lead')).queue.cannotWork, r1.queue.cannotWork, 'the module\'s read agrees');
    assert.deepEqual(errors.filter((e) => !netNoise(e)), []);
    await context.close();
  });
}

test('at 390 px a member of staff takes back a report sent by mistake from their own open rows after a reload, and the desk\'s tiles drop by one, recounted from the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'ward-nurse', 'report');
  await ready(page, 'step-what');
  await page.locator('[data-what="it-network"]').tap();
  await page.locator('#it-where').selectOption('ward-a1');
  await page.waitForSelector('[data-test="where-now"]');
  await page.locator('[data-urgency="1"]').tap();
  await ready(page, 'saved');
  const req = (await typed(page, ['task.requested'])).at(-1);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]', { timeout: 60000 });
  await asRole(page, 'ward-nurse', 'report');
  await ready(page, 'open-here');
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  await tilesEqualRecount(page, 'with the report waiting');
  const q0 = recount(await storedLog(page)).queue;
  await asRole(page, 'ward-nurse', 'report');
  const back = page.locator('[data-test="open-here"] [data-test="take-back"]').first();
  await back.waitFor({ timeout: UI });
  assert.ok((await back.boundingBox()).height >= 44, 'the take-back button is a full-size target');
  const before = await typed(page, ['task.cancelled']);
  await back.tap();
  const got = await newEvents(page, ['task.cancelled'], before);
  assert.equal(got.length, 1, 'one report taken back');
  assert.equal(got[0].subject, req.subject);
  assert.equal(got[0].actorRole, 'ward-nurse');
  assert.equal(got[0].data.reason, 'Asked for by mistake');
  await asRole(page, 'it-desk', 'queue');
  await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), req.subject, { timeout: UI });
  const q1 = recount(await storedLog(page)).queue;
  assert.equal(q1.open, q0.open - 1);
  await tilesEqualRecount(page, 'after the take-back');
  assert.deepEqual(errors, []);
  await context.close();
});

test('at 390 px a security check whose follow-up is open offers no take-back, and the command refuses it, so a counted follow-up is never left without its check', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const c = (await must(page, 'ospeli_it_check_record', { area: 'leavers', result: 'gaps', placeId: 'ward-a2' }, 'it-lead')).checkId;
  await asRole(page, 'it-lead', 'checks');
  await page.waitForSelector(`[data-check="${c}"] [data-cmd="ospeli_it_check_withdraw"]`, { timeout: UI });
  await page.locator(`[data-check="${c}"] [data-test="raise-open"]`).tap();
  await ready(page, 'raise');
  await page.locator('[data-cmd="ospeli_actions_create"]').tap();
  await page.waitForSelector(`[data-check="${c}"] [data-action]`, { timeout: UI });
  assert.equal(await page.locator(`[data-check="${c}"] [data-cmd="ospeli_it_check_withdraw"]`).count(), 0, 'no take-back on a check with an open follow-up');
  const out = await run(page, 'ospeli_it_check_withdraw', { checkId: c, reason: 'Recorded by mistake' }, 'it-lead');
  assert.equal(out.error, 'conflict', `refused: ${JSON.stringify(out)}`);
  assert.equal((await typed(page, ['it.check-withdrawn'])).filter((e) => e.subject === c).length, 0);
  const r = recount(await storedLog(page));
  assert.equal(await kpiText(page, 'it-gaps-with-action'), shown(r.kpis['it-gaps-with-action']), 'the measure equals the recount');
  assert.deepEqual(errors, []);
  await context.close();
});

test('DEFECT if red: at 390 px the lead takes back the wrong security check and the screen offers an Undo, as "Fixed" does', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const c = (await must(page, 'ospeli_it_check_record', { area: 'backups', result: 'ok', placeId: 'ward-a1' }, 'it-lead')).checkId;
  await asRole(page, 'it-lead', 'checks');
  const take = page.locator(`[data-check="${c}"] [data-cmd="ospeli_it_check_withdraw"]`);
  await take.waitFor({ timeout: UI });
  const before = await typed(page, ['it.check-withdrawn']);
  await take.tap();
  const undo = await wayBack(page, page.locator('.mod-it'), /undo|not taken back|keep (the|this) check|put it back/i);
  assert.ok(undo, `DEFECT (#299 panel run 8, blocker 2): one tap on "Recorded by mistake: take it back" on ${c} wrote it.check-withdrawn at once, with no confirmation and no Undo. "Fixed" waits 6 s with "Undo: not fixed"; the check, a people step too, has no way back, and recording it again gives it today's date.`);
  await undo.tap();
  await page.clock.runFor(8000);
  await page.waitForTimeout(300);
  const got = (await typed(page, ['it.check-withdrawn'])).slice(before.length);
  assert.equal(got.length, 0, 'after Undo the check is not taken back');
  await page.waitForSelector(`[data-check="${c}"]`, { timeout: UI });
  assert.deepEqual(errors, []);
  await context.close();
});
