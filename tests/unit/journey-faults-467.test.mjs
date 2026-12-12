// Journey's line for a department whose own page a site does not use (#463) names its equipment
// faults in words true for whatever equipment the site has (ospeli/ospeli#467 point 5): Example
// Polyclinic's only imaging asset is an ultrasound machine, so the line never says "Scanner".
// Built from the department settings (departments.js `words.faults`). Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { departmentById, notUsedLine } from '../../web/app/modules/departments.js';

// As at Example Polyclinic: Diagnostics is not used there; walks (process) and Engineering are.
const polyclinic = (id) => id === 'process' || id === 'engineering';

test('Imaging at Example Polyclinic: the Journey line says imaging equipment, never Scanner', () => {
  const line = notUsedLine(departmentById('imaging'), 'Example Polyclinic', polyclinic);
  const text = `${line.lead} ${line.faults} Engineering.`;
  assert.doesNotMatch(text, /scanner/i);
  assert.equal(text, 'Imaging at Example Polyclinic: walks only. Imaging equipment faults go to Engineering.');
  assert.equal(line.to, 'engineering');
});

test('the words still come from the department settings: the laboratory keeps its own', () => {
  assert.equal(notUsedLine(departmentById('laboratory'), 'Example Polyclinic', polyclinic).faults, `${departmentById('laboratory').words.faults} go to`);
});
