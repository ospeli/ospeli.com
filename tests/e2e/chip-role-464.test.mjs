// ospeli/ospeli#464 (design audit 10 Dec 2026, imaging, outpatient CT): a first-time CT helper.
//  1. "Where do you work?" stays until a department is chosen: a reload with no choice asks again
//     ("Not now" is remembered only when it is tapped; first-open-431 checks that half).
//  2. The department chip sets the department's usual role when the role on the phone belongs to
//     another department and nobody chose it under Me, with the same message the first-open sheet
//     gives ("Imaging. Role set to Imaging staff; change it under Me").
//  3. The Walk tab's filled button is a map of this department only; another department's map is
//     under "Or add to another map".
// A new phone at 360x740, Example Polyclinic, clock pinned. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS || null;
const shot = async (page, name) => { if (SHOTS) { await mkdir(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
// Tap a department in the sheet, the chip first when the sheet is not open; wait for the page drawn again.
async function pick(page, id) {
  if (!(await page.locator('#dept-sheet[open]').count())) {
    await page.locator('#dept-btn').tap();
    await page.waitForSelector('#dept-sheet[open]');
  }
  const n = await drawn(page);
  // The department the phone already has, chosen again, is not drawn again.
  const same = (await page.evaluate(() => document.documentElement.dataset.department)) === id;
  await page.locator(`#dept-sheet [data-dept="${id}"]`).tap();
  await page.waitForFunction(([d, was, again]) => document.documentElement.dataset.department === d && !document.querySelector('#dept-sheet[open]') && (again || Number(document.documentElement.dataset.drawn || 0) > was), [id, n, same]);
}

test('360x740: the sheet asks again after a reload with no choice; the chip sets the department\'s role; the Walk tab offers only this department\'s map first', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 740, touch: true, clock: CLOCK, example: null, department: null, ask: true, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#dept-sheet[open]');
  // 1. A reload with no choice is not "Not now": the sheet asks again.
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForTimeout(300);
  await shot(page, '464-reload');
  assert.equal(await page.locator('#dept-sheet[open]').count(), 1, 'after a reload with no choice the department sheet asks again');

  // 2. Outpatients, then Imaging, by the department chip.
  await pick(page, 'outpatients');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');
  await page.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 6000 });
  await pick(page, 'imaging');
  await page.waitForFunction(() => document.documentElement.dataset.role === 'radiographer', null, { timeout: 5000 }).catch(() => {});
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'radiographer', 'the chip set Imaging\'s usual role');
  assert.equal(flat(await page.textContent('#toast')), 'Imaging. Role set to Imaging staff; change it under Me');
  await go(page, '#/journey');
  await shot(page, '464-journey');
  const journey = flat(await page.textContent('#main'));
  assert.match(journey, /Imaging staff/, 'Journey names the role');
  assert.doesNotMatch(journey, /Clinic receptionist/);

  // 3. The Walk tab: the filled button names no clinic map; the clinic maps are under "Or add to another map".
  await page.locator('#dock .dock-walk').tap();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/process/walk');
  await page.waitForSelector('[data-test="walk-before"]');
  await shot(page, '464-walk');
  const filled = await page.locator('#main [data-test="walk-before"] .btn:not(.btn-ghost)').allTextContents();
  assert.ok(filled.length >= 1, 'the start button is there');
  for (const t of filled) assert.doesNotMatch(t, /Clinic/, `a filled button names a clinic map: "${flat(t)}"`);
  const other = page.locator('#main [data-test="walk-add-other"]');
  assert.equal(await other.count(), 1, '"Or add to another map" is offered');
  assert.match(flat(await other.locator('summary').textContent()), /^Or add to another map/);
  await other.locator('summary').tap();
  const links = other.locator('a');
  assert.ok(await links.count() >= 1);
  assert.match(flat(await links.first().textContent()), /^Add another walk to Clinic visit/);
  for (const b of await other.locator('summary, a').evaluateAll((xs) => xs.map((x) => x.getBoundingClientRect().height))) assert.ok(b >= 44, `a ${b} px target`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
