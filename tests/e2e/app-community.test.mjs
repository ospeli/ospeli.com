// Community care in the app (module community, area E2): every role and screen with no sideways scroll
// and no console error at 360, 390 and 1280 px; the community nurse's first five minutes on a 390 px
// touch phone (picks the round, taps Arrived then Done on the current stop, a fast second tap writes
// nothing, records "no answer at the door", undoes it and records it again; the measure and the
// coordinator's missed queue change); the clinic coordinator picks a next step for the flagged missed
// visit on a phone; the community services manager at 1280 px reads the four measures with definitions
// and switches the guide off and on; a role with no rights sees no action button; the round opens with
// no network and taps wait for a connection. The test switches roles in one browser, so it does not
// prove that separate phones share data. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: both rounds running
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
const events = (page, subject) => page.evaluate(async (s) => (await window.ospeli.core.events({ subject: s })).map((e) => [e.type, e.actorRole]), subject);
const kpi = async (page, id) => (await run(page, 'ospeli_community_summary', {}, 'community-manager')).kpis.find((k) => k.id === id);

const SCREENS = [['community-nurse', 'round'], ['clinic-coordinator', 'missed'], ['clinic-coordinator', 'round'], ['clinic-coordinator', 'summary'], ['community-manager', 'summary'], ['ops-manager', 'summary']];
const READY = { round: 'round', missed: 'missed-line', summary: 'guide' };
for (const width of [360, 390, 1280]) {
  test(`every role and screen renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/community' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      await page.waitForSelector(`.cm [data-test="${READY[screen]}"]`);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the main persona's first five minutes, untrained, on a phone.
test('the community nurse\'s first five minutes on a 390 px touch phone: Arrived then Done at the current stop, a second tap writes nothing, no answer, Undo; the measure and the missed queue change', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'community-nurse');
  assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'round', 'the nurse opens on today\'s round');
  await page.locator('[data-round="round-north"]').tap();
  await page.waitForSelector('[data-round="round-north"][aria-pressed="true"]');
  assert.deepEqual(await phoneProblems(page), [], 'round: phone rules');
  assert.match(await page.locator('.cm-note').textContent(), /address list stays in your site's own system/);
  const before = await kpi(page, 'visits-completed');
  const count = page.locator('[data-test="count"]');
  const countBefore = await count.textContent();
  // The current stop's one big button is on the first screen.
  const cur = page.locator('[data-test="current-stop"]');
  const id = await cur.getAttribute('data-appointment');
  const arrived = cur.locator('[data-test="arrived"]');
  assert.ok(await arrived.evaluate((b) => b.classList.contains('cm-main')), 'the current stop has the big button');
  const box = await arrived.boundingBox();
  assert.ok(box.height >= 56, `one big button (${box.height} px)`);
  assertFitsFirstScreen(box, 844, 'on the first screen');
  const n0 = (await events(page, id)).length;
  await arrived.tap();
  // A second tap where the button was, as a person checking it worked would: nothing more is written.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="arrived"]`);
  await page.waitForTimeout(300);
  assert.deepEqual((await events(page, id)).slice(n0).map((e) => e[0]), ['appointment.arrived'], 'one Arrived written');
  // Undo is offered for a slip; Done sits below the arrival time, in its own colour, once the lock ends.
  assert.equal(await page.locator(`[data-appointment="${id}"] [data-test="undo"]`).count(), 1);
  const done = page.locator(`[data-appointment="${id}"] [data-test="done"]`);
  await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="done"]`); return b && !b.disabled; }, id);
  const doneBox = await done.boundingBox();
  assert.ok(doneBox.y > box.y, 'Done is not where Arrived was');
  await done.tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="done"]`);
  assert.deepEqual((await events(page, id)).slice(n0).map((e) => e[0]), ['appointment.arrived', 'appointment.called', 'appointment.finished']);
  assert.notEqual(await count.textContent(), countBefore, 'the running count moved');
  // The next stop: could not visit, no answer at the door. The confirm says what it will save.
  const next = page.locator('[data-test="current-stop"]');
  const id2 = await next.getAttribute('data-appointment');
  assert.notEqual(id2, id);
  await next.locator('[data-test="not-visited"] summary').tap();
  const confirm = next.locator('[data-test="not-visited-confirm"]');
  assert.ok(await confirm.isDisabled(), 'no answer is chosen in advance');
  await next.locator('[data-pick="no-answer"]').tap();
  assert.equal(await confirm.textContent(), 'Save: No answer at the door');
  await confirm.tap();
  await page.waitForSelector(`[data-appointment="${id2}"][data-stop="not-visited"]`);
  // Undo the slip, then record it again.
  await page.locator(`[data-appointment="${id2}"] [data-test="undo"]`).tap();
  await page.waitForSelector(`[data-appointment="${id2}"][data-stop="to-visit"]`);
  await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-pick="no-answer"]`); return b; }, id2);
  const again = page.locator(`[data-appointment="${id2}"]`);
  if (!(await again.locator('[data-test="not-visited"][open]').count())) await again.locator('[data-test="not-visited"] summary').tap();
  await again.locator('[data-pick="no-answer"]').tap();
  await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="not-visited-confirm"]`); return b && !b.disabled; }, id2);
  await again.locator('[data-test="not-visited-confirm"]').tap();
  await page.waitForSelector(`[data-appointment="${id2}"][data-stop="not-visited"]`);
  assert.deepEqual((await events(page, id2)).map((e) => e[0]).slice(-3), ['appointment.no-show', 'appointment.step-undone', 'appointment.no-show']);
  // The measure and the coordinator's queue changed.
  const after = await kpi(page, 'visits-completed');
  assert.equal(after.numerator, before.numerator + 1);
  assert.equal(after.beside.noAnswer, before.beside.noAnswer + 1);
  const q = await run(page, 'ospeli_community_missed', { limit: 200 }, 'clinic-coordinator');
  assert.ok(q.items.some((i) => i.appointmentId === id2), 'the no answer is on the coordinator\'s queue');
  assert.deepEqual(await phoneProblems(page), [], 'round after the taps: phone rules');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the clinic coordinator\'s first five minutes on a 390 px touch phone: the flagged missed visit on top, a next step picked, the queue shrinks', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'clinic-coordinator');
  assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'missed');
  await page.waitForSelector('[data-test="missed-item"]');
  assert.deepEqual(await phoneProblems(page), [], 'missed: phone rules');
  const first = page.locator('[data-test="missed-item"]').first();
  assert.match(await first.locator('[data-test="suggestion"]').textContent(), /Return to the clinician to decide\. A person decides\./);
  const id = await first.getAttribute('data-appointment');
  const total = (await run(page, 'ospeli_community_missed', {}, 'clinic-coordinator')).total;
  const save = first.locator('[data-test="next-step-confirm"]');
  assert.ok(await save.isDisabled(), 'no next step chosen in advance');
  await first.locator('[data-pick="Return to the clinician to decide"]').tap();
  assert.equal(await save.textContent(), 'Save: Return to the clinician to decide');
  await save.tap();
  await waitUntil(page, (a) => !document.querySelector(`[data-test="missed-item"][data-appointment="${a}"]`), id);
  assert.equal((await run(page, 'ospeli_community_missed', {}, 'clinic-coordinator')).total, total - 1);
  assert.deepEqual((await events(page, id)).at(-1), ['community.missed-next-step', 'clinic-coordinator']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the community services manager at 1280 px: today, the five measures with definitions, the guide off and on', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/community' });
  await asRole(page, 'community-manager');
  assert.equal(await page.locator('.cm').getAttribute('data-screen'), 'summary');
  await page.waitForSelector('[data-test="guide"]');
  assert.equal(await page.locator('.cm-kpi').count(), 5, 'four measures and, from slice 2, re-planned visits done');
  assert.match(await page.locator('[data-test="today"]').textContent(), /North round/);
  await page.locator('[data-test="def-visits-completed"] summary').click();
  assert.match(await page.locator('[data-test="def-visits-completed"]').textContent(), /Source: local definition/);
  assert.ok(await page.locator('[data-test="suggestions"] li').count() >= 1, 'the guide has suggestions');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => /^Off\./.test(document.querySelector('[data-test="guide-state"]')?.textContent || ''));
  assert.equal(await page.locator('[data-test="suggestions"]').count(), 0, 'no suggestions with the guide off');
  assert.equal(await page.locator('.cm-kpi').count(), 5, 'the measures stay');
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => /^On\./.test(document.querySelector('[data-test="guide-state"]')?.textContent || ''));
  assert.ok(await page.locator('[data-test="page-coming-later"] [data-later="register"]').count() === 1, 'the register is labelled coming later');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights sees no action button, only the read-only view', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'ops-manager', 'summary');
  await page.waitForSelector('[data-test="guide"]');
  assert.equal(await page.locator('.cm [data-cmd]').count(), 0);
  assert.deepEqual(await phoneProblems(page), [], 'summary: phone rules');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the round opens with no network; on a device that lost its site server the taps wait and the nurse is told to note it on paper', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'community-nurse');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await waitUntil(page, () => Boolean(navigator.serviceWorker.controller)).catch(async () => { await page.reload(); await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller)); });
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('[data-test="round"]');
  assert.ok(await page.locator('[data-test="current-stop"]').count() > 0, 'the round opens with no network');
  await page.evaluate(() => { document.documentElement.dataset.site = 'offline'; });
  await page.waitForSelector('[data-test="offline"]');
  assert.match(await page.locator('[data-test="offline"]').textContent(), /note it on paper/);
  const big = page.locator('[data-test="current-stop"] .cm-main').first();
  assert.ok(await big.isDisabled(), 'taps wait for a connection');
  await context.setOffline(false);
  assert.deepEqual(errors.filter((e) => !/net::|Failed to fetch|ERR_INTERNET_DISCONNECTED/.test(e)), []);
  await context.close();
});

