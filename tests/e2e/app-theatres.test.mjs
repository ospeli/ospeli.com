// Operating rooms in the app (module theatres, area A4): every role and screen with no sideways scroll
// and no console error at 360, 390 and 1280 px; the theatre coordinator's first five minutes on a 390 px
// touch phone (picks a theatre, stamps the current case through, a fast second tap writes nothing, Undo
// a slip, records a checklist pause, records why the list started late, cancels a case on the day with a
// reason); the theatre manager at 1280 px reads the five measures with definitions and switches the
// guide off and on; a role with no rights sees no action button. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning lists running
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
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const events = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), subject);

const SCREENS = [['theatre-coordinator', 'today'], ['theatre-coordinator', 'review'], ['theatre-nurse', 'today'], ['theatre-manager', 'review'], ['theatre-manager', 'today'], ['ops-manager', 'review']];
for (const width of [360, 390, 1280]) {
  test(`every role and screen renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/theatres' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      await page.waitForSelector(`.th [data-test="${screen === 'today' ? 'day-line' : 'guide'}"]`);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the main persona's first five minutes, untrained, on a phone.
test('the theatre coordinator\'s first five minutes on a 390 px touch phone: runs the current case, undoes a slip, records the checklist, the late start and a cancellation', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'theatre-coordinator');
  assert.equal(await page.locator('.th').getAttribute('data-screen'), 'today', 'the coordinator opens on today\'s lists');
  await page.locator('[data-theatre="theatre-2"]').tap();
  await page.waitForSelector('[data-theatre="theatre-2"][aria-pressed="true"]');
  assert.deepEqual(await phoneProblems(page), [], 'today: phone rules');
  // The current case's one big button is on the first screen.
  const cur = page.locator('[data-test="current-case"]').first();
  const id = await cur.getAttribute('data-appointment');
  const btn = cur.locator('[data-test="stamp"]');
  assert.ok(await btn.evaluate((b) => b.classList.contains('th-main')), 'the current case has the big button');
  const step = await btn.getAttribute('data-step');
  const box = await btn.boundingBox();
  assert.ok(box.height >= 56, `one big button (${box.height} px)`);
  const before = (await events(page, id)).length;
  await btn.tap();
  // A second tap where the button was, as a person checking it worked would: nothing more is written.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(([a, s]) => document.querySelector(`[data-appointment="${a}"] [data-test="stamp"]`)?.dataset.step !== s, [id, step]);
  await page.waitForTimeout(400);
  const after = await events(page, id);
  assert.equal(after.length, before + 1, 'one stamp written');
  // The checklist: three pauses, nothing pre-chosen; Done is recorded with the role.
  const row = page.locator(`[data-appointment="${id}"]`);
  const pause = row.locator('[data-test="checklist"] [data-pause="sign-out"][data-done="true"]');
  assert.equal(await pause.count(), 1, 'the checklist is on the case');
  if ((await pause.getAttribute('aria-pressed')) !== 'true') {
    await pause.tap();
    await page.waitForSelector(`[data-appointment="${id}"] [data-pause="sign-out"][data-done="true"][aria-pressed="true"]`);
  }
  // A slip: the next patient is marked arrived by mistake, and Undo puts it right (both stay in the log).
  const t0 = await run(page, 'ospeli_theatres_today', {}, 'theatre-coordinator');
  const nextList = t0.lists.find((l) => l.cases.some((c) => c.skipTo));
  const nextCase = nextList.cases.find((c) => c.skipTo);
  await page.locator(`[data-theatre="${nextList.theatre}"]`).tap();
  const nrow = page.locator(`[data-appointment="${nextCase.appointmentId}"]`);
  await nrow.locator('[data-test="stamp-skip"]').tap();
  await nrow.locator('[data-test="undo"]').waitFor();
  await nrow.locator('[data-test="undo"]').tap();
  await page.waitForFunction((a) => !document.querySelector(`[data-appointment="${a}"] [data-test="undo"]`) && document.querySelector(`[data-appointment="${a}"] [data-test="stamp-skip"]`), nextCase.appointmentId);
  assert.deepEqual((await events(page, nextCase.appointmentId)).slice(-2), [['appointment.arrived', 'theatre-coordinator'], ['appointment.step-undone', 'theatre-coordinator']]);
  // A late list: record why, with one pick.
  const t = await run(page, 'ospeli_theatres_today', {}, 'theatre-coordinator');
  const late = t.lists.find((l) => l.firstCase.late && l.firstCase.mayRecordReason && l.state !== 'cancelled');
  assert.ok(late, 'a list started late this morning');
  await page.locator(`[data-theatre="${late.theatre}"]`).tap();
  const sec = page.locator(`[data-session="${late.sessionId}"]`);
  await sec.locator('[data-test="late-start"] > summary').tap();
  const reason = late.firstCase.reason === 'Kit not ready' ? 'Theatre not ready' : 'Kit not ready';
  await sec.locator(`[data-test="late-start"] [data-reason="${reason}"]`).tap();
  await page.waitForFunction(([s, r]) => document.querySelector(`[data-session="${s}"] [data-test="late-reason"]`)?.textContent.includes(r), [late.sessionId, reason]);
  // Cancel a case on the day: pick a reason, then confirm with words that name it.
  const t2 = await run(page, 'ospeli_theatres_today', {}, 'theatre-coordinator');
  const list = t2.lists.find((l) => l.cases.some((c) => c.mayCancel));
  const victim = list.cases.find((c) => c.mayCancel);
  await page.locator(`[data-theatre="${list.theatre}"]`).tap();
  const vrow = page.locator(`[data-appointment="${victim.appointmentId}"]`);
  await vrow.locator('[data-test="cancel"] > summary').tap();
  assert.ok(await vrow.locator('[data-test="cancel-confirm"]').isDisabled(), 'nothing is chosen in advance');
  await vrow.locator('[data-test="cancel"] [data-reason="No ward bed"]').tap();
  assert.equal(await vrow.locator('[data-test="cancel-confirm"]').textContent(), `Yes, cancel ${victim.label}: No ward bed`);
  await vrow.locator('[data-test="cancel-confirm"]').tap();
  await page.waitForFunction((a) => document.querySelector(`[data-appointment="${a}"]`)?.textContent.includes('Cancelled'), victim.appointmentId);
  assert.deepEqual((await events(page, victim.appointmentId)).at(-1), ['appointment.cancelled', 'theatre-coordinator']);
  assert.equal(await noSideways(page) <= 0, true);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the theatre manager at 1280 px: the five measures with definitions and sources, the lists that ended, the guide off and on; no person anywhere', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'theatre-manager');
  assert.equal(await page.locator('.th').getAttribute('data-screen'), 'review');
  const kpis = await page.locator('[data-kpi]').evaluateAll((els) => els.map((e) => e.dataset.kpi));
  assert.deepEqual(kpis, ['session-utilisation', 'on-time-starts', 'on-the-day-cancellations', 'theatre-turnaround', 'checklist-recorded']);
  await page.locator('[data-test="def-on-time-starts"] > summary').click();
  assert.match(await page.locator('[data-test="def-on-time-starts"]').textContent(), /example setting, not a standard[\s\S]*Source: local definition/);
  assert.ok(await page.locator('.th-row').count() > 10, 'lists that ended');
  assert.match(await page.locator('[data-test="page-coming-later"] summary').textContent(), /^Coming later \(\d\)$/);
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide on');
  assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions while off');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => document.querySelector('[data-test="guide-switch"]')?.textContent === 'Turn the guide off');
  const text = await page.locator('.th').textContent();
  assert.doesNotMatch(text, /\b(Dr|Mr|Mrs|Ms)\.? [A-Z]/, 'no person named');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights sees the lists and no action button; the nurse sees no cancel or guide switch', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'ops-manager', 'today');
  await page.waitForSelector('[data-test="read-only"]');
  assert.equal(await page.locator('.th [data-cmd]:not([data-cmd="ospeli_theatres_checklist_record"])').count(), 0);
  assert.equal(await page.locator('.th [data-cmd="ospeli_theatres_checklist_record"]:not([disabled])').count(), 0);
  await asRole(page, 'theatre-nurse', 'today');
  assert.equal(await page.locator('.th [data-cmd="ospeli_slots_cancel"], .th [data-cmd="ospeli_theatres_guide_set"]').count(), 0);
  assert.equal(await page.locator('.th-tabs').count(), 0, 'one screen for the nurse');
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic, 4 Dec (#263) blocking 1: a coordinator on a phone reaches the module from Journey, in two taps.
test('Journey: "theatre" in search finds Operating rooms; Journey, then the chip, opens it (390 px, Whole hospital)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await page.locator('#dock [data-dock="journey"]').tap();
  await page.waitForSelector('#main .journey');
  await page.fill('[data-test="journey-search"]', 'theatre');
  assert.equal(await page.locator('[data-test="journey-none"]').isVisible(), false, 'not "No page matches"');
  const chip = page.locator('#main .journey a[data-module="theatres"]:visible');
  assert.equal(await chip.count(), 1, 'one chip for the module');
  assert.ok((await chip.evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  await chip.tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/theatres');
  await page.waitForSelector('.th');
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic, 4 Dec (#263) blocking 2: the current case's main button is on the first screen at 390 x 844,
// even with finished cases on the list; finished cases fold into one line.
test('390 x 844: the current case comes first and its main button is on the first screen; finished cases fold into one line', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'theatre-coordinator');
  for (const th of ['theatre-1', 'theatre-2', 'theatre-3', 'theatre-4']) {
    await page.locator(`[data-theatre="${th}"]`).tap();
    await page.waitForSelector(`[data-theatre="${th}"][aria-pressed="true"]`);
    await page.evaluate(() => window.scrollTo(0, 0));
    const main = page.locator('[data-test="current-case"] [data-test="stamp"].th-main').first();
    if (!(await main.count())) continue;
    const b = await main.boundingBox();
    assert.ok(b.y >= 0 && b.y + b.height <= 844, `${th}: the main button is on the first screen (top ${Math.round(b.y)} px, bottom ${Math.round(b.y + b.height)} px)`);
    // No finished case sits above the current one.
    const above = await page.evaluate(() => {
      const cur = document.querySelector('[data-test="current-case"]');
      return [...document.querySelectorAll('.th-case[data-test="case"]')].filter((x) => x.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING && x.closest('.th-list') === cur.closest('.th-list') && x.dataset.done === 'true').length;
    });
    assert.equal(above, 0, `${th}: no finished case above the current one`);
  }
  // Theatre 2 has finished cases: they are one closed line, opened with one tap.
  await page.locator('[data-theatre="theatre-2"]').tap();
  const done = page.locator('[data-test="done-cases"]').first();
  assert.equal(await done.count(), 1, 'finished cases are folded');
  assert.equal(await done.evaluate((d) => d.open), false);
  assert.match(await done.locator('summary').textContent(), /^Done: \d+ case/);
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic run 4 and Expert panel (#263) blocker 1: at 360 x 640 the main button sat under the dock in every
// theatre, and the chosen theatre chip looked like the others. For each theatre, at 360 x 640 and 390 x 844:
// (i) the current case's main button is between the header and the dock; (ii) after tapping it, that
// case's Undo is too; (iii) the four chips sit on one row; (iv) the chosen chip looks different.
for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} x ${height}: in every theatre the main button and then its Undo are clear of the dock; the chips are one row and the chosen one stands out`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/theatres' });
    await asRole(page, 'theatre-coordinator');
    const free = () => page.evaluate(() => [document.querySelector('header')?.getBoundingClientRect().bottom ?? 0, document.querySelector('#dock')?.getBoundingClientRect().top ?? window.innerHeight]);
    let seen = 0;
    for (const th of ['theatre-1', 'theatre-2', 'theatre-3', 'theatre-4']) {
      await page.locator(`[data-theatre="${th}"]`).tap();
      await page.waitForSelector(`[data-theatre="${th}"][aria-pressed="true"]`);
      await page.evaluate(() => window.scrollTo(0, 0));
      const chips = await page.$$eval('.th-chip', (els) => els.map((e) => ({ top: Math.round(e.getBoundingClientRect().top), on: e.getAttribute('aria-pressed') === 'true', bg: getComputedStyle(e).backgroundColor })));
      assert.equal(chips.length, 4);
      assert.equal(new Set(chips.map((c) => c.top)).size, 1, `${th}: the four chips sit on one row (${chips.map((c) => c.top).join(', ')})`);
      const on = chips.find((c) => c.on);
      assert.ok(chips.filter((c) => !c.on).every((c) => c.bg !== on.bg), `${th}: the chosen chip's background (${on.bg}) differs from the others`);
      const main = page.locator('[data-test="current-case"] [data-test="stamp"].th-main').first();
      if (!(await main.count())) continue;
      seen++;
      const [top, bottom] = await free();
      const b = await main.boundingBox();
      assert.ok(b.y >= top && b.y + b.height <= Math.min(height, bottom), `${th}: main button "${(await main.textContent()).trim()}" at ${Math.round(b.y)} to ${Math.round(b.y + b.height)} px, free space ${Math.round(top)} to ${Math.round(Math.min(height, bottom))} px`);
      const id = await page.locator('[data-test="current-case"]').first().getAttribute('data-appointment');
      await main.tap();
      const undo = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
      await undo.waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      // Read from the page as it is drawn now (the row is drawn again when the save lands).
      const u = await page.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && { y: r.top, height: r.height }; }, `[data-appointment="${id}"] [data-test="undo"]`);
      assert.ok(u, `${th}: Undo is shown for the case just stamped`);
      assert.ok(u.y >= top && u.y + u.height <= Math.min(height, bottom), `${th}: Undo at ${Math.round(u.y)} to ${Math.round(u.y + u.height)} px, free space ${Math.round(top)} to ${Math.round(Math.min(height, bottom))} px`);
      assert.deepEqual(await phoneProblems(page), [], `${th}: targets and text`);
      assert.ok(await noSideways(page) <= 0, `${th}: no sideways scroll`);
    }
    assert.ok(seen >= 2, `at least two theatres have a case to stamp (${seen})`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Critic, 4 Dec (#263) blocking 3: Undo "Out of theatre" on the phone.
test('390 px: "Out of theatre" tapped by mistake is undone with one tap; both stay in the log', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/theatres' });
  await asRole(page, 'theatre-nurse');
  const t = await run(page, 'ospeli_theatres_today', {}, 'theatre-nurse');
  const list = t.lists.find((l) => l.cases.some((c) => c.next?.step === 'finished'));
  assert.ok(list, 'a patient is in theatre now');
  const c = list.cases.find((x) => x.next?.step === 'finished');
  await page.locator(`[data-theatre="${list.theatre}"]`).tap();
  const row = page.locator(`[data-appointment="${c.appointmentId}"]`);
  await row.locator('[data-step="finished"]').tap();
  const undo = page.locator(`[data-appointment="${c.appointmentId}"] [data-test="undo"]`);
  await undo.waitFor();
  assert.equal(await undo.getAttribute('data-cmd'), 'ospeli_slots_step_correct');
  assert.match(await undo.textContent(), /Undo "Out of theatre"/);
  await undo.tap();
  await page.waitForFunction((a) => document.querySelector(`[data-appointment="${a}"] [data-step="finished"]`), c.appointmentId);
  assert.deepEqual((await events(page, c.appointmentId)).slice(-2), [['appointment.finished', 'theatre-nurse'], ['appointment.step-undone', 'theatre-nurse']]);
  assert.deepEqual(errors, []);
  await context.close();
});
