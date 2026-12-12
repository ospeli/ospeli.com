// ospeli/ospeli#423 r5 in the browser (lean re-review, 9 Dec): on Fri 29 Jan of a Monday-to-Friday own
// set-up, the monthly report's Part 5 offered Due Sat 30 Jan and Walk again Sun 31 Jan.
// done_when: on Fri 29 Jan of a Mon–Fri set-up both default dates are clinic days and walk again is at
// least 7 days after today. A map first walked on Mon 4 Jan 2027 makes the pilot end on Sun 31 Jan.
// 390x844, touch, the own set-up's made-up defaults (Main site, Second site), no patient detail.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const TODAY = '2027-01-29'; // Friday
const plus = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;

test('#423 r5: Fri 29 Jan, Mon–Fri own set-up, pilot ending Sun 31 Jan: Part 5 offers two clinic days, walk again 7+ days on', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: new Date(`${TODAY}T07:00:00.000Z`), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      // One map walked this month, first on Mon 4 Jan: the pilot's 28th day is Sun 31 Jan.
      await core.setMeta('process-maps', { maps: [{ id: 'map-001', name: 'Outpatient visit', steps: [], walks: [{ startedAt: '2027-01-04T09:00:00.000Z' }, { startedAt: '2027-01-27T09:00:00.000Z' }] }] });
      await core.setMeta('role', 'outpatient-manager');
    });
    await page.clock.setSystemTime(new Date(`${TODAY}T10:00:00.000Z`));
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    await page.evaluate(() => { location.hash = '#/month-report?month=2027-01'; });
    await page.waitForSelector('[data-test="month-report"] [data-part="action"] #mr-sentence', { timeout: 30000 });
    const due = await page.locator('#mr-due').inputValue();
    const again = await page.locator('#mr-again').inputValue();
    assert.ok([1, 2, 3, 4, 5].includes(weekday(due)), `due ${due} is a clinic day (Mon–Fri)`);
    assert.ok([1, 2, 3, 4, 5].includes(weekday(again)), `walk again ${again} is a clinic day (Mon–Fri)`);
    assert.ok(again >= plus(TODAY, 7), `walk again ${again} is at least 7 days after ${TODAY}`);
    assert.ok(due >= TODAY && due < again, `due ${due} is from today and before walk again ${again}`);
    assert.equal(due, '2027-02-05');
    assert.equal(again, '2027-02-12');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
