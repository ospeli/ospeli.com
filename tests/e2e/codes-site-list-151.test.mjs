// Issue #151 on screen: where referral codes are listed and opened, the clinic waiting list says that
// Ospeli does not identify patients and the site holds the list that links a code to a person; a
// code opened twice on two unconnected devices shows a warning on its row. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, chooseDepartment } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';

test('the waiting list and the add form say who holds the link; a code opened twice is flagged on its row', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '' });
  await setRole(page, 'booking-clerk');
  await chooseDepartment(page, 'outpatients');
  // A referral on the waiting list, then the same number arriving from another device for another patient.
  const code = await page.evaluate(async () => {
    const all = await window.ospeli.core.events({ type: 'code.opened' });
    const open = all.at(-1);
    await window.ospeli.core.appendEvents([{ type: 'code.opened', subject: open.subject, actorRole: 'booking-clerk', at: '2026-11-10T13:59:00.000Z',
      data: { ...open.data, source: open.data.source === 'referral' ? 'walk-in' : 'referral' } }], 'system', 'test: the other device');
    return open.subject;
  });
  await page.goto(`${env.appUrl}#/clinics/referrals`);
  await page.waitForSelector('[data-test="waiting"]');
  assert.match(await page.locator('[data-test="site-list"]').first().textContent(), /Ospeli does not identify patients\. Your site holds the list that links a code to a person/);
  await page.locator('[data-test="open-referral-box"] > summary').tap();
  assert.match(await page.locator('[data-test="open-referral"]').textContent(), /Your site holds the list that links a code to a person/);
  const row = page.locator(`[data-test="waiting"] [data-code="${code}"]`);
  if (await row.count()) assert.match(await row.locator('[data-test="clash"]').textContent(), /Opened twice/);
  else {
    // The code may be booked already: it is then on the booked list, flagged the same way.
    assert.match(await page.locator(`[data-code="${code}"] [data-test="clash"]`).first().textContent(), /Opened twice/);
  }
  assert.deepEqual(errors, []);
  await context.close();
});
