// ospeli/ospeli#480: a first open by a public link to a page Example Polyclinic does not use loads
// Example General Hospital; every other first open keeps the new phone's example (#324). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstExample, FIRST_EXAMPLE } from '../../web/app/modules/first-open.js';
import { NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';

const at = (hash, extra = {}) => ({ location: { hostname: 'ospeli.com', hash }, ...extra });

test('a link to a hospital-only page loads the hospital', () => {
  for (const page of ['beds', 'reporting', 'public-health', 'ae', 'transfers', 'facilities']) {
    assert.equal(firstExample(at(`#/${page}`), NOT_AT_EXAMPLE), 'hospital', page);
  }
  assert.equal(firstExample(at('#/reporting?month=2026-12'), NOT_AT_EXAMPLE), 'hospital');
});

test('a plain open, or a link to a page the polyclinic uses, keeps the new phone\'s example', () => {
  for (const hash of ['', '#', '#/', '#/home', '#/clinics', '#/engineering', '#/process/walk', '#/welcome', '#/data']) {
    assert.equal(firstExample(at(hash), NOT_AT_EXAMPLE), FIRST_EXAMPLE, hash || '(none)');
  }
});

test('without the list (a device that already holds data) nothing changes; a test flag still wins', () => {
  assert.equal(firstExample(at('#/beds')), FIRST_EXAMPLE);
  assert.equal(firstExample({ __OSPELI_FIRST_EXAMPLE__: 'polyclinic', location: { hostname: '127.0.0.1', hash: '#/beds' } }, NOT_AT_EXAMPLE), 'polyclinic');
});
