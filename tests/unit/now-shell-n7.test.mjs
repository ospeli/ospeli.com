// Crew night 7, shell (ospeli/ospeli docs/briefs/2026-11-28-crew-night-7.md, "crew/shell-n7"):
// what Now may say about a department (decision record 2026-11-25-now-flow-strip.md). Pure data
// and words only; synthetic example departments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageWhere, keyNumbersFor, walksFirst } from '../../web/app/modules/home.js';
import { departmentById, DEPARTMENTS } from '../../web/app/modules/departments.js';

test('item 1: the emergency department\'s Key numbers are not its own: they are shown as the whole hospital\'s', () => {
  const k = keyNumbersFor(departmentById('emergency'));
  assert.equal(k.heading, 'Whole hospital');
  assert.equal(k.own, false);
  assert.match(k.words, /not the emergency department's own/);
  // Wards and the whole hospital keep "Key numbers": the bed board's numbers are theirs.
  for (const id of ['wards', 'whole-hospital']) assert.deepEqual([keyNumbersFor(departmentById(id)).heading, keyNumbersFor(departmentById(id)).own], ['Key numbers', true], id);
  // Departments with no Key numbers still have none.
  for (const id of ['imaging', 'outpatients', 'pharmacy', 'laboratory']) assert.equal(keyNumbersFor(departmentById(id)), null, id);
});

test('item 1: the same rule for every department: Key numbers shown elsewhere name whose they are', () => {
  for (const d of DEPARTMENTS) {
    const k = keyNumbersFor(d);
    if (k && !k.own) {
      assert.notEqual(k.heading, 'Key numbers', d.id);
      assert.ok(departmentById(d.keyNumbers), `${d.id}: names a real department`);
      assert.equal(k.heading, departmentById(d.keyNumbers).short || departmentById(d.keyNumbers).name);
    }
  }
});

test('item 1: "From your walks" comes first where the department\'s own module is planned, not built (none since the emergency department board, #266)', () => {
  assert.deepEqual(DEPARTMENTS.filter(walksFirst).map((d) => d.id), []);
  assert.equal(walksFirst({ module: 'dashboard' }), true, 'a department whose module is planned still gets its walks first');
});

test('item 2: a heading on "Needs you" uses the stage\'s tile words, never a stage name such as "Asked" or "Received"', () => {
  const lab = departmentById('laboratory');
  assert.deepEqual(lab.stages.map(stageWhere), ['Not collected', 'On the way', 'In the lab', 'Released']);
  // A stage with no tile words of its own keeps the template's "At Scan".
  assert.deepEqual(departmentById('imaging').stages.map(stageWhere), ['At Arrive', 'At Prep', 'At Scan', 'At Leave']);
  for (const d of DEPARTMENTS) for (const s of d.stages) assert.doesNotMatch(stageWhere(s), /^At (Asked|Received|Collected|Checked|Prepared|Done)$/, `${d.id} ${s.id}`);
  assert.equal(stageWhere(null), 'Elsewhere');
});
