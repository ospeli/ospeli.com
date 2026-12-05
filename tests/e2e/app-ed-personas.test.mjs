// Emergency department flow (module ed, area A2): the personas' whole task, end to end, on small
// phones (Swarm Lane C test hardening, 4 Dec 2026). Adds what app-ed.test.mjs does not cover:
//   - the charge nurse takes one ambulance patient from arrival to "Left for the ward" on a 360 px
//     and a 390 px touch phone, offline, with Undo of a stage tap writing nothing;
//   - what was logged offline is still there after a reload with no network;
//   - a stage tapped just before the page is reloaded is not lost (the screen says leaving saves it);
//   - the operations manager on a 360 px and a 390 px touch phone: every measure tile and every count
//     equals a recount from the stored event log, done here in the test without the module's code;
//     the level set in two taps; the guide off and on;
//   - the patient flow coordinator on a 360 px and a 390 px phone: the "Waiting for a bed" list is
//     exactly the patients the event log says are waiting, longest first, with no action button.
// Synthetic data only: the fictional Example General Hospital.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { fmtWait } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T15:00:00Z';
const HOLD_MS = 6000; // the screen holds a stage tap 5 seconds with Undo; a little more to be sure
const LIMITS = { inDepartmentHours: 4, admitWaitHours: 12, handoverMinutes: 30 }; // the example settings the tiles name
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const netNoise = (errors) => errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e));

async function until(check, what) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(`timed out waiting for ${what}`);
}
async function go(page, role, screen = '') {
  await setRole(page, role);
  await until(async () => (await page.evaluate(() => window.ospeli.core.getMeta('role'))) === role, `role ${role} saved`);
  const hash = screen ? `#/ed/${screen}` : '#/ed';
  await page.evaluate((target) => {
    const x = document.querySelector('.ed');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/ed/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.ed');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s) && x.querySelector('[data-test="counts"], [data-test="empty"], [data-test="bed-waits"], [data-test="waiting-ambulances"]');
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ed button, .ed a, .ed summary')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.ed p, .ed li, .ed button, .ed span, .ed summary')) {
    if (!el.getBoundingClientRect().width || !el.textContent.trim()) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < 15) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" text is ${px} px`);
  }
  return [...new Set(out)].slice(0, 10);
});