// ospeli/ospeli#269, run 4: the theatres Critic's common blockers, checked here for community care.
const CORAL = 'rgb(224, 88, 62)';
const coralUses = (page) => page.evaluate((coral) => {
  const out = [];
  for (const el of document.querySelectorAll('.cm, .cm *')) {
    const cs = getComputedStyle(el);
    for (const p of ['color', 'backgroundColor', 'borderLeftColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'outlineColor']) {
      if (cs[p] === coral && !(p.startsWith('border') && parseFloat(cs[p.replace('Color', 'Width')]) === 0) && !(p === 'outlineColor' && cs.outlineStyle === 'none')) out.push(`${el.tagName}.${el.className} ${p}`);
    }
  }
  return out;
}, CORAL);

test('Journey: "community" in search finds Community care; Journey, then the chip, opens it (390 px, Whole hospital)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, department: 'whole-hospital' });
  await page.locator('#dock [data-dock="journey"]').tap();
  await page.waitForSelector('#main .journey');
  await page.fill('[data-test="journey-search"]', 'community');
  assert.equal(await page.locator('[data-test="journey-none"]').isVisible(), false, 'not "No page matches"');
  const chip = page.locator('#main .journey a[data-module="community"]:visible');
  assert.equal(await chip.count(), 1, 'one chip for the module');
  assert.ok((await chip.evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  await chip.tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/community');
  await page.waitForSelector('.cm');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} x ${height}: on every round the current stop's main button is on the first screen, clear of the dock`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/community' });
    await asRole(page, 'community-nurse');
    for (const r of ['round-north', 'round-east']) {
      await page.locator(`[data-round="${r}"]`).tap();
      await page.waitForSelector(`[data-round="${r}"][aria-pressed="true"]`);
      await page.evaluate(() => window.scrollTo(0, 0));
      const main = page.locator('[data-test="current-stop"] .cm-main').first();
      assert.equal(await main.count(), 1, `${r}: a current stop with its main button`);
      const b = await main.boundingBox();
      const dockTop = await page.evaluate(() => { const d = document.querySelector('#dock'); const x = d?.getBoundingClientRect(); return x && x.height && getComputedStyle(d).position === 'fixed' ? x.top : window.innerHeight; });
      assert.ok(b.y >= 0, `${r}: main button ${Math.round(b.y)} to ${Math.round(b.y + b.height)} px, dock from ${Math.round(dockTop)} px`);
      assertFitsFirstScreen(b, dockTop, `${r}: main button ${Math.round(b.y)} to ${Math.round(b.y + b.height)} px, dock from ${Math.round(dockTop)} px`, { edge: 'the dock' });
    }
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('Undo on every step the nurse records (390 px touch): a wrong Done goes back to Arrived, a wrong "Patient asked to cancel" and "Not reached" go back to visit; nothing erased', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'community-nurse');
  await page.locator('[data-round="round-north"]').tap();
  await page.waitForSelector('[data-round="round-north"][aria-pressed="true"]');
  const cur = page.locator('[data-test="current-stop"]');
  const id = await cur.getAttribute('data-appointment');
  await cur.locator('[data-test="arrived"]').tap();
  await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="done"]`); return b && !b.disabled; }, id);
  await page.locator(`[data-appointment="${id}"] [data-test="done"]`).tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="done"]`);
  const undoDone = page.locator(`[data-appointment="${id}"] [data-test="undo"]`);
  assert.equal(await undoDone.textContent(), 'Undo "Done"');
  await undoDone.tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="arrived"]`);
  assert.deepEqual((await events(page, id)).map((e) => e[0]).slice(-5), ['appointment.arrived', 'appointment.called', 'appointment.finished', 'appointment.step-undone', 'appointment.step-undone']);
  await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="done"]`); return b && !b.disabled; }, id);
  await page.locator(`[data-appointment="${id}"] [data-test="done"]`).tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="done"]`);
  for (const pick of ['patient-cancelled', 'not-reached']) {
    const stop = page.locator('[data-test="current-stop"]');
    const sid = await stop.getAttribute('data-appointment');
    assert.notEqual(sid, id);
    if (!(await stop.locator('[data-test="not-visited"][open]').count())) await stop.locator('[data-test="not-visited"] summary').tap();
    await stop.locator(`[data-pick="${pick}"]`).tap();
    await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="not-visited-confirm"]`); return b && !b.disabled; }, sid);
    await stop.locator('[data-test="not-visited-confirm"]').tap();
    await page.waitForSelector(`[data-appointment="${sid}"][data-stop="not-visited"]`);
    await page.locator(`[data-appointment="${sid}"] [data-test="undo"]`).tap();
    await page.waitForSelector(`[data-appointment="${sid}"][data-stop="to-visit"]`);
    assert.deepEqual((await events(page, sid)).map((e) => e[0]).slice(-2), ['appointment.cancelled', 'appointment.step-undone'], `${pick} undone, both kept`);
  }
  assert.deepEqual(await phoneProblems(page), []);
  assert.deepEqual(errors, []);
  await context.close();
});

