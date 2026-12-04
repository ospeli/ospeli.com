// IT, digital and cyber in the app (module it, area D3): every role and screen with no sideways scroll
// and no console error at 360, 390 and 1280 px; a ward nurse reports an IT problem on a 390 px touch
// phone in three taps and the open count changes; the IT service desk picks it up and marks it fixed on a
// phone; the IT and digital lead records a security check with gaps, raises a follow-up and switches the
// guide off and on at 1280 px (and on a phone: first five minutes); a role with no rights sees no
// desk or lead button. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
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
const openCount = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_it_desk', { format: 'short' }, { type: 'human', role: 'coo' })).queue.open;
});
const ready = (page, test) => page.waitForSelector(`.mod-it [data-test="${test}"]`);

const SCREENS = [['ward-nurse', 'report'], ['it-desk', 'queue'], ['it-desk', 'report'], ['it-lead', 'checks'], ['it-lead', 'queue'], ['coo', 'report']];
const MARK = { report: 'step-what', queue: 'open-count', checks: 'kpis' };
for (const width of [360, 390, 1280]) {
  test(`every role and screen renders at ${width} px with no sideways scroll and no console error`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/it' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      await ready(page, MARK[screen]);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the front-line persona's first five minutes, untrained, on a phone.
test('a ward nurse reports an IT problem in three taps on a 390 px touch phone, and the open count changes', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.mod-it').getAttribute('data-screen'), 'report', 'any member of staff opens on the report');
  await ready(page, 'step-what');
  assert.deepEqual(await phoneProblems(page), [], 'report: phone rules');
  const before = await openCount(page);
  // Nothing is chosen in advance: the urgency buttons wait until what and where are picked.
  assert.equal(await page.locator('.it-urgent').first().isDisabled(), true);
  await page.locator('[data-what="it-printer"]').tap();                        // tap 1: what
  await page.locator('#it-where').selectOption('ward-a1');                    // tap 2: where
  await page.waitForSelector('[data-test="where-now"]');
  await page.locator('[data-urgency="0"]').tap();                              // tap 3: how urgent for work
  await ready(page, 'saved');
  assert.equal(await openCount(page), before + 1);
  await ready(page, 'open-here');
  // The second report: where is kept, so it is two taps.
  await page.locator('[data-what="it-login"]').tap();
  await page.locator('[data-urgency="2"]').tap();
  await page.waitForFunction((n) => document.querySelector('[data-test="open-here"] h2')?.textContent.includes(`(${n})`), 2);
  assert.equal(await openCount(page), before + 2);
  // No box to type in on the report.
  assert.equal(await page.locator('.it-report textarea, .it-report input[type="text"]').count(), 0);
  // The desk and lead buttons are not shown to this role.
  assert.equal(await page.locator('[data-cmd="ospeli_tasks_start"], [data-cmd="ospeli_it_check_record"], [data-cmd="ospeli_it_guide_set"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the IT service desk on a 390 px phone: the queue with ages, "cannot work at all" first; picks up and marks fixed', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'ward-nurse');
  await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    const me = { type: 'human', role: 'ward-nurse' };
    await runCommand(window.ospeli.core, 'ospeli_tasks_request', { kind: 'it-app', locationId: 'ward-a2', detail: 'Can wait' }, me);
    await runCommand(window.ospeli.core, 'ospeli_tasks_request', { kind: 'it-network', locationId: 'ward-a3', detail: 'Cannot work at all', priority: 'urgent' }, me);
  });
  await asRole(page, 'it-desk');
  assert.equal(await page.locator('.mod-it').getAttribute('data-screen'), 'queue', 'the desk opens on its queue');
  await ready(page, 'queue');
  assert.deepEqual(await phoneProblems(page), [], 'queue: phone rules');
  const first = page.locator('.it-job').first();
  assert.match(await first.textContent(), /Cannot work at all/);
  assert.match(await first.locator('[data-test="age"]').textContent(), /reported \d+ min ago/);
  const id = await first.getAttribute('data-task');
  await first.locator('[data-cmd="ospeli_tasks_start"]').tap();
  await page.waitForFunction((t) => document.querySelector(`[data-task="${t}"]`)?.classList.contains('st-started'), id);
  // A quick second tap on the same spot does not mark it fixed: the place says "Saved" for a moment.
  const fixed = page.locator(`[data-task="${id}"] [data-cmd="ospeli_tasks_complete"]`);
  assert.equal(await fixed.isDisabled(), true);
  await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"] [data-cmd="ospeli_tasks_complete"]`)?.disabled, id, { timeout: 6000 });
  await fixed.tap();
  await page.waitForFunction((t) => !document.querySelector(`[data-task="${t}"]`), id);
  assert.deepEqual(errors, []);
  await context.close();
});

// Adoption check (ospeli/ospeli#112): the manager's first five minutes on a phone.
test('the IT and digital lead on a 390 px phone: records a check with gaps, raises the follow-up, sees the measure change', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/it' });
  await asRole(page, 'it-lead');
  assert.equal(await page.locator('.mod-it').getAttribute('data-screen'), 'checks');
  await ready(page, 'record-check');
  assert.deepEqual(await phoneProblems(page), [], 'checks: phone rules');
  await page.locator('#it-area').selectOption('patching');
  await page.locator('[data-result="gaps"]').tap();
  await page.locator('[data-cmd="ospeli_it_check_record"]').tap();
  await ready(page, 'raise');
  await page.waitForSelector('[data-rule="gaps-no-action"]');
  await page.locator('[data-cmd="ospeli_actions_create"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-kpi="it-gaps-with-action"] b')?.textContent === '100%');
  assert.equal(await page.locator('[data-rule="gaps-no-action"]').count(), 0, 'the suggestion goes once the follow-up is raised');
  assert.match(await page.locator('[data-action]').first().textContent(), /Patch the computers that missed updates/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the lead at 1280 px reads the measures with definitions and switches the guide off and on; the desk cannot', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/it' });
  await asRole(page, 'it-lead');
  await ready(page, 'kpis');
  assert.equal(await page.locator('[data-kpi]').count(), 5);
  assert.match(await page.locator('[data-kpi="it-urgent-picked-up"]').textContent(), /local definition/);
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => /guide is off/.test(document.querySelector('[data-test="guide"]')?.textContent || ''));
  await page.locator('[data-test="guide-switch"]').click();
  await page.waitForFunction(() => /Switch the guide off/.test(document.querySelector('[data-test="guide-switch"]')?.textContent || ''));
  await asRole(page, 'it-desk', 'checks');
  await ready(page, 'guide');
  assert.equal(await page.locator('[data-test="guide-switch"]').count(), 0, 'the desk sees no guide switch');
  assert.deepEqual(errors, []);
  await context.close();
});
