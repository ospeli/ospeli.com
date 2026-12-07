// ospeli/ospeli#399: when the first screen says this phone has no recent backup (modules/backup-line.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enteredHere, backupWords } from '../../web/app/modules/backup-line.js';

const NOW = '2026-12-10T10:00:00.000Z';
const loaded = (count) => ({ action: 'events.loaded', actorRole: 'system', actorType: 'system', detail: { count } });
const person = (action, detail = null) => ({ action, actorRole: 'clinic-receptionist', actorType: 'human', detail });
const exported = (at) => ({ ...person('data.exported'), at });

test('the example site as loaded, and settings a person chose, are not data entered here', () => {
  const trail = [loaded(500), loaded(20), person('department.changed'), person('role.changed'), person('setup.finished', { place: 'polyclinic' })];
  assert.equal(enteredHere(trail, 520), false);
  assert.equal(backupWords(trail, 520, NOW), null);
});

test('an event beyond the loaded ones, or a person\'s entry, is data entered here', () => {
  assert.equal(enteredHere([loaded(500)], 501), true);
  assert.equal(enteredHere([loaded(500), person('walk.finished')], 500), true);
  assert.equal(enteredHere([person('setup.finished', { own: true })], 0), true, 'a clinic\'s own setup is its own data');
  assert.equal(backupWords([loaded(500)], 501, NOW), 'No backup of this phone yet.');
});

test('a reset or an import starts the count again', () => {
  assert.equal(enteredHere([loaded(500), person('walk.finished'), person('data.reset')], 0), false);
  assert.equal(enteredHere([loaded(500), person('walk.finished'), { ...person('data.imported'), detail: { events: 600 } }], 600), false);
  assert.equal(enteredHere([{ ...person('data.imported'), detail: { events: 600 } }], 601), true);
});

test('an export in the last 7 days hides the line; an older one says how old', () => {
  const trail = (at) => [loaded(500), exported(at)];
  assert.equal(backupWords(trail('2026-12-08T10:00:00.000Z'), 501, NOW), null);
  assert.equal(backupWords(trail('2026-12-03T10:00:00.000Z'), 501, NOW), 'Last backup 7 days ago.');
  assert.equal(backupWords(trail('2026-12-01T09:00:00.000Z'), 501, NOW), 'Last backup 9 days ago.');
});
