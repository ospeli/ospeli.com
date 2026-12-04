// Incidents, risk and actions in the app (module incidents): every screen for the roles that use it
// with no sideways scroll, no console error and no serious axe fault at 360, 390 and 1280 px; phone
// rules (targets 44 px, text 15 px) for any member of staff; a role with no rights sees no action
// button and one line saying who can. And the first-five-minutes tests (ospeli/ospeli#112): a member
// of staff reports a near miss on a 390 px touch phone in under a minute; the patient safety lead
// reviews it on a 390 px phone; the manager view, the guide switch and the risk register at 1280 px.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* the axe test says so below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const SCREENS = ['report', 'queue', 'actions', 'risks', 'measures'];
const ROOT = '.mod-incidents';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
// Leave the page first, so going to the same address with a new role always draws it afresh.
async function go(page, role, screen, expect = screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => { location.hash = '#/journey'; });
  await page.waitForFunction(() => !document.querySelector('.mod-incidents'));
  await page.evaluate((s) => { location.hash = `#/incidents/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.mod-incidents'); return x && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0; }, [role, expect]);
}
const drawn = (page) => page.evaluate(() => Number(document.querySelector('.mod-incidents')?.dataset.drawn || 0));
async function tap(page, sel) {
  const n = await drawn(page);
  const l = page.locator(sel).first();
  await l.scrollIntoViewIfNeeded();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await l.tap(); else await l.click();
  await page.waitForFunction((was) => Number(document.querySelector('.mod-incidents')?.dataset.drawn || 0) > was, n);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const phoneProblems = (page) => page.evaluate((root) => {
  const out = [];
  for (const el of document.querySelectorAll(`${root} button, ${root} a, ${root} summary, ${root} input, ${root} select, ${root} textarea`)) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll(`${root} *`)) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${getComputedStyle(el).fontSize}`);
  }
  return out;
}, ROOT);
async function seriousFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document.querySelector('main') || document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`));
  });
}

test('every screen: no sideways scroll, no console error and no serious axe fault at 360, 390 and 1280 px; phone rules for a member of staff', async () => {
  assert.ok(axeSource, 'axe-core is installed (npm install --no-save --no-package-lock axe-core@4.14.1)');
  for (const width of [360, 390, 1280]) {
    const { context, page, errors } = await openPage(env, { width, clock: CLOCK, touch: width < 500 });
    for (const role of ['staff', 'safety-lead', 'ward-nurse', 'quality-lead', 'porter']) {
      for (const s of SCREENS.filter((x) => x !== 'queue' || !['staff', 'porter'].includes(role))) {
        await go(page, role, s);
        assert.ok(await noSideways(page) <= 0, `${role} ${s} at ${width}: no sideways scroll`);
        if (width < 500 && role === 'staff') assert.deepEqual(await phoneProblems(page), [], `${s}: targets 44 px and text 15 px`);
        if (role === 'safety-lead' || (role === 'staff' && s === 'report')) assert.deepEqual(await seriousFaults(page), [], `${role} ${s} at ${width}: no serious axe fault`);
      }
    }
    // An opened report card (the triage form) passes too.
    await go(page, 'safety-lead', 'queue');
    await tap(page, '[data-test="open"]');
    assert.deepEqual(await seriousFaults(page), [], `the triage card at ${width}`);
    if (width < 500) assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, [], `no console error at ${width}`);
    await context.close();
  }
});

test('first five minutes, any member of staff on a 390 px touch phone: a near miss reported in under a minute, a name refused, the queue grows', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  // Chosen in the role picker, "Staff member" lands straight on the report form.
  await setRole(page, 'staff');
  await page.waitForSelector('.mod-incidents[data-screen="report"][data-drawn]');
  assert.equal(await page.evaluate(() => location.hash), '#/incidents');
  const before = await cmd(page, 'ospeli_incidents_queue', {}, 'safety-lead');
  const t0 = Date.now();
  assert.equal(await page.locator('[data-test="next"]').isDisabled(), true, 'nothing picked in advance');
  assert.ok((await page.locator('[data-test="report-step-1"]').boundingBox()).y < 844, 'the form is on the first screen');
  await tap(page, '[data-test="pick-type-estate"]');
  await tap(page, '[data-test="pick-near-yes"]');
  await tap(page, '[data-test="next"]');
  await tap(page, '[data-test="pick-place-ward-a2"]');
  await tap(page, '[data-test="next"]');
  await tap(page, '[data-test="pick-when-now"]');
  await tap(page, '[data-test="next"]');
  assert.equal(await page.locator('[data-test="send"]').isDisabled(), true);
  await tap(page, '[data-test="pick-done-area-safe"]');
  assert.match(await page.locator('.inc-role-line').textContent(), /never your name/);
  // A note naming a person is refused; nothing saved; the form is kept.
  await page.fill('[data-test="note"]', 'Nurse Smith dropped it, call 555 0101');
  await tap(page, '[data-test="send"]');
  assert.equal((await cmd(page, 'ospeli_incidents_queue', {}, 'safety-lead')).total, before.total, 'nothing saved');
  assert.equal(await page.locator('[data-test="note"]').inputValue(), 'Nurse Smith dropped it, call 555 0101', 'the form is kept');
  assert.equal(await page.locator('[data-test="pick-done-area-safe"]').getAttribute('aria-pressed'), 'true');
  await page.fill('[data-test="note"]', 'Ceiling tile loose above the corridor sink');
  await tap(page, '[data-test="send"]');
  const got = await page.locator('[data-test="received"] h2').textContent();
  assert.match(got, /Received: reference inc-\d{5}/);
  assert.ok(Date.now() - t0 < 60e3, `reported in ${Math.round((Date.now() - t0) / 1000)} s`);
  const after = await cmd(page, 'ospeli_incidents_queue', {}, 'safety-lead');
  assert.equal(after.total, before.total + 1);
  // The staff member sees no one else's reports and no ranking.
  await go(page, 'staff', 'queue', 'report'); // not one of the staff member's screens: it falls back to the report form
  assert.equal(await page.locator('[data-incident]').count(), 0);
  assert.equal(await page.locator(`${ROOT} [data-cmd="ospeli_incidents_triage"]`).count(), 0);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('first five minutes, the patient safety lead on a 390 px phone: triage the oldest report, agree an action, mark a duplicate', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'safety-lead', 'queue');
  const q = await cmd(page, 'ospeli_incidents_queue', {}, 'safety-lead');
  const first = q.incidents.find((i) => i.state === 'new');
  assert.ok(first, 'a report waiting for triage');
  const m0 = await cmd(page, 'ospeli_incidents_measures', { days: 30 }, 'safety-lead');
  const tri0 = m0.kpis.find((k) => k.id === 'inc-time-to-triage').numerator;
  const card = `[data-incident="${first.id}"]`;
  await tap(page, `${card} [data-test="open"]`);
  assert.equal(await page.locator(`${card} [data-test="save-triage"]`).isDisabled(), true, 'no grade chosen in advance');
  await tap(page, `${card} [data-test="pick-grade-none"]`);
  await tap(page, `${card} [data-test="pick-response-local-review"]`);
  await tap(page, `${card} [data-test="pick-factors-process"]`);
  await tap(page, `${card} [data-test="save-triage"]`);
  const m1 = await cmd(page, 'ospeli_incidents_measures', { days: 30 }, 'safety-lead');
  assert.equal(m1.kpis.find((k) => k.id === 'inc-time-to-triage').numerator, tri0 + 1, 'time to triage counts it');
  // Agree an action on the shared action object.
  const q2 = await cmd(page, 'ospeli_incidents_queue', { state: 'all' }, 'safety-lead');
  assert.equal(q2.incidents.find((i) => i.id === first.id).state, 'triaged');
  await cmd(page, 'ospeli_actions_create', { title: 'Put a wet floor sign by the corridor sink', ownerRole: 'cleaner', source: { kind: 'incident', id: first.id }, dueDate: '2026-11-27' }, 'safety-lead');
  const al = await cmd(page, 'ospeli_actions_list', { sourceKind: 'incident', sourceId: first.id }, 'safety-lead');
  assert.equal(al.total, 1);
  // The owner role sees it in "My actions" and marks it done.
  await go(page, 'cleaner', 'actions');
  const row = `[data-action="${al.actions[0].id}"]`;
  assert.equal(await page.locator(row).count(), 1, 'on the owner role\'s list');
  await tap(page, `${row} [data-test="done"]`);
  const done = await cmd(page, 'ospeli_actions_get', { actionId: al.actions[0].id }, 'safety-lead');
  assert.equal(done.action.status, 'done');
  // The lead records whether it worked.
  await go(page, 'safety-lead', 'actions');
  await tap(page, `${row} [data-test="pick-chk:${al.actions[0].id}-worked"]`);
  await tap(page, `${row} [data-test="save-check"]`);
  assert.equal((await cmd(page, 'ospeli_actions_get', { actionId: al.actions[0].id }, 'safety-lead')).action.checkResult, 'worked');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the manager view at 1280 px: five measures with definitions, the guide switch, the risk register; a role with no rights sees no action button', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK });
  await go(page, 'quality-lead', 'measures');
  const tiles = page.locator(`${ROOT} [data-test="kpis"] [data-kpi]`);
  assert.equal(await tiles.count(), 5);
  for (const id of ['inc-reports', 'inc-time-to-triage', 'inc-overdue-actions', 'inc-risks-reviewed', 'inc-harm-share']) {
    assert.match(await page.locator(`[data-kpi="${id}"] .inc-kpi-value`).textContent(), /\d|None yet/);
    assert.match(await page.locator(`[data-kpi="${id}"] details`).textContent(), /Source:/);
  }
  assert.match(await page.locator('[data-kpi="inc-reports"]').textContent(), /better reporting, not less safety/);
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  assert.ok(await page.locator('[data-test="suggestions"] [data-rule="cluster"]').count() >= 1, 'the cluster rule shows on the example hospital');
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /off/);
  assert.equal(await page.locator('[data-test="suggestions"]').count(), 0);
  assert.equal(await tiles.count(), 5, 'the measures stay with the guide off');
  await tap(page, '[data-test="guide-switch"]');
  assert.match(await page.locator('[data-test="guide"] h2').textContent(), /on/);
  // The risk register: likelihood and impact beside the score; add a risk on screen.
  await go(page, 'quality-lead', 'risks');
  assert.match(await page.locator('[data-test="matrix-label"]').textContent(), /Example matrix, set locally/);
  const n = await page.locator('[data-risk]').count();
  assert.ok(n >= 4);
  assert.match(await page.locator('[data-risk]').first().textContent(), /Likelihood \d .* impact \d/);
  await tap(page, '[data-test="add-risk"]');
  await page.fill('[data-test="risk-title"]', 'Spare oxygen cylinders stored by the fire exit');
  await page.locator('[data-test="risk-title"]').dispatchEvent('input');
  await tap(page, '[data-test="pick-cat-estate"]');
  await tap(page, '[data-test="pick-l-3"]');
  await tap(page, '[data-test="pick-i-4"]');
  await page.selectOption('[data-test="risk-owner"]', 'facilities-manager');
  await page.fill('[data-test="risk-date"]', '2026-12-15');
  await page.locator('[data-test="risk-date"]').dispatchEvent('input');
  await tap(page, '[data-test="pick-l-3"]'); // a redraw picks up the date typed
  await tap(page, '[data-test="save-risk"]');
  assert.equal(await page.locator('[data-risk]').count(), n + 1);
  assert.match(await page.locator('[data-risk]', { hasText: 'Spare oxygen cylinders' }).textContent(), /High 12/);
  // A role with no rights: no action button, one line saying who can.
  await go(page, 'porter', 'risks');
  assert.equal(await page.locator(`${ROOT} [data-cmd]`).count(), 0);
  assert.match(await page.locator(ROOT).textContent(), /Read only for your role/);
  await go(page, 'porter', 'measures');
  assert.equal(await page.locator('[data-test="guide-switch"]').count(), 0);
  await go(page, 'ops-manager', 'queue');
  assert.equal(await page.locator(`${ROOT} [data-cmd^="ospeli_incidents_"]`).count(), 0);
  assert.match(await page.locator(ROOT).textContent(), /Read only for your role/);
  assert.deepEqual(errors, []);
  await context.close();
});
