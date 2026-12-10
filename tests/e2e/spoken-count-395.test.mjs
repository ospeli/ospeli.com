// ospeli/ospeli#395 in the app (founder decision 6 Dec 2026: a clinic-level count only). A clinic's
// own setup on a phone (P23: two sites), the long-wait limit set to 30 minutes by the Outpatient
// manager, then a synthetic clinic day: 9 patients waited past the limit (5 at Main site, 4 at
// Second site) and 6 were spoken to ("Check in with them" tapped; 3 at each). Clinic day's clinic
// measures and the P19 monthly report say "9 waited past the limit; 6 were spoken to" for both sites
// and the count for each site; no figure is by a person or a role. With the prompt Off (a site's own
// setup starts Off, #394): "not counted: long-wait prompt is Off". The report still prints on one A4
// page with AI off. Screenshots at 360, 390 and 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { ROLES } from '../../web/app/core/model.js';

const SHOTS = process.env.OSPELI_SHOTS ? `${process.env.OSPELI_SHOTS}/spoken-count` : null; // screenshots only when asked
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday; the phone's clock is UTC, so wall clock = UTC here
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const BOTH = '9 waited past the limit; 6 were spoken to';
const OFF = 'not counted: long-wait prompt is Off';
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
const ROLE_WORDS = ROLES.flatMap((r) => [r.id, r.name]);

// The site's own setup at 07:00 (as the Welcome page's "Finish setup" does), the limit (or Off), the day's taps, then 10:00.
async function day(page, { limit }) {
  await page.evaluate(async ([lim, DAYS]) => {
    const core = window.ospeli.core;
    const { runCommand } = await import('/app/core/commands.js');
    const own = await import('/app/core/own-setup.js');
    const run = (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' });
    await core.reset('outpatient-manager');
    await core.setMeta('role', 'outpatient-manager');
    await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run });
    await core.setMeta('department', 'outpatients');
    if (lim) await run('ospeli_clinics_wait_limit_set', { minutes: lim });
    // One clinic today at each site (its consulting rooms).
    const planned = (await core.events({ type: 'session.planned' })).filter((e) => e.data.date === DAYS);
    const ses = (k) => planned.find((e) => e.data.placeId === `dept-own-${k}-consulting`)?.subject;
    const T2 = (hhmm) => `${DAYS}T${hhmm}:00.000Z`;
    const ev = []; let apt = 0;
    const who = ['clinic-receptionist', 'clinic-nurse'];
    const e = (type, subject, at, data = {}) => ev.push({ type, subject, at: T2(at), actorRole: who[ev.length % 2], data });
    const arrive = (s, at) => { const id = `apt-${90000 + (++apt)}`; e('appointment.booked', id, '07:30', { sessionId: s, slotTime: '08:00', code: `pc-${90000 + apt}`, slotType: 'new' }); e('appointment.arrived', id, at); return id; };
    const call = (id, at) => e('appointment.called', id, at);
    const check = (id, at) => e('clinics.checked-in-with', id, at, { waitMinutes: 30, limitMinutes: lim ?? null });
    const a = ses(1); const b = ses(2);
    let x;
    x = arrive(a, '08:50'); if (lim) check(x, '09:21'); call(x, '09:30');
    x = arrive(a, '09:00'); if (lim) check(x, '09:31'); call(x, '09:45');
    x = arrive(a, '09:05'); call(x, '09:40');
    x = arrive(a, '09:10'); call(x, '09:25');
    x = arrive(a, '09:20'); if (lim) check(x, '09:52'); e('appointment.cancelled', x, '09:59', { by: 'patient', reason: 'Left before being seen' });
    x = arrive(a, '09:22'); if (lim) { check(x, '09:53'); e('clinics.check-in-undone', x, '09:54', { reason: 'Marked by mistake' }); } call(x, '09:58');
    x = arrive(b, '08:55'); if (lim) check(x, '09:30'); call(x, '09:40');
    x = arrive(b, '09:00'); if (lim) { check(x, '09:35'); check(x, '09:48'); } call(x, '09:50');
    x = arrive(b, '09:10'); call(x, '09:55');
    x = arrive(b, '09:15'); if (lim) check(x, '09:50');                 // still waiting at 10:00
    x = arrive(b, '09:40'); call(x, '09:55');
    await core.appendEvents(ev, 'clinic-receptionist', 'synthetic clinic day (#395 test)');
  }, [limit, DAY]);
  await page.clock.setSystemTime(new Date(T('10:00')));
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
}
const open = (width, height) => openPage(env, { width, height, touch: width < 1000, clock: T('07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
const run = (page, name, input) => page.evaluate(async ([n, i]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'outpatient-manager' });
}, [name, input]);
const keysOf = (o, out = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); keysOf(v, out); } return out; };
const PERSONISH = /role|person|people|staff|actor|who|nurse|clinician|receptionist|clerk|manager|rank|^by$/i;
function noPerson(text, what) {
  for (const w of ROLE_WORDS) assert.ok(!text.toLowerCase().includes(w.toLowerCase()), `${what}: no "${w}"`);
}