// ---- an independent recount from the stored event log ----
// Written here from the measure definitions on the screen, without the module's logic.js, so a
// mistake in the module's own sums shows up as a difference.
const TYPES = ['code.opened', 'code.stage', 'code.closed', 'ed.arrival-mode', 'ed.handover-done'];
const storedEvents = (page) => page.evaluate((types) => window.ospeli.core.events({ type: types }), TYPES);
function attendances(events) {
  const att = new Map();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const d = e.data || {};
    if (e.type === 'code.opened') {
      if (d.kind === 'ed-attendance' && !att.has(e.subject)) att.set(e.subject, { code: e.subject, openedAt: e.at, open: true, reason: null, stages: [], mode: null, handoverAt: null });
      continue;
    }
    const a = att.get(e.subject);
    if (!a) continue;
    if (e.type === 'code.stage' && a.open) a.stages.push({ stage: d.stage, at: e.at });
    else if (e.type === 'code.closed' && a.open) { a.open = false; a.reason = d.reason; }
    else if (e.type === 'ed.arrival-mode') a.mode = d.mode;
    else if (e.type === 'ed.handover-done' && a.mode === 'ambulance' && !a.handoverAt) a.handoverAt = e.at;
  }
  const out = [];
  for (const a of att.values()) {
    if (a.reason === 'Opened in error') continue;
    const first = (s) => a.stages.find((x) => x.stage === s)?.at ?? null;
    const end = a.stages.find((x) => x.stage === 'ed.departed' || x.stage === 'ed.left-before-seen');
    const decisions = a.stages.filter((x) => x.stage === 'ed.decision-admit' || x.stage === 'ed.decision-home');
    out.push({ ...a, stage: a.stages.at(-1)?.stage ?? null, arrivedAt: first('ed.arrived') ?? a.openedAt, triagedAt: first('ed.triaged'), admitAt: first('ed.decision-admit'),
      decision: decisions.at(-1)?.stage ?? null, endedAt: end?.at ?? null, endStage: end?.stage ?? null });
  }
  return out;
}
const minutes = (a, b) => (Date.parse(b) - Date.parse(a)) / 60e3;
const mid = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function recount(events, now, days = 7) {
  const since = new Date(Date.parse(now) - days * 864e5).toISOString();
  const inP = (t) => t != null && t >= since && t < now;
  const all = attendances(events);
  const here = all.filter((a) => a.open && !a.endStage);
  const ended = all.filter((a) => inP(a.endedAt));
  const stay = ended.map((a) => minutes(a.arrivedAt, a.endedAt));
  const triaged = all.filter((a) => inP(a.triagedAt));
  const admitted = all.filter((a) => a.admitAt && a.decision === 'ed.decision-admit' && a.endStage === 'ed.departed' && inP(a.endedAt)).map((a) => minutes(a.admitAt, a.endedAt) / 60);
  const handed = all.filter((a) => a.mode === 'ambulance' && inP(a.handoverAt)).map((a) => minutes(a.arrivedAt, a.handoverAt));
  const lbs = ended.filter((a) => a.endStage === 'ed.left-before-seen').length;
  const within = stay.filter((m) => m <= LIMITS.inDepartmentHours * 60).length;
  const tidMedian = mid(stay);
  return {
    counts: { in: here.length, triage: here.filter((a) => a.stage === 'ed.arrived').length, seen: here.filter((a) => a.stage === 'ed.arrived' || a.stage === 'ed.triaged').length,
      bed: here.filter((a) => a.stage === 'ed.decision-admit' || a.stage === 'ed.bed-asked').length },
    waitingBed: here.filter((a) => a.stage === 'ed.decision-admit' || a.stage === 'ed.bed-asked').map((a) => ({ code: a.code, hours: Math.floor(Math.max(0, Math.floor(minutes(a.admitAt, now))) / 60) })),
    tiles: {
      'time-in-department': { n: ended.length, value: ended.length ? `${Math.round((within / ended.length) * 100)}%` : 'None yet',
        sub: `${within} of ${ended.length} left within ${LIMITS.inDepartmentHours} h (example setting). Median ${tidMedian == null ? '–' : fmtWait(Math.round(tidMedian))}.` },
      'ed-time-to-triage': { n: triaged.length, value: triaged.length ? `${Math.round(mid(triaged.map((a) => minutes(a.arrivedAt, a.triagedAt))))} min` : 'None yet',
        sub: ((lo) => `Median of ${triaged.length} triaged.${lo ? ` ${lo} left with no triage time, left out.` : ''}`)(ended.filter((a) => !a.triagedAt).length) },
      'decision-to-departure': { n: admitted.length, value: admitted.length ? `${mid(admitted).toFixed(1)} h` : 'None yet',
        sub: `Median of ${admitted.length} admitted. ${admitted.filter((h) => h > LIMITS.admitWaitHours).length} over ${LIMITS.admitWaitHours} h (example setting).` },
      'ambulance-handover': { n: handed.length, value: handed.length ? `${Math.round(mid(handed))} min` : 'None yet',
        sub: `Median of ${handed.length} handovers. ${handed.filter((m) => m > LIMITS.handoverMinutes).length} over ${LIMITS.handoverMinutes} min (example setting).` },
      'left-before-seen': { n: ended.length, value: ended.length ? `${Math.round((lbs / ended.length) * 100)}%` : 'None yet', sub: `${lbs} of ${ended.length} attendances that left.` },
    },
  };
}
// What the overview shows: each measure tile (data-n, the value, the line under it) and each count.
const shownTiles = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ed [data-kpi]')].map((k) => [k.dataset.kpi,
  { n: Number(k.dataset.n), value: k.querySelector('.ed-kpi-value').textContent, sub: k.querySelector('.ed-kpi-value + .ed-hint').textContent }])));
