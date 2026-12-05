// Infection prevention in the app (module ipc, area C3): every role and screen with no sideways scroll
// and no console error at 360, 390 and 1280 px; the ward nurse's first five minutes on a 390 px touch
// phone (picks the area, counts a hand hygiene round with two big buttons, takes a tap back, saves,
// sees the score, adds a follow-up action, sets an isolation room's state); the infection prevention
// lead's first five minutes on a 390 px phone and the manager view at 1280 px (the four measures with
// definitions, asks for a round from the guide, the guide off and on); a role with no rights sees no
// action button. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-17T14:00:00Z'; // Tuesday 10:00 at the example site, day 17 of the month
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/ipc/${screen}` : '#/ipc';
  await page.evaluate((target) => {
    const x = document.querySelector('.ipc');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/ipc/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.ipc');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s);
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.ipc button, .ipc a, .ipc summary, .ipc select, .ipc input')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.ipc *')) {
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
const ofType = (page, type) => page.evaluate(async (t) => (await window.ospeli.core.events({ type: t })).map((e) => ({ subject: e.subject, role: e.actorRole, data: e.data })), type);

const SCREENS = [['ward-nurse', 'audit'], ['ward-nurse', 'rooms'], ['ipc-nurse', 'results'], ['ipc-lead', 'results'], ['ipc-lead', 'audit'], ['bed-manager', 'rooms'], ['bed-manager', 'results'], ['ae-nic', 'rooms']];
for (const width of [360, 390, 1280]) {
  test(`every role and screen renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/ipc' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      await page.waitForSelector(`.ipc [data-test="${screen === 'audit' ? 'area' : screen === 'rooms' ? 'rooms-line' : 'guide'}"]`);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the front-line persona's first five minutes, untrained, on a phone.
