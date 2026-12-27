// ospeli/ospeli#465 (design audit 10 Dec 2026, minor findings), #467 item 1 and #259 (the look of a wait), on a phone.
//   1. A measure's tile names its target as the target: "On target · Target: none late" (never "Off target · None late").
//   2. A wait is ordinary: the live walk has no coral frame or tint while waiting; the clock row says "Waiting" in a mango band.
//   3. A button's spoken name starts with the words in sight ("Step 2 did not happen: …", "Running: walk").
//   4. The walk's start time on the Result is written like the top bar's clock (24-hour), also on a device that writes AM and PM.
//   5. The visit's last list step has no "did not happen" button.
//   6. With the reasons "Mark a moment" opens on the screen of a 360 by 740 phone, Finish walk is in sight and works in one tap.
//      The same at 360 by 640 (#467 item 1, critic 12 Dec): every reason and "Not now" wrap onto the screen, none slid sideways out of sight.
// Synthetic walks only; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, placesOf, inViewWhy, assertShownInView } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
const state = (page, s) => page.waitForSelector(`[data-test="walk"][data-state="${s}"]`);
const main = '[data-test="walk-main"]';
const CORAL = [224, 88, 62];
const rgb = (s) => (s.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number);
const near = (a, b) => a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= 12);
// A colour that is coral, or coral washed out with white (the old #FDF0EC tint): red far above green and blue.
const coralish = (c) => near(c, CORAL) || (c.length === 3 && c[0] >= 245 && c[0] - c[2] >= 12 && c[1] - c[2] >= 2 && c[1] < 245);

const FIRST = [['Checked in at reception', 'Reception', 120, 180], ['Seen by a nurse', 'Nurse', 600, 240], ['Seen by a doctor', 'Doctor', 1500, 540]];
async function firstWalk(page) {
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  for (const [name, role, wait, work] of FIRST) {
    await page.clock.fastForward(wait * 1000);
    await page.tap(main); await state(page, 'step');
    await page.clock.fastForward(work * 1000);
    await page.tap(main); await page.waitForSelector('[data-test="walk-sheet"]');
    await page.tap(`[data-chip="name"]:text-is("${name}")`); await page.tap(`[data-chip="role"]:text-is("${role}")`);
    await page.waitForFunction(() => !document.querySelector('[data-test="walk-sheet"]'));
  }
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"]');
  await page.waitForSelector('[data-test="walk-answer"]');
}
// The colours that frame the walk: the panel's and the bar's borders and backgrounds.
const frame = (page) => page.evaluate(() => {
  const of = (el) => { const c = getComputedStyle(el); return [c.borderTopColor, c.borderLeftColor, c.backgroundColor]; };
  return [...of(document.querySelector('[data-test="walk"]')), ...of(document.querySelector('[data-test="walk-bar"]'))];
});

