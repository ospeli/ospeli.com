// Incidents, risk and actions in the app (module incidents): every screen for the roles that see it
// with no sideways scroll, no console error and no serious axe fault at 360, 390 and 1280 px; phone
// rules (targets 44 px, text 15 px) on the report form; the two first-five-minutes tests on a 390 px
// touch phone (a transport assistant reports in under a minute; the operations manager reviews);
// the manager view at 1280 px with the guide switch; the risk register; an owner role's actions; a
// role with no rights sees no action button and one line saying who can. Fixed clock; fictional data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* the test below fails: axe never passes without running (#281, panel 7) */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z'; // 14:00 at the example site
const phone = (w) => w < 1024;
const open = (width, path = '#/incidents') => openPage(env, { width, height: phone(width) ? 780 : 860, path, clock: CLOCK, touch: phone(width) });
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
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const reported = async (page) => (await cmd(page, 'ospeli_incidents_overview', {}, 'ops-manager')).kpis.find((k) => k.id === 'incidents-reported').value;
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.mod-incidents button, .mod-incidents a, .mod-incidents select, .mod-incidents summary, .mod-incidents input, .mod-incidents textarea')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.mod-incidents *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && el.tagName !== 'OPTION' && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
});
async function seriousFaults(page) {
  if (!axeSource) return ['axe-core is not installed, so nothing was checked (npm install --no-save --no-package-lock axe-core@4.14.1)'];
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document.querySelector('.mod-incidents'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`));
  });
}
const tap = async (page, sel) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) await l.tap(); else await l.click(); };

// The charge nurse reports and sees her role's actions; she reads no one else's reports (#281, Critic 4).
// coo reads the lists without the right to review (the read-only manager view).
const PLAN = [
  ['porter', ['report', 'actions']],
  ['staff', ['report', 'actions']],
  ['ward-nurse', ['report', 'actions']],
  ['coo', ['review', 'risks']],
  ['ops-manager', ['review', 'report', 'actions', 'risks']],
  ['safety-lead', ['review', 'actions']],
  ['quality-lead', ['risks']],
];
test('the accessibility checker is installed, so the axe checks below run (#281, panel 7: axe never passes without running)', () => {
  assert.ok(axeSource, 'axe-core is not installed: npm install --no-save --no-package-lock axe-core@4.14.1');
});
for (const width of [360, 390, 1280]) {
  test(`every screen at ${width} px: no sideways scroll, no console error, no serious axe fault, phone rules on a phone`, async () => {
    const { context, page, errors } = await open(width);
    try {
      for (const [role, screens] of PLAN) {
        for (const s of screens) {
          await asRole(page, role, s);
          assert.ok(await noSideways(page) <= 0, `${role} ${s} at ${width}: sideways scroll`);
          assert.deepEqual(await seriousFaults(page), [], `${role} ${s} at ${width}: axe`);
          if (phone(width)) assert.deepEqual(await phoneProblems(page), [], `${role} ${s} at ${width}: targets 44 px, text 15 px`);
        }
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test('first five minutes, front line: a transport assistant reports an elevator problem on a 390 px phone in under a minute', async () => {
  const { context, page, errors } = await open(390);
  try {
    await asRole(page, 'porter');
    assert.equal(await page.evaluate(() => document.querySelector('.mod-incidents').dataset.screen), 'report', 'the report form is the first screen');
    assert.deepEqual(await phoneProblems(page), [], 'phone rules on the report form');
    const before = await reported(page);
    const send = page.locator('[data-test="send"]');
    assert.equal(await send.isDisabled(), true, 'nothing chosen in advance: the button says what is missing');
    assert.match(await send.textContent(), /Choose what happened/);
    const t0 = Date.now();
    await tap(page, '[data-test="pick-type"] [data-pick="elevator"]');
    await tap(page, '[data-test="pick-near"] [data-pick="happened"]');
    await page.selectOption('[data-test="pick-place"]', 'ward-a1');
    await tap(page, '[data-test="pick-when"] [data-pick="now"]');
    await tap(page, '[data-test="pick-immediate"] [data-pick="out-of-use"]');
    await page.fill('[data-test="note"]', 'Doors stuck open on the second floor');
    assert.equal(await send.textContent(), 'Send report');
    await tap(page, '[data-test="send"]');
    await page.waitForSelector('[data-test="receipt"]');
    const took = Date.now() - t0;
    assert.ok(took < 60e3, `reported in ${took} ms`);
    assert.match(await page.locator('[data-test="receipt-ref"]').textContent(), /^INC-\d{5}$/);
    assert.equal(await reported(page), before + 1, 'the measure counts the new report');
    assert.deepEqual(await phoneProblems(page), [], 'phone rules on the receipt');
    // A name in the note is refused; nothing is kept.
    await tap(page, '[data-test="report-another"]');
    await tap(page, '[data-test="pick-type"] [data-pick="spill"]');
    await tap(page, '[data-test="pick-near"] [data-pick="near"]');
    await page.selectOption('[data-test="pick-place"]', 'dept-emergency');
    await tap(page, '[data-test="pick-when"] [data-pick="today"]');
    await page.fill('[data-test="note"]', 'Mr Okafor left it there');
    await tap(page, '[data-test="send"]');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-test="receipt"]').count(), 0);
    assert.equal(await reported(page), before + 1);
    assert.equal(await page.inputValue('[data-test="note"]'), 'Mr Okafor left it there', 'the form is kept to fix');
    // The front line sees no review and no list of other people's reports.
    assert.equal(await page.locator('.inc-tabs [data-screen="review"]').count(), 0);
    // Operations only (#281, Critic 2): the form says so in one line, and a clinical note is refused with where it goes.
    assert.match(await page.locator('[data-test="not-clinical"]').textContent(), /Operations only.*clinical incident system/);
    await page.fill('[data-test="note"]', 'Patient in bed 12 fell and hit head, sent for CT scan');
    await tap(page, '[data-test="send"]');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-test="receipt"]').count(), 0);
    assert.equal(await reported(page), before + 1, 'nothing kept');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('first five minutes, manager: the operations manager reviews the oldest new report on a 390 px phone', async () => {
  const { context, page, errors } = await open(390);
  try {
    await asRole(page, 'ops-manager');
    assert.equal(await page.evaluate(() => document.querySelector('.mod-incidents').dataset.screen), 'review');
    const row = page.locator('[data-test="incident-row"].st-new').first();
    const id = await row.getAttribute('data-id');
    await row.locator('[data-test="open-review"] > summary').tap();
    await row.locator('[data-test="pick-impact"] [data-pick="minor"]').tap();
    await row.locator('[data-test="pick-factors"] [data-pick="equipment"]').tap();
    await row.locator('[data-test="save-review"]').tap();
    await waitUntil(page, async (i) => {
      const { runCommand } = await import('/app/core/commands.js');
      const l = await runCommand(window.ospeli.core, 'ospeli_incidents_list', { status: 'all', limit: 500 }, { type: 'human', role: 'ops-manager' });
      return l.incidents.find((x) => x.id === i)?.state === 'reviewed';
    }, id);
    assert.ok(await page.locator('[data-test="kpis"] [data-kpi="incidents-median-hours-to-review"]').count());
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('manager view at 1280 px: the numbers, a guide suggestion, the guide switch, a follow-up action raised and closed', async () => {
  const { context, page, errors } = await open(1280);
  try {
    await asRole(page, 'ops-manager', 'review');
    assert.equal(await page.locator('[data-test="kpis"] .stat').count(), 5);
    await page.waitForSelector('[data-test="guide"] [data-rule="repeat"]');
    assert.match(await page.locator('[data-test="guide"] [data-rule="repeat"]').textContent(), /third elevator report at .* in 30 days/);
    assert.match(await page.locator('[data-test="guide"]').textContent(), /Suggestion only; you decide/);
    await page.click('[data-test="guide-switch"]');
    await page.waitForSelector('[data-test="guide-off"]');
    assert.equal(await page.locator('[data-test="guide"] [data-rule]').count(), 0);
    assert.equal(await page.locator('[data-test="incident-row"]').count() > 0, true, 'the page works the same with the guide off');
    await page.click('[data-test="guide-switch"]');
    await page.waitForSelector('[data-test="guide"] [data-rule="repeat"]');
    // Raise an action from a reviewed report, then close it as "actions raised".
    const row = page.locator('[data-test="incident-row"].st-reviewed').first();
    const id = await row.getAttribute('data-id');
    await row.locator('[data-test="open-review"] > summary').click();
    await row.locator('[data-test="action-title"]').fill('Spare charger kept on the ward');
    await row.locator('[data-test="action-owner"]').selectOption('estates-tech');
    await row.locator('[data-test="raise-action"]').click();
    await page.waitForFunction((i) => /1 open action/.test(document.querySelector(`[data-test="incident-row"][data-id="${i}"]`)?.textContent || ''), id);
    const again = page.locator(`[data-test="incident-row"][data-id="${id}"]`);
    if (!(await again.locator('[data-test="pick-close"]').isVisible())) await again.locator('[data-test="open-review"] > summary').click();
    await again.locator('[data-test="pick-close"] [data-pick="actions-raised"]').click();
    await again.locator('[data-test="close"]').click();
    await page.waitForFunction((i) => !document.querySelector(`[data-test="incident-row"][data-id="${i}"]`), id);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('risk register at 1280 px: likelihood and impact beside the score, review dates passed first, add a risk', async () => {
  const { context, page, errors } = await open(1280);
  try {
    await asRole(page, 'quality-lead', 'risks');
    assert.match(await page.locator('[data-test="matrix"]').textContent(), /Example matrix, set locally/);
    const first = page.locator('[data-test="risk-row"]').first();
    assert.match(await first.textContent(), /Review was due/);
    assert.match(await first.textContent(), /Likelihood \d \(.+\) × impact \d \(.+\) = \d+/);
    const n = await page.locator('[data-test="risk-row"]').count();
    await page.click('[data-test="add-risk"] > summary');
    await page.fill('[data-test="risk-title"]', 'Hand gel runs out in the corridors');
    await page.locator('[data-test="risk-title"]').blur();
    await page.selectOption('[data-test="add-risk"] [data-test="risk-category"]', 'supplies');
    await page.selectOption('[data-test="add-risk"] [data-test="risk-owner"]', 'supply-manager');
    await page.selectOption('[data-test="add-risk"] [data-test="risk-likelihood"]', '3');
    await page.selectOption('[data-test="add-risk"] [data-test="risk-impact"]', '2');
    await page.fill('[data-test="add-risk"] [data-test="risk-review-by"]', '2026-12-15');
    await page.locator('[data-test="add-risk"] [data-test="risk-review-by"]').dispatchEvent('change');
    await page.click('[data-test="risk-add"]');
    await page.waitForFunction((k) => document.querySelectorAll('[data-test="risk-row"]').length === k + 1, n);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('an owner role\'s actions on a phone: Start, then Mark done in another place and look', async () => {
  const { context, page, errors } = await open(390);
  try {
    await asRole(page, 'estates-tech', 'actions');
    const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
    const id = await row.getAttribute('data-id');
    await row.locator('[data-test="start"]').tap();
    await page.waitForSelector(`[data-test="action-row"][data-id="${id}"] [data-test="mark-done"]`);
    assert.equal(await page.locator(`[data-test="action-row"][data-id="${id}"] [data-test="start"]`).count(), 0);
    assert.match(await page.locator(`[data-test="action-row"][data-id="${id}"] [data-test="mark-done"]`).getAttribute('class'), /btn-ghost/, 'Mark done does not look like Start');
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('a role with no rights sees no action button and one line saying who can', async () => {
  const { context, page, errors } = await open(1280);
  try {
    await asRole(page, 'coo', 'review');
    assert.equal(await page.locator('[data-cmd="ospeli_incidents_review"], [data-cmd="ospeli_incidents_close"], [data-cmd="ospeli_incidents_guide_set"]').count(), 0);
    assert.match(await page.locator('[data-test="who-can"]').textContent(), /Operations manager, Quality lead/);
    // No reporter's role on any row (#281, panel 3).
    assert.ok(!/ by (Staff member|Cleaner|Transport assistant|Charge nurse|Receptionist)/.test(await page.locator('.inc-review').textContent()), 'no row says who reported');
    await asRole(page, 'coo', 'risks');
    assert.equal(await page.locator('[data-cmd^="ospeli_incidents_risk_"]').count(), 0);
    assert.match(await page.locator('[data-test="who-can"]').textContent(), /Operations manager, Quality lead/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('#281 Critic 3: two taps on Start, 300 ms and 600 ms apart, write one "in progress"; Mark done is under the row and waits about 2 s', async () => {
  for (const gap of [300, 600]) {
    const { context, page, errors } = await open(390);
    try {
      await asRole(page, 'estates-tech', 'actions');
      const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
      const id = await row.getAttribute('data-id');
      const box = await row.locator('[data-test="start"]').boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(gap);
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(2600);
      const steps = await page.evaluate(async (a) => (await window.ospeli.core.events({ subject: a })).filter((e) => e.type === 'action.status').map((e) => e.data.status), id);
      assert.deepEqual(steps, ['in-progress'], `${gap} ms apart: one "in progress", never done`);
      const done = page.locator(`[data-test="action-row"][data-id="${id}"] [data-test="mark-done"]`);
      const dbox = await done.boundingBox();
      assert.ok(Math.abs(dbox.y - box.y) > box.height || Math.abs(dbox.x - box.x) > box.width, 'Mark done is not where Start was');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('#281 panel 4: Undo after Send report and after Mark done, on a 360 px phone, by the person who tapped', async () => {
  const { context, page, errors } = await open(360);
  try {
    await asRole(page, 'cleaner');
    const before = await reported(page);
    await tap(page, '[data-test="pick-type"] [data-pick="spill"]');
    await tap(page, '[data-test="pick-near"] [data-pick="happened"]');
    await page.selectOption('[data-test="pick-place"]', 'dept-emergency');
    await tap(page, '[data-test="pick-when"] [data-pick="now"]');
    await tap(page, '[data-test="send"]');
    await page.waitForSelector('[data-test="receipt"] [data-test="undo"]');
    assert.equal(await reported(page), before + 1);
    assert.deepEqual(await phoneProblems(page), [], 'phone rules on the receipt with Undo');
    await tap(page, '[data-test="undo"]');
    await page.waitForSelector('[data-test="undone"]');
    assert.equal(await reported(page), before, 'counted nowhere after Undo');
    await asRole(page, 'estates-tech', 'actions');
    const row = page.locator('[data-test="action-row"]:has([data-test="start"])').first();
    const id = await row.getAttribute('data-id');
    await row.locator('[data-test="start"]').tap();
    await page.locator(`[data-test="action-row"][data-id="${id}"] [data-test="mark-done"]`).tap();
    await page.waitForSelector('[data-test="done-receipt"] [data-test="undo"]');
    assert.deepEqual(await phoneProblems(page), [], 'phone rules with Undo shown');
    await tap(page, '[data-test="undo"]');
    await page.waitForSelector(`[data-test="action-row"][data-id="${id}"] [data-test="mark-done"]`);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('the leads record "did it work" on a done action at 390 px (the check step, from run 4)', async () => {
  const { context, page, errors } = await open(390);
  try {
    await asRole(page, 'quality-lead', 'actions');
    const row = page.locator('[data-test="to-check"] [data-test="check-row"]').first();
    await row.waitFor();
    const id = await row.getAttribute('data-id');
    await row.locator('[data-test="pick-check"] [data-pick="partly"]').tap();
    await row.locator('[data-test="save-check"]').tap();
    await waitUntil(page, async (a) => (await window.ospeli.core.events({ subject: a })).some((e) => e.type === 'action.checked'), id);
    assert.deepEqual(await phoneProblems(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
