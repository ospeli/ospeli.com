// ospeli/ospeli#378 in the app: the Example Polyclinic demo morning. A new phone at 10:20 on a
// Tuesday (the site's clock, fixed) opens on the front desk's queue: across today's clinics at both
// sites, at most 1 in 5 of the patients waiting came more than 30 minutes before their booked time,
// and the queue shows patients with "Check in with them" and patients without it. Then the walk the
// re-review did: one clinic visit walked at about 10:20 on seven days in a row, with "Arrived" taps
// only in today's clinic. The Result's demand line counts the hours of the walked clinic session with
// taps (4 h), not every clinic session those walks ran in (27 h before #388). Screenshots at 360, 390
// and 1280. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TUESDAY_1020 = '2026-12-08T14:20:00Z'; // Tuesday 10:20 at the example site (UTC-4)
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when (#378) at ${width}: at 10:20 on a weekday few of those waiting came over 30 min early; prompted and unprompted rows both on the queue`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: TUESDAY_1020, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics' && document.querySelector('.cl [data-test="clinic"]'), null, { timeout: 15000 });
    const chips = await page.$$eval('.cl-pick button[data-session]', (bs) => bs.map((b) => b.dataset.session));
    const sessions = chips.length ? chips : [await page.getAttribute('[data-test="clinic"]', 'data-session')];
    let prompted = 0; let unprompted = 0; let shot = false;
    for (const id of sessions) {
      if (chips.length) await page.click(`.cl-pick button[data-session="${id}"]`);
      await page.waitForSelector(`[data-test="clinic"][data-session="${id}"]`);
      const rows = await page.$$eval('li[data-state="arrived"]', (ls) => ls.map((l) => Boolean(l.querySelector('[data-test="check-in"]'))));
      prompted += rows.filter(Boolean).length; unprompted += rows.filter((x) => !x).length;
      if (SHOTS && !shot && rows.some(Boolean) && rows.some((x) => !x)) {
        mkdirSync(SHOTS, { recursive: true }); shot = true;
        await page.screenshot({ path: `${SHOTS}/demo-queue-1020-${width}.png`, fullPage: true });
      }
    }
    assert.ok(prompted >= 1, `a waiting patient shows "Check in with them" (${prompted} prompted, ${unprompted} not)`);
    assert.ok(unprompted >= 1, `a waiting patient shows no prompt (${prompted} prompted, ${unprompted} not)`);
    // The same waiting patients, read through the command layer: how early each came.
    const waiting = [];
    for (const id of sessions) {
      const q = await run(page, 'ospeli_clinics_queue', { sessionId: id }, 'clinic-receptionist');
      for (const p of q.patients.filter((x) => x.state === 'arrived')) waiting.push((Date.parse(`${q.clinic.date}T${p.slotTime}:00Z`) + 240 * 60e3 - Date.parse(p.arrivedAt)) / 60e3);
    }
    assert.equal(waiting.length, prompted + unprompted, 'every waiting patient is on the screen');
    const early = waiting.filter((m) => m > 30).length;
    assert.ok(early / waiting.length <= 0.2, `${early} of ${waiting.length} waiting came over 30 min early: ${waiting.map(Math.round).join(', ')}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

const VISIT = [{ name: 'Checked in at reception', role: 'Reception', wait: 60, work: 120 }, { name: 'Seen by a doctor', role: 'Doctor', wait: 300, work: 540 }];

test('done_when (#378): the demand line uses the hours of the walked clinic session with "Arrived" taps, not all week\'s clinic hours', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: TUESDAY_1020, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics', null, { timeout: 15000 });
  // Seven walks, one a day at about 10:20 (Tuesday to Monday), as the re-review did.
  const first = await walkIt(page, VISIT, { title: 'Clinic visit, desk to doctor', department: 'outpatients' });
  const mapId = first.mapId;
  assert.ok(mapId, JSON.stringify(first));
  for (let d = 1; d < 7; d++) {
    await page.clock.fastForward(24 * 3600e3 - 17 * 60e3);
    await walkIt(page, VISIT, { mapId, department: 'outpatients' });
  }
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="pace-card"][data-state="ready"]');
  const line = flat(await page.textContent('[data-test="pace-line"]'));
  // Only today's general medicine clinic at the picked site had "Arrived" taps: its 4 hours.
  assert.match(line, /^\d+ patients arrived over 4 h of clinic: about [\d.]+ an hour, one every /, line);
  assert.doesNotMatch(line, /over (2[0-9]|1[0-9]) h/, line);
  assert.match(flat(await page.textContent('[data-test="pace-left-out"]')), /^[1-9] sessions? had no “Arrived” taps, left out\.$/);
  // The arrivals counted are that session's own taps.
  const name = flat(await page.textContent('[data-test="pace-clinic-name"]'));
  const q = await run(page, 'ospeli_clinics_queue', { date: '2026-12-08' }, 'clinic-receptionist');
  const walked = q.clinics.find((c) => name.includes(c.name));
  assert.ok(walked, `${name} is one of today's clinics: ${q.clinics.map((c) => c.name).join('; ')}`);
  const taps = (await run(page, 'ospeli_slots_appointments', { sessionId: walked.sessionId, limit: 500 }, 'clinic-receptionist')).appointments.filter((a) => a.arrivedAt).length;
  assert.equal(Number(line.match(/^(\d+)/)[1]), taps, `${line} | ${taps} taps in ${walked.name}`);
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator('[data-test="pace-card"]').screenshot({ path: `${SHOTS}/demo-demand-390.png` }); }
  assert.deepEqual(errors, []);
  await context.close();
});
