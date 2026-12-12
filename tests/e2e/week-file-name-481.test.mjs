// ospeli/ospeli#481 item 9: every phone's weekly file had the same name (ospeli-week-2026-12-08.json
// from all three), so the lead got three files with one name in a chat app. The name now carries the
// phone's role: ospeli-week-<date>-<role>.json. done_when: weekly file names differ between two phones
// of one site. Example Polyclinic (synthetic data), 390x844, touch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2027-01-12T14:00:00Z'; // a Tuesday, clinics running
async function savedName(role) {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/clinics');
  await setRole(page, role);
  await page.evaluate(() => { location.hash = '#/data'; });
  const save = page.locator('#main [data-test="week-save"]');
  await save.waitFor();
  await save.scrollIntoViewIfNeeded();
  const [dl] = await Promise.all([page.waitForEvent('download'), save.tap()]);
  const name = dl.suggestedFilename();
  assert.deepEqual(errors, []);
  await context.close();
  return name;
}

test('two phones of one site, the front desk and the lead: their weekly files have different names, each naming the role', async () => {
  const desk = await savedName('clinic-receptionist');
  const lead = await savedName('outpatient-manager');
  assert.match(desk, /^ospeli-week-\d{4}-\d{2}-\d{2}-clinic-receptionist\.json$/);
  assert.match(lead, /^ospeli-week-\d{4}-\d{2}-\d{2}-outpatient-manager\.json$/);
  assert.notEqual(desk, lead);
});
