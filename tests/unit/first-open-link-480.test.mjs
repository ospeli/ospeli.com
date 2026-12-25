// ospeli/ospeli#480: a first open by a public link to a page Example Polyclinic does not use loads
// Example General Hospital; every other first open keeps the new phone's example (#324). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstExample, linkOpen, linkWants, onlyLooked, FIRST_EXAMPLE } from '../../web/app/modules/first-open.js';
import { NOT_AT_EXAMPLE } from '../../web/app/modules/registry.js';

const at = (hash, extra = {}) => ({ location: { hostname: 'ospeli.com', hash }, ...extra });

test('a link to a hospital-only page loads the hospital', () => {
  for (const page of ['beds', 'reporting', 'public-health', 'ae', 'transfers', 'facilities']) {
    assert.equal(firstExample(at(`#/${page}`), NOT_AT_EXAMPLE), 'hospital', page);
  }
  assert.equal(firstExample(at('#/reporting?month=2026-12'), NOT_AT_EXAMPLE), 'hospital');
});

// 25 Dec 2026, 30 reviews: support, pharmacy, engineering and stores opened on an empty clinic page; a
// link to them now opens on the hospital, which has jobs, prescriptions, faults and orders to show.
test('a link to a page the polyclinic has little on loads the hospital too', () => {
  for (const page of ['engineering', 'support', 'pharmacy', 'stores', 'diagnostics']) assert.equal(firstExample(at(`#/${page}`), NOT_AT_EXAMPLE), 'hospital', page);
});

test('a plain open, or a link to a clinic page, keeps the new phone\'s example', () => {
  for (const hash of ['', '#', '#/', '#/home', '#/clinics', '#/process/walk', '#/process/map-002', '#/feedback', '#/welcome', '#/data']) {
    assert.equal(firstExample(at(hash), NOT_AT_EXAMPLE), FIRST_EXAMPLE, hash || '(none)');
  }
});

test('without the list (a device that already holds data) nothing changes; a test flag still wins', () => {
  assert.equal(firstExample(at('#/beds')), FIRST_EXAMPLE);
  assert.equal(firstExample({ __OSPELI_FIRST_EXAMPLE__: 'polyclinic', location: { hostname: '127.0.0.1', hash: '#/beds' } }, NOT_AT_EXAMPLE), 'polyclinic');
});

// 25 Dec 2026, 30 reviews: a link that names a page starts in a department and role that can use it, and is not asked.
test('a link starts in a role that can use the page; a plain open, Welcome and a test flag do not', () => {
  assert.deepEqual(linkOpen(at('#/pharmacy'), 'hospital'), { department: 'pharmacy', role: 'pharmacist' });
  assert.equal(linkOpen(at('#/support'), 'hospital').role, 'support-supervisor');
  assert.equal(linkOpen(at('#/engineering'), 'hospital').role, 'estates-tech');
  assert.deepEqual(linkOpen(at('#/process/map-002'), 'polyclinic'), { department: 'outpatients', role: 'outpatient-manager' });
  assert.equal(linkOpen(at('#/no-such-page'), 'hospital').role, 'ops-manager');
  for (const hash of ['', '#/', '#/home', '#/welcome']) assert.equal(linkOpen(at(hash), 'polyclinic'), null, hash || '(none)');
  assert.equal(linkOpen({ __OSPELI_FIRST_EXAMPLE__: 'hospital', location: { hostname: '127.0.0.1', hash: '#/beds' } }, 'hospital'), null);
});

test('a second link from a public page asks for the other example; a reload, an inside link and another site do not', () => {
  const win = (hash, referrer, type = 'navigate') => ({ location: { hostname: 'ospeli.com', origin: 'https://ospeli.com', hash }, document: { referrer }, performance: { getEntriesByType: () => [{ type }] } });
  assert.equal(linkWants(win('#/beds', 'https://ospeli.com/areas/'), 'polyclinic'), 'hospital');
  assert.equal(linkWants(win('#/process/map-002', 'https://ospeli.com/'), 'hospital'), 'polyclinic');
  assert.equal(linkWants(win('#/beds', 'https://ospeli.com/'), 'hospital'), null);
  assert.equal(linkWants(win('#/beds', 'https://ospeli.com/areas/', 'reload'), 'polyclinic'), null);
  assert.equal(linkWants(win('#/beds', 'https://ospeli.com/app/'), 'polyclinic'), null);
  assert.equal(linkWants(win('#/beds', 'https://example.org/'), 'polyclinic'), null);
  assert.equal(linkWants(win('#/beds', ''), 'polyclinic'), null);
});

test('the other example is loaded only where nobody did anything but open one by a link', () => {
  const opened = { actorType: 'human', action: 'department.changed', detail: { why: 'first-open' } };
  assert.equal(onlyLooked([{ actorType: 'system', action: 'setup.finished' }, opened, opened]), true);
  for (const action of ['walks.imported', 'setup.finished', 'role.changed', 'map.guide-off', 'data.exported', 'walk.started']) assert.equal(onlyLooked([opened, { actorType: 'human', action }]), false, action);
  assert.equal(onlyLooked([opened, { actorType: 'human', action: 'department.changed', detail: { from: 'outpatients', to: 'wards' } }]), false, 'a department a person picked');
});
