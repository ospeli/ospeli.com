// Demand beside the map (ospeli/ospeli#481 item 4): on the Result of a clinic visit walked while the
// clinic is still running, the pace is the arrivals over the time the clinic has run so far, said as
// "so far", not over its planned length. A 4-hour clinic about 3 h in, with 6 "Arrived" taps: about
// 2 an hour, never 1.5. Synthetic clinic, arrivals and step times only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-17T11:30:00Z';
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const VISIT = [{ name: 'Booked in', role: 'Reception', wait: 60, work: 240 }, { name: 'Seen by a clinician', role: 'Doctor', wait: 300, work: 540 }];

// A 4-hour General medicine clinic from 163 minutes before now (about 3 h 2 min run once the
// 19-minute walk is done), with 6 "Arrived" taps, the last 3 minutes before now.
async function runningClinic(page) {
  await page.evaluate(async () => {
    const core = window.ospeli.core;
    const ents = await core.listEntities();
    const off = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const startMs = Date.now() - 163 * 60000;
    const local = new Date(startMs + off * 60000).toISOString();
    const date = local.slice(0, 10); const start = local.slice(11, 16);
    const iso = (ms) => new Date(ms).toISOString();
    const evs = [{ type: 'session.planned', subject: 'ses-90001', actorRole: 'outpatient-manager', at: iso(startMs - 86400000),
      data: { sessionType: 'clinic', service: 'general-medicine', placeId: 'dept-outpatients', date, start, minutes: 240, slotMinutes: 10, slotTypes: [], runByRole: 'clinic-nurse' } }];
    [1, 20, 50, 95, 130, 160].forEach((m, i) => {
      const id = `apt-9${String(i).padStart(4, '0')}`;
      const slot = new Date(startMs + Math.floor(m / 10) * 10 * 60000 + off * 60000).toISOString().slice(11, 16);
      evs.push({ type: 'appointment.booked', subject: id, actorRole: 'booking-clerk', at: iso(startMs - 86400000 + i), data: { sessionId: 'ses-90001', slotTime: slot, code: `pc-9${String(i).padStart(4, '0')}`, slotType: 'follow-up' } });
      evs.push({ type: 'appointment.arrived', subject: id, actorRole: 'clinic-receptionist', at: iso(startMs + m * 60000) });
    });
    await core.appendEvents(evs, 'system', 'synthetic clinic arrivals, test');
  });
}

test('done_when (#481 item 4) at 390: a clinic still running is paced over its time so far, and says so', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
  await runningClinic(page);
  await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="pace-card"][data-state="ready"]');
  const line = flat(await page.textContent('[data-test="pace-line"]'));
  assert.match(line, /^6 patients arrived over 3 h \d+ min of clinic so far: about 2 an hour, one every /);
  assert.doesNotMatch(line, /over 4 h|1\.5 an hour/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

// #481 item 5 (the pace part): a number of people of 0, below 0 or 999999 was cleared with no words.
test('#481 item 5 at 390: people 0, -2 or 999999 is refused in words and the saved number stays', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
  await runningClinic(page);
  await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
  await page.evaluate(async () => window.ospeli.core.setMeta('pace-staff', { 'map-001': { Doctor: 2 } }));
  await page.goto(`${env.appUrl}#/process/map-001`);
  await page.waitForSelector('[data-test="pace-card"][data-state="ready"]');
  const box = '[data-test="pace-people"][data-role="Doctor"]';
  await page.locator('[data-test="pace-staff"] summary').tap(); // folded until wanted; it stays open while the card is drawn again
  const saved = () => page.evaluate(async () => (await window.ospeli.core.getMeta('pace-staff', null))?.['map-001']?.Doctor ?? null);
  for (const typed of ['0', '-2', '999999']) {
    await page.fill(box, typed);
    await page.locator(box).dispatchEvent('change');
    await page.waitForSelector('[data-test="pace-people-refused"]');
    assert.equal(flat(await page.textContent('[data-test="pace-people-refused"]')), `“${typed}” is not taken: enter how many people, a whole number from 1 to 50.`);
    assert.equal(await saved(), 2, `the saved number stays after ${typed}`);
    assert.equal(await page.inputValue(box), '2');
  }
  await page.fill(box, '3');
  await page.locator(box).dispatchEvent('change');
  await page.waitForFunction(() => !document.querySelector('[data-test="pace-people-refused"]'));
  assert.equal(await saved(), 3);
  // An empty box still clears the number, with no words: that is a person's choice.
  await page.fill(box, '');
  await page.locator(box).dispatchEvent('change');
  // (waitForFunction with an async function never waits, #133: read the saved number until it is gone.)
  for (let i = 0; i < 50 && (await saved()) !== null; i++) await page.waitForTimeout(100);
  assert.equal(await saved(), null);
  assert.equal(await page.locator('[data-test="pace-people-refused"]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
