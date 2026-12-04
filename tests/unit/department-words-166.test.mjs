// #166: a department's own words for Now come from its entry in modules/departments.js. Imaging has
// its own line for the Diagnostics card and counts its scanners on "On this device"; every other
// department keeps the page's own line and the wards and beds, as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPARTMENTS, departmentById, pageSummary, deviceCounts } from '../../web/app/modules/departments.js';
import { moduleById } from '../../web/app/modules/registry.js';

const OTHER_WORDS = /laborator|\blab\b|\bwards?\b|\bbeds?\b/i;

test('imaging: the Diagnostics card and the device counts are in imaging words', () => {
  const im = departmentById('imaging');
  const dx = moduleById('diagnostics');
  assert.match(dx.summary, /laboratory/, 'the page\'s own line is the laboratory\'s');
  const line = pageSummary(im, dx);
  assert.notEqual(line, dx.summary);
  assert.doesNotMatch(line, OTHER_WORDS);
  assert.match(line, /scanner/i);
  assert.match(line, /imaging list .*planned/i);
  const counts = deviceCounts(im);
  assert.deepEqual(counts.map((c) => c.label), ['Scanners']);
  assert.deepEqual(counts[0], { id: 'scanners', label: 'Scanners', type: 'asset', place: 'dept-imaging' });
  for (const id of im.pinned) assert.doesNotMatch(pageSummary(im, moduleById(id)), OTHER_WORDS, id);
});

test('every other department keeps the page\'s own line and counts wards and beds', () => {
  for (const d of DEPARTMENTS.filter((x) => x.id !== 'imaging')) {
    for (const id of d.pinned) { const m = moduleById(id); assert.equal(pageSummary(d, m), m.summary, `${d.id} ${id}`); }
    assert.deepEqual(deviceCounts(d).map((c) => [c.label, c.type, c.place]), [['Wards', 'ward', null], ['Beds', 'bed', null]], d.id);
  }
  // No department chosen: the page's own line and the wards and beds.
  assert.equal(pageSummary(null, moduleById('diagnostics')), moduleById('diagnostics').summary);
  assert.deepEqual(deviceCounts(null).map((c) => c.label), ['Wards', 'Beds']);
});

test('a department\'s words name only pages and counts that exist', () => {
  for (const d of DEPARTMENTS) {
    for (const id of Object.keys(d.words?.pages || {})) assert.ok(moduleById(id)?.load, `${d.id}: ${id} is a built page`);
    for (const c of deviceCounts(d)) assert.ok(['ward', 'bed', 'asset'].includes(c.type), `${d.id}: ${c.id}`);
  }
});
