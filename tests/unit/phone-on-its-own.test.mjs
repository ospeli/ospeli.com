// core/site.js phoneOnItsOwn (ospeli/ospeli#438, #443): one reading of "a phone on its own" for every
// module's screen, held to modules/clinics/logic.js isOwnSite so the two can never drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneOnItsOwn } from '../../web/app/core/site.js';
import { isOwnSite } from '../../web/app/modules/clinics/logic.js';

const ctxOf = (meta, extra = {}) => ({ core: { getMeta: async (k, d) => (k in meta ? meta[k] : d) }, ...extra });
const CASES = [
  {}, { generator: { example: 'polyclinic' } }, { generator: { example: 'own' } },
  { 'own-site': { shape: 'polyclinic', sites: ['Hilltop', 'Lakeside'] } }, { generator: { example: 'polyclinic' }, 'own-site': { sites: ['Hilltop'] } },
];

test('a phone with no site link reads as on its own exactly when isOwnSite says its set-up is the site\'s own', async () => {
  for (const meta of CASES) {
    assert.equal(await phoneOnItsOwn(ctxOf(meta)), isOwnSite({ generator: meta.generator ?? null, ownSite: meta['own-site'] ?? null }), JSON.stringify(meta));
  }
  assert.equal(await phoneOnItsOwn(ctxOf({ 'own-site': { sites: ['Hilltop'] } })), true);
  assert.equal(await phoneOnItsOwn(ctxOf({})), false, 'the example is not a phone on its own');
});

test('a phone linked to a site server is never on its own, whatever its set-up', async () => {
  const own = { 'own-site': { sites: ['Hilltop'] }, generator: { example: 'own' } };
  assert.equal(await phoneOnItsOwn(ctxOf(own, { site: {} })), false);
  assert.equal(await phoneOnItsOwn(ctxOf(own, { storage: 'site' })), false);
});

test('a read that fails is not a reason to change the words: not on its own', async () => {
  assert.equal(await phoneOnItsOwn({ core: { getMeta: async () => { throw new Error('storage'); } } }), false);
  assert.equal(await phoneOnItsOwn(null), false);
});
