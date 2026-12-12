// Demand beside the map (ospeli/ospeli#388): on the Result of a walked clinic visit, a clinic session
// with no "Arrived" taps is left out of the demand (and the card says so), the busiest hour's
// arrivals are shown beside the average, and a step that keeps up with the average but not with the
// busiest hour is flagged in plain words. A suggestion only: nothing changes on its own.
// Screenshots at 360, 390 and 1280. Synthetic clinic, arrivals and step times only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const SHOTS = process.env.OSPELI_SHOTS || join(tmpdir(), 'ospeli-shots');
const CLOCK = '2026-11-17T09:00:00Z';
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const VISIT = [{ name: 'Booked in', role: 'Reception', wait: 60, work: 240 }, { name: 'Seen by a clinician', role: 'Doctor', wait: 300, work: 540 }];

// Two 2-hour sessions of one General medicine clinic in Outpatients, both running during the walk,
// from 110 minutes before now, so each has run its whole two hours by the time the 19-minute walk is
// done (#481 item 4: a running clinic counts only its minutes so far).
// The first has 8 arrivals, one every 4 min from its start (busiest hour 8; average 4 an hour);
// the second has no "Arrived" taps at all.
async function twoSessions(page) {
  await page.evaluate(async () => {
    const core = window.ospeli.core;
    const ents = await core.listEntities();
    const off = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const startMs = Date.now() - 110 * 60000;
    const local = new Date(startMs + off * 60000).toISOString();
    const date = local.slice(0, 10); const start = local.slice(11, 16);
    const iso = (ms) => new Date(ms).toISOString();
    const planned = (id) => ({ type: 'session.planned', subject: id, actorRole: 'outpatient-manager', at: iso(startMs - 86400000),
      data: { sessionType: 'clinic', service: 'general-medicine', placeId: 'dept-outpatients', date, start, minutes: 120, slotMinutes: 4, slotTypes: [], runByRole: 'clinic-nurse' } });
    const evs = [planned('ses-90001'), planned('ses-90002')];
    for (let i = 0; i < 8; i++) {
      const id = `apt-9${String(i).padStart(4, '0')}`;
      const slot = new Date(startMs + i * 4 * 60000 + off * 60000).toISOString().slice(11, 16);
      evs.push({ type: 'appointment.booked', subject: id, actorRole: 'booking-clerk', at: iso(startMs - 86400000 + i), data: { sessionId: 'ses-90001', slotTime: slot, code: `pc-9${String(i).padStart(4, '0')}`, slotType: 'follow-up' } });
      evs.push({ type: 'appointment.arrived', subject: id, actorRole: 'clinic-receptionist', at: iso(startMs + i * 4 * 60000) });
    }
    await core.appendEvents(evs, 'system', 'synthetic clinic arrivals, test');
  });
}
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="pace-card"][data-state="ready"]'); };

for (const [width, height] of [[390, 844], [360, 800], [1280, 800]]) {
  test(`done_when at ${width}: untapped session left out and said; busiest hour beside the average; the 9-min step flagged against the busiest hour`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: width < 500, width, height, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
    await twoSessions(page);
    await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
    await page.evaluate(async () => window.ospeli.core.setMeta('pace-staff', { 'map-001': { Reception: 1, Doctor: 1 } }));
    await goMap(page);
    // Only the tapped session's 2 h, never 4 h.
    assert.equal(flat(await page.textContent('[data-test="pace-line"]')), '8 patients arrived over 2 h of clinic: about 4 an hour, one every 15 min.');
    assert.equal(flat(await page.textContent('[data-test="pace-left-out"]')), '1 session had no “Arrived” taps, left out.');
    assert.equal(flat(await page.textContent('[data-test="pace-busy"]')), 'Busiest hour: 8 patients arrived, one every 7 min 30 s.');
    const flags = await page.locator('[data-test="pace-slower"]').evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    assert.deepEqual(flags, ['2. Seen by a clinician (Doctor) Slower than the busiest hour: in the busiest hour patients arrived every 7 min 30 s; this step takes 9 min.']);
    assert.match(flat(await page.textContent('[data-test="pace-keeps"]')), /Keeps up with the pace: 1\. Booked in\./);
    // A suggestion only: the card offers no button that acts on the clinic or the map.
    assert.equal(await page.locator('[data-test="pace-card"] button').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    const tiny = await page.evaluate(() => [...document.querySelectorAll('[data-test="pace-card"] *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 15).map((e) => e.textContent.trim().slice(0, 30)));
    assert.deepEqual(tiny, []);
    await mkdir(SHOTS, { recursive: true });
    await page.locator('[data-test="pace-card"]').screenshot({ path: join(SHOTS, `demand-busy-${width}.png`) });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
