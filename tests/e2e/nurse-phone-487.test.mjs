// #487 (SIM-1 layer 2 week 2, the clinician's phone): a Clinic nurse's phone after the own set-up,
// tapped at 390x844, must not invite taps the pilot cards forbid. TRAINING card 2 item 6: a nurse
// never adds another phone's weekly file; RUNBOOK 4.2: book nothing from the waiting list in the pilot.
// done_when: on Now, Data and Clinic day the nurse sees no "add the other phones' clinic taps", no
// "Add a phone's weekly file" and no "Fill N empty from the waiting list"; the site lead (Outpatient
// manager) still sees the add button and the combine line. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const ready = (page) => page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
const go = async (page, hash, sel) => { await page.evaluate((x) => { location.hash = x; }, hash); await ready(page); await page.waitForSelector(sel, { timeout: 30000 }); await page.waitForTimeout(600); return page.locator('#main').innerText(); };
async function ownPhone(role) {
  // Mon 11 Jan 2027, 10:00 at the site: the clinics are open (the week the SIM met this).
  const { page } = await openPage(env, { width: 390, height: 844, touch: true, clock: '2027-01-11T14:00:00Z', example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await page.evaluate(() => { location.hash = '#/welcome/own'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  for (const s of ['own-next', 'own-next', 'own-next', 'own-finish']) { await read(page); await page.locator(`#main [data-test="${s}"]`).tap(); }
  // The set-up plans the clinics after Finish: wait for the queue (as the desk sees it) before the role.
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
  await setRole(page, role);
  return page;
}
const FORBIDDEN = [/add the other phones.{0,2} clinic taps/i, /Add a phone.{0,2}s weekly file/i, /Fill \d+ empty from the waiting list/i];
test('#487: a Clinic nurse phone at 390x844 shows no combine or waiting-list invitation on Now, Data and Clinic day', async () => {
  const page = await ownPhone('clinic-nurse');
  const seen = {
    now: await go(page, '#/home', '#main h1, #main h2'),
    data: await go(page, '#/data', '#main [data-test="week-pool"]'),
  };
  // The nurse still saves its own weekly file (a nurse who walks sends it to the site lead), and is told whose phone adds them.
  assert.equal(await page.locator('#main [data-test="week-save"]').count(), 1, 'Save weekly file stays for the nurse');
  assert.equal(await page.locator('#main [data-test="week-add"]').count(), 0, 'no Add a phone’s weekly file… button');
  Object.assign(seen, {
    day: await go(page, '#/clinics/summary', '#main .cl-day'),
  });
  const bad = [];
  for (const [where, text] of Object.entries(seen)) for (const re of FORBIDDEN) if (re.test(text)) bad.push(`${where}: ${text.match(re)[0]}`);
  assert.deepEqual(bad, [], `the nurse's phone invites a forbidden tap:\n${bad.join('\n')}`);
  assert.match(seen.data, /Only the site lead.s phone adds the other phones. weekly files/);
});
test('#487: the site lead (Outpatient manager) still adds the phones\' weekly files and is told to', async () => {
  const page = await ownPhone('outpatient-manager');
  const data = await go(page, '#/data', '#main [data-test="week-pool"]');
  assert.match(data, /Add a phone.s weekly file/);
  assert.equal(await page.locator('#main [data-test="week-add"]').count(), 1);
});
