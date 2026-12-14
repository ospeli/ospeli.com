// #399 re-review r5: a weekly file's save counts as a backup, the line names the file that puts the
// phone back, and a phone with its own set-up that holds walks or clinic taps shows the line on Now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastBackupOf, backupAge, backupWords, restoreWords, holdsOwnData } from '../../web/app/core/backup-age.js';

const audit = (...xs) => xs.map(([action, at]) => ({ action, at }));

test('a weekly file save (walks or clinic taps part) is a backup; the newest of any kind counts', () => {
  assert.equal(lastBackupOf([]), null);
  assert.deepEqual(lastBackupOf(audit(['data.exported', '2026-12-01T10:00:00Z'], ['clinic.taps-saved', '2026-12-04T16:00:00Z'])), { at: '2026-12-04T16:00:00Z', kind: 'week' });
  assert.deepEqual(lastBackupOf(audit(['walks.exported', '2026-12-04T16:00:00Z'], ['data.exported', '2026-12-05T09:00:00Z'])), { at: '2026-12-05T09:00:00Z', kind: 'export' });
  assert.equal(lastBackupOf(audit(['data.imported', '2026-12-06T09:00:00Z'])), null);
});

test('the line names the file that puts this phone back', () => {
  const a = { ...backupAge({ lastAt: '2026-12-14T09:00:00Z', now: '2026-12-14T15:00:00Z' }), kind: 'week', on: '2026-12-14' };
  assert.equal(backupWords(a), "Last backup of this phone: today. The weekly file of 14 Dec puts back this phone's walks and clinic taps.");
  assert.equal(restoreWords({ kind: 'export', on: '2026-01-05' }), ' The full export of 5 Jan restores this phone.');
  assert.equal(restoreWords({}), '');
});

const fakeCore = ({ own, maps, taps }) => ({
  getMeta: async (k) => (k === 'own-site' ? own : k === 'process-maps' ? { maps } : null),
  events: async () => taps,
});
test('own set-up and walks or clinic taps: the line shows on Now; no own set-up or nothing held: not', async () => {
  const T = new Set(['appointment.arrived']);
  const own = { sites: [{ name: 'Main' }] };
  assert.equal(await holdsOwnData(fakeCore({ own, maps: [], taps: [{ type: 'appointment.arrived' }] }), T), true);
  assert.equal(await holdsOwnData(fakeCore({ own, maps: [{ walks: [{}] }], taps: [] }), T), true);
  assert.equal(await holdsOwnData(fakeCore({ own, maps: [], taps: [] }), T), false);
  // The set-up's planning and taps copied in from other phones' files are not this phone's taps.
  const T2 = new Set(['appointment.arrived', 'session.planned']);
  const only = (taps) => ({ getMeta: async (k) => (k === 'own-site' ? own : { maps: [] }), events: async ({ type }) => taps.filter((e) => type.includes(e.type)) });
  assert.equal(await holdsOwnData(only([{ type: 'session.planned' }]), T2), false);
  assert.equal(await holdsOwnData(only([{ type: 'appointment.arrived', data: { pool: 'ab12cd34' } }]), T2), false);
  assert.equal(await holdsOwnData(fakeCore({ own: null, maps: [{ walks: [{}] }], taps: [{}] }), T), false);
});
