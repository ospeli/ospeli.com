// Demand beside the map (ospeli/ospeli#330, pilot pack P7): on the Result tab of a walked clinic
// visit, under the bars, the arrivals an hour from the Clinics "Arrived" taps of the clinic that ran
// during the walk, and once a person says how many people work in each role, the step slower than
// that pace flagged in plain words. With no arrivals: "Not enough arrivals to set a pace", no number.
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

// Screenshots go to OSPELI_SHOTS when set, else the system's temp folder: never a fixed path (it is not there on the CI runner).
const SHOTS = join(process.env.OSPELI_SHOTS || join(tmpdir(), 'ospeli-shots'), 'demand-pace');
const CLOCK = '2026-11-17T09:00:00Z';
const flat = (s) => s.replace(/\s+/g, ' ').trim();
// A made-up clinic visit: booked in (4 min hands-on), seen (9 min hands-on).
const VISIT = [{ name: 'Booked in', role: 'Reception', wait: 60, work: 240 }, { name: 'Seen by a clinician', role: 'Doctor', wait: 300, work: 540 }];

// A two-hour General medicine clinic in Outpatients, from 110 minutes before now (so it has run its
// whole two hours by the time the 19-minute walk is done, #481 item 4: a running clinic counts only its
// minutes so far), with `n` patients arriving one every 6 minutes from its start (10 an hour).
// Written straight into the event log.
async function clinicWithArrivals(page, n) {
  await page.evaluate(async (count) => {
    const core = window.ospeli.core;
    const ents = await core.listEntities();
    const off = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const startMs = Date.now() - 110 * 60000;
    const local = new Date(startMs + off * 60000).toISOString();
    const date = local.slice(0, 10); const start = local.slice(11, 16);
    const iso = (ms) => new Date(ms).toISOString();
    const evs = [{ type: 'session.planned', subject: 'ses-90001', actorRole: 'outpatient-manager', at: iso(startMs - 86400000),
      data: { sessionType: 'clinic', service: 'general-medicine', placeId: 'dept-outpatients', date, start, minutes: 120, slotMinutes: 6, slotTypes: [], runByRole: 'clinic-nurse' } }];
    for (let i = 0; i < count; i++) {
      const id = `apt-9${String(i).padStart(4, '0')}`;
      const slot = new Date(startMs + i * 6 * 60000 + off * 60000).toISOString().slice(11, 16);
      evs.push({ type: 'appointment.booked', subject: id, actorRole: 'booking-clerk', at: iso(startMs - 86400000 + i), data: { sessionId: 'ses-90001', slotTime: slot, code: `pc-9${String(i).padStart(4, '0')}`, slotType: 'follow-up' } });
      evs.push({ type: 'appointment.arrived', subject: id, actorRole: 'clinic-receptionist', at: iso(startMs + i * 6 * 60000) });
    }
    await core.appendEvents(evs, 'system', 'synthetic clinic arrivals, test');
  }, n);
}
const goMap = async (page) => { await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="pace-card"]'); };

test('done_when: with synthetic arrivals (10 an hour), the 9-min step is flagged under the map; the 4-min step is not', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
  await clinicWithArrivals(page, 20);
  await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
  await goMap(page);
  // Under the bars, before the actions.
  const order = await page.evaluate(() => { const p = document.querySelector('[data-test="result-panel"]'); const kids = [...p.children]; return [kids.indexOf(p.querySelector('[data-test="walk-bars"]')), kids.indexOf(p.querySelector('[data-test="pace-card"]')), kids.indexOf(p.querySelector('[data-test="result-actions"]'))]; });
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], `pace card under the bars: ${order}`);
  assert.equal(flat(await page.textContent('[data-test="pace-line"]')), '20 patients arrived over 2 h of clinic: about 10 an hour, one every 6 min.');
  assert.match(flat(await page.textContent('[data-test="pace-clinic-name"]')), /General medicine clinic, Outpatients/);
  // Nobody entered yet: a plain prompt, nothing flagged.
  assert.equal(await page.locator('[data-test="pace-slower"]').count(), 0);
  assert.match(flat(await page.textContent('[data-test="pace-prompt"]')), /^Say how many people work in each role/);
  // The boxes are folded until they are wanted, with one line on what they are about; the arrivals stay in sight.
  assert.equal(await page.locator('[data-test="pace-staff"]').getAttribute('open'), null, 'closed');
  assert.equal(await page.locator('[data-test="pace-people"]').first().isVisible(), false);
  assert.equal(await page.locator('[data-test="pace-line"]').isVisible(), true);
  assert.equal(await page.textContent('[data-test="pace-staff"] summary'), 'Compare each step with the pace (optional)');
  await page.locator('[data-test="pace-staff"] summary').tap();
  assert.equal(await page.locator('[data-test="pace-about"]').innerText(), 'This is about whether a step keeps up with arrivals, never about a person or how many staff to have.');
  await page.fill('[data-test="pace-people"][data-role="Reception"]', '1');
  await page.locator('[data-test="pace-people"][data-role="Reception"]').dispatchEvent('change');
  await page.fill('[data-test="pace-people"][data-role="Doctor"]', '1');
  await page.locator('[data-test="pace-people"][data-role="Doctor"]').dispatchEvent('change');
  await page.waitForSelector('[data-test="pace-slower"]');
  const flags = await page.locator('[data-test="pace-slower"]').evaluateAll((els) => els.map((e) => [e.dataset.step, e.textContent.replace(/\s+/g, ' ').trim()]));
  assert.equal(flags.length, 1);
  assert.equal(flags[0][1], '2. Seen by a clinician (Doctor) Slower than the pace: patients arrive every 6 min; this step takes 9 min.');
  assert.match(flat(await page.textContent('[data-test="pace-keeps"]')), /Keeps up with the pace: 1\. Booked in\./);
  assert.equal(await page.locator('[data-test="pace-prompt"]').count(), 0);
  // People, kept per map on this device; a role, never a name. Kept after a reload.
  assert.deepEqual((await page.evaluate(() => window.ospeli.core.getMeta('pace-staff')))['map-001'], { Reception: 1, Doctor: 1 });
  assert.notEqual(await page.locator('[data-test="pace-staff"]').getAttribute('open'), null, 'stays open while the numbers are typed');
  await page.reload(); await page.waitForSelector('[data-test="pace-card"][data-state="ready"]');
  assert.equal(await page.locator('[data-test="pace-slower"]').count(), 1);
  // Two doctors: the 9-min step keeps up with one patient every 6 min.
  await page.locator('[data-test="pace-staff"] summary').tap();
  await page.fill('[data-test="pace-people"][data-role="Doctor"]', '2');
  await page.locator('[data-test="pace-people"][data-role="Doctor"]').dispatchEvent('change');
  await page.waitForFunction(() => !document.querySelector('[data-test="pace-slower"]'));
  assert.match(flat(await page.textContent('[data-test="pace-keeps"]')), /1\. Booked in, 2\. Seen by a clinician/);
  assert.deepEqual(errors, []);
  await context.close();
});

