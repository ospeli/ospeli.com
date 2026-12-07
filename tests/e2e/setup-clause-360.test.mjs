// Pilot pack P23 (ospeli/ospeli#360), the founder's added clause (6 Dec 2026, planning repo
// docs/decisions/2026-12-06-pilot-answers.md, item 10, P23 a blocker for January): "after set-up,
// the queue shows only the site's own clinics and no Example Polyclinic bookings."
// From a new phone (Example Polyclinic and its bookings on it), the own setup with two clinic names
// the person types; then the clinic queue holds only those clinics at the own sites, with no example
// booking, session or patient anywhere on it, and it still has them three and seven weeks later.
// Taps counted as in setup-10-360: a tap that focuses a box counts, the letters typed do not.
// The names typed here are made up: synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z'; // a Tuesday, 10:00 on a phone set to UTC: inside 08:00-16:00
const DAY = 86400000;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const step = (page, id) => page.waitForSelector(`#main [data-test="own-step"][data-step="${id}"]`);
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"]') && !document.querySelector('#main .loading'), null, { timeout: 60000 });
const SITES = ['Main site', 'Second site'];
const CLINICS = ['Skin clinic', 'Child health clinic'];

test('founder clause (#360): two typed clinics; the queue then holds only them at the own sites, no example booking, session or patient, and still has them 3 and 7 weeks on', async () => {
  const { context, page, errors } = await openPage(env, { width: 360, height: 640, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  // What the example put on this phone: its name, its sites, its clinic names and its bookings.
  const example = await page.evaluate(async () => {
    const c = window.ospeli.core;
    const { SERVICES } = await import(new URL('modules/clinics/commands.js', location.href).href);
    return { hospital: (await c.getMeta('generator'))?.hospital, sites: (await c.listEntities('site')).map((s) => s.name), services: Object.values(SERVICES),
      booked: (await c.events({ type: 'appointment.booked' })).length, sessions: (await c.events({ type: 'session.planned' })).map((e) => e.subject) };
  });
  assert.equal(example.hospital, 'Example Polyclinic');
  assert.ok(example.booked > 0 && example.sessions.length > 0, 'the new phone holds the example\'s clinics and bookings before setup');

  let taps = 0;
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); taps += 1; };
  const type = async (sel, words) => { await tap(sel); await page.locator(sel).fill(words); };
  await tap('#dock [data-dock="me"]');
  await tap('#main [data-test="me-own-setup"]');
  await step(page, 'sites');
  await tap('#main [data-test="own-next"]');
  await step(page, 'hours');
  await tap('#main [data-test="own-next"]');
  await step(page, 'clinics');
  // The clinic names are typed; the example's names stay as quick picks.
  assert.ok(await page.locator('#main [data-test="own-clinic"]').count() >= 4, 'the example clinic names are offered as quick picks');
  await type('#main [data-test="own-clinic-name"] >> nth=0', CLINICS[0]);
  await type('#main [data-test="own-clinic-name"] >> nth=1', CLINICS[1]);
  assert.equal(await page.locator('#main [data-test="own-clinic-name"]').count(), 3, 'three common clinics to start from');
  await tap('#main [data-test="own-clinic-remove"] >> nth=2');
  await page.waitForFunction(() => document.querySelectorAll('#main [data-test="own-clinic-name"]').length === 2);
  assert.deepEqual(await page.locator('#main [data-test="own-clinic-name"]').evaluateAll((xs) => xs.map((x) => x.value)), CLINICS);
  await tap('#main [data-test="own-next"]');
  await step(page, 'limit');
  assert.match(await page.textContent('#main [data-test="own-summary"]'), /Skin clinic, Child health clinic/);
  await tap('#main [data-test="own-finish"]');
  await onQueue(page);
  assert.ok(taps <= 10, `${taps} taps`);

  const own = (c, where) => {
    assert.ok(CLINICS.includes(c.serviceWord), `${where}: ${c.serviceWord} is a typed clinic`);
    assert.ok(SITES.includes(c.siteName), `${where}: ${c.siteName} is an own site`);
    assert.equal(c.name, `${c.serviceWord}, Consulting rooms (${c.siteName})`, `${where}: named in the site's own words`);
  };
  const readQueue = (dates) => page.evaluate(async (ds) => {
    const { runCommand } = await import(new URL('core/commands.js', location.href).href);
    const c = window.ospeli.core;
    const me = { type: 'human', role: 'clinic-receptionist' };
    const out = {};
    for (const d of ds) {
      const q = await runCommand(c, 'ospeli_clinics_queue', d ? { date: d } : {}, me);
      out[d || 'today'] = { clinics: q.clinics.map((x) => ({ name: x.name, serviceWord: x.serviceWord, siteName: x.siteName, sessionId: x.sessionId })), patients: q.patients.length, total: q.total };
    }
    return out;
  }, dates);
  const dayAfter = (n) => new Date(Date.parse(CLOCK) + n * DAY).toISOString().slice(0, 10);
  const lists = await readQueue([null, dayAfter(1), dayAfter(7), dayAfter(21), dayAfter(49)]);
  for (const [date, l] of Object.entries(lists)) {
    assert.equal(l.clinics.length, CLINICS.length * SITES.length, `${date}: each typed clinic at each own site`);
    for (const c of l.clinics) { own(c, date); assert.ok(!example.sessions.includes(c.sessionId), `${date}: not an example session`); }
    assert.equal(l.patients, 0, `${date}: no patient on the queue`);
  }
  const record = await page.evaluate(async () => {
    const c = window.ospeli.core;
    return { sites: (await c.listEntities('site')).map((s) => s.name).sort(), generator: await c.getMeta('generator', null),
      types: [...new Set((await c.events()).map((e) => e.type))].sort() };
  });
  assert.deepEqual(record.sites, [...SITES].sort(), 'only the own sites');
  assert.equal(record.generator, null, 'no example on the phone');
  assert.deepEqual(record.types.filter((t) => !['slot.template-set', 'session.planned', 'clinics.wait-limit-set'].includes(t)), [], 'no booking, referral or patient of any kind');
  // On the screen: the queue names nothing of the example.
  const screen = async (where) => {
    const words = await page.textContent('body');
    for (const w of [...example.services, ...example.sites, example.hospital]) assert.ok(!words.includes(w), `${where}: the queue shows "${w}" from the example`);
    const chips = await page.locator('#main .cl-pick button').allTextContents();
    assert.equal(chips.length, 4, `${where}: one pick per clinic`);
    for (const x of chips) assert.match(x, /^(Skin|Child health) 08:00, (Main|Second)$/, where);
    assert.equal((await page.textContent('#main [data-test="queue-empty"]')).trim(), 'Nobody else is booked to come.', `${where}: no example patients`);
  };
  await screen('today');
  // Three weeks on (clock moved), the queue still has the clinics.
  await page.clock.setFixedTime(new Date(Date.parse(CLOCK) + 21 * DAY));
  await page.reload();
  await onQueue(page);
  assert.equal(await page.evaluate(() => new Date().toISOString().slice(0, 10)), dayAfter(21));
  const later = (await readQueue([null])).today;
  assert.equal(later.clinics.length, 4, '3 weeks later: the clinics are still planned');
  for (const c of later.clinics) own(c, '3 weeks later');
  await screen('3 weeks later');
  assert.deepEqual(errors, []);
  await context.close();
});
