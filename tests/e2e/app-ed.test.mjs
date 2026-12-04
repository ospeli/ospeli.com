// Emergency department flow in the app (module ed, area A2): every screen with no sideways scroll
// and no console error at 360, 390 and 1280 px; the charge nurse's first five minutes on a 390 px
// touch phone, offline (a new ambulance arrival, handed over, Triaged undone by Undo then saved,
// waiting for a doctor, Seen, Decision: admit, the card now reads "Waiting for a bed", the counts
// and the measures change, the escalation level raised in two taps); targets at least 44 px and text
// at least 15 px; the operations manager at 1280 px reads five measures with definitions, the
// triggers and the guide, and switches the guide off and on; a read-only role sees no action button
// and one line saying who can. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T15:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function go(page, role, screen = '') {
  await setRole(page, role);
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

for (const width of [360, 390, 1280]) {
  test(`every screen at ${width} px: no sideways scroll, no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK });
    for (const [role, screen] of [['ae-nic', 'board'], ['ae-nic', 'handover'], ['ae-nic', 'beds'], ['ae-nic', 'overview'], ['ops-manager', ''], ['bed-manager', '']]) {
      await go(page, role, screen);
      assert.ok(await noSideways(page) <= 0, `${role} ${screen}: scrolls sideways at ${width} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the charge nurse\'s first five minutes on a 390 px phone, offline: arrival, handover, Undo, stages, waiting for a bed, escalation', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK });
  const kpiN = async (id) => { await go(page, 'ae-nic', 'overview'); return Number(await page.getAttribute(`[data-kpi="${id}"]`, 'data-n')); };
  const was = { handover: await kpiN('ambulance-handover'), triage: await kpiN('ed-time-to-triage') };
  await page.evaluate(() => { location.hash = '#/ed'; });
  await page.waitForFunction(() => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector('[data-test="counts"]'));
  assert.equal(await page.getAttribute('.ed', 'data-screen'), 'board', 'the charge nurse opens on the board');
  // The main task is on the first screen.
  const top = await page.locator('[data-test="new-arrival"]').boundingBox();
  assert.ok(top.y + top.height < 844, 'New arrival is on the first screen');
  assert.deepEqual(await phoneProblems(page), []);
  await context.setOffline(true);
  const count = (k) => page.locator(`[data-count="${k}"] b`).textContent().then(Number);
  const before = { in: await count('in'), bed: await count('bed') };
  await page.tap('[data-test="new-arrival"]');
  assert.equal(await page.locator('[data-test="add-arrival"]').isDisabled(), true, 'nothing is pre-chosen');
  await page.tap('[data-test="arrival"] [data-mode="ambulance"]');
  await page.tap('[data-test="add-arrival"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-count="in"] b')?.textContent) === n + 1, before.in);
  const code = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'code.opened' })).at(-1).subject);
  const card = page.locator(`.ed-card[data-code="${code}"]`);
  await card.locator('[data-test="handover"]').tap();
  await page.waitForFunction((c) => !document.querySelector(`.ed-card[data-code="${c}"] [data-test="handover"]`), code);
  // A slip: Triaged, then Undo. Nothing is written.
  const n0 = await page.evaluate(() => window.ospeli.core.eventCount());
  await card.locator('[data-test="next"]').first().tap();
  await card.locator('[data-test="undo"]').waitFor();
  assert.equal(await card.locator('[data-test="next"]').count(), 0, 'while held, no next-stage button sits under the finger');
  await card.locator('[data-test="undo"]').tap();
  await page.clock.runFor(8000);
  assert.equal(await page.evaluate(() => window.ospeli.core.eventCount()), n0, 'Undo: nothing saved');
  assert.equal(await card.getAttribute('data-stage'), 'ed.arrived');
  // Triaged for real: saved after the hold.
  const tapStage = async (stage) => {
    await card.locator(`[data-stage="${stage}"]`).tap();
    await page.clock.runFor((5 + 1) * 1000);
    await page.waitForFunction(([c, s]) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === s, [code, stage]);
  };
  await tapStage('ed.triaged');
  await card.locator('[data-test="more"] > summary').tap();
  await card.locator('[data-waiting="doctor"]').tap();
  await page.waitForFunction((c) => /Waiting for: doctor/.test(document.querySelector(`.ed-card[data-code="${c}"] .ed-facts`)?.textContent || ''), code);
  await tapStage('ed.seen');
  await tapStage('ed.decision-admit');
  assert.match(await card.locator('.ed-facts').textContent(), /Waiting for a bed/);
  assert.equal(await card.locator('[data-test="next"]').first().textContent(), 'Bed asked for');
  assert.equal(await count('bed'), before.bed + 1);
  // Escalation in two taps: level, confirm.
  const lvl = Number(await page.getAttribute('[data-test="escalation"]', 'data-level'));
  const want = lvl === 4 ? 3 : lvl + 1;
  await page.tap(`[data-test="escalation"] [data-level="${want}"]`);
  await page.tap('[data-test="confirm-level"]');
  await page.waitForFunction((w) => document.querySelector('[data-test="escalation"]')?.dataset.level === String(w), want);
  assert.deepEqual(await phoneProblems(page), []);
  assert.ok(await noSideways(page) <= 0);
  // The measures changed: one more handover and one more triage counted.
  await context.setOffline(false);
  assert.equal(await kpiN('ambulance-handover'), was.handover + 1);
  assert.equal(await kpiN('ed-time-to-triage'), was.triage + 1);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the operations manager at 1280 px: five measures with definitions, the escalation triggers, the guide off and on', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK });
  await go(page, 'ops-manager');
  assert.equal(await page.getAttribute('.ed', 'data-screen'), 'overview', 'the manager opens on escalation and measures');
  assert.equal(await page.locator('[data-kpi]').count(), 5);
  for (const id of ['time-in-department', 'ed-time-to-triage', 'decision-to-departure', 'ambulance-handover', 'left-before-seen']) {
    await page.click(`[data-kpi="${id}"] [data-test="definition"] > summary`);
    assert.match(await page.locator(`[data-kpi="${id}"] [data-test="definition"]`).textContent(), /Source: local definition/);
  }
  assert.equal(await page.locator('[data-test="triggers"] li').count(), 3);
  assert.equal(await page.locator('[data-test="coming-later"]').count(), 1);
  assert.doesNotMatch(await page.locator('.ed').textContent(), /\bplanned\b/i, '"Coming later", never "planned" inside a measure');
  await page.click('[data-test="guide-switch"]');
  await page.waitForSelector('[data-test="guide"][data-on="false"] [data-test="guide-off"]');
  assert.equal(await page.locator('[data-kpi]').count(), 5, 'the measures stay with the guide off');
  await page.click('[data-test="guide-switch"]');
  await page.waitForSelector('[data-test="guide"][data-on="true"]');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a read-only role sees the board with no action button and one line saying who can', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, clock: CLOCK });
  await go(page, 'estates-tech', 'board');
  assert.equal(await page.locator('.ed [data-cmd]').count(), 0);
  assert.match(await page.locator('[data-test="who-can"]').textContent(), /Emergency department charge nurse can log arrivals and stages/);
  assert.ok(await page.locator('.ed-card').count() > 0, 'the board is still shown');
  assert.deepEqual(errors, []);
  await context.close();
});
