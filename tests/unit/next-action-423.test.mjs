// ospeli/ospeli#423 with #421: the monthly report's sentence takes the walk form's one dates rule
// (core/actions.js actionDates). It has no map of its own, so the pilot window is the one still
// running on a map walked in the report's month, the one that ends first. Synthetic maps only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionDates, DUE_DAYS, AGAIN_DAYS } from '../../web/app/core/actions.js';
import * as walkForm from '../../web/app/modules/result-action.js';
import { pilotFirstWalk, tooLongWords, SENTENCE_MAX } from '../../web/app/modules/monthly-report.js';

const NOV = { from: '2026-11-01T04:00:00.000Z', to: '2026-12-01T04:00:00.000Z', offsetMinutes: -240 };
const map = (id, ...starts) => ({ id, walks: starts.map((t) => ({ startedAt: t })) });

test('one rule: the walk form re-exports the core\'s dates rule, not a copy', () => {
  assert.equal(walkForm.actionDates, actionDates);
  assert.equal(walkForm.DUE_DAYS, DUE_DAYS);
  assert.equal(walkForm.AGAIN_DAYS, AGAIN_DAYS);
});

test('a pilot still running on a map walked this month: its first walk; the dates stay inside it', () => {
  // First walk 10 Nov (site day), so the pilot's last day is 7 Dec; today 25 Nov.
  const maps = [map('map-001', '2026-11-10T13:00:00Z', '2026-11-20T13:00:00Z')];
  const first = pilotFirstWalk(maps, { ...NOV, today: '2026-11-25' });
  assert.equal(first, '2026-11-10');
  const d = actionDates({ today: '2026-11-25', firstWalk: first });
  assert.equal(d.again, '2026-12-07', 'the pilot\'s last day, before 14 days on');
  assert.ok(d.due < d.again && d.due >= '2026-11-25');
});

test('of two running pilots the one that ends first; a map not walked this month is left out', () => {
  const maps = [map('map-001', '2026-11-12T13:00:00Z'), map('map-002', '2026-11-08T13:00:00Z'), map('map-003', '2026-10-30T13:00:00Z')];
  assert.equal(pilotFirstWalk(maps, { ...NOV, today: '2026-11-20' }), '2026-11-08');
  // A walk from October only: that map is not the month's, so no pilot.
  assert.equal(pilotFirstWalk([map('map-003', '2026-10-30T13:00:00Z')], { ...NOV, today: '2026-11-20' }), null);
});

test('no pilot running (ended, or no walk): the 14-day rule alone, due 7 days before it', () => {
  const maps = [map('map-001', '2026-11-05T13:00:00Z')]; // pilot ended 2 Dec
  assert.equal(pilotFirstWalk(maps, { ...NOV, today: '2026-12-08' }), null);
  assert.deepEqual(actionDates({ today: '2026-12-08', firstWalk: null }), { due: '2026-12-15', again: '2026-12-22', pilotEnd: null, afterPilot: false });
  assert.equal(pilotFirstWalk([], { ...NOV, today: '2026-12-08' }), null);
});

test('the count: past 80 says how many characters too many; never cut', () => {
  assert.equal(SENTENCE_MAX, 80);
  assert.equal(tooLongWords('x'.repeat(80)), null);
  assert.equal(tooLongWords('x'.repeat(81)), '1 character too long');
  assert.equal(tooLongWords('x'.repeat(83)), '3 characters too long');
});
