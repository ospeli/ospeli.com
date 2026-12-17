// ospeli/ospeli#379: at Example Polyclinic the people standing in the waiting area, the clinic
// receptionist and the clinic nurse, can report a spill. Each starts on the clinic queue (the first
// page on their own short menu), taps "Report a spill", picks Spill and the place, and sends. The
// job is stored as urgent (P17) and is the cleaner's next job. A fresh polyclinic install also has
// open cleaning jobs on the board, one of them a spill. Phone first, 390 x 844. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: morning clinics running
const WAITING = 'dept-central-waiting';
const SHOTS = process.env.DESK_SPILL_SHOTS || null; // a folder for screenshots, when a person wants to look
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function go(page, hash) {
  const n = await drawn(page);
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction(([x, was]) => document.documentElement.dataset.route === x && Number(document.documentElement.dataset.drawn || 0) > was, [hash, n]);
}
async function chooseRole(page, role) {
  await go(page, '#/me');
  if ((await page.evaluate(() => document.documentElement.dataset.role)) === role) return;
  const n = await drawn(page);
  await page.selectOption('#role-select', role);
  await page.waitForFunction(([r, was]) => document.documentElement.dataset.role === r && Number(document.documentElement.dataset.drawn || 0) > was && document.querySelector('#main [data-test="me-role"]'), [role, n]);
}
// A new phone: the app's own first open, Example Polyclinic (the clinic receptionist).
const newPhone = (width = 390, height = 844) => openPage(env, { width, height, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const sizeOf = (loc) => loc.evaluate((n) => ({ h: n.getBoundingClientRect().height, font: parseFloat(getComputedStyle(n).fontSize) }));
const open = (t) => t.state === 'requested' || t.state === 'started';

for (const role of ['clinic-receptionist', 'clinic-nurse']) {
  test(`done_when (#379) at 390 x 844: the ${role} reports a spill at Waiting area (Central) from the clinic queue; it is urgent and the cleaner's next job`, async () => {
    const { context, page, errors } = await newPhone();
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
    if (role !== 'clinic-receptionist') await chooseRole(page, role);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.example || null) ?? 'polyclinic', 'polyclinic');

    // The clinic queue is a page on this role's own short menu.
    await go(page, '#/journey');
    const menu = await page.locator('#main [data-test="journey-mine"] .j-chip:visible').evaluateAll((as) => as.map((a) => a.dataset.module));
    assert.ok(menu.includes('clinics'), `the clinic queue is on the ${role}'s menu: ${menu}`);
    assert.ok(menu.length <= 4, `the short menu stays at 4 pages or fewer: ${menu}`);
    await go(page, '#/clinics');
    await page.waitForSelector(`.cl[data-screen="queue"][data-role="${role}"]`);

    // Tap 1: "Report a spill" on the clinic queue, on the first phone screen.
    const link = page.locator('.cl [data-test="ask-clean"]');
    assert.equal(await link.count(), 1, `the ${role} has a way to ask for a clean from the clinic queue`);
    const box = await link.boundingBox();
    assert.ok(box, `on the first screen (${JSON.stringify(box)})`);
    assertFitsFirstScreen(box, 844, `on the first screen (${JSON.stringify(box)})`);
    const s = await sizeOf(link);
    assert.ok(s.h >= 44 && s.font >= 15, `tap target 44 px and text 15 px: ${JSON.stringify(s)}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/379-${role}-queue-390.png` });
    await link.tap();
    await page.waitForFunction((r) => { const x = document.querySelector('.sup'); return x && x.dataset.role === r && x.dataset.screen === 'ask' && document.querySelector('[data-test="ask-form"]'); }, role);
    assert.equal(await page.locator('[data-test="read-only"]').count(), 0, `the ${role} is not refused`);

    // Only a clean can be asked for here, so it is chosen already; tap 2: Spill; pick 3: the place; tap 4: send.
    assert.equal(await page.locator('[data-kind]').count(), 1, 'one kind of job to ask for: a clean');
    assert.equal(await page.locator('[data-kind="room-clean"]').getAttribute('aria-pressed'), 'true', 'the clean is chosen already');
    await page.tap('[data-detail="Spill"]');
    assert.equal(await page.locator('[data-prio="urgent"]').getAttribute('aria-pressed'), 'true', 'Spill: urgent is chosen (P17)');
    // #379 r4/r5: the clinic's waiting area is picked already (three taps in all), and no visible word on the form is "ward".
    const picked = await page.locator('[data-test="ask-where"]').inputValue();
    assert.match(picked, /^dept-[a-z0-9-]+-waiting$/, 'the waiting area of the clinic shown is picked already');
    if (picked !== WAITING) await page.selectOption('[data-test="ask-where"]', WAITING); // the rest of the test reports at Central
    const shownWords = await page.locator('.sup-ask').evaluate((el) => el.innerText);
    assert.doesNotMatch(shownWords, /\bwards?\b/i, `no "ward" on the form at the polyclinic: ${shownWords}`);
    for (const loc of [page.locator('[data-detail="Spill"]'), page.locator('[data-test="ask-send"]'), page.locator('[data-test="ask-where"]')]) {
      const z = await sizeOf(loc);
      assert.ok(z.h >= 44 && z.font >= 15, `tap target 44 px and text 15 px: ${JSON.stringify(z)}`);
    }
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/379-${role}-ask-390.png`, fullPage: true });
    await page.tap('[data-test="ask-send"]');
    await page.waitForFunction(() => /^Asked: Room or area clean, Waiting area \(Central\)/.test(document.querySelector('[data-test="ask-status"]')?.textContent || ''));

    // Stored as urgent, asked by this role, and first in the cleaner's queue.
    const list = (await run(page, 'ospeli_tasks_list', { team: 'cleaning', limit: 500 }, 'cleaner')).tasks;
    const mine = list.filter((t) => t.kind === 'room-clean' && t.detail === 'Spill' && t.locationId === WAITING && open(t));
    assert.equal(mine.length, 1, JSON.stringify(mine));
    const job = mine[0];
    assert.equal(job.priority, 'urgent', 'the spill is stored as urgent');
    const waiting = list.filter((t) => t.state === 'requested');
    assert.equal(waiting[0]?.id, job.id, `first in the cleaner's queue: ${waiting.map((t) => `${t.id} ${t.detail} ${t.priority}`).join('; ')}`);
    const asked = await page.evaluate(async (id) => (await window.ospeli.core.events({ type: 'task.requested', subject: id }))[0], job.id);
    assert.equal(asked.actorRole, role, 'recorded as asked by the role, never a person');

    // The cleaner's phone: this spill is the next job.
    await chooseRole(page, 'cleaner');
    await go(page, '#/support/jobs');
    await page.waitForSelector('.sup-jobs [data-test="next-job"]');
    assert.equal(await page.getAttribute('.sup-jobs [data-test="next-job"]', 'data-task'), job.id, 'the cleaner\'s next job is the spill');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('done_when (#379): a fresh polyclinic install shows open cleaning jobs on the board, one of them a spill', async () => {
  const { context, page, errors } = await newPhone();
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  const list = (await run(page, 'ospeli_tasks_list', { team: 'cleaning', limit: 500 }, 'support-supervisor')).tasks.filter(open);
  assert.ok(list.length >= 1, 'at least one open cleaning job');
  const spill = list.find((t) => t.detail === 'Spill');
  assert.ok(spill, `one of them a spill: ${list.map((t) => t.detail)}`);
  assert.equal(spill.priority, 'urgent');
  // Every open job is at a place the polyclinic has.
  const places = new Set(await page.evaluate(async () => (await window.ospeli.core.listEntities()).map((e) => e.id)));
  for (const t of list) assert.ok(places.has(t.locationId), `${t.locationId} is a polyclinic place`);
  // On the board, as the receptionist sees it.
  await go(page, '#/support/board');
  await page.waitForSelector(`.sup [data-task="${spill.id}"]`);
  assert.deepEqual(errors, []);
  await context.close();
});