test('390x844: a measure tile with a target says "Target" before the target\'s words', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: '#/engineering', clock: '2026-11-10T10:00:00Z' });
  await page.waitForSelector('[data-kpi="overdue-work-orders"]');
  const tile = flat(await page.locator('[data-kpi="overdue-work-orders"] .kpi-target').textContent());
  assert.match(tile, /^(On|Off) target · Target: none late$/, tile);
  // A tile with no target keeps its own words, with no "On target" or "Off target".
  assert.equal(flat(await page.locator('[data-kpi="open-work-orders"] .kpi-target').textContent()), 'Track the trend');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844, en-US device: waiting has no coral frame; spoken names start with the words in sight; no "did not happen" for the last step; the Result writes the start time as the top bar does', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process', touch: true, locale: 'en-US', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z' });
  await firstWalk(page);
  // 4. One time format: the walk started at 05:00 at the site (09:00 UTC; site clock since 25 Dec 2026); never "09:00 AM".
  const page1 = flat(await page.locator('#main').innerText());
  assert.doesNotMatch(page1, /\d\s?(AM|PM)\b/, 'no AM or PM on the Result');
  assert.match(page1, /\b05:00\b/, 'the walk\'s start time in 24-hour form');
  assert.match(flat(await page.locator('.top-clock').textContent()), /^\d\d:\d\d$/);

  await page.clock.setSystemTime(new Date('2026-11-19T14:30:00Z'));
  await page.locator('[data-test="walk-again"]').first().tap();
  await page.tap('[data-test="walk-before-ok"]');
  await state(page, 'waiting');
  await page.clock.fastForward(60 * 1000);
  // 2. Waiting: no coral on the panel or the bar; the word "Waiting" is in the clock row, which has the mango edge.
  const colours = (await frame(page)).map(rgb);
  assert.ok(!colours.some(coralish), `no coral frame or tint while waiting (${JSON.stringify(colours)})`);
  const band = await page.evaluate(() => { const n = document.querySelector('[data-test="walk-bar"] .walk-now'); const c = getComputedStyle(n); return { word: n.querySelector('[data-test="walk-state"]')?.textContent.trim(), edge: c.outlineColor, image: c.backgroundImage }; });
  assert.equal(band.word, 'Waiting');
  assert.ok(near(rgb(band.edge), [238, 155, 0]), `the clock row has the mango edge (${band.edge})`);
  assert.match(band.image, /repeating-linear-gradient/, 'striped, so the state is not said by colour alone');
  await shot(page, 'minor-465-waiting-390');
  // 3. The skip button: its spoken name starts with the words in sight.
  await page.tap(main); await state(page, 'step'); await page.clock.fastForward(60 * 1000);
  await page.tap(main); await state(page, 'waiting');
  const skip = page.locator('[data-test="walk-skip"]');
  const seen = flat(await skip.textContent());
  assert.equal(seen, 'Step 2 did not happen');
  const said = await skip.getAttribute('aria-label');
  assert.ok(said.startsWith(seen), `"${said}" starts with "${seen}"`);
  assert.equal(said, 'Step 2 did not happen: Seen by a nurse');
  // The dock's Walk tab while a walk runs: "Running", spoken "Running: walk".
  await page.tap('[data-test="walk-leave"]');
  await page.waitForFunction(() => document.querySelector('#dock .dock-walk')?.classList.contains('is-running'));
  const dock = await page.evaluate(() => { const d = document.querySelector('#dock .dock-walk'); return { said: d.getAttribute('aria-label'), seen: d.innerText.replace(/\s+/g, ' ').trim() }; });
  assert.match(dock.seen, /Running/, JSON.stringify(dock));
  assert.ok(dock.said.startsWith('Running'), `"${dock.said}" starts with "Running"`);
  await page.locator('#dock .dock-walk').tap();
  await state(page, 'waiting');
  // 5. Step 2 happens; step 3 is the visit's last: no "did not happen" button beside it.
  await page.tap(main); await state(page, 'step'); await page.clock.fastForward(60 * 1000);
  await page.tap(main); await state(page, 'waiting');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Seen by a doctor starts');
  assert.equal(await page.locator('[data-test="walk-skip"]').count(), 0, 'no skip button for the last step');
  // The last step left out is still said at Finish, as before.
  await page.tap('[data-test="walk-finish"]');
  assert.match(flat(await page.textContent('[data-test="walk-left"]')), /1 step on the list was not timed: Seen by a doctor/);
  assert.equal(await page.locator('[data-test="walk-finish-none"]').count(), 1);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const height of [740, 640]) test(`first-time user at 360x${height}: with the reasons open after "Mark a moment", every reason and "Not now" are on the screen, Finish walk is in sight and asks in one tap; the main button has not moved`, async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height, path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-10T14:00:00Z', example: 'polyclinic', department: 'imaging' });
  await page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js'); const me = { type: 'human', role: 'radiographer' };
    await runCommand(window.ospeli.core, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' }, me);
  });
  await page.clock.fastForward(20 * 1000);
  await page.goto(`${env.appUrl}#/process/walk`);
  await page.waitForSelector(main);
  let taps = 0; const tap = async (sel) => { await page.locator(sel).first().tap(); taps += 1; };
  await tap(main); await page.clock.fastForward(40 * 1000);                       // Arrived (a moment)
  await tap(main); await state(page, 'step'); await page.clock.fastForward(60 * 1000); // the next step starts
  await tap(main); await state(page, 'waiting'); await page.clock.fastForward(70 * 1000); // and ends
  const place = () => page.evaluate(() => {
    const box = (sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } : null; };
    const chips = [...document.querySelectorAll('[data-test="walk-reason"] button')].map((b) => { const x = b.getBoundingClientRect(); return { t: b.textContent.trim(), h: Math.round(x.height), w: Math.round(x.width), font: parseFloat(getComputedStyle(b).fontSize), cut: b.scrollWidth > b.clientWidth + 1 }; });
    const rows = [...document.querySelectorAll('[data-test="walk-list-row"]')].filter((r) => { const x = r.getBoundingClientRect(); const bar = document.querySelector('[data-test="walk-bar"]').getBoundingClientRect(); return x.bottom > 0 && x.top < bar.top && x.height > 0; }).length;
    const bar = document.querySelector('[data-test="walk-bar"]');
    return { main: box('[data-test="walk-main"]'), finish: box('[data-test="walk-finish"]'), chips, rows, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      barTop: Math.round(bar.getBoundingClientRect().top), barCut: bar.scrollHeight - bar.clientHeight, rowSlides: (() => { const r = document.querySelector('[data-test="walk-reason"]'); return r ? r.scrollWidth - r.clientWidth : 0; })() };
  });
  const before = await place();
  await tap('[data-test="walk-wait-note"]');
  await page.waitForSelector('[data-test="walk-reason"][data-of="open"]');
  const open = await place();
  await shot(page, `minor-465-chips-360x${height}`);
  assert.equal(open.chips.length, 8, 'seven reasons and "Not now"');
  assert.equal(await page.locator('[data-test="walk-reason"] [data-test="walk-reason-skip"]').count(), 1, '"Not now" is among them');
  assert.ok(open.rowSlides <= 1, `the reasons wrap: nothing slides sideways in their row (${open.rowSlides} px)`);
  // The bar grows with the reasons but stays on the screen, nothing in it cut off.
  assert.ok(open.barTop >= 0 && open.barCut <= 1, `the bar is wholly on the screen (top ${open.barTop} px, ${open.barCut} px cut)`);
  for (const c of await placesOf(page.locator('[data-test="walk-reason"] button'))) assert.equal(inViewWhy(c), '', `reason "${c.what}" is wholly on the screen`);
  assert.ok(open.chips.every((c) => c.h >= 44 && c.w >= 44 && c.font >= 15 && !c.cut), `every reason is on the screen, 44 px, 15 px, not cut (${JSON.stringify(open.chips)})`);
  await assertShownInView(page.locator('[data-test="walk-finish"]'), `Finish walk is in sight with the reasons open (${JSON.stringify(open.finish)})`);
  await assertShownInView(page.locator('[data-test="walk-main"]'), 'the main button is on the screen');
  assert.equal(open.main.bottom, before.main.bottom, 'the main button has not moved');
  assert.ok(open.sideways <= 0, 'no sideways scroll');
  // The wait is still the wait: opening the reasons changes nothing on the clock.
  assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
  // Finish walk asks in one tap from here.
  await tap('[data-test="walk-finish"]');
  await page.waitForSelector('[data-test="walk-confirm"], #wk-check-h');
  assert.ok(taps <= 5, `five taps or fewer (${taps})`);
  assert.deepEqual(errors, []);
  await context.close();
});
