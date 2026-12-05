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
      assert.equal(await page.locator('.sf h1').count(), 1, `${role} ${screen}: one page heading (Expert panel A3)`);
      assert.deepEqual(await axeFaults(page), [], `${role} ${screen}: axe`);
      // Open every panel once too, so what a tap shows is checked as well.
      if (screen === 'today') {
        await page.evaluate(() => document.querySelectorAll('.sf details, .sf dialog').forEach((d) => { d.open = true; }));
        assert.ok(await noSideways(page) <= 0, `${role} ${screen} with panels open scrolls sideways`);
        assert.deepEqual(await axeFaults(page), [], `${role} ${screen} with panels open: axe`);
        await page.evaluate(() => document.querySelectorAll('.sf details, .sf dialog').forEach((d) => { d.open = false; }));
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
  const summary = gap.locator('button[data-test="mark-covered"]');
  const box = await summary.boundingBox();
  const firstShiftWithGap = await page.locator('.sf .sf-gap[data-state="open"] button[data-test="mark-covered"]').first().boundingBox();
  assert.ok(firstShiftWithGap.y + firstShiftWithGap.height <= 844, `the first gap's button is on the first screen (${Math.round(firstShiftWithGap.y)} px)`);
  assert.ok(box.height >= 44);
  await summary.tap();
  const confirm = gap.locator('[data-test="cover-confirm"]');
  assert.ok(await confirm.isDisabled(), 'nothing is chosen in advance');
  assert.equal(await confirm.textContent(), 'Pick how it was covered');
  assert.deepEqual(await phoneProblems(page), [], 'cover panel: phone rules');
  await gap.locator('[data-cover="staffPool"]').tap();
  assert.match(await confirm.textContent(), /^Save: 1 .+ covered \(staff pool\)$/);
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
  // A shift with nothing open sits under "Other shifts", in view (lane C persona tests: a gap is raised there).
  assert.ok(await card.isVisible(), 'tomorrow\'s shift is in view without opening anything');
  await card.locator('button[data-test="raise"]').tap();
  const go = card.locator('[data-test="raise-confirm"]');
  assert.equal(await go.textContent(), 'Pick a staff role');
  const grade = tomorrow.roles.find((r) => r.needed > r.openGaps).grade;
  await card.locator(`[data-test="raise-sheet"] [data-grade="${grade}"]`).tap();
  await card.locator('[data-test="raise-sheet"] [data-count="1"]').tap();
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
  await ncard.locator('button[data-test="count"]').waitFor();
  await ncard.locator('button[data-test="count"]').tap();
  const save = ncard.locator('[data-test="count-confirm"]');
  assert.ok(await save.isDisabled(), 'nothing is chosen in advance');
  for (const r of tonight.roles) await ncard.locator(`.sf-count-row[data-grade="${r.grade}"] select`).selectOption(String(r === tonight.roles[0] ? r.needed - 1 : r.needed));
  assert.equal(await save.textContent(), 'Save the count');
  await save.tap();
  await page.waitForFunction((s) => document.querySelector(`.sf [data-shift="${s}"]`)?.dataset.state === 'recorded', tonight.shiftId);
  assert.match(await ncard.locator('[data-test="shift-status"]').textContent(), /1 not covered/);
  // The place short is marked covered on the counted shift (a late change through the shared roster).
  await ncard.locator('button[data-test="mark-covered"]').first().tap();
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

// Expert panel A4 and D1 (ospeli/ospeli#282): a gap raised by mistake is taken back in 2 taps from its
// card, and a gap marked covered by mistake is open again in 2 taps; both entries stay in the log.
test('at 390 px a gap raised by mistake is taken back in 2 taps, and a cover marked by mistake is taken back in 2 taps', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/staffing' });
  await asRole(page, 'ward-nurse');
  const g = await run(page, 'ospeli_staffing_gaps', { placeId: 'ward-a1' }, 'ward-nurse');
  const s = g.shifts.find((x) => x.day === 'tomorrow' && x.roles.some((r) => r.needed > r.openGaps));
  const grade = s.roles.find((r) => r.needed > r.openGaps).grade;
  await page.selectOption('.sf [data-test="unit"]', 'ward-a1');
  const card = page.locator(`.sf [data-shift="${s.shiftId}"]`);
  await card.waitFor();
  // Raised by mistake.
  const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: s.shiftId, grade, count: 1 }, 'ward-nurse');
  await page.selectOption('.sf [data-test="unit"]', 'ward-a1'); // read again
  const gap = card.locator(`[data-gap="${made.gapId}"]`);
  await gap.waitFor();
  const n0 = (await staffingEvents(page)).length;
  await gap.locator('button[data-test="close-gap"]').tap(); // tap 1
  assert.deepEqual(await phoneProblems(page), [], 'close sheet: phone rules');
  await page.locator('.sf dialog[open] [data-reason="Raised in error"]').tap(); // tap 2
  await page.waitForFunction((id) => !document.querySelector(`.sf [data-gap="${id}"]`), made.gapId);
  let evs = await staffingEvents(page);
  assert.equal(evs.length, n0 + 1);
  assert.deepEqual(evs.at(-1), ['staffing.gap-closed', made.gapId, 'ward-nurse']);
  assert.ok(evs.some((e) => e[0] === 'staffing.gap-raised' && e[1] === made.gapId), 'the raise stays in the log');
  // Covered by mistake.
  const g2 = await run(page, 'ospeli_staffing_gap_raise', { shiftId: s.shiftId, grade, count: 1 }, 'staffing-coordinator');
  await run(page, 'ospeli_staffing_gap_cover', { gapId: g2.gapId, cover: 'agency' }, 'ward-nurse');
  await page.selectOption('.sf [data-test="unit"]', 'ward-a1');
  const gap2 = card.locator(`[data-gap="${g2.gapId}"]`);
  await page.waitForFunction((id) => document.querySelector(`.sf [data-gap="${id}"]`)?.dataset.state === 'covered', g2.gapId);
  await gap2.locator('button[data-test="uncover"]').tap(); // tap 1
  await page.locator('.sf dialog[open] [data-reason="Marked covered by mistake"]').tap(); // tap 2
  await page.waitForFunction((id) => document.querySelector(`.sf [data-gap="${id}"]`)?.dataset.state === 'open', g2.gapId);
  evs = await staffingEvents(page);
  assert.deepEqual(evs.at(-1), ['staffing.gap-cover-taken-back', g2.gapId, 'ward-nurse']);
  assert.ok(evs.some((e) => e[0] === 'staffing.gap-covered' && e[1] === g2.gapId), 'the cover stays in the log');
  assert.match(await gap2.textContent(), /1 gap open/);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Critic blocker 1 "done when" (ospeli/ospeli#282), at the Critic's clock: a ward nurse on a 390 x 844 phone
// sees an open gap for Ward A1 on the first screen with a "Mark covered" button at least 44 px high, marks it
// covered from the staff pool in 3 taps, and it reads as covered; the staffing coordinator at 1280 px sees
// every unit's open gaps, the most first, with fill rate and unfilled hours.
test('the Critic\'s check: Ward A1\'s open gap on the first screen, covered from the staff pool in 3 taps; every unit\'s open gaps, most first, at 1280 px', async () => {
  const CRITIC = '2026-12-04T09:40:00Z';
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CRITIC, path: '#/staffing' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.sf [data-test="unit"]').inputValue(), 'ward-a1', 'the nurse in charge starts on the first ward');
  const btn = page.locator('.sf .sf-gap[data-state="open"] button[data-test="mark-covered"]').first();
  await btn.waitFor();
  const box = await btn.boundingBox();
  assert.ok(box.y + box.height <= 844 && box.height >= 44, `Mark covered is on the first screen and 44 px tall (${Math.round(box.y)} px, ${Math.round(box.height)} px)`);
  const gapId = await btn.evaluate((b) => b.closest('[data-gap]').dataset.gap);
  await btn.tap(); // 1
  await page.locator('.sf dialog[open] [data-cover="staffPool"]').tap(); // 2
  await page.locator('.sf dialog[open] [data-test="cover-confirm"]').tap(); // 3
  await page.waitForFunction((id) => document.querySelector(`.sf [data-gap="${id}"]`)?.dataset.state === 'covered', gapId);
  assert.match(await page.locator(`.sf [data-gap="${gapId}"]`).textContent(), /covered: staff pool/i);
  assert.deepEqual(errors, []);
  await context.close();
  const wide = await openPage(env, { width: 1280, clock: CRITIC, path: '#/staffing' });
  await asRole(wide.page, 'staffing-coordinator', 'summary');
  const rows = await wide.page.locator('.sf [data-test="by-unit"] tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent)));
  assert.equal(rows.length, 7, 'every unit');
  const open = rows.map((r) => Number(r.at(-1)));
  assert.deepEqual(open, [...open].sort((a, b) => b - a), 'the most gaps open first');
  assert.ok(open[0] > 0, 'some gaps are open');
  for (const r of rows) assert.match(`${r[1]} ${r[3]}`, /^(\d+(\.\d)?%|None yet) \d+(\.\d)? h$/, `${r[0]}: fill rate and unfilled hours`);
  const read = await run(wide.page, 'ospeli_staffing_gaps', { limit: 300 }, 'staffing-coordinator');
  const byUnit = {};
  for (const sh of read.shifts) byUnit[sh.placeName] = (byUnit[sh.placeName] || 0) + sh.openGaps;
  for (const r of rows) assert.equal(Number(r.at(-1)), byUnit[r[0]] || 0, `${r[0]}: open gaps match today's and tomorrow's shifts`);
  assert.deepEqual(wide.errors, []);
  await wide.context.close();
});

// Expert panel D5 "done when" (ospeli/ospeli#282): counting who is there keeps where cover came from.
// At 390 px a gap on the running (not yet counted) day shift is covered from the staff pool on screen;
// the nurse in charge then counts 5 registered nurses. The sheet starts with "of these, 1 from the staff
// pool" (it can be changed), the stored count is own 4 and staff pool 1, and the card shows "1 staff pool".
test('at 390 px a count after a staff pool cover keeps the staff pool: stored own 4, staff pool 1, and the card says so', async () => {
  const PANEL = '2026-12-04T13:40:00Z'; // 08:40 at the example site: Ward A1's day shift running, not counted
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: PANEL, path: '#/staffing' });
  await asRole(page, 'ward-nurse');
  assert.equal(await page.locator('.sf [data-test="unit"]').inputValue(), 'ward-a1');
  const g = await run(page, 'ospeli_staffing_gaps', { placeId: 'ward-a1' }, 'ward-nurse');
  const s = g.shifts.find((x) => x.started && x.state === 'planned' && x.mayCount);
  assert.ok(s, 'a running shift not counted yet');
  const rn = s.roles.find((r) => r.grade === 'registered-nurse');
  assert.equal(rn.needed, 5);
  // A clean start for the done-when's figures: any gap already on it is closed (it stays in the log).
  for (const r of s.roles) for (const x of r.gaps) {
    for (let i = 0; i < x.covers.length; i++) await run(page, 'ospeli_staffing_gap_uncover', { gapId: x.gapId, reason: 'The cover fell through' }, 'staffing-coordinator');
    if (x.state !== 'closed') assert.equal((await run(page, 'ospeli_staffing_gap_close', { gapId: x.gapId, reason: 'No longer needed' }, 'staffing-coordinator')).state, 'closed');
  }
  const made = await run(page, 'ospeli_staffing_gap_raise', { shiftId: s.shiftId, grade: 'registered-nurse', count: 1 }, 'ward-nurse');
  await page.selectOption('.sf [data-test="unit"]', 'ward-a1'); // read again
  const card = page.locator(`.sf [data-shift="${s.shiftId}"]`);
  const gap = card.locator(`[data-gap="${made.gapId}"]`);
  await gap.waitFor();
  // Covered from the staff pool, on screen.
  await gap.locator('button[data-test="mark-covered"]').tap();
  await page.locator('.sf dialog[open] [data-cover="staffPool"]').tap();
  await page.locator('.sf dialog[open] [data-test="cover-confirm"]').tap();
  await page.waitForFunction((id) => document.querySelector(`.sf [data-gap="${id}"]`)?.dataset.state === 'covered', made.gapId);
  // Count who is there: 5 registered nurses, and every nursing assistant needed.
  await card.locator('button[data-test="count"]').tap();
  const sheet = page.locator('.sf dialog[open]');
  const from = sheet.locator('.sf-count-from[data-grade="registered-nurse"]');
  assert.match(await from.textContent(), /of these/i, 'the sheet asks how many came from cover');
  assert.equal(await from.locator('select[data-cover="staffPool"]').inputValue(), '1', 'the staff pool cover is filled in from the gap');
  assert.equal(await from.locator('select[data-cover="agency"]').inputValue(), '0');
  const save = sheet.locator('[data-test="count-confirm"]');
  assert.ok(await save.isDisabled(), 'the total is not picked in advance');
  await sheet.locator('.sf-count-row[data-grade="registered-nurse"] select').selectOption('5');
  const na = s.roles.find((r) => r.grade === 'nursing-assistant');
  await sheet.locator('.sf-count-row[data-grade="nursing-assistant"] select').selectOption(String(na.needed));
  assert.match(await sheet.textContent(), /4 own staff, 1 staff pool/i, 'the sheet says how the count splits before saving');
  assert.deepEqual(await phoneProblems(page), [], 'count sheet: phone rules');
  assert.ok(await noSideways(page) <= 0, 'count sheet: no sideways scroll');
  assert.deepEqual(await axeFaults(page), [], 'count sheet: axe');
  assert.equal(await save.textContent(), 'Save the count');
  await save.tap();
  await page.waitForFunction((id) => document.querySelector(`.sf [data-shift="${id}"]`)?.dataset.state === 'recorded', s.shiftId);
  const rec = await page.evaluate(async (id) => (await window.ospeli.core.events()).find((e) => e.type === 'roster.recorded' && e.subject === id).data.roles, s.shiftId);
  const r1 = rec.find((r) => r.staffRole === 'registered-nurse');
  assert.deepEqual([r1.own, r1.staffPool || 0, r1.extraHours || 0, r1.agency || 0, r1.moved || 0], [4, 1, 0, 0, 0], 'stored as own 4, staff pool 1');
  assert.match(await card.locator('.sf-role[data-grade="registered-nurse"]').textContent(), /5 here of 5 · 1 staff pool/);
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});

// Expert panel S1 and S2 (ospeli/ospeli#282): dates read "7 Nov to 4 Dec", never 2026-11-07; the time to
// cover a gap shows its 90th percentile beside the median and n, as the area page says.
test('at 390 px the period reads as day and month, never YYYY-MM-DD, and time to cover shows the 90th percentile', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/staffing' });
  for (const [role, screen] of [['unit-manager', 'summary'], ['unit-manager', 'week'], ['ward-nurse', 'today']]) {
    await asRole(page, role, screen);
    const text = await page.locator('.mod-staffing').first().textContent();
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text), `${screen}: no YYYY-MM-DD date (${(text.match(/\d{4}-\d{2}-\d{2}/) || [])[0]})`);
  }
  await asRole(page, 'unit-manager', 'summary');
  assert.match(await page.locator('.sf [data-test="period"]').textContent(), /^\d{1,2} [A-Z][a-z]{2} to 6 Nov, /);
  assert.match(await page.locator('.sf [data-kpi="staffing-time-to-cover"]').textContent(), /90th percentile \d+(\.\d)? h/);
  assert.deepEqual(errors, []);
  await context.close();
});
