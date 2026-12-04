// Staffing and rosters in the app (module staffing, area C1): every role and screen with no sideways
// scroll, no console error and no serious or critical axe fault at 360, 390 and 1280 px; the nurse in
// charge's first five minutes on a 390 px touch phone (sees the first gap without scrolling, marks it
// covered with a picked way, raises a gap on tomorrow's shift, counts a shift); the unit manager's
// first five minutes on a 390 px phone (fill rate by unit with definitions, the guide off and on);
// the coordinator's manager view at 1280 px; a role with no rights sees no action button.
// Counts by staff role only: no name anywhere. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { startApp, openPage, setRole } from './helpers.mjs';

let axeSource = null;
try { axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8'); } catch { /* the axe check says so below */ }

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-06T18:00:00Z'; // Friday 14:00 at the example site: the day shift counted, tonight and tomorrow planned
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
async function asRole(page, role, screen = '') {
  await setRole(page, role);
  const hash = screen ? `#/staffing/${screen}` : '#/staffing';
  await page.evaluate((target) => {
    const x = document.querySelector('.sf');
    if (x) x.dataset.stale = 'true';
    if (location.hash === target) location.hash = '#/staffing/_';
    location.hash = target;
  }, hash);
  await page.waitForFunction(([r, s]) => {
    const x = document.querySelector('.sf');
    return x && !x.dataset.stale && x.dataset.role === r && (!s || x.dataset.screen === s) && x.querySelector('[data-test="not-for"]');
  }, [role, screen]);
}
const phoneProblems = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.sf button, .sf a, .sf summary, .sf select')) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll('.sf *')) {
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
const staffingEvents = (page) => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type.startsWith('staffing.') || e.type.startsWith('roster.')).map((e) => [e.type, e.subject, e.actorRole]));
async function axeFaults(page) {
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const res = await window.axe.run(document.querySelector('.sf'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
    return res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`);
  });
}

const SCREENS = [['ward-nurse', 'today'], ['ward-nurse', 'week'], ['ae-nic', 'today'], ['staffing-coordinator', 'today'], ['staffing-coordinator', 'summary'],
  ['unit-manager', 'summary'], ['unit-manager', 'week'], ['coo', 'summary'], ['porter', 'week']];
for (const width of [360, 390, 1280]) {
  test(`every role and screen at ${width} px: no sideways scroll, no console error, no serious axe fault, no name`, async () => {
    assert.ok(axeSource, 'axe-core is installed (npm install --no-save --no-package-lock axe-core@4.14.1)');
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/staffing' });
    for (const [role, screen] of SCREENS) {
      await asRole(page, role, screen);
      const o = await noSideways(page);
      assert.ok(o <= 0, `${role} ${screen} scrolls sideways by ${o} px`);
      assert.deepEqual(await axeFaults(page), [], `${role} ${screen}: axe`);
      // Open every panel once too, so what a tap shows is checked as well.
      if (screen === 'today') {
        await page.evaluate(() => document.querySelectorAll('.sf details').forEach((d) => { d.open = true; }));
        assert.ok(await noSideways(page) <= 0, `${role} ${screen} with panels open scrolls sideways`);
        assert.deepEqual(await axeFaults(page), [], `${role} ${screen} with panels open: axe`);
        await page.evaluate(() => document.querySelectorAll('.sf details').forEach((d) => { d.open = false; }));
      }
      assert.ok(!/\b(Mr|Mrs|Ms|Dr)\.? [A-Z]/.test(await page.locator('.sf').textContent()), 'no name with a title');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Adoption check (ospeli/ospeli#112): the front-line persona's first five minutes, untrained, on a phone.
test('the nurse in charge\'s first five minutes on a 390 px touch phone: sees the first gap, marks it covered by the staff pool, raises a gap for tomorrow, counts tonight\'s shift', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/staffing' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.sf').getAttribute('data-screen'), 'today', 'the nurse in charge opens on today\'s and tomorrow\'s gaps');
  // The ward with an open gap; the picker remembers it.
  const all = await run(page, 'ospeli_staffing_gaps', { limit: 300 }, 'ward-nurse');
  const target = all.shifts.find((s) => s.placeId.startsWith('ward-') && s.roles.some((r) => r.gaps.some((g) => g.state === 'open')));
  assert.ok(target, 'a ward has an open gap');
  await page.selectOption('.sf [data-test="unit"]', target.placeId);
  await page.waitForSelector(`.sf [data-shift="${target.shiftId}"]`);
  assert.deepEqual(await phoneProblems(page), [], 'today: phone rules');
  const shift = page.locator(`.sf [data-shift="${target.shiftId}"]`);
  const gap = shift.locator('.sf-gap[data-state="open"]').first();
  const gapId = await gap.getAttribute('data-gap');
  const summary = gap.locator('[data-test="mark-covered"] > summary');
  const box = await summary.boundingBox();
  const firstShiftWithGap = await page.locator('.sf .sf-gap[data-state="open"] [data-test="mark-covered"] > summary').first().boundingBox();
  assert.ok(firstShiftWithGap.y + firstShiftWithGap.height <= 844, `the first gap's button is on the first screen (${Math.round(firstShiftWithGap.y)} px)`);
  assert.ok(box.height >= 44);
  await summary.tap();
  const confirm = gap.locator('[data-test="cover-confirm"]');
  assert.ok(await confirm.isDisabled(), 'nothing is chosen in advance');
  assert.equal(await confirm.textContent(), 'Pick how it was covered');
  assert.deepEqual(await phoneProblems(page), [], 'cover panel: phone rules');
  await gap.locator('[data-cover="staffPool"]').tap();
  assert.match(await confirm.textContent(), /^Yes, 1 .+ covered: staff pool$/);
  const before = (await staffingEvents(page)).length;
  await confirm.tap();
  await page.waitForFunction((g) => document.querySelector(`.sf [data-gap="${g}"]`)?.dataset.state !== 'open' || document.querySelector(`.sf [data-gap="${g}"] .sf-gap-open`)?.textContent.includes('1 covered'), gapId);
  const after = await staffingEvents(page);
  assert.equal(after.length, before + 1, 'one event');
  assert.deepEqual(after.at(-1), ['staffing.gap-covered', gapId, 'ward-nurse'], 'recorded with the role, never a person');
  // Raise a gap on tomorrow's day shift: role, then how many, then a button that names it.
  const g2 = await run(page, 'ospeli_staffing_gaps', { placeId: target.placeId }, 'ward-nurse');
  const tomorrow = g2.shifts.find((s) => s.day === 'tomorrow' && s.roles.some((r) => r.needed > r.openGaps));
  const card = page.locator(`.sf [data-shift="${tomorrow.shiftId}"]`);
  // A shift with nothing open sits under "Other shifts", one tap away.
  if (!(await card.isVisible())) await page.locator('.sf [data-test="other-shifts"] > summary').tap();
  await card.locator('[data-test="raise"] > summary').tap();
  const go = card.locator('[data-test="raise-confirm"]');
  assert.equal(await go.textContent(), 'Pick a staff role');
  const grade = tomorrow.roles.find((r) => r.needed > r.openGaps).grade;
  await card.locator(`[data-test="raise"] [data-grade="${grade}"]`).tap();
  await card.locator('[data-test="raise"] [data-count="1"]').tap();
  assert.match(await go.textContent(), /^Raise: 1 .+, tomorrow (day|night)$/);
  await go.tap();
  await page.waitForFunction((s) => /gaps? open/.test(document.querySelector(`.sf [data-shift="${s}"] [data-test="shift-status"]`)?.textContent || ''), tomorrow.shiftId);
  assert.equal((await staffingEvents(page)).at(-1)[0], 'staffing.gap-raised');
  // Tonight's shift: count who is here (from an hour before it starts). Move the clock to 18:30.
  await page.clock.setSystemTime(new Date('2026-11-06T22:30:00Z'));
  const g3 = await run(page, 'ospeli_staffing_gaps', { placeId: target.placeId }, 'ward-nurse');
  const tonight = g3.shifts.find((s) => s.day === 'today' && s.shift === 'night');
  assert.ok(tonight.mayCount, 'tonight can be counted from 18:00');
  await page.selectOption('.sf [data-test="unit"]', target.placeId); // reloads the page's read
  const ncard = page.locator(`.sf [data-shift="${tonight.shiftId}"]`);
  await ncard.locator('[data-test="count"] > summary').waitFor();
  await ncard.locator('[data-test="count"] > summary').tap();
  const save = ncard.locator('[data-test="count-confirm"]');
  assert.ok(await save.isDisabled(), 'nothing is chosen in advance');
  for (const r of tonight.roles) await ncard.locator(`.sf-count-row[data-grade="${r.grade}"] [data-count="${r === tonight.roles[0] ? r.needed - 1 : r.needed}"]`).tap();
  assert.equal(await save.textContent(), 'Save the count');
  await save.tap();
  await page.waitForFunction((s) => document.querySelector(`.sf [data-shift="${s}"]`)?.dataset.state === 'recorded', tonight.shiftId);
  assert.match(await ncard.locator('[data-test="shift-status"]').textContent(), /1 not covered/);
  // The place short is marked covered on the counted shift (a late change through the shared roster).
  await ncard.locator('[data-test="mark-covered"] > summary').first().tap();
  await ncard.locator('[data-cover="extraHours"]').first().tap();
  await ncard.locator('[data-test="cover-confirm"]').first().tap();
  await page.waitForFunction((s) => /all \d+ places filled/.test(document.querySelector(`.sf [data-shift="${s}"] [data-test="shift-status"]`)?.textContent || ''), tonight.shiftId);
  assert.deepEqual((await staffingEvents(page)).at(-1), ['roster.late-change', tonight.shiftId, 'ward-nurse']);
  assert.deepEqual(await phoneProblems(page), [], 'after the tasks: phone rules');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the unit manager\'s first five minutes on a 390 px touch phone: fill rate and unfilled hours by unit with definitions; the guide off then on', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/staffing' });
  await asRole(page, 'unit-manager');
  assert.equal(await page.locator('.sf').getAttribute('data-screen'), 'summary');
  const kpis = await page.locator('.sf [data-kpi]').evaluateAll((els) => els.map((e) => e.dataset.kpi));
  assert.deepEqual(kpis, ['staffing-fill-rate', 'staffing-unfilled-hours', 'staffing-covered-before-start', 'staffing-time-to-cover']);
  const fill = await page.locator('.sf [data-kpi="staffing-fill-rate"] .sf-kpi-value').textContent();
  assert.match(fill, /^\d+(\.\d)?%$/);
  assert.match(await page.locator('.sf [data-kpi="staffing-unfilled-hours"] .sf-kpi-value').textContent(), /^\d+(\.\d)? h$/);
  assert.equal(await page.locator('.sf [data-test="by-unit"] tbody tr').count(), 7, 'six wards and the emergency department');
  await page.locator('.sf [data-test="def-staffing-fill-rate"] > summary').tap();
  assert.match(await page.locator('.sf [data-test="def-staffing-fill-rate"]').textContent(), /Source: local definition[\s\S]*example setting, not a standard/);
  assert.deepEqual(await phoneProblems(page), [], 'summary: phone rules');
  assert.ok(await page.locator('.sf [data-test="suggestions"]').count() === 1, 'the guide suggests while on');
  await page.locator('.sf [data-test="guide-switch"]').tap();
  await page.waitForFunction(() => document.querySelector('.sf [data-test="guide-switch"]')?.textContent === 'Turn the guide on');
  assert.equal(await page.locator('.sf [data-test="suggestions"]').count(), 0, 'no suggestions while off');
  assert.equal(await page.locator('.sf [data-kpi="staffing-fill-rate"] .sf-kpi-value').textContent(), fill, 'the measures are the same with the guide off');
  await page.locator('.sf [data-test="guide-switch"]').tap();
  await page.waitForFunction(() => document.querySelector('.sf [data-test="guide-switch"]')?.textContent === 'Turn the guide off');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the staffing coordinator at 1280 px: all units\' gaps today and tomorrow with the guide\'s "gaps on the next shifts", the measures by unit, the week roster', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, path: '#/staffing' });
  await asRole(page, 'staffing-coordinator', 'today');
  assert.equal(await page.locator('.sf [data-test="unit"]').inputValue(), 'all');
  assert.ok(await page.locator('.sf .sf-shift').count() > 14, 'every unit\'s shifts');
  assert.match(await page.locator('.sf [data-test="suggestions"]').textContent(), /gaps? open on .+, tomorrow (day|night) shift/);
  await asRole(page, 'staffing-coordinator', 'week');
  assert.ok(await page.locator('.sf .sf-day').count() >= 7, 'seven days');
  assert.ok(await page.locator('.sf .sf-cell[data-state="recorded"]').count() >= 1);
  await asRole(page, 'staffing-coordinator', 'summary');
  assert.equal(await page.locator('.sf [data-test="by-unit"] tbody tr').count(), 7);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a role with no rights (transport assistant) sees the week, read-only, and one line saying who can', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/staffing' });
  await asRole(page, 'porter');
  assert.equal(await page.locator('.sf').getAttribute('data-screen'), 'week');
  assert.equal(await page.locator('.sf [data-cmd]').count(), 0, 'no button that runs a command');
  assert.match(await page.locator('.sf [data-test="how-planned"]').textContent(), /Planning is for: Staffing coordinator|Unit manager/);
  assert.deepEqual(errors, []);
  await context.close();
});