async function clinicDay(page) {
  await setRole(page, 'outpatient-manager');
  await page.evaluate(() => { location.hash = '#/clinics/summary'; });
  await page.waitForSelector('[data-test="site-measures"] [data-measure="long-wait"]');
}
async function report(page) {
  await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
  await page.waitForSelector('[data-test="month-report"] [data-test="mr-long-wait"]');
}
// A card drawn again while it is being shot (the page redraws on a change): shoot it again.
async function shot(page, sel, path) {
  for (let i = 0; ; i++) {
    try { await page.locator(sel).screenshot({ path }); return; } catch (err) { if (i >= 4) throw err; await page.waitForTimeout(300); }
  }
}
const ddOf = (page, site) => page.locator(`[data-test="site-measures"] [data-site="${site}"] [data-measure="long-wait"] dd`).innerText();

test('done_when (#395): 9 waited past the limit and 6 were spoken to, on Clinic day and in the P19 report, per site and both sites; never by a person or a role', async () => {
  const { context, page, errors } = await open(1280, 900);
  await day(page, { limit: 30 });
  await clinicDay(page);
  // The command's figures: per site and both, two numbers each, nothing by person or role.
  const sm = (await run(page, 'ospeli_clinics_day_summary', {})).siteMeasures;
  assert.deepEqual(sm.sites.map((s) => [s.id, s.longWait.pastLimit, s.longWait.spokenTo]), [['site-own-1', 5, 3], ['site-own-2', 4, 3]]);
  assert.deepEqual([sm.both.longWait.pastLimit, sm.both.longWait.spokenTo, sm.both.longWait.words], [9, 6, BOTH]);
  assert.deepEqual(keysOf([sm.longWaitOff, ...sm.sites.map((s) => s.longWait), sm.both.longWait]).filter((k) => PERSONISH.test(k)), []);
  for (const s of [...sm.sites, sm.both]) assert.deepEqual(Object.keys(s.longWait).sort(), ['pastLimit', 'spokenTo', 'words']);
  // On screen.
  assert.equal((await ddOf(page, 'site-own-1')).trim(), '5 waited past the limit; 3 were spoken to');
  assert.equal((await ddOf(page, 'site-own-2')).trim(), '4 waited past the limit; 3 were spoken to');
  assert.equal((await ddOf(page, 'both')).trim(), BOTH);
  assert.equal((await page.locator('[data-test="site-measures"] [data-site="both"] [data-measure="long-wait"] dt').innerText()).trim(), 'Long-wait check-in');
  noPerson(await page.innerText('[data-test="site-measures"] .cl-sm-grid'), 'Clinic day measures');
  assert.equal(await page.locator('[data-test="site-measures"] dl p').count(), 0, 'no <p> inside the <dl>');

  // The P19 report: the same count, per site and both.
  await report(page);
  const lw = page.locator('[data-test="mr-long-wait"]');
  assert.deepEqual((await lw.locator('li').allInnerTexts()).map((t) => t.trim()), [
    'Main site: 5 waited past the limit; 3 were spoken to', 'Second site: 4 waited past the limit; 3 were spoken to', `Both sites: ${BOTH}`]);
  noPerson(await lw.innerText(), 'monthly report count');
  const r = await page.evaluate(async () => {
    const { monthReportData } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [events, entities] = await Promise.all([core.events(), core.listEntities()]);
    return monthReportData(events, { month: '2026-11', entities, now: core.now(), waitLimitStart: null }).longWait;
  });
  assert.deepEqual([r.both.pastLimit, r.both.spokenTo], [9, 6]);
  assert.deepEqual(keysOf(r).filter((k) => PERSONISH.test(k)), [], 'the computed object has no person or role key');

  // AI helpers off, and the report prints on one A4 page with the count on it.
  const dial = (await run(page, 'ospeli_agents_list', {})).dial;
  assert.notEqual(dial, 'advise', 'AI helpers off');
  await page.fill('#mr-sentence', 'Check in with every patient past the limit at both sites');
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  await page.emulateMedia({ media: 'print' });
  assert.ok(await page.evaluate(() => { const el = document.querySelector('[data-test="mr-long-wait"]'); return getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0; }), 'the count prints');
  const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
  assert.equal(pdfPages(pdf), 1, 'one A4 page');
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when (#395): with the long-wait prompt Off, Clinic day and the report say "not counted: long-wait prompt is Off"', async () => {
  const { context, page, errors } = await open(390, 844);
  await day(page, { limit: null }); // a site's own setup starts Off (#394)
  await clinicDay(page);
  for (const s of ['site-own-1', 'site-own-2', 'both']) assert.equal((await ddOf(page, s)).trim(), OFF, s);
  assert.doesNotMatch(await page.innerText('[data-test="site-measures"]'), /waited past the limit/);
  await report(page);
  assert.equal((await page.innerText('[data-test="mr-long-wait"]')).trim(), `Long-wait check-in: ${OFF}.`);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`${width} px: the count fits (no sideways scroll); screenshots`, async () => {
    const { context, page, errors } = await open(width, height);
    await day(page, { limit: 30 });
    await clinicDay(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll on Clinic day');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await shot(page, '[data-test="site-measures"]', `${SHOTS}/clinic-day-${width}.png`); }
    await report(page);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll on the report');
    if (SHOTS) await shot(page, '[data-part="left"]', `${SHOTS}/month-report-${width}.png`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
