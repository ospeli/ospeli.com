// Shift handover, short and in the right order (ospeli/ospeli#380, hospitality re-review 6 and 7 Dec).
// done_when: on the synthetic Tuesday at 390 x 844, the first 844 px of the handover show the long
// waits, the urgent safety jobs named by kind ("Spill", "Safety hazard") and the overdue complaints;
// the page is no taller than 1,700 px, with any group of more than 3 items folded to a count and a
// link; a concern sorted out on the spot since the last handover is listed as "Sorted on the spot"
// with its theme. Fails if complaints come after purchase orders. And (round 3): two patients
// waiting the same 35 min at one clinic are one line naming the clinic and site with "2 patients".
// Example Polyclinic, operations manager (a role that may read complaints). Fixed clock; synthetic
// data only. Screenshots at 360, 390 and 1280 px when OSPELI_SHOTS is set.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole, assertFitsFirstScreen } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // Tuesday 10:00 at the example site: clinics running
const SHOTS = process.env.OSPELI_SHOTS || null;
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);
const drawnCount = (page) => page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
async function openHandover(page) {
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home' && document.querySelector('#main [data-test="now-handover-open"]'));
  const was = await drawnCount(page);
  await page.click('#main [data-test="now-handover-open"]');
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
  await page.evaluate(() => window.scrollTo(0, 0));
}
// Where an element sits on the page (from the top of the page, not the screen).
const top = (page, sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().top + window.scrollY));
const bottom = (page, sel) => page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().bottom + window.scrollY));

// The Tuesday, with what the review saw: two patients waiting the same 35 min at Riverside's general
// medicine clinic, an urgent spill (the example's own) and a safety hazard asked for by the desk.
async function tuesday(page) {
  await page.clock.fastForward(40 * 60e3); // 10:40: the first two still booked (10:30 and 10:50 since the #378 live day)
  const q = await run(page, 'ospeli_clinics_queue', { sessionId: 'ses-50930' }, 'clinic-receptionist');
  // #378's live day moved the early arrivals; take the first two still booked, both due by 10:50.
  const late = q.patients.filter((p) => p.state === 'booked').sort((a, b) => a.slotTime.localeCompare(b.slotTime)).slice(0, 2);
  assert.ok(late.every((p) => p.slotTime <= '10:50'), `two booked patients due by 10:50: ${JSON.stringify(late.map((p) => p.slotTime))}`);
  assert.equal(late.length, 2, 'two booked patients at Riverside');
  for (const p of late) assert.equal((await run(page, 'ospeli_slots_step', { appointmentId: p.appointmentId, step: 'arrived' }, 'clinic-receptionist')).status, 'done');
  const hazard = await run(page, 'ospeli_tasks_request', { kind: 'room-clean', locationId: 'dept-central-waiting', detail: 'Safety hazard, such as broken glass' }, 'clinic-receptionist');
  assert.equal(hazard.status, 'done', JSON.stringify(hazard));
  await page.clock.fastForward(35 * 60e3); // both now 35 min
}

