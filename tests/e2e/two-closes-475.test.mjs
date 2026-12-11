// ospeli/ospeli#475 in the browser (military re-review r13, 11 Dec 2026): a found desk phone and its
// restored replacement both closed the same Monday walk-in, differently. The lead's phone adds the
// three weekly files on Friday on the Data page: the add that brings the second close says the visit was
// closed on two phones and which close is kept, and Monday's Clinic day says it too. The counted outcome
// is the earliest close, as before. The three files are made by the same code on synthetic phones with
// no screen. 390x844, touch, made-up site names (the own set-up's defaults), patient codes only.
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
import { weekFileFrom } from '../../web/app/core/week-pool.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2027-01-04'; const TUE = '2027-01-05'; const WED = '2027-01-06'; const FRI = '2027-01-08';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);
const lead = { type: 'human', role: 'outpatient-manager' };
const flat = (s) => s.replace(/\s+/g, ' ');
const LINE = /Patient P\d+ was closed on two phones: kept Left before being seen \(Tue 5 Jan, 08:05\); the other phone said Seen, no times \(Wed 6 Jan, 08:00\)\. Only the kept close is counted\./;

async function phone(start, { own = true } = {}) {
  const clock = { t: Date.parse(start) };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  if (own) await writeOwnSetup(core, ownDefaults(), { offsetMinutes: 0, run: as('outpatient-manager') });
  return { core, clock, as };
}
async function files(dir) {
  const save = async (p, name) => { const f = path.join(dir, name); await writeFile(f, JSON.stringify((await weekFileFrom(p.core, lead)).file)); return f; };
  const A = await phone(at(MON, '07:00'));
  const sessionId = (await A.as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  A.clock.t = Date.parse(at(MON, '15:00'));
  const added = await A.as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  const visit = added.appointmentId ?? added.appointment?.id ?? added.id;
  A.clock.t = Date.parse(at(MON, '16:30'));
  const mon = await save(A, 'week-desk-mon.json');
  await A.core.recordExport('outpatient-manager');
  const backup = JSON.parse(JSON.stringify(await A.core.exportData()));
  const R = await phone(at(TUE, '08:00'), { own: false });
  await R.core.importData(backup, 'outpatient-manager');
  R.clock.t = Date.parse(at(TUE, '08:05'));
  await R.as('clinic-receptionist')('ospeli_slots_cancel', { appointmentId: visit, by: 'patient', reason: 'Left before being seen', expectedState: 'arrived' });
  R.clock.t = Date.parse(at(TUE, '16:30'));
  const r = await save(R, 'week-replacement.json');
  A.clock.t = Date.parse(at(WED, '08:00'));
  await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: visit, step: 'seen-no-times' });
  A.clock.t = Date.parse(at(WED, '08:10'));
  const wed = await save(A, 'week-desk-wed.json');
  return [mon, r, wed];
}

test('#475 done_when at 390x844: the lead adds the desk, replacement and found-desk files; the add and Monday\'s Clinic day name the visit closed two ways', { timeout: 240000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-475-'));
  const [mon, r, wed] = await files(dir);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      await core.setMeta('role', 'outpatient-manager');
      await core.setMeta('department', 'outpatients');
    });
    await page.clock.setSystemTime(at(FRI, '16:30'));
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/data');
    await page.waitForSelector('[data-test="week-pool"]', { timeout: 30000 });
    const said = [];
    for (const f of [mon, r, wed]) {
      await page.evaluate(() => { document.querySelector('[data-test="week-status"]').textContent = ''; });
      await page.setInputFiles('[data-test="week-file"]', f);
      await page.waitForFunction(() => /clinic tap/.test(document.querySelector('[data-test="week-status"]').textContent), null, { timeout: 30000 });
      said.push(flat(await page.textContent('[data-test="week-status"]')));
    }
    assert.doesNotMatch(said[0], /two phones/);
    assert.doesNotMatch(said[1], /two phones/);
    assert.match(said[2], LINE, `the found desk's file says it: ${said[2]}`);

    await page.evaluate((d) => { location.hash = `#/clinics/summary/${d}`; }, MON);
    await page.waitForSelector('[data-test="two-closes"]', { timeout: 30000 });
    assert.match(flat(await page.textContent('[data-test="two-closes"]')), /Patient P\d+ was closed on two phones: kept Left before being seen \(Tue 5 Jan, 08:05\); the other phone said Seen, no times \(Wed 6 Jan, 08:00\)/);
    assert.ok(await page.isVisible('[data-test="two-closes"]'));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
