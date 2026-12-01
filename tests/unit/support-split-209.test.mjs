// Issue #209 (Expert panel, 29 Nov), items 3 and 4, from the events already stored.
// Item 3: transport time in two parts, the wait (asked for -> On my way) and the move (On my way ->
// delivered), and the share over an example limit; under 10 jobs the longest, not a share (#207 item 2).
// Item 4: bed turnaround in two parts, waiting for a cleaner (vacated -> Start clean) and cleaning
// (Start clean -> clean done). Nothing new is stored: both are read from the same events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { porterRequestToDone, bedTurnaround, TRANSPORT_LIMIT_MINUTES, SHARE_FROM } from '../../web/app/modules/support/logic.js';
import { KPIS } from '../../web/app/modules/support/commands.js';

const ev = (type, subject, at, data = null, actorRole = 'ward-nurse') => ({ type, subject, actorRole, at: `2026-11-06T${at}:00.000Z`, data });
const PERIOD = { since: '2026-11-06T08:00:00.000Z', until: '2026-11-06T18:00:00.000Z' };
const ask = (id, at, kind = 'patient-move') => ev('task.requested', id, at, { kind, locationId: 'ward-a1', toLocationId: 'dept-imaging', priority: 'routine', detail: 'Bed' });
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

test('#209 item 3, hand-checked: the wait and the move apart; a handed-back job counts from its last "On my way"; a job never started is left out of the parts and counted', () => {
  const events = [
    ask('task-00001', '10:00'), ev('task.started', 'task-00001', '10:05', null, 'porter'), ev('task.completed', 'task-00001', '10:30', null, 'porter'), // wait 5, move 25
    ask('task-00002', '10:00'), ev('task.started', 'task-00002', '10:20', null, 'porter'), ev('task.released', 'task-00002', '10:25', { reason: 'Needs a second person' }, 'porter'),
    ev('task.started', 'task-00002', '10:40', null, 'porter'), ev('task.completed', 'task-00002', '10:50', null, 'porter'), // wait 40, move 10
    ask('task-00003', '11:00', 'item-run'), ev('task.completed', 'task-00003', '11:10', null, 'porter'), // no "On my way"
    ask('task-00004', '12:00'), ev('task.started', 'task-00004', '12:10', null, 'porter'), // still open
  ];
  const k = porterRequestToDone(events, PERIOD);
  assert.deepEqual([k.value, k.n], [30, 3], 'the median from asked for to delivered is unchanged');
  assert.deepEqual(k.split, { wait: 22.5, doing: 17.5, n: 2, noStart: 1 });
  // Three jobs, under 10: no share, the longest instead.
  assert.deepEqual(k.overLimit, { limitMinutes: TRANSPORT_LIMIT_MINUTES, n: 3, over: 1, share: null, longest: 50 });
});

test(`#209 item 3, hand-checked: with ${SHARE_FROM} jobs or more the share over the example limit is shown`, () => {
  assert.equal(TRANSPORT_LIMIT_MINUTES, 30);
  assert.equal(SHARE_FROM, 10);
  // 12 jobs taking 5, 10, ... 60 minutes: 35 to 60 are over 30, so 6 of 12. Exactly 30 is not over.
  const events = [];
  for (let i = 1; i <= 12; i++) {
    const id = `task-${String(i).padStart(5, '0')}`;
    events.push(ask(id, '09:00'), ev('task.started', id, '09:01', null, 'porter'), ev('task.completed', id, hm(9 * 60 + 5 * i), null, 'porter'));
  }
  const k = porterRequestToDone(events, PERIOD);
  assert.deepEqual(k.overLimit, { limitMinutes: 30, n: 12, over: 6, share: 0.5, longest: 60 });
  assert.deepEqual(k.split, { wait: 1, doing: 31.5, n: 12, noStart: 0 });
  // Nothing delivered: nothing to show, and no share of nothing.
  assert.deepEqual(porterRequestToDone([], PERIOD).overLimit, { limitMinutes: 30, n: 0, over: 0, share: null, longest: null });
  assert.deepEqual(porterRequestToDone([], PERIOD).split, { wait: null, doing: null, n: 0, noStart: 0 });
});

test('#209 item 4, hand-checked: bed turnaround in two parts, waiting for a cleaner and cleaning; a clean done without "Start clean" is left out of the parts and counted', () => {
  const beds = new Map([['ward-a1-bed-01', 'ward-a1'], ['ward-a1-bed-02', 'ward-a1'], ['ward-a1-bed-03', 'ward-a1']]);
  const events = [
    ev('bed.vacated', 'ward-a1-bed-01', '10:00'), ev('bed.clean-started', 'ward-a1-bed-01', '10:20', null, 'cleaner'), ev('bed.cleaned', 'ward-a1-bed-01', '10:45', null, 'cleaner'), // 20 + 25
    ev('bed.vacated', 'ward-a1-bed-02', '11:00'), ev('bed.cleaned', 'ward-a1-bed-02', '12:15', null, 'cleaner'), // no start recorded
    ev('bed.vacated', 'ward-a1-bed-03', '13:00'), ev('bed.clean-started', 'ward-a1-bed-03', '13:40', null, 'cleaner'), ev('bed.cleaned', 'ward-a1-bed-03', '14:15', null, 'cleaner'), // 40 + 35
  ];
  const k = bedTurnaround(events, { ...PERIOD, beds });
  assert.deepEqual([k.value, k.n], [75, 3], 'the median from vacated to clean done is unchanged');
  assert.deepEqual(k.split, { wait: 30, doing: 30, n: 2, noStart: 1 });
});

test('#209 items 3 and 4: each definition says the two parts plainly; the limit is an example; turnaround makes no claim', () => {
  const by = Object.fromEntries(KPIS.map((k) => [k.id, k]));
  const t = by['porter-request-to-done'];
  assert.match(t.definition, /the wait for transport \(asked for to On my way\) and the move \(On my way to delivered\)/);
  assert.match(t.definition, /longer than 30 minutes from asked for to delivered \(an example limit, not a standard\)/);
  assert.match(t.definition, /fewer than 10 jobs.*the longest/i);
  assert.match(t.leavesOut, /delivered without On my way.*left out of the two parts/);
  const b = by['support-bed-turnaround'];
  assert.match(b.definition, /waiting for a cleaner \(vacated to Start clean\) and cleaning \(Start clean to clean done\)/);
  assert.match(b.definition, /makes no claim/);
  assert.match(b.leavesOut, /without Start clean.*left out of the two parts/);
});
