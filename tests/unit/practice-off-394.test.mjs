// ospeli/ospeli#394 (r3 to r5): with the long-wait prompt Off at a site, no patient shows "Check in
// with them", so practice's list to try must not ask for it. The list keeps the item where a limit is
// set. Also: the laptop README's fourth setup question names Off. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { practiceItemsFor, longWaitOffHere } = await import('../../web/app/modules/practice.js');

const fakeCore = ({ events = [], generator = null, ownSite = null } = {}) => ({
  events: async ({ type } = {}) => events.filter((e) => !type || type.includes(e.type)),
  getMeta: async (key) => ({ generator, 'own-site': ownSite })[key] ?? null,
});
const SET = 'clinics.wait-limit-set';

test('the receptionist list leaves out the long-wait item only when the prompt is Off', () => {
  const on = practiceItemsFor('clinic-receptionist').map((i) => i.id);
  assert.ok(on.includes('check-in'));
  const off = practiceItemsFor('clinic-receptionist', { longWaitOff: true }).map((i) => i.id);
  assert.deepEqual(off, on.filter((id) => id !== 'check-in'));
  assert.ok(!off.some((id) => /wait/i.test(practiceItemsFor('clinic-receptionist').find((i) => i.id === id).words)), 'no item about a long wait');
  assert.equal(practiceItemsFor('ward-nurse', { longWaitOff: true }), null, 'no list for a role without one');
});

test('Off is read from the site: an example site is on, an own site starts Off, the log wins', async () => {
  assert.equal(await longWaitOffHere(fakeCore()), false, 'example site: 30 minutes');
  assert.equal(await longWaitOffHere(fakeCore({ ownSite: { at: 1 } })), true, 'own site starts Off');
  assert.equal(await longWaitOffHere(fakeCore({ generator: { example: 'own' } })), true, 'own set-up on a phone');
  assert.equal(await longWaitOffHere(fakeCore({ ownSite: { at: 1 }, events: [{ type: SET, data: { minutes: 45 } }] })), false, 'own site that chose 45');
  assert.equal(await longWaitOffHere(fakeCore({ events: [{ type: SET, data: { off: true } }] })), true, 'example switched Off');
});

test('the laptop README names Off in setup question 4', () => {
  const readme = readFileSync(new URL('../../tools/ospeli-server/README.md', import.meta.url), 'utf8');
  const q4 = readme.split('\n').find((l) => l.startsWith('4. after how many minutes'));
  assert.match(q4, /\boff\b/i);
});
