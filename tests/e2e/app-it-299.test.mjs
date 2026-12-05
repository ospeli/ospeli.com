// IT, digital and cyber (module it, area D3): the Critic's and Expert panel's blockers on
// ospeli/ospeli#299, on a touch phone at 390 × 844 (and axe at 360, 390 and 1280):
//   1. a ward nurse finds IT on the Journey page, and a search for "printer" or "IT" shows it;
//   2. a suspicious email is a report that goes to the front, with what to do now; the password line
//      shows on the report and after "Cannot log in";
//   3. with the place remembered, after the "what" tap the urgency buttons are above the dock; after
//      Send the confirmation is on the screen and gives the place in the queue, not the task id;
//   4. an IT desk agent's proposal to pick up an IT report is decided on the IT queue (Accept and
//      Decline), and not on Cleaning and transport;
//   5. a fresh example hospital at 09:40 has an open report on the desk's queue and a time to pick up;
//   6. axe finds no serious or critical fault on the report, the queue and the checks.
// Synthetic data only: the example hospital is fictional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* reported in the axe test */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T09:40:00Z';
const UI = 8000;
const run = (page, name, input, actor) => page.evaluate(async ([n, i, a]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, a); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, actor]);
const human = (role) => ({ type: 'human', role });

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
// The part of an element hidden under the dock (0 when it is fully above it).
const underDock = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s); const dock = document.querySelector('.dock');
  if (!el) return Infinity;
  const r = el.getBoundingClientRect();
  const top = dock && getComputedStyle(dock).display !== 'none' ? dock.getBoundingClientRect().top : window.innerHeight;
  return Math.max(0, r.bottom - top);
}, sel);
const inView = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= window.innerHeight && r.height > 0; }, sel);

test('a ward nurse at 390 px finds IT on the Journey page, and a search for "printer" or "IT" shows it', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/journey' });
  await page.waitForSelector('[data-test="journey"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'ward-nurse');
  assert.ok(await page.locator('[data-test="journey"] a[href^="#/it"]').count() >= 1, 'a link to IT on Journey');
  for (const q of ['printer', 'IT']) {
    await page.fill('[data-test="journey-search"]', q);
    assert.equal(await page.locator('.j-chip[data-module="it"]').isVisible(), true, `"${q}" shows IT`);
  }
  await page.fill('[data-test="journey-search"]', 'printer');
  await page.locator('.j-chip[data-module="it"]').tap();
  await page.waitForSelector('.mod-it[data-screen="report"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('at 390 × 844 the report: urgency above the dock after "what" with the place remembered; the confirmation on screen with the place in the queue; a suspicious email with what to do now; the password line', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'ward-nurse', 'report');
  await ready(page, 'step-what');
  assert.match(await page.locator('[data-test="password-line"]').innerText(), /Never type or tell anyone a password here\. The IT desk will never ask for it\./);
  // First report: the place is picked once and kept.
  await page.locator('[data-what="it-printer"]').tap();
  await page.locator('#it-where').selectOption('ward-a1');
  await page.waitForSelector('[data-test="where-now"]');
  await page.locator('[data-urgency="1"]').tap();
  await ready(page, 'saved');
  await page.waitForFunction(() => /in the IT queue|working on it/.test(document.querySelector('[data-test="saved"]')?.textContent || ''), null, { timeout: UI });
  await page.waitForTimeout(300);
  const saved = await page.locator('[data-test="saved"]').innerText();
  assert.match(saved, /Sent: Printer\. \d+(st|nd|rd|th) in the IT queue\./, 'the place in the queue');
  assert.doesNotMatch(saved, /task-\d+/, 'never the task id');
  assert.equal(await inView(page, '[data-test="saved"]'), true, 'the confirmation is where the person is looking');
  assert.equal(await underDock(page, '[data-test="saved"]'), 0);
  assert.equal(await page.locator('[data-test="missing"]').count(), 0, 'no "Pick what is wrong first" at the same moment');
  // Second report, place remembered: after the "what" tap, "Cannot work at all" is above the dock.
  await page.locator('[data-what="it-login"]').tap();
  await page.waitForTimeout(400);
  assert.equal(await underDock(page, '[data-urgency="0"]'), 0, '"Cannot work at all" is fully above the dock');
  assert.equal(await inView(page, '[data-urgency="0"]'), true);
  await page.locator('[data-urgency="2"]').tap();
  await ready(page, 'advice');
  assert.equal(await page.locator('[data-test="advice"]').innerText(), 'Never type or tell anyone a password here. The IT desk will never ask for it.', 'after "Cannot log in"');
  // A suspicious email: to the front of the desk's queue, with what to do now.
  await page.locator('[data-what="it-suspicious"]').tap();
  await ready(page, 'front-note');
  await page.locator('[data-urgency="2"]').tap();
  await ready(page, 'advice');
  assert.match(await page.locator('[data-test="advice"]').innerText(), /Do not forward it, and do not click it again\. Leave the computer on/);
  const asks = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'task.requested' })).slice(-3));
  const [printer, , sus] = asks;
  assert.deepEqual([sus.data.kind, sus.data.priority, sus.actorRole], ['it-suspicious', 'urgent', 'ward-nurse']);
  // To the front: ahead of every report sent as routine, the nurse's own printer among them.
  const q = await run(page, 'ospeli_tasks_list', { team: 'it-desk', state: 'open' }, human('it-desk'));
  const waiting = q.tasks.filter((t) => t.state === 'requested').map((t) => t.id);
  assert.ok(waiting.indexOf(sus.subject) < waiting.indexOf(printer.subject), 'ahead of the routine printer');
  assert.match(await page.locator('[data-test="saved"]').innerText(), new RegExp(`${waiting.indexOf(sus.subject) + 1}(st|nd|rd|th) in the IT queue`));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('an IT desk agent\'s proposal to pick up an IT report is decided on the IT queue, and not on Cleaning and transport', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const task = (await run(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: 'Cannot work at all', priority: 'urgent' }, human('ward-nurse'))).taskId;
  const wards = await page.evaluate(async () => (await window.ospeli.core.listEntities('ward')).map((w) => w.id));
  for (const [n, i] of [['ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }], ['ospeli_agents_add', { name: 'desk-helper', role: 'it-desk', wards, days: 30 }]]) {
    const r = await run(page, n, i, human('coo'));
    assert.equal(r.error, undefined, `${n}: ${r.message}`);
  }
  const out = await run(page, 'ospeli_tasks_start', { taskId: task, expectedState: 'requested' }, { type: 'agent', agent: 'desk-helper', role: 'it-desk' });
  assert.equal(out.status, 'proposed', JSON.stringify(out));
  assert.equal((await page.evaluate(async (t) => (await window.ospeli.core.events({ type: 'task.started', subject: t })).length, task)), 0, 'nothing changes until a person says yes');
  // Cleaning and transport's board does not show it.
  await setRole(page, 'support-supervisor');
  await page.evaluate(() => { location.hash = '#/support/board'; });
  await page.waitForSelector('.sup-board', { timeout: UI });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('[data-test="proposals"] button', { hasText: 'Accept' }).count(), 0, 'not decided on Cleaning and transport');
  // The IT queue does, with Accept and Decline.
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  const card = page.locator('.mod-it [data-test="proposals"]');
  await card.getByRole('button', { name: /Accept/ }).first().waitFor({ timeout: UI });
  assert.match(await card.innerText(), new RegExp(`Pick up IT report ${task}`));
  assert.equal(await card.getByRole('button', { name: /Decline/ }).count() >= 1, true);
  await card.getByRole('button', { name: /Accept/ }).first().tap();
  await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-started'), task, { timeout: UI });
  assert.deepEqual(errors, []);
  await context.close();
});

