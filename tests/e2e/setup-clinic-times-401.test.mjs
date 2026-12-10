// ospeli/ospeli#401 on the screen. Part 2: in the own setup (P23) the site lead can give one clinic its
// own days, times and sites (the eye clinic on Tuesday afternoons at the second site only); the
// clinic queue then shows it only there and then, and the P18 clinic measures count no late start for
// a clinic that was not running. Part 1 (regression): 27 days after the setup the queue still has
// that day's clinics and a walk-in can be booked into today.
// Taps counted as in setup-10-360. The names here are made up: synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

const SHOTS = process.env.OSPELI_SHOTS || null; // a folder to save screenshots in, when asked

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T13:04:00Z'; // a Tuesday, 13:04 on a phone set to UTC: inside 08:00-16:00
const DAY = 86400000;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]') && !document.querySelector('#main .loading'), null, { timeout: 60000 });
const dayAfter = (n) => new Date(Date.parse(CLOCK) + n * DAY).toISOString().slice(0, 10);
// The same screen check as setup-10-360: no sideways scroll, 44 px targets inside the screen, words of 15 px or more.
const screenFaults = (page) => page.evaluate(() => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const n of document.querySelectorAll('#main a[href], #main button, #main input')) {
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (r.left < 0 || r.right > innerWidth) out.push(`${n.textContent.trim().slice(0, 30) || n.tagName}: off the side`);
  }
  for (const n of document.querySelectorAll('#main *')) {
    if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
  }
  return out;
});
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import(new URL('core/commands.js', location.href).href);
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const clinicsOn = async (page, date) => (await run(page, 'ospeli_clinics_queue', date ? { date } : {}, 'clinic-receptionist')).clinics
  .map((c) => ({ word: c.serviceWord, site: c.siteName, start: c.start, sessionId: c.sessionId }));
const chips = (page) => page.locator('#main .cl-pick button').allTextContents();