const shownCounts = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.ed [data-count]')].map((s) => [s.dataset.count, Number(s.querySelector('b').textContent)])));

// Stop the page's clock a minute ahead, draw the overview again and recount at that same moment, so
// the screen and the recount use one "now". Returns the recount.
async function overviewMatchesLog(page, role, what) {
  const t = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(t + 60e3));
  await go(page, role, 'overview');
  const now = await page.evaluate(() => window.ospeli.core.now());
  const want = recount(await storedEvents(page), now);
  const shown = await shownTiles(page);
  assert.deepEqual(Object.keys(shown).sort(), Object.keys(want.tiles).sort(), `${what}: the five measure tiles`);
  for (const id of Object.keys(want.tiles)) assert.deepEqual(shown[id], want.tiles[id], `${what}: the "${id}" tile equals a recount from the event log`);
  assert.deepEqual(await shownCounts(page), want.counts, `${what}: the counts equal a recount from the event log`);
  await page.clock.resume();
  return want;
}

for (const width of [360, 390]) {
  test(`the charge nurse on a ${width} px phone, offline, takes an ambulance patient from arrival to "Left for the ward"; Undo writes nothing; the measures match the event log`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'ae-nic', 'board');
    const was = await overviewMatchesLog(page, 'ae-nic', 'before');
    await go(page, 'ae-nic', 'board');
    assert.ok(await noSideways(page) <= 0, `the board scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text on the board at ${width} px`);
    const nb = await page.locator('[data-test="new-arrival"]').boundingBox();
    assert.ok(nb.y + nb.height <= 780, 'New arrival is on the first screen');
    await context.setOffline(true);

    // Arrival by ambulance, then handed over.
    await page.tap('[data-test="new-arrival"]');
    await page.tap('[data-test="arrival"] [data-mode="ambulance"]');
    await page.tap('[data-test="add-arrival"]');
    await page.waitForFunction((n) => Number(document.querySelector('[data-count="in"] b')?.textContent) === n + 1, was.counts.in);
    const code = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'code.opened' })).at(-1).subject);
    const card = page.locator(`.ed-card[data-code="${code}"]`);
    await page.waitForFunction((c) => /Ambulance, at the door/.test(document.querySelector(`.ed-card[data-code="${c}"] .ed-facts`)?.textContent || ''), code);
    assert.ok(await noSideways(page) <= 0, `a new card scrolls sideways at ${width} px`);
    await card.locator('[data-test="handover"]').tap();
    await page.waitForFunction((c) => /Ambulance, handed over/.test(document.querySelector(`.ed-card[data-code="${c}"] .ed-facts`)?.textContent || ''), code);

    // A slip on the main action: Triaged, then Undo. Nothing is written, now or after the hold.
    const n0 = await page.evaluate(() => window.ospeli.core.eventCount());
    await card.locator('[data-stage="ed.triaged"]').tap();
    await card.locator('[data-test="undo"]').waitFor();
    assert.deepEqual(await phoneProblems(page), [], `the held stage and Undo at ${width} px`);
    await card.locator('[data-test="undo"]').tap();
    await page.clock.runFor(HOLD_MS);
    assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n0, 'Undo: nothing saved');
    assert.equal(await card.getAttribute('data-stage'), 'ed.arrived', 'Undo: still at Arrived');
    assert.equal(await card.locator('[data-stage="ed.triaged"]').count(), 1, 'Undo: the Triaged button is back');

    // The rest of the stay, each stage held then saved.
    const tapStage = async (stage) => {
      await card.locator(`[data-stage="${stage}"]`).first().tap();
      await page.clock.runFor(HOLD_MS);
      await page.waitForFunction(([c, s]) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === s, [code, stage]);
    };
    await tapStage('ed.triaged');
    await tapStage('ed.seen');
    await tapStage('ed.decision-admit');
    assert.equal(await page.locator('[data-count="bed"] b').textContent().then(Number), was.counts.bed + 1, 'one more waiting for a bed');
    await tapStage('ed.bed-asked');
    assert.equal(await card.locator('[data-test="next"]').textContent(), 'Left for the ward');
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(await phoneProblems(page), [], `the card at "Bed asked for" at ${width} px`);
    await card.locator('[data-stage="ed.departed"]').tap();
    await page.clock.runFor(HOLD_MS);
    await page.waitForFunction((c) => !document.querySelector(`.ed-card[data-code="${c}"]`), code);
    const mine = attendances(await storedEvents(page)).find((a) => a.code === code);
    assert.deepEqual(mine.stages.map((s) => s.stage), ['ed.arrived', 'ed.triaged', 'ed.seen', 'ed.decision-admit', 'ed.bed-asked', 'ed.departed'], 'each stage stored once, in order, and no Triaged from the slip');
    assert.equal(mine.open, false, 'the code is closed when the patient leaves');
    assert.equal(mine.reason, 'Episode finished');

    // Back online: every tile and count equals the recount, and this patient is counted in each.
    await context.setOffline(false);
    const now = await overviewMatchesLog(page, 'ae-nic', 'after');
    assert.equal(now.counts.in, was.counts.in, 'the patient has left the department');
    for (const id of ['time-in-department', 'ed-time-to-triage', 'decision-to-departure', 'ambulance-handover', 'left-before-seen']) {
      assert.equal(now.tiles[id].n, was.tiles[id].n + 1, `"${id}" counts the patient`);
    }
    assert.ok(await noSideways(page) <= 0, `the overview scrolls sideways at ${width} px`);
    assert.deepEqual(netNoise(errors), []);
    await context.close();
  });
}