test('a fresh example hospital at 09:40: the desk\'s queue has an open report and "Time to pick up" shows a number', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  assert.ok(await page.locator('.it-job').count() >= 1, 'at least one open report');
  assert.ok(await page.locator('.it-job.st-requested').count() >= 1, 'one waiting to be picked up');
  await asRole(page, 'it-lead', 'checks');
  await ready(page, 'kpis');
  assert.match(await page.locator('[data-kpi="it-minutes-to-pickup"] > b').textContent(), /^\d+ minutes$/);
  assert.match(await page.locator('[data-kpi="it-hours-to-fix"] > b').textContent(), /^\d+(\.\d)? hours$/);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const width of [360, 390, 1280]) {
  test(`axe at ${width} px: no serious or critical fault on the report, the queue and the checks`, { skip: axeSource ? false : 'axe-core is not installed: npm install --no-save --no-package-lock axe-core@4.14.1' }, async () => {
    const phone = width < 1024;
    const { context, page, errors } = await openPage(env, { width, height: phone ? 780 : 860, touch: phone, clock: CLOCK, path: '#/it' });
    for (const [role, screen, mark] of [['ward-nurse', 'report', 'step-what'], ['it-desk', 'queue', 'queue'], ['it-lead', 'checks', 'kpis']]) {
      await asRole(page, role, screen);
      await ready(page, mark);
      const press = (l) => (phone ? l.tap() : l.click());
      if (screen === 'report') { await press(page.locator('[data-what="it-printer"]')); await page.locator('#it-where').selectOption('ward-a2'); await page.waitForSelector('[data-test="where-now"]'); }
      if (screen === 'queue') await press(page.locator('[data-test="hand-back"]').first());
      await page.waitForTimeout(300);
      if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
      const faults = await page.evaluate(async () => {
        const res = await window.axe.run(document.querySelector('.mod-it'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
        return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`);
      });
      assert.deepEqual(faults, [], `${screen} at ${width} px`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, `${screen}: no sideways scroll`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// #316 (the witness rule, #227): whether a report is fixed is known only by someone who was there.
test('#316: an IT desk agent\'s "Fixed" is refused at 390 px and the IT queue shows no "fixed" to accept', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  const task = (await run(page, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a1', detail: 'Cannot work at all', priority: 'urgent' }, human('ward-nurse'))).taskId;
  const wards = await page.evaluate(async () => (await window.ospeli.core.listEntities('ward')).map((w) => w.id));
  for (const [n, i] of [['ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }], ['ospeli_agents_add', { name: 'desk-helper', role: 'it-desk', wards, days: 30 }]]) {
    const r = await run(page, n, i, human('coo'));
    assert.equal(r.error, undefined, `${n}: ${r.message}`);
  }
  const pending = () => page.evaluate(async () => (await window.ospeli.core.proposals()).filter((p) => p.status === 'pending').length);
  const before = await pending();
  const out = await run(page, 'ospeli_tasks_complete', { taskId: task }, { type: 'agent', agent: 'desk-helper', role: 'it-desk' });
  assert.equal(out.error, 'forbidden', JSON.stringify(out));
  assert.match(out.message, /a person who was there records this/);
  assert.equal(await pending(), before, 'nothing is queued');
  await asRole(page, 'it-desk', 'queue');
  await ready(page, 'queue');
  await page.waitForTimeout(800);
  const cards = page.locator('.mod-it [data-test="proposals"]');
  const text = (await cards.count()) ? await cards.first().innerText() : '';
  assert.doesNotMatch(text, /fixed/i, 'no "fixed" suggestion on the IT queue');
  assert.equal(await page.locator(`[data-task="${task}"]`).count() >= 1, true, 'the report is still on the queue, waiting');
  assert.deepEqual(errors, []);
  await context.close();
});