for (const [width, height] of [[390, 844], [360, 640], [1280, 860]]) {
  test(`done_when (#401 part 2) at ${width} px: the Eye clinic set to Tuesday 13:00 to 16:00 at the second site only; none on a Wednesday; on a Tuesday only there from 13:00; no late start counted for a clinic not running`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await page.waitForSelector('#main .cl[data-screen="queue"]');
    let taps = 0;
    const tap = async (sel) => { await read(page); const l = page.locator(sel).first(); if (width < 1000) await l.tap(); else await l.click(); taps += 1; };
    await page.evaluate(() => { location.hash = '#/welcome/own'; });
    await step(page, 'sites');
    await tap('#main [data-test="own-next"]');
    await step(page, 'hours');
    await tap('#main [data-test="own-next"]');
    await step(page, 'clinics');
    const row = (i) => `#main [data-test="own-clinic-row"] >> nth=${i}`;
    assert.deepEqual(await page.locator('#main [data-test="own-clinic-name"]').evaluateAll((xs) => xs.map((x) => x.value)), ['General medicine clinic', 'Diabetes clinic', 'Eye clinic']);
    // Each clinic says when it runs; by default, the opening hours at every site, with nothing open.
    assert.deepEqual((await page.locator('#main [data-test="own-clinic-when"]').allTextContents()).map((x) => x.trim()), Array(3).fill('Same as opening hours, at every site'));
    assert.equal(await page.locator('#main [data-test="own-clinic-panel"]').count(), 0, 'no extra questions unless asked');
    assert.deepEqual(await screenFaults(page), []);
    // Opened by mistake on the first clinic, a day tapped off, then "Same as opening hours": back as it was.
    await tap(`${row(0)} >> [data-test="own-clinic-times"]`);
    await tap(`${row(0)} >> [data-test="own-clinic-panel"] >> [data-test="own-clinic-day"][data-day="1"]`);
    assert.equal((await page.textContent(`${row(0)} >> [data-test="own-clinic-when"]`)).trim(), 'Tue, Wed, Thu, Fri, 08:00 to 16:00, every site');
    await tap(`${row(0)} >> [data-test="own-clinic-times-reset"]`);
    await page.waitForFunction(() => !document.querySelector('#main [data-test="own-clinic-panel"]'));
    assert.equal((await page.textContent(`${row(0)} >> [data-test="own-clinic-when"]`)).trim(), 'Same as opening hours, at every site');
    // Change days and times for the eye clinic (the third row).
    await tap(`${row(2)} >> [data-test="own-clinic-times"]`);
    const panel = `${row(2)} >> [data-test="own-clinic-panel"]`;
    await page.locator(panel).waitFor();
    assert.equal(await page.getAttribute(`${row(2)} >> [data-test="own-clinic-times"]`, 'aria-expanded'), 'true');
    assert.deepEqual(await page.locator(`${panel} >> [data-test="own-clinic-day"][aria-pressed="true"]`).allTextContents(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], 'starts at the opening days');
    assert.equal(await page.inputValue(`${panel} >> [data-test="own-clinic-from"]`), '08:00');
    assert.equal(await page.inputValue(`${panel} >> [data-test="own-clinic-to"]`), '16:00');
    assert.deepEqual(await page.locator(`${panel} >> [data-test="own-clinic-site"][aria-pressed="true"]`).allTextContents(), ['Main site', 'Second site']);
    for (const d of [1, 3, 4, 5]) await tap(`${panel} >> [data-test="own-clinic-day"][data-day="${d}"]`);
    await tap(`${panel} >> [data-test="own-clinic-site"][data-site="0"]`);
    // A bad answer is refused in plain words: end before start, no site.
    await page.locator(`${panel} >> [data-test="own-clinic-from"]`).fill('13:00');
    await page.locator(`${panel} >> [data-test="own-clinic-to"]`).fill('12:00');
    await tap('#main [data-test="own-next"]');
    await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
    assert.equal(await page.textContent('#main [data-test="own-error"]'), 'Eye clinic: the end time must be after the start time.');
    await page.locator(`${panel} >> [data-test="own-clinic-to"]`).fill('16:00');
    await tap(`${panel} >> [data-test="own-clinic-site"][data-site="1"]`);
    await tap('#main [data-test="own-next"]');
    await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
    assert.equal(await page.textContent('#main [data-test="own-error"]'), 'Eye clinic: choose at least one site.');
    await tap(`${panel} >> [data-test="own-clinic-site"][data-site="1"]`);
    assert.equal((await page.textContent(`${row(2)} >> [data-test="own-clinic-when"]`)).trim(), 'Tue, 13:00 to 16:00, Second site');
    assert.equal((await page.textContent(`${row(0)} >> [data-test="own-clinic-when"]`)).trim(), 'Same as opening hours, at every site', 'the other clinics as they were');
    assert.deepEqual(await screenFaults(page), [], 'with the panel open');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.locator(row(2)).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/own-clinic-times-${width}.png`, fullPage: true }); }
    await tap('#main [data-test="own-next"]');
    await step(page, 'limit');
    assert.match(await page.textContent('#main [data-test="own-summary"]'), /General medicine clinic, Diabetes clinic, Eye clinic \(Tue, 13:00 to 16:00, Second site\)/);
    // Back keeps the choice.
    await tap('#main [data-test="own-back"]');
    await step(page, 'clinics');
    assert.equal((await page.textContent(`${row(2)} >> [data-test="own-clinic-when"]`)).trim(), 'Tue, 13:00 to 16:00, Second site');
    await tap('#main [data-test="own-next"]');
    await step(page, 'limit');
    await tap('#main [data-test="own-finish"]');
    await onQueue(page);

    // Tuesday (today): the eye clinic only at the second site, from 13:00; the others as before.
    const tue = await clinicsOn(page, null);
    assert.deepEqual(tue.filter((c) => c.word === 'Eye clinic').map((c) => [c.site, c.start]), [['Second site', '13:00']]);
    assert.equal(tue.filter((c) => c.word !== 'Eye clinic').length, 4);
    assert.ok(tue.filter((c) => c.word !== 'Eye clinic').every((c) => c.start === '08:00'));
    const shown = await chips(page);
    assert.ok(shown.includes('Eye 13:00, Second'), `the queue offers the eye clinic at the second site from 13:00 (${shown.join(' | ')})`);
    assert.ok(!shown.some((x) => /^Eye .*Main$/.test(x)) && !shown.includes('Eye 08:00, Second'), 'and nowhere else');
    // Next Tuesday the same.
    assert.deepEqual((await clinicsOn(page, dayAfter(7))).filter((c) => c.word === 'Eye clinic').map((c) => [c.site, c.start]), [['Second site', '13:00']]);
    // Wednesday: no eye clinic at either site.
    for (const n of [1, 8]) {
      const wed = await clinicsOn(page, dayAfter(n));
      assert.equal(wed.filter((c) => c.word === 'Eye clinic').length, 0, `${dayAfter(n)}: no eye clinic`);
      assert.equal(wed.length, 4, `${dayAfter(n)}: the other two clinics at both sites`);
    }

    // P18: a walk-in into the eye clinic, called in at 13:04. The clinic that ran started on time,
    // and a clinic that was not running (the eye clinic at the main site, or before 13:00) counts nothing.
    const eye = tue.find((c) => c.word === 'Eye clinic');
    const code = (await run(page, 'ospeli_codes_open', { kind: 'outpatient-referral', service: 'eye', source: 'walk-in' }, 'booking-clerk')).code;
    const b = await run(page, 'ospeli_slots_book', { sessionId: eye.sessionId, slotTime: '13:15', code, slotType: 'new', bookedFrom: 'walk-in' }, 'booking-clerk');
    await run(page, 'ospeli_slots_step', { appointmentId: b.appointmentId, step: 'arrived' }, 'clinic-receptionist');
    await run(page, 'ospeli_slots_step', { appointmentId: b.appointmentId, step: 'called' }, 'clinic-nurse');
    // #371: a site set up as its own starts with late starts off; this checks the figure, so switch it on.
    await run(page, 'ospeli_clinics_late_starts_set', { on: true }, 'outpatient-manager');
    const m = (await run(page, 'ospeli_clinics_day_summary', {}, 'outpatient-manager')).siteMeasures;
    assert.deepEqual(m.sites.map((s) => [s.name, s.lateStarts, s.lateStartsMaybe]), [['Main site', 0, 0], ['Second site', 0, 0]], 'no late start at either site');
    assert.equal(m.both.lateStarts, 0);
    assert.equal(m.both.sessions, 1, 'one clinic counted: the eye clinic that ran');
    // On the Clinic day screen, the manager sees 0 late clinic starts.
    await setRole(page, 'outpatient-manager');
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-measures"]');
    for (const id of ['site-own-1', 'site-own-2', 'both']) {
      assert.equal((await page.locator(`[data-test="site-measures"] [data-site="${id}"] [data-measure="late"] dd`).innerText()).trim(), '0', `${id}: late clinic starts`);
    }
    // On a Wednesday the queue screen shows no eye clinic.
    await page.clock.setFixedTime(new Date(Date.parse(CLOCK) + DAY));
    await page.evaluate(() => { location.hash = '#/clinics/queue'; });
    await page.reload();
    await setRole(page, 'clinic-receptionist');
    await onQueue(page);
    const wedChips = await chips(page);
    assert.equal(wedChips.length, 4, `Wednesday: four clinics (${wedChips.join(' | ')})`);
    assert.ok(!wedChips.some((x) => /^Eye/.test(x)), 'Wednesday: no eye clinic on the queue');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('done_when (#401 part 1, regression): own setup on a Tuesday, clock moved 27 days on; the queue shows that day\'s clinics and a walk-in is booked into today', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2026-11-10T09:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await step(page, 'sites');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  await onQueue(page);
  const later = new Date(Date.parse('2026-11-10T09:00:00Z') + 27 * DAY); // Monday 7 December, 09:00
  await page.clock.setFixedTime(later);
  await page.reload();
  await onQueue(page);
  const today = later.toISOString().slice(0, 10);
  assert.equal(await page.evaluate(() => new Date().toISOString().slice(0, 10)), today);
  const q = await clinicsOn(page, null);
  assert.equal(q.length, 6, `${today}: 3 clinics at each of 2 sites`);
  assert.equal((await chips(page)).length, 6, 'the queue screen offers them');
  // A walk-in, added and booked on the waiting list by the booking clerk, into today's clinic.
  await setRole(page, 'booking-clerk');
  await page.evaluate(() => { location.hash = '#/clinics/referrals'; });
  await page.waitForSelector('[data-test="open-referral-box"]');
  await read(page); await page.locator('[data-test="open-referral-box"] > summary').tap();
  await read(page); await page.locator('[data-test="open-referral"] [data-service="eye"]').tap();
  await read(page); await page.locator('[data-test="open-referral"] [data-source="walk-in"]').tap();
  await read(page); await page.locator('[data-test="add-referral"]').tap();
  const slot = page.locator('[data-test="book-options"] [data-cmd="ospeli_slots_book"]').first();
  await slot.waitFor();
  const sessionId = await slot.getAttribute('data-session');
  assert.ok(q.some((c) => c.sessionId === sessionId), 'the first free slot offered is in one of today\'s clinics');
  await read(page); await slot.tap();
  await page.waitForSelector('[data-test="booked-now"]');
  const booked = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'appointment.booked' })).map((e) => [e.data.sessionId, e.data.bookedFrom]));
  assert.equal(booked.length, 1);
  assert.equal(booked[0][0], sessionId);
  const onToday = (await run(page, 'ospeli_clinics_queue', { sessionId }, 'clinic-receptionist')).patients.length;
  assert.equal(onToday, 1, 'the walk-in is on today\'s clinic queue');
  assert.deepEqual(errors, []);
  await context.close();
});
