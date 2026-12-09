// Phones on their own (ospeli/ospeli#399): how old this phone's last backup is, and when it is
// flagged: once a whole clinic day (a day the site opens) has gone by with no export. Synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupAge, backupWords, lastExportAt, openDaysOf } from '../../web/app/core/backup-age.js';

const OFF = -240; // the example sites, UTC-4
// Friday 4 Dec 2026, 17:00 at the site.
const FRI_CLOSE = '2026-12-04T21:00:00Z';
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00Z`) - OFF * 60e3).toISOString();

test('never exported: says so and is flagged', () => {
  const a = backupAge({ lastAt: null, now: FRI_CLOSE, offsetMinutes: OFF });
  assert.equal(a.never, true);
  assert.equal(a.flagged, true);
  assert.match(backupWords(a), /^Last backup of this phone: none yet\./);
});

test('every day counts when open days are not known (the examples)', () => {
  const same = backupAge({ lastAt: FRI_CLOSE, now: at('2026-12-04', '23:30'), offsetMinutes: OFF });
  assert.deepEqual([same.days, same.flagged], [0, false]);
  assert.equal(backupWords(same), 'Last backup of this phone: today.');
  const next = backupAge({ lastAt: FRI_CLOSE, now: at('2026-12-05', '10:00'), offsetMinutes: OFF });
  assert.deepEqual([next.days, next.flagged], [1, false], 'the day after, still within the first clinic day');
  const two = backupAge({ lastAt: FRI_CLOSE, now: at('2026-12-06', '10:00'), offsetMinutes: OFF });
  assert.deepEqual([two.days, two.flagged], [2, true], 'no export in 2 days: a whole day went by');
  assert.match(backupWords(two), /^Last backup of this phone: 2 days ago\. Export/);
});

test('a site open Monday to Friday: a weekend is not a missed clinic day', () => {
  const openDays = openDaysOf([{ openDays: [1, 2, 3, 4, 5] }, { openDays: [1, 2] }]);
  assert.deepEqual(openDays.sort(), [1, 2, 3, 4, 5]);
  const mon = backupAge({ lastAt: FRI_CLOSE, now: at('2026-12-07', '09:00'), offsetMinutes: OFF, openDays });
  assert.deepEqual([mon.days, mon.flagged], [3, false]);
  const tue = backupAge({ lastAt: FRI_CLOSE, now: at('2026-12-08', '09:00'), offsetMinutes: OFF, openDays });
  assert.deepEqual([tue.days, tue.flagged], [4, true], 'Monday went by with no export');
  const long = backupAge({ lastAt: FRI_CLOSE, now: at('2027-06-01', '09:00'), offsetMinutes: OFF, openDays });
  assert.equal(long.flagged, true);
});

test('the site\'s date, not UTC: an export late in the evening is that day\'s', () => {
  const late = at('2026-12-04', '22:30'); // 02:30 UTC on Saturday
  const a = backupAge({ lastAt: late, now: at('2026-12-05', '08:00'), offsetMinutes: OFF });
  assert.equal(a.days, 1);
});

test('the last export is read from the audit trail as the Data page reads it', () => {
  assert.equal(lastExportAt([{ action: 'data.exported', at: 'a' }, { action: 'role.changed', at: 'b' }, { action: 'data.exported', at: 'c' }, { action: 'walks.exported', at: 'd' }]), 'c');
  assert.equal(lastExportAt([]), null);
  assert.equal(openDaysOf([{}]), null);
});