test('the ward nurse\'s first five minutes on a 390 px touch phone: counts a hand hygiene round, saves it, sees the score, adds a follow-up action, sets a room', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.ipc').getAttribute('data-screen'), 'audit', 'the ward nurse opens on the audit round');
  await page.selectOption('[data-test="area"]', 'ward-a3');
  await page.waitForSelector('[data-test="area-month"]');
  const before = await run(page, 'ospeli_ipc_board', { areaId: 'ward-a3' }, 'ward-nurse');
  await page.locator('[data-audit="hand-hygiene"]').tap();
  assert.equal(await page.locator('[data-test="save-round"]').textContent(), 'Count at least one opportunity', 'the button says what is missing');
  assert.deepEqual(await phoneProblems(page), [], 'audit: phone rules');
  const done = page.locator('[data-test="tally-done"]');
  const box = await done.boundingBox();
  assert.ok(box.height >= 80 && box.y + box.height < 844, `a big Done button on the first screen (${Math.round(box.height)} px at ${Math.round(box.y)})`);
  for (let i = 0; i < 4; i++) await done.tap();
  await page.locator('[data-test="tally-missed"]').tap();
  await page.locator('[data-test="tally-missed"]').tap();
  await page.locator('[data-test="tally-undo"]').tap(); // one Missed taken back
  assert.equal(await page.locator('[data-test="tally-line"]').textContent(), '5 opportunities: 4 done, 1 missed (80%)');
  assert.equal(await page.locator('[data-test="save-round"]').textContent(), 'Pick how long you watched', 'no answer chosen in advance');
  await page.locator('[data-minutes="20"]').tap();
  const save = page.locator('[data-test="save-round"]');
  assert.equal(await save.textContent(), 'Save round: 4 of 5 done');
  const sb = await save.boundingBox();
  await save.tap();
  await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2); // a second tap where the button was
  await page.waitForSelector('[data-test="saved"]');
  await page.waitForTimeout(400);
  const rounds = (await ofType(page, 'ipc.round-recorded')).filter((e) => e.data.areaId === 'ward-a3' && e.role === 'ward-nurse' && e.data.opportunities === 5);
  assert.equal(rounds.length, 1, 'one round written');
  assert.match(await page.locator('[data-test="score"]').textContent(), /4 of 5 \(80%\)/);
  const after = await run(page, 'ospeli_ipc_board', { areaId: 'ward-a3' }, 'ward-nurse');
  assert.equal(after.areas[0].handHygiene.denominator, before.areas[0].handHygiene.denominator + 5, 'the measure changes');
  // A follow-up action on the shared action object: what (never who), a role, a date.
  await page.locator('[data-test="add-action"] > summary').tap();
  assert.ok(await page.locator('[data-test="save-action"]').isDisabled());
  await page.locator('[data-test="action-title"]').fill('Put a hand rub bottle at the bay entrance');
  await page.selectOption('[data-test="action-owner"]', 'ward-nurse');
  await page.locator('[data-test="action-due"]').fill('2026-11-20');
  assert.equal(await page.locator('[data-test="save-action"]').textContent(), 'Save the action');
  await page.locator('[data-test="save-action"]').tap();
  await page.waitForFunction(() => !document.querySelector('[data-test="action-title"]')?.value);
  const acts = await ofType(page, 'action.created');
  const mine = acts.at(-1);
  assert.deepEqual([mine.role, mine.data.ownerRole, mine.data.sourceKind, mine.data.sourceId, mine.data.dueDate, mine.data.placeId], ['ward-nurse', 'ward-nurse', 'audit', rounds[0].subject, '2026-11-20', 'ward-a3']);
  // Isolation rooms: set one as seen.
  await page.locator('.ipc-tabs [data-screen="rooms"]').tap();
  await page.waitForSelector('[data-test="rooms-line"]');
  assert.deepEqual(await phoneProblems(page), [], 'rooms: phone rules');
  const room = page.locator('[data-room="iso-a3-1"]');
  const to = (await room.getAttribute('data-state')) === 'cleaning' ? 'free' : 'cleaning';
  await room.locator(`[data-to="${to}"]`).tap();
  await page.waitForSelector(`[data-room="iso-a3-1"][data-state="${to}"]`);
  assert.deepEqual((await ofType(page, 'ipc.room-state')).filter((e) => e.subject === 'iso-a3-1').at(-1), { subject: 'iso-a3-1', role: 'ward-nurse', data: { state: to } });
  await room.locator('[data-to="closed"]').tap();
  await room.locator('[data-test="close-reasons"] [data-reason="Door or seal fault"]').tap();
  await page.waitForSelector('[data-room="iso-a3-1"][data-state="closed"]');
  assert.match(await page.locator('[data-room="iso-a3-1"]').textContent(), /Closed: Door or seal fault/);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the infection prevention lead\'s first five minutes on a 390 px touch phone: the measures, asks for a round from the guide, marks an audit action checked', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ipc-lead');
  assert.equal(await page.locator('.ipc').getAttribute('data-screen'), 'results', 'the lead opens on the results');
  await page.waitForSelector('[data-kpi="hand-hygiene-compliance"]');
  assert.deepEqual(await phoneProblems(page), [], 'results: phone rules');
  assert.match(await page.locator('[data-kpi="hand-hygiene-compliance"]').textContent(), /opportunities; \d+ rounds, \d+ min watched; \d+ at night, \d+ at a weekend/);
  const ask = page.locator('[data-rule="area-not-audited"] [data-test="ask-round"]').first();
  assert.ok(await ask.count(), 'the guide names an area with no round this month');
  await ask.tap();
  await page.waitForTimeout(300);
  const asked = (await ofType(page, 'ipc.round-asked')).at(-1);
  assert.deepEqual([asked.role, asked.data.reason, asked.data.sourceRule], ['ipc-lead', 'Not audited this month', 'area-not-audited']);
  // An action from an audit: done by the ward, checked here.
  const r = await run(page, 'ospeli_ipc_round_record', { areaId: 'ward-a2', audit: 'environment', items: { sharps: 'not-met' } }, 'ward-nurse');
  const a = await run(page, 'ospeli_actions_create', { title: 'Swap the sharps bin in the treatment room', ownerRole: 'ward-nurse', source: { kind: 'audit', id: r.roundId }, placeId: 'ward-a2' }, 'ward-nurse');
  await run(page, 'ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'ward-nurse');
  const row = page.locator(`[data-action="${a.actionId}"]`);
  await row.waitFor();
  await row.locator('[data-result="worked"]').tap();
  await page.waitForFunction((id) => document.querySelector(`[data-action="${id}"]`)?.textContent.includes('checked: worked'), a.actionId);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the infection prevention lead at 1280 px: the four measures with definitions and sources, areas by month, the guide off and on; no person anywhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ipc-lead');
  const kpis = await page.locator('[data-kpi]').evaluateAll((els) => els.map((e) => e.dataset.kpi));
  assert.deepEqual(kpis, ['hand-hygiene-compliance', 'environment-score', 'isolation-room-availability', 'areas-audited']);
  await page.locator('[data-test="def-hand-hygiene-compliance"] > summary').click();
  assert.match(await page.locator('[data-test="def-hand-hygiene-compliance"]').textContent(), /Source: World Health Organization[\s\S]*PMID 30322815/);
  await page.locator('[data-test="def-isolation-room-availability"] > summary').click();
  assert.match(await page.locator('[data-test="def-isolation-room-availability"]').textContent(), /Source: local definition/);
  assert.ok(await page.locator('[data-test="by-area"] tbody tr').count() >= 9);
  assert.ok(await page.locator('.ipc-round').count() > 10, 'rounds in the period');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
  assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
  const text = await page.locator('.ipc').textContent();
  assert.doesNotMatch(text, /\b(Dr|Mr|Mrs|Ms)\.? [A-Z]/, 'no person named');
  assert.doesNotMatch(text, /diagnos(is|ed) (of|with)|infected patient/i, 'nothing about a patient');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights sees the rooms and results and no action button; the ward nurse sees no guide switch', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'bed-manager', 'rooms');
  await page.waitForSelector('[data-test="read-only"]');
  assert.equal(await page.locator('.ipc [data-cmd]').count(), 0);
  await asRole(page, 'bed-manager', 'results');
  await page.waitForSelector('[data-kpi]');
  assert.equal(await page.locator('.ipc [data-cmd]').count(), 0);
  await asRole(page, 'ward-nurse', 'rooms');
  assert.equal(await page.locator('.ipc [data-cmd="ospeli_ipc_guide_set"], .ipc-tabs [data-screen="results"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// #296 lane C run 6 red (one draft per phone): a round in progress is kept per role. When the phone opens on
// another area (someone else picked it), the nurse is told her round is kept and can go back to it in one tap.
test('a round in progress on another area is named on the audit screen, and one tap goes back to it (390 px, touch)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/ipc' });
  await asRole(page, 'ward-nurse');
  await page.selectOption('[data-test="area"]', 'ward-b2');
  await page.waitForSelector('[data-test="area-month"]');
  assert.equal(await page.locator('[data-test="draft-elsewhere"]').count(), 0, 'no note with no round in progress');
  await page.locator('[data-audit="hand-hygiene"]').tap();
  for (const k of ['done', 'done', 'missed']) await page.locator(`[data-test="tally-${k}"]`).tap();
  const line = await page.locator('[data-test="tally-line"]').textContent();
  const b2 = await page.locator('[data-test="area"] option[value="ward-b2"]').textContent();
  // Someone else uses the phone and picks another area.
  await asRole(page, 'ipc-nurse', 'audit');
  assert.equal(await page.locator('[data-test="draft-elsewhere"]').count(), 0, 'another role is not told of the ward nurse\'s round');
  await page.selectOption('[data-test="area"]', 'ward-c1');
  await page.waitForSelector('[data-test="area-month"]');
  await asRole(page, 'ward-nurse');
  await page.waitForSelector('[data-test="draft-elsewhere"]');
  assert.equal(await page.locator('[data-test="draft-elsewhere"] p').textContent(), `Your hand hygiene round on ${b2} is kept: 3 opportunities counted, not saved yet.`);
  assert.deepEqual(await phoneProblems(page), [], 'the note: phone rules');
  await page.locator('[data-test="draft-go"]').tap();
  await page.waitForSelector('[data-test="tally-line"]');
  assert.equal(await page.locator('[data-test="area"]').inputValue(), 'ward-b2');
  assert.equal(await page.locator('[data-test="tally-line"]').textContent(), line);
  assert.equal(await page.locator('[data-test="draft-elsewhere"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});