async function offlineCopy(page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await until(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)) || (await page.reload({ timeout: 120000 }), await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 }), page.evaluate(() => Boolean(navigator.serviceWorker.controller))), 'the offline copy');
}
// A reload reads the whole example hospital again; on a busy test machine that can pass 30 seconds.
async function reloadOffline(page) {
  await page.reload({ timeout: 120000 });
  await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector('[data-test="counts"]'), null, { timeout: 120000 });
}
async function addWalkIn(page) {
  const before = Number(await page.locator('[data-count="in"] b').textContent());
  await page.tap('[data-test="new-arrival"]');
  await page.tap('[data-test="arrival"] [data-mode="walk-in"]');
  await page.tap('[data-test="add-arrival"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-count="in"] b')?.textContent) === n + 1, before);
  return page.evaluate(async () => (await window.ospeli.core.events({ type: 'code.opened' })).at(-1).subject);
}

test('the charge nurse on a 390 px phone: an arrival and a stage logged offline are still on the board after a reload with no network', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await go(page, 'ae-nic', 'board');
  await offlineCopy(page);
  await go(page, 'ae-nic', 'board');
  await context.setOffline(true);
  const code = await addWalkIn(page);
  const card = page.locator(`.ed-card[data-code="${code}"]`);
  await card.locator('[data-stage="ed.triaged"]').tap();
  await page.clock.runFor(HOLD_MS);
  await page.waitForFunction((c) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === 'ed.triaged', code);
  const counts = await shownCounts(page);
  await reloadOffline(page);
  assert.equal(await page.getAttribute('.ed', 'data-role'), 'ae-nic', 'the role is kept');
  assert.equal(await card.getAttribute('data-stage'), 'ed.triaged', 'the patient is still on the board at Triaged');
  assert.match(await card.locator('.ed-facts').textContent(), /Walked in/);
  assert.deepEqual(await shownCounts(page), counts, 'the counts are the same after the reload');
  // Still usable offline after the reload: the next stage saves.
  await card.locator('[data-stage="ed.seen"]').tap();
  await page.clock.runFor(HOLD_MS);
  await page.waitForFunction((c) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === 'ed.seen', code);
  await context.setOffline(false);
  assert.deepEqual(netNoise(errors), []);
  await context.close();
});