test('no coral on any community screen for any role: coral is for a true alarm only, and nothing here is one', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/community' });
  for (const [role, screen] of SCREENS) {
    await asRole(page, role, screen);
    await page.waitForSelector(`.cm [data-test="${READY[screen]}"]`);
    for (const d of await page.locator('.cm details').all()) await d.evaluate((x) => { x.open = true; });
    if (screen === 'round') for (const r of ['round-north', 'round-east']) {
      await page.locator(`[data-round="${r}"]`).tap();
      await page.waitForSelector(`[data-round="${r}"][aria-pressed="true"]`);
      assert.deepEqual(await coralUses(page), [], `${role} ${screen} ${r}`);
    }
    assert.deepEqual(await coralUses(page), [], `${role} ${screen}`);
  }
  // The offline notice is not an alarm either.
  await asRole(page, 'community-nurse');
  await page.evaluate(() => { document.documentElement.dataset.site = 'offline'; });
  await page.waitForSelector('[data-test="offline"]');
  assert.deepEqual(await coralUses(page), [], 'offline notice');
  assert.deepEqual(errors, []);
  await context.close();
});

// #306 (Expert panel blocker 2): right after Done, the next stop's main button and the closed stop's
// Undo sit above the dock, so a tap on the button never lands on the dock (which would open Walk).
const dockTopOf = (page) => page.evaluate(() => { const d = document.querySelector('#dock'); const x = d?.getBoundingClientRect(); return x && x.height && getComputedStyle(d).position === 'fixed' ? x.top : window.innerHeight; });
for (const [width, height, touch] of [[360, 640, true], [390, 844, true], [1280, 860, false]]) {
  test(`${width} x ${height}: after Arrived then Done on the East round, the next stop's main button and the Undo are clear of the dock (#306)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, path: '#/community' });
    const tap = (loc) => (touch ? loc.tap() : loc.click());
    await asRole(page, 'community-nurse');
    await tap(page.locator('[data-round="round-east"]'));
    await page.waitForSelector('[data-round="round-east"][aria-pressed="true"]');
    const id = await page.locator('[data-test="current-stop"]').getAttribute('data-appointment');
    if (await page.locator(`[data-appointment="${id}"][data-stop="to-visit"]`).count()) {
      await tap(page.locator(`[data-appointment="${id}"] [data-test="arrived"]`));
      await page.waitForSelector(`[data-appointment="${id}"][data-stop="arrived"]`);
    }
    await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="done"]`); return b && !b.disabled; }, id);
    await tap(page.locator(`[data-appointment="${id}"] [data-test="done"]`));
    await page.waitForSelector(`[data-appointment="${id}"][data-stop="done"]`);
    // Wait for the 3 s lock to end and the screen to settle, as the nurse would, without scrolling.
    await page.waitForTimeout(3300);
    const next = page.locator('[data-test="current-stop"]');
    const nextId = await next.getAttribute('data-appointment');
    assert.notEqual(nextId, id, 'a new current stop');
    await waitUntil(page, () => { const b = document.querySelector('[data-test="current-stop"] .cm-main'); return b && !b.disabled; });
    const dockTop = await dockTopOf(page);
    const b = await next.locator('.cm-main').first().boundingBox();
    // Too tight for 30 px to spare (ospeli/ospeli#231, reported on #155): kept at its old margin, listed in tests/unit/first-screen-spare-231.test.mjs. Run 50022530000: 8 px above the dock at 360x640.
    assert.ok(b.y >= 0 && b.y + b.height <= dockTop, `(i) next stop's main button ${Math.round(b.y)} to ${Math.round(b.y + b.height)} px, dock from ${Math.round(dockTop)} px`);
    const hit = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); const m = document.querySelector('[data-test="current-stop"] .cm-main'); return el === m || m.contains(el) ? 'button' : `${el?.tagName}.${el?.className}`; }, [b.x + b.width / 2, b.y + b.height / 2]);
    assert.equal(hit, 'button', '(ii) a tap at its centre lands on the button');
    const u = await page.locator(`[data-appointment="${id}"] [data-test="undo"]`).boundingBox();
    assert.ok(u, 'the closed stop keeps its Undo');
    assert.ok(u.y >= 0, `(iii) the closed stop's Undo ${Math.round(u.y)} to ${Math.round(u.y + u.height)} px, dock from ${Math.round(dockTop)} px`);
    assertFitsFirstScreen(u, dockTop, `(iii) the closed stop's Undo ${Math.round(u.y)} to ${Math.round(u.y + u.height)} px, dock from ${Math.round(dockTop)} px`, { edge: 'the dock' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, true, 'no sideways scroll');
    if (touch) assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// #305 (Expert panel blocker 1): a stop the nurse marks "Not reached" reaches the clinic coordinator's
// missed queue, where a person picks the next step.
test('390 px touch: a stop marked "Not reached: round ran out of time" is on the coordinator\'s missed queue and takes a next step (#305)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/community' });
  await asRole(page, 'community-nurse');
  await page.locator('[data-round="round-north"]').tap();
  await page.waitForSelector('[data-round="round-north"][aria-pressed="true"]');
  // The current stop, once it is still to visit (finish one already arrived first, as the nurse would).
  let id = await page.locator('[data-test="current-stop"]').getAttribute('data-appointment');
  if (await page.locator(`[data-appointment="${id}"][data-stop="arrived"]`).count()) {
    await waitUntil(page, (a) => { const b = document.querySelector(`[data-appointment="${a}"] [data-test="done"]`); return b && !b.disabled; }, id);
    await page.locator(`[data-appointment="${id}"] [data-test="done"]`).tap();
    await page.waitForSelector(`[data-appointment="${id}"][data-stop="done"]`);
    id = await page.locator('[data-test="current-stop"]').getAttribute('data-appointment');
  }
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="to-visit"]`);
  await page.locator(`[data-appointment="${id}"] [data-test="not-visited"] summary`).tap();
  await page.locator(`[data-appointment="${id}"] [data-pick="not-reached"]`).tap();
  await page.locator(`[data-appointment="${id}"] [data-test="not-visited-confirm"]`).tap();
  await page.waitForSelector(`[data-appointment="${id}"][data-stop="not-visited"]`);
  assert.deepEqual((await events(page, id)).map((e) => e[0]).slice(-1), ['appointment.cancelled']);
  // The clinic coordinator's queue has it, with its reason; a next step takes it off.
  await asRole(page, 'clinic-coordinator', 'missed');
  await page.waitForSelector('.cm [data-test="missed-line"]');
  const item = page.locator(`[data-test="missed-item"][data-appointment="${id}"]`);
  assert.equal(await item.count(), 1, 'the not reached visit is on the coordinator\'s queue');
  assert.match(await item.textContent(), /Not reached: round ran out of time/);
  assert.deepEqual(await phoneProblems(page), []);
  const w = await run(page, 'ospeli_community_missed_next_step', { appointmentId: id, step: 'Book again' }, 'clinic-coordinator');
  assert.ok(!w.error, w.message);
  const q = await run(page, 'ospeli_community_missed', { limit: 200 }, 'clinic-coordinator');
  assert.ok(!q.items.some((x) => x.appointmentId === id), 'off the queue once a next step is recorded');
  assert.deepEqual(errors, []);
  await context.close();
});

// Slice 2 (#269, swarm run 9): the clinic coordinator re-plans a missed visit onto its round's next
// planned day from the queue, then undoes it; picks a next step and undoes that too (Critic run 9,
// finding 2). Every tap lands (above the dock), 44 px targets and 15 px text on phones.
for (const [width, height, touch] of [[360, 640, true], [390, 844, true], [1280, 860, false]]) {
  test(`${width} x ${height}: the coordinator re-plans a missed visit onto its round's next day and undoes it, then picks a next step and undoes it; back on the queue each time, nothing erased (#269 slice 2)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, path: '#/community' });
    const tap = (loc) => (touch ? loc.tap() : loc.click());
    await asRole(page, 'clinic-coordinator', 'missed');
    await page.waitForSelector('.cm [data-test="missed-line"]');
    const first = page.locator('[data-test="missed-item"]:has([data-test="replan"])').first();
    const id = await first.getAttribute('data-appointment');
    const word = (await first.locator('[data-test="replan"]').textContent()).replace(/^Re-plan: /, '');
    assert.match(word, /^(North|East) round, (Mon|Tue|Wed|Thu|Fri) \d+ Nov, (North|East) \d$/);
    await tap(first.locator('[data-test="replan"]'));
    const confirm = page.locator(`[data-test="missed-item"][data-appointment="${id}"] [data-test="next-step-confirm"]`);
    assert.equal(await confirm.textContent(), `Save: re-plan on ${word}`);
    await tap(confirm);
    await page.waitForSelector(`[data-test="last-saved"][data-appointment="${id}"]`);
    assert.equal(await page.locator(`[data-test="missed-item"][data-appointment="${id}"]`).count(), 0, 'off the queue');
    const q = await run(page, 'ospeli_community_missed', { limit: 200 }, 'clinic-coordinator');
    const rec = q.recent.find((x) => x.appointmentId === id);
    assert.match(rec.nextStep.step, /^Re-planned: /);
    const newId = rec.undo.input.appointmentId;
    assert.deepEqual((await events(page, newId)).map((e) => e[0]), ['appointment.booked']);
    if (touch) assert.deepEqual(await phoneProblems(page), []);
    // Undo the re-plan from the "Saved" line: back on the queue; the booking stays in the log, cancelled as booked in error.
    await tap(page.locator('[data-test="last-saved"] [data-test="next-step-undo"]'));
    await page.waitForSelector(`[data-test="missed-item"][data-appointment="${id}"]`);
    assert.deepEqual((await events(page, newId)).map((e) => e[0]), ['appointment.booked', 'appointment.cancelled']);
    // Pick a next step, then undo it the same way.
    const item = page.locator(`[data-test="missed-item"][data-appointment="${id}"]`);
    await tap(item.locator('[data-pick="Try contact again (outside Ospeli)"]'));
    await tap(item.locator('[data-test="next-step-confirm"]'));
    await page.waitForSelector(`[data-test="last-saved"][data-appointment="${id}"]`);
    assert.equal(await page.locator(`[data-test="missed-item"][data-appointment="${id}"]`).count(), 0);
    await tap(page.locator('[data-test="last-saved"] [data-test="next-step-undo"]'));
    await page.waitForSelector(`[data-test="missed-item"][data-appointment="${id}"]`);
    assert.deepEqual((await events(page, id)).map((e) => e[0]).slice(-2), ['community.missed-next-step', 'community.missed-next-step-undone'], 'nothing erased');
    assert.equal(await noSideways(page) <= 0, true, 'no sideways scroll');
    if (touch) assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
