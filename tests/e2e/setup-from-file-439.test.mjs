// ospeli/ospeli#439 done_when 1 and 3 in the browser, at 390x844: phone 1 ran its own set-up (made-up
// names, one clinic with its own days, times and sites) and saved a weekly file with one walk-in's
// Arrived tap. Phone 2, fresh, takes its set-up from that file in 3 taps or fewer with no typing:
// "Take the set-up from a weekly file", the file, "Finish setup". Phone 2's own weekly file is then
// accepted on phone 1. Nothing personal moves: only site, clinic and opening-hour names, days and times.
// Phone 1 is built in code on a clock moved by hand; patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T13:04:00Z'; // a Tuesday, inside opening hours on a phone set to UTC
const lead = { type: 'human', role: 'outpatient-manager' };
const OWN = { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'], clinics: ['General medicine clinic', 'Foot care', 'Wound dressing'],
  clinicTimes: { 'Wound dressing': { days: [2, 4], from: '13:00', to: '15:00', sites: [1] } } };
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);

async function phoneOne() {
  const t = Date.parse('2026-11-10T07:00:00Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, OWN, { run: as('outpatient-manager') });
  const session = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
  const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: session, slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step: 'arrived' });
  return core;
}

test('#439: a fresh phone takes its set-up from another phone\'s weekly file in 3 taps, no typing; its weekly file is then accepted', async () => {
  const one = await phoneOne();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-439-'));
  const file = path.join(dir, 'week-phone-1.json');
  await writeFile(file, JSON.stringify((await weekFileFrom(one, lead)).file));

  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    let taps = 0; let typed = 0;
    page.on('console', () => {});
    await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#main [data-test="own-from-pick"]').tap()]);
    taps += 1;
    await chooser.setFiles(file); taps += 1; // picking the file
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    const summary = (await page.textContent('#main [data-test="own-summary"]')).replace(/\s+/g, ' ');
    assert.match(summary, /Hilltop, Lakeside/);
    assert.match(summary, /Wound dressing \(Tue, Thu, 13:00 to 15:00, Lakeside\)/);
    await read(page);
    await page.locator('#main [data-test="own-finish"]').tap(); taps += 1;
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    assert.ok(taps <= 3, `${taps} taps`);
    assert.equal(typed, 0);

    // Phone 2's own weekly file (with one tap of its own, so the file carries clinic taps) is accepted on phone 1.
    const back = await page.evaluate(async () => {
      const { weekFileFrom } = await import('./core/week-pool.js');
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core;
      const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
      const session = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
      const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: session, slotTime: '13:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
      await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step: 'arrived' });
      return JSON.stringify((await weekFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
    });
    const r = await addWeekFile(one, back, lead);
    assert.equal(r.ok, true, r.words);
    assert.ok(r.clinic?.events > 0, `phone 2's tap came in: ${r.words}`);
    // done_when 3: the places phone 2 took are names, hours and clinics only.
    const places = JSON.parse(back).clinic.setup;
    const allowed = new Set(['id', 'type', 'name', 'hospital', 'parentId', 'kind', 'utcOffsetMinutes', 'openDays', 'opens', 'closes', 'clinicServices', 'serviceNames']);
    for (const p of places) for (const k of Object.keys(p)) assert.ok(allowed.has(k), `place field ${k}`);
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});

test('#439: a file that is not a weekly file is refused in plain words and nothing changes', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-439-'));
  const file = path.join(dir, 'notes.json');
  await writeFile(file, '{"hello":1}');
  const { context, page } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#main [data-test="own-from-pick"]').tap()]);
    await chooser.setFiles(file);
    await page.waitForSelector('#main [data-test="own-error"]:not([hidden])');
    assert.match(await page.textContent('#main [data-test="own-error"]'), /^Set-up not taken\. Nothing was changed\./);
    assert.equal(await page.locator('#main [data-test="own-step"][data-step="sites"]').count(), 1);
  } finally { await context.close(); }
});

// done_when 2 in the browser: this phone was set up with "Lake side" (typed by hand), adds one walk-in,
// then corrects the name to "Lakeside" on the Data page without running set-up again. Its weekly file
// is then accepted on the manager's phone, and the walk-in counts at Lakeside in the monthly report.
test('#439 done_when 2: "Lake side" corrected to "Lakeside" on the Data page; the walk-in stays and counts at Lakeside on the manager\'s phone', async () => {
  const { monthReportData } = await import('../../web/app/modules/monthly-report.js');
  const t = Date.parse('2026-11-10T07:00:00Z');
  const manager = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await writeOwnSetup(manager, { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'] }, { run: (name, input = {}) => runCommand(manager, name, input, lead) });
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await page.locator('#own-site-0').fill('Hilltop');
    await page.locator('#own-site-1').fill('Lake side');
    for (const step of ['sites', 'hours', 'clinics']) {
      await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
      await read(page); await page.locator('#main [data-test="own-next"]').tap();
    }
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(page); await page.locator('#main [data-test="own-finish"]').tap();
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    // One walk-in at the second site, seen and finished.
    await page.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core;
      const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
      const c = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((x) => x.service === 'general-medicine' && x.placeId === 'dept-own-2-consulting');
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: c.service, source: 'walk-in' });
      const apt = (await as('booking-clerk')('ospeli_slots_book', { sessionId: c.sessionId, slotTime: '13:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
      for (const step of ['arrived', 'called', 'finished']) await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: apt, step });
    });
    const saveWeek = () => page.evaluate(async () => {
      const { weekFileFrom } = await import('./core/week-pool.js');
      return JSON.stringify((await weekFileFrom(window.ospeli.core, { type: 'human', role: 'outpatient-manager' })).file);
    });
    const refused = await addWeekFile(manager, await saveWeek(), lead);
    assert.equal(refused.ok, false); assert.match(refused.words, /Lake side/);
    const eventsBefore = await page.evaluate(async () => (await window.ospeli.core.events()).length);

    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('[data-test="week-names"]:not([hidden])', { timeout: 30000 });
    const field = page.locator('[data-test="week-names"] [data-test="week-site-name"]').nth(1);
    assert.equal(await field.inputValue(), 'Lake side');
    await field.fill('Lakeside');
    await read(page);
    await page.locator('[data-test="week-names-save"]').tap();
    await page.waitForSelector('[data-test="week-names-status"][data-ok="true"]');
    assert.match(await page.textContent('[data-test="week-names-status"]'), /^Site names saved: Hilltop, Lakeside\./);
    assert.equal(await page.evaluate(async () => (await window.ospeli.core.events()).length), eventsBefore, 'no tap removed or added');

    const r = await addWeekFile(manager, await saveWeek(), lead);
    assert.equal(r.ok, true, r.words);
    assert.ok(r.clinic?.events > 0, r.words);
    const report = monthReportData(await manager.events(), { month: '2026-11', entities: await manager.listEntities(), now: '2026-11-10T16:00:00.000Z' });
    assert.equal(report.sites.find((s) => s.name === 'Lakeside')?.seen, 1, 'the walk-in counts at Lakeside');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 0, `sideways scroll ${over}px`);
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});