test('the charge nurse on a 390 px phone: a stage tapped just before the page is reloaded is saved, not lost', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  await go(page, 'ae-nic', 'board');
  await offlineCopy(page);
  await go(page, 'ae-nic', 'board');
  await context.setOffline(true);
  const code = await addWalkIn(page);
  const card = page.locator(`.ed-card[data-code="${code}"]`);
  // The screen's own rule (view.js): "Leaving the page saves what is held: a held tap is only ever
  // undone by Undo." A phone that reloads the page during the 5 second hold is leaving the page.
  await card.locator('[data-stage="ed.triaged"]').tap();
  await card.locator('[data-test="undo"]').waitFor();
  await reloadOffline(page);
  await page.clock.runFor(HOLD_MS);
  const stages = attendances(await storedEvents(page)).find((a) => a.code === code).stages.map((s) => s.stage);
  assert.deepEqual(stages, ['ed.arrived', 'ed.triaged'], 'the Triaged tap, never undone, is stored');
  assert.equal(await card.getAttribute('data-stage'), 'ed.triaged', 'the board shows Triaged');
  await context.setOffline(false);
  assert.deepEqual(netNoise(errors), []);
  await context.close();
});

for (const width of [360, 390]) {
  test(`the operations manager on a ${width} px phone: every measure and count equals the event log, the level in two taps, the guide off and on`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'ops-manager');
    assert.equal(await page.getAttribute('.ed', 'data-screen'), 'overview', 'the manager opens on escalation and measures');
    await overviewMatchesLog(page, 'ops-manager', 'manager view');
    assert.ok(await noSideways(page) <= 0, `the overview scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text in the manager view at ${width} px`);
    // The level: pick, then confirm. Cancel first changes nothing.
    const lvl = Number(await page.getAttribute('[data-test="escalation"]', 'data-level'));
    const want = lvl === 4 ? 3 : lvl + 1;
    const n0 = await page.evaluate(() => window.ospeli.core.eventCount());
    await page.tap(`[data-test="escalation"] [data-level="${want}"]`);
    await page.locator('[data-test="escalation"] .btn-ghost', { hasText: 'Cancel' }).tap();
    assert.equal(await page.locator('[data-test="confirm-level"]').count(), 0);
    assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n0, 'Cancel: nothing saved');
    await page.tap(`[data-test="escalation"] [data-level="${want}"]`);
    await page.tap('[data-test="confirm-level"]');
    await page.waitForFunction((w) => document.querySelector('[data-test="escalation"]')?.dataset.level === String(w), want);
    const set = (await page.evaluate(() => window.ospeli.core.events({ type: 'ed.escalation-set' }))).at(-1);
    assert.equal(set.data.level, want);
    assert.equal(set.actorRole, 'ops-manager', 'the role that decided is recorded');
    // The guide off: the measures stay and still equal the log; then on again.
    await page.tap('[data-test="guide-switch"]');
    await page.waitForSelector('[data-test="guide"][data-on="false"] [data-test="guide-off"]');
    await overviewMatchesLog(page, 'ops-manager', 'guide off');
    await page.tap('[data-test="guide-switch"]');
    await page.waitForSelector('[data-test="guide"][data-on="true"]');
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`the patient flow coordinator on a ${width} px phone: "Waiting for a bed" lists exactly who the event log says, longest first, read-only`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, touch: true, clock: CLOCK });
    await go(page, 'bed-manager');
    assert.equal(await page.getAttribute('.ed', 'data-screen'), 'beds', 'the coordinator opens on Waiting for a bed');
    const t = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(new Date(t + 60e3));
    await go(page, 'bed-manager', 'beds');
    const now = await page.evaluate(() => window.ospeli.core.now());
    const want = recount(await storedEvents(page), now).waitingBed;
    const shown = await page.evaluate(() => [...document.querySelectorAll('[data-test="bed-waits"] li')].map((li) => ({ code: li.dataset.code, hours: Number(/(\d+) h since the decision to admit/.exec(li.textContent)?.[1]) })));
    assert.deepEqual([...shown].sort((a, b) => (a.code < b.code ? -1 : 1)), [...want].sort((a, b) => (a.code < b.code ? -1 : 1)), 'the list equals the patients waiting for a bed in the event log');
    for (let i = 1; i < shown.length; i++) assert.ok(shown[i - 1].hours >= shown[i].hours, 'longest wait first');
    assert.ok(want.length > 0, 'the example hospital has patients waiting for a bed');
    assert.equal(await page.locator('.ed [data-cmd]').count(), 0, 'no action button for the coordinator');
    assert.ok(await noSideways(page) <= 0, `Waiting for a bed scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text on Waiting for a bed at ${width} px`);
    await page.clock.resume();
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// ---- What Lane A added on module/ed at 8298f12 (#266 leftovers), as the charge nurse meets it ----
// (Swarm Lane C run 5, 4 Dec 2026.) On a 360 by 640 and a 390 by 844 touch phone:
//   - Now for the emergency department: the four tiles equal a recount from the event log, the board
//     is one tap away on the first screen, and a new arrival adds one to "Waiting for triage";
//   - the card just added is marked, and "Show" brings it into view (the page never jumps by itself);
//   - how the patient came can be corrected (walked in, then ambulance), stored once;
//   - the Journey page's "Emergency department" chip under "Arrive and book" opens the board; the
//     old #/ae link opens the board too;
//   - a stage tapped then the page reloaded during the hold is saved on the next open and says so;
//     a stage tapped, undone, then the page reloaded is never saved.
const nowCounts = (events, now) => {
  const here = attendances(events).filter((a) => a.open && !a.endStage);
  const n = (...st) => here.filter((a) => st.includes(a.stage)).length;
  return { arrive: n('ed.arrived'), assess: n('ed.triaged'), treat: n('ed.seen'), leave: n('ed.decision-admit', 'ed.bed-asked') };
};
const shownNow = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-test="now-flow"] .flow-tile[data-stage]')].map((t) => [t.dataset.stage, Number(t.querySelector('.flow-n')?.textContent)])));
async function toNow(page) {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.querySelectorAll('[data-test="now-flow"] .flow-tile[data-stage]').length === 4);
}
async function nowMatchesLog(page, what) {
  const want = nowCounts(await storedEvents(page), await page.evaluate(() => window.ospeli.core.now()));
  // A redraw started by the last write may still be on its way: ask again for a short while.
  let shown;
  for (let i = 0; i < 50; i++) { shown = await shownNow(page); if (JSON.stringify(shown) === JSON.stringify(want)) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(shown, want, `${what}: Now's four emergency tiles equal a recount from the event log`);
  return want;
}

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`the charge nurse on a ${width}x${height} phone: Now counts the department from its own board, a new arrival is marked with Show, how the patient came is corrected, and the Journey chip and #/ae open the board`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: 'emergency', clock: CLOCK });
    await setRole(page, 'ae-nic');
    await toNow(page);
    const was = await nowMatchesLog(page, 'first open');
    assert.ok(await noSideways(page) <= 0, `Now scrolls sideways at ${width} px`);
    assert.doesNotMatch(await page.textContent('[data-test="now-flow"]'), /planned|not built|not counted yet/);
    const tile = page.locator('[data-test="now-flow"] a.flow-tile[data-stage="arrive"]');
    const tb = await tile.boundingBox();
    assert.ok(tb.height >= 44 && tb.y + tb.height <= height, `"Waiting for triage" is a 44 px link on the first screen (bottom at ${Math.round(tb.y + tb.height)})`);
    await tile.tap();
    await page.waitForFunction(() => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector('[data-test="counts"]'));

    // A walk-in: the line under New arrival names the card, and Show brings it into view.
    const code = await addWalkIn(page);
    const added = page.locator('[data-test="just-added"]');
    await added.waitFor();
    const show = page.locator('[data-test="show-added"]');
    const label = (await show.textContent()).replace(/^Show /, '');
    assert.ok(label && label !== (await show.textContent()), 'Show names the card');
    assert.equal(await added.textContent(), `${label} added. Show ${label}`, 'the line names the card just added');
    const sb = await show.boundingBox();
    assert.ok(sb.height >= 44 && sb.y + sb.height <= height, `Show is a 44 px target on the first screen at ${width}x${height}`);
    assert.equal(await page.locator(`.ed-card[data-code="${code}"].is-new`).count(), 1, 'the new card is marked');
    await show.tap();
    await page.waitForFunction((c) => { const r = document.querySelector(`.ed-card[data-code="${c}"]`)?.getBoundingClientRect(); return r && r.top < window.innerHeight && r.bottom > 0; }, code);
    assert.ok(await noSideways(page) <= 0, `the board scrolls sideways at ${width} px`);
    assert.deepEqual(await phoneProblems(page), [], `targets and text with the new card marked at ${width}x${height}`);

    // How the patient came: "Walked in" was wrong; it was an ambulance. Corrected under More, stored once.
    const card = page.locator(`.ed-card[data-code="${code}"]`);
    await card.locator('[data-test="more"] summary').tap();
    const walked = card.locator('[data-test="more"] [data-mode="walk-in"]');
    assert.equal(await walked.getAttribute('aria-pressed'), 'true', 'Walked in is the one chosen');
    assert.ok(await walked.isDisabled(), 'the mode already chosen cannot be tapped again');
    const n0 = (await page.evaluate((c) => window.ospeli.core.events({ type: 'ed.arrival-mode', subject: c }), code)).length;
    await card.locator('[data-test="more"] [data-mode="ambulance"]').tap();
    await page.waitForFunction((c) => /Ambulance/.test(document.querySelector(`.ed-card[data-code="${c}"] .ed-facts`)?.textContent || ''), code);
    const modes = (await page.evaluate(() => window.ospeli.core.events({ type: 'ed.arrival-mode' }))).filter((e) => e.subject === code);
    assert.equal(modes.length, n0 + 1, 'one correction stored');
    assert.equal(modes.at(-1).data.mode, 'ambulance');
    assert.equal(attendances(await storedEvents(page)).find((a) => a.code === code).mode, 'ambulance', 'the recount reads the corrected mode');
    assert.equal(await card.locator('[data-test="handover"]').count(), 1, 'an ambulance patient now has its handover button');
    assert.deepEqual(await phoneProblems(page), [], `the open More panel at ${width}x${height}`);

    // Now again: one more waiting for triage, still equal to the log.
    await toNow(page);
    const after = await nowMatchesLog(page, 'after the arrival');
    assert.equal(after.arrive, was.arrive + 1, 'the new arrival is counted on Now');

    // Journey: "Emergency department" under "Arrive and book" opens the board.
    await page.evaluate(() => { location.hash = '#/journey'; });
    const chip = page.locator('.j-spine .j-chip[data-module="ed"]');
    await chip.waitFor();
    assert.equal(await chip.locator('.j-chip-name').textContent(), 'Emergency department');
    assert.equal(await chip.evaluate((e) => e.closest('.j-stage').querySelector('h2').textContent), 'Arrive and book');
    assert.equal(await page.locator('.j-chip[data-module="ae"]').count(), 0, 'the old planned page is gone from Journey');
    await chip.scrollIntoViewIfNeeded();
    assert.ok((await chip.boundingBox()).height >= 44, 'the chip is a 44 px target');
    assert.ok(await noSideways(page) <= 0, `Journey scrolls sideways at ${width} px`);
    await chip.tap();
    await page.waitForFunction((c) => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector(`.ed-card[data-code="${c}"]`), code);
    // An old link to the planned page opens the same board.
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
    await page.evaluate(() => { location.hash = '#/ae'; });
    await page.waitForFunction(() => document.documentElement.dataset.route?.startsWith('#/ed') && document.querySelector('main .ed [data-test="counts"]'));
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`the charge nurse on a ${width}x${height} phone: a tap left in its hold by a reload is saved on the next open and says so; a tap undone before a reload is never saved`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, department: 'emergency', clock: CLOCK });
    await go(page, 'ae-nic', 'board');
    const a = await addWalkIn(page);
    // A second patient a moment later: the board asks whether it is another patient (a double-tap guard).
    const before = Number(await page.locator('[data-count="in"] b').textContent());
    await page.tap('[data-test="new-arrival"]');
    await page.tap('[data-test="arrival"] [data-mode="walk-in"]');
    await page.tap('[data-test="add-arrival"]');
    await page.tap('[data-test="again-yes"]');
    await page.waitForFunction((n) => Number(document.querySelector('[data-count="in"] b')?.textContent) === n + 1, before);
    const b = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'code.opened' })).at(-1).subject);
    const stagesOf = async (c) => attendances(await storedEvents(page)).find((x) => x.code === c).stages.map((s) => s.stage);
    // Patient b: Triaged, then Undo, then a reload. Nothing is saved, now or later.
    await page.locator(`.ed-card[data-code="${b}"] [data-stage="ed.triaged"]`).tap();
    await page.locator(`.ed-card[data-code="${b}"] [data-test="undo"]`).tap();
    await page.waitForFunction((c) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === 'ed.arrived' && document.querySelector(`.ed-card[data-code="${c}"] [data-stage="ed.triaged"]`), b);
    // Patient a: Triaged, and the page is reloaded inside the 5 second hold.
    await page.locator(`.ed-card[data-code="${a}"] [data-stage="ed.triaged"]`).tap();
    await page.locator(`.ed-card[data-code="${a}"] [data-test="undo"]`).waitFor();
    await page.reload({ timeout: 120000 });
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
    await page.waitForFunction(() => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector('[data-test="counts"]'), null, { timeout: 120000 });
    await page.waitForFunction(() => /triaged saved \(tapped before the page closed\)/.test(document.querySelector('#toast')?.textContent || ''));
    assert.match(await page.textContent('#toast'), /^.+: triaged saved \(tapped before the page closed\)$/, 'the nurse is told the held tap was saved');
    await page.clock.runFor(HOLD_MS);
    assert.deepEqual(await stagesOf(a), ['ed.arrived', 'ed.triaged'], 'the held tap is stored once');
    assert.equal(await page.getAttribute(`.ed-card[data-code="${a}"]`, 'data-stage'), 'ed.triaged');
    assert.deepEqual(await stagesOf(b), ['ed.arrived'], 'Undo before the reload: nothing stored');
    assert.equal(await page.getAttribute(`.ed-card[data-code="${b}"]`, 'data-stage'), 'ed.arrived');
    assert.equal(await page.evaluate(() => localStorage.getItem('ospeli-ed-held')), null, 'nothing is left held on the device');
    // A second reload saves nothing again.
    const n = await page.evaluate(() => window.ospeli.core.eventCount());
    await page.reload({ timeout: 120000 });
    await page.waitForSelector('html[data-ready="true"]', { timeout: 120000 });
    await page.waitForFunction(() => document.querySelector('[data-test="counts"]'), null, { timeout: 120000 });
    await page.clock.runFor(HOLD_MS);
    assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n, 'a second reload writes nothing');
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
