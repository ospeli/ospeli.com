// ospeli/ospeli#467 point 7 (about #464): a phone set up before #464 has no "role-given" mark at all.
// On its first open after the change the app settles it once: the role on the phone is taken as the
// department's usual role (follows the chip) only if it IS the usual role of the department the phone
// was last on; any other role is taken as chosen by the person and kept. The toasts are the words
// main already uses. 390x844 touch phone, Example General Hospital, clock pinned. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const drawn = (page) => page.evaluate(() => Number(document.documentElement.dataset.drawn || 0));
async function pick(page, id) {
  await page.locator('#dept-btn').tap();
  await page.waitForSelector('#dept-sheet[open]');
  const n = await drawn(page);
  await page.locator(`#dept-sheet [data-dept="${id}"]`).tap();
  await page.waitForFunction(([d, was]) => document.documentElement.dataset.department === d && !document.querySelector('#dept-sheet[open]') && Number(document.documentElement.dataset.drawn || 0) > was, [id, n]);
}
// As a phone set up before #464: department Wards, the given role, and no role-given mark either way.
async function oldPhone(role) {
  const opened = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK });
  const { page } = opened;
  await setRole(page, role);
  await page.evaluate(async (r) => {
    const c = window.ospeli.core;
    await c.setMeta('role', r);
    await c.setMeta('department', 'wards');
    await c.setMeta('role-given', null); // read back as no mark (getMeta gives null)
  }, role);
  assert.equal(await page.evaluate(() => window.ospeli.core.getMeta('role-given', null)), null, 'no mark, as on a phone set up before #464');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 6000 }).catch(() => {});
  return opened;
}

test('an old phone on its department\'s usual role (Ward nurse on Wards) follows the chip', async () => {
  const { context, page, errors } = await oldPhone('ward-nurse');
  await pick(page, 'imaging');
  await page.waitForFunction(() => document.documentElement.dataset.role === 'radiographer', null, { timeout: 5000 }).catch(() => {});
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'radiographer', 'the chip gave Imaging\'s usual role');
  assert.equal(flat(await page.textContent('#toast')), 'Imaging. Role set to Imaging staff; change it under Me');
  assert.deepEqual(errors, []);
  await context.close();
});

test('an old phone on a different role (Ward or unit clerk on Wards) keeps it: taken as the person\'s choice', async () => {
  const { context, page, errors } = await oldPhone('unit-clerk');
  await pick(page, 'imaging');
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'unit-clerk', 'the role is kept');
  assert.equal(flat(await page.textContent('#toast')), 'Department: Imaging');
  assert.equal(await page.evaluate(() => window.ospeli.core.getMeta('role-given', null)), false, 'settled once as chosen');
  assert.deepEqual(errors, []);
  await context.close();
});