test('done_when (#380) at 390 x 844: waits, safety and complaints on the first screen; under 1,700 px; groups folded; spill named', { timeout: 240000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'ops-manager');
  await tuesday(page);
  await openHandover(page);
  const main = '#main [data-test="handover"]';

  // First screen: long waits, urgent safety jobs by kind, overdue complaints.
  const first = `${main} [data-test="handover-first"]`;
  assertFitsFirstScreen(await bottom(page, `${first} [data-test="handover-waits"] h3`), 844, 'the long waits start on the first screen');
  const waits = await page.$$eval(`${first} [data-test="handover-waits"] li`, (els) => els.map((e) => e.textContent));
  const both = waits.filter((t) => /^35 min/.test(t));
  assert.equal(both.length, 1, `one line for the two 35 min waits: ${JSON.stringify(waits)}`);
  assert.match(both[0], /2 patients/);
  assert.match(both[0], /General medicine clinic/);
  assert.match(both[0], /Riverside/);
  assert.equal(new Set(waits).size, waits.length, `no two wait lines read the same: ${JSON.stringify(waits)}`);

  const safety = `${first} [data-test="handover-safety"]`;
  const spill = page.locator(`${safety} li`, { hasText: /^Spill/ });
  const hazard = page.locator(`${safety} li`, { hasText: /^Safety hazard/ });
  assert.equal(await spill.count(), 1, 'the urgent spill is named "Spill"');
  assert.equal(await hazard.count(), 1, 'the safety hazard is named "Safety hazard"');
  for (const row of [spill, hazard]) {
    const b = await row.evaluate((e) => Math.round(e.getBoundingClientRect().bottom + window.scrollY));
    assertFitsFirstScreen(b, 844, `safety job on the first screen (bottom at ${b} px)`);
    assert.match(await row.innerText(), /Urgent/);
  }
  assert.doesNotMatch(await page.innerText(safety), /Room or area clean/, 'not the job type in place of the spill');

  const complaints = `${first} [data-test="handover-complaints"]`;
  const overdue = page.locator(`${complaints} li`, { hasText: /Overdue/ });
  assert.ok(await overdue.count() >= 1, 'an overdue complaint is listed');
  const ob = await overdue.first().evaluate((e) => Math.round(e.getBoundingClientRect().bottom + window.scrollY));
  assertFitsFirstScreen(ob, 844, `the first overdue complaint is on the first screen (bottom at ${ob} px)`);

  // Order: complaints before purchase orders, both in the first part and in the open items.
  const kinds = await page.$$eval(`${main} [data-test="handover-open"] [data-kind]`, (els) => els.map((e) => e.dataset.kind));
  assert.ok(kinds.indexOf('feedback') >= 0 && kinds.indexOf('order') >= 0, `both groups shown: ${kinds}`);
  assert.ok(kinds.indexOf('feedback') < kinds.indexOf('order'), `complaints come before purchase orders: ${kinds}`);
  assert.ok(await top(page, complaints) < await top(page, `${main} [data-kind="order"]`), 'complaints are above purchase orders on the page');

  // Folding: every group of more than 3 shows at most 3 rows, the rest folded to a count, and a link
  // to its page (each kind in "All open items" is folded whole, to its count and its page).
  const groups = await page.$$eval(`${main} [data-fold]`, (els) => els.map((e) => ({
    n: Number(e.dataset.fold), page: e.dataset.page ?? null, open: e.querySelector('details')?.open ?? null,
    shown: [...e.querySelectorAll('li')].filter((li) => li.checkVisibility()).length,
    count: e.querySelector('summary')?.textContent || '', link: !!(e.closest('.ho-sub, .ho-group') || e).querySelector('a[href^="#/"]') })));
  assert.ok(groups.filter((g) => g.n > 3).length >= 3, 'the Tuesday has groups of more than 3 (waits, work orders, complaints)');
  for (const g of groups.filter((x) => x.n > 3)) {
    assert.equal(g.open, false, 'folded');
    assert.ok(g.shown <= 3, `at most 3 rows show (${g.shown} of ${g.n})`);
    assert.match(g.count, new RegExp(`\\b${g.shown ? g.n - g.shown : g.n}\\b`), `the fold says the count: ${g.count}`);
    if (g.page !== null) assert.ok(g.link, `and has a link to its page (${g.page})`);
  }
  assert.ok(groups.filter((g) => g.page).every((g) => g.link), 'every fold for a page links to it');
  const unfolded = await page.$$eval(`${main} ul`, (els) => els.filter((u) => u.offsetParent && !u.closest('details')).map((u) => u.querySelectorAll(':scope > li').length));
  assert.ok(unfolded.every((n) => n <= 3), `no list of more than 3 shows unfolded: ${unfolded}`);

  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  assert.ok(height <= 1700, `the handover is no taller than 1,700 px (${height})`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  const small = await page.$$eval(`${main} a, ${main} button, ${main} summary`, (els) => els.filter((e) => e.offsetParent).map((e) => [e.textContent.trim().slice(0, 30), Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter(([, hh, ww]) => hh < 44 || ww < 44));
  assert.deepEqual(small, [], 'every tap target is at least 44 px');

  // A fold opens in place.
  const fold = page.locator(`${main} [data-fold] details`).first();
  await fold.locator('summary').tap();
  assert.ok(await fold.evaluate((d) => d.open && [...d.querySelectorAll('li')].every((li) => li.checkVisibility())), 'tapping the count shows the rows');
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/380-handover-390-open-fold.png`, fullPage: true }); }
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when (#380): a concern sorted out on the spot since the last handover is listed as "Sorted on the spot" with its theme', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'ops-manager');
  await openHandover(page);
  const was = await drawnCount(page);
  await page.click('#main [data-test="handover-give"]');
  await page.waitForFunction((n) => Number(document.documentElement.dataset.handover || 0) > n, was);
  assert.equal(await page.locator('#main [data-test="handover-spot"] li').count(), 0, 'nothing sorted on the spot since the handover just given');
  await page.clock.fastForward(5 * 60e3);
  const logged = await run(page, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId: 'dept-central-waiting', theme: 'environment', resolvedNow: true, whatWasDone: 'Seats wiped and the area tidied' }, 'clinic-receptionist');
  assert.equal(logged.status, 'done', JSON.stringify(logged));
  await openHandover(page);
  const rows = await page.$$eval('#main [data-test="handover-spot"] li', (els) => els.map((e) => e.textContent));
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.match(rows[0], /^Sorted on the spot/);
  assert.match(rows[0], /environment and cleanliness/i, 'with its theme');
  assertFitsFirstScreen(await bottom(page, '#main [data-test="handover-spot"] li'), 844 * 2, 'in the first part of the handover');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`screenshots at ${width} px (operations manager, the Tuesday)`, { timeout: 240000 }, async () => {
    const phone = width < 1000;
    const { context, page, errors } = await openPage(env, { width, height, touch: phone, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
    await setRole(page, 'ops-manager');
    await tuesday(page);
    await openHandover(page);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/380-handover-${width}.png`, fullPage: true });
      await page.screenshot({ path: `${SHOTS}/380-handover-${width}-first-screen.png` });
    }
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    // #380's cap is 1,700 px at 390 (its done_when width). At 360 the three longest waits of #378's live
    // day wrap one more line each (1,741 px on batch 23), so 360 gets that wrap room; lead read owed.
    const cap = width < 380 ? 1760 : 1700;
    assert.ok(h <= cap || !phone, `no taller than ${cap.toLocaleString('en')} px at ${width} px (${h})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (phone) {
      const tiny = await page.evaluate(() => {
        const out = [];
        const walk = document.createTreeWalker(document.querySelector('#main'), NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const el = n.parentElement;
          if (!n.textContent.trim() || !el.offsetParent || el.closest('.sr-only')) continue;
          const px = parseFloat(getComputedStyle(el).fontSize);
          if (px < 15) out.push([n.textContent.trim().slice(0, 30), px]);
        }
        return out;
      });
      assert.deepEqual(tiny, [], 'no text under 15 px on a phone');
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