// The card is drawn again when a number is saved. A person has moved to the next box by then: what they
// are typing there, and the box they are in, must survive it (red before the fix on the focus; the same
// redraw failed the test above on the runner, when a save landed between its fill and its change).
test('a number being typed in the next box is not wiped, and keeps the focus, when the one before is saved', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 390, height: 844, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
  await clinicWithArrivals(page, 20);
  await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
  await goMap(page);
  // A slow phone: the first save waits until the test lets it go.
  await page.evaluate(() => { const core = window.ospeli.core; const real = core.updateMeta.bind(core); let n = 0; const gate = new Promise((r) => { window.__letGo = r; });
    core.updateMeta = async (...a) => { if (a[0] === 'pace-staff' && n++ === 0) await gate; return real(...a); }; });
  await page.locator('[data-test="pace-staff"] summary').tap();
  const box = (role) => page.locator(`[data-test="pace-people"][data-role="${role}"]`);
  await box('Reception').tap(); await page.keyboard.type('1');
  await box('Doctor').tap(); await page.keyboard.type('1'); // leaving Reception starts its save
  await page.evaluate(() => { window.__letGo(); });
  await page.waitForFunction(() => /Keeps up with the pace: 1\. Booked in/.test(document.querySelector('[data-test="pace-card"]').textContent)); // drawn again
  assert.equal(await box('Doctor').inputValue(), '1', 'the number being typed is still there');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.role), 'Doctor', 'and the person is still in that box');
  await page.keyboard.press('Tab');
  await page.waitForSelector('[data-test="pace-slower"]');
  assert.deepEqual((await page.evaluate(() => window.ospeli.core.getMeta('pace-staff')))['map-001'], { Reception: 1, Doctor: 1 });
  assert.deepEqual(errors, []);
  await context.close();
});

test('no arrivals recorded: "Not enough arrivals to set a pace", never a number', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, width: 360, height: 800, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
  await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
  await goMap(page);
  const line = flat(await page.textContent('[data-test="pace-line"]'));
  assert.match(line, /^Not enough arrivals to set a pace/);
  assert.doesNotMatch(line, /an hour|every \d/);
  assert.equal(await page.locator('[data-test="pace-slower"]').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a walk away from Outpatients with no clinic running shows no demand card', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/process', touch: true, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'imaging' });
  await walkIt(page, VISIT, { title: 'Outpatient CT', department: 'imaging' });
  await page.goto(`${env.appUrl}#/process/map-001`); await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  // Drawn at once and filled when the Clinics reads answer (the Result never waits on them); here it takes itself away.
  await page.waitForFunction(() => !document.querySelector('[data-test="pace-card"]'));
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 800]]) {
  test(`${width} by ${height}: the demand card fits with no sideways scroll; 44 px fields; screenshot`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/process', touch: width < 500, width, height, locale: 'en-GB', timezoneId: 'UTC', clock: CLOCK, department: 'outpatients' });
    await clinicWithArrivals(page, 20);
    await walkIt(page, VISIT, { title: 'Clinic visit', department: 'outpatients' });
    await page.evaluate(async () => window.ospeli.core.setMeta('pace-staff', { 'map-001': { Reception: 1, Doctor: 1 } }));
    await goMap(page);
    await page.waitForSelector('[data-test="pace-slower"]');
    await page.locator('[data-test="pace-staff"] summary').click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    const small = await page.evaluate(() => [...document.querySelectorAll('[data-test="pace-card"] input, [data-test="pace-card"] summary, [data-test="pace-card"] select')]
      .map((e) => e.getBoundingClientRect().height).filter((x) => x && x < 44));
    assert.deepEqual(small, []);
    const tiny = await page.evaluate(() => [...document.querySelectorAll('[data-test="pace-card"] *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 15).map((e) => e.textContent.trim().slice(0, 30)));
    assert.deepEqual(tiny, []);
    await mkdir(SHOTS, { recursive: true });
    await page.locator('[data-test="pace-card"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/pace-${width}.png` });
    await page.screenshot({ path: `${SHOTS}/pace-${width}-full.png`, fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
