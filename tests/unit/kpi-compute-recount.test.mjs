// KPI registry recount (ospeli/ospeli#262, #302), written apart from the code under test.
// For every module pack KPI that has a counting function, a small hand-made synthetic event log is
// built here, and the expected number is worked out by hand in the comments beside it (never by
// calling the module's own functions). The registry must give that number for the chosen period.
// Edges: an empty period reads "No data" (value null), not 0, for medians and shares; events exactly
// on the period's start are in and exactly on its end are out; undone and corrected steps are left
// out; records of another module, unit, kind or place are left out; a KPI with no counting function
// reads "Not counted yet". The same log loaded into the core and read again after a reload (a new
// core over the same storage, as an offline reload does) gives the same numbers.
// Synthetic data only: made-up ids, no real place, person or figure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { KPI_REGISTRY, kpiReads } from '../../web/app/core/commands.js';
import { computeAt } from '../../web/app/core/kpi-registry.js';

const T = (s) => new Date(`${s}:00.000Z`).toISOString(); // 'YYYY-MM-DDTHH:MM' in UTC; the site is at UTC+0
const W1 = { since: T('2026-11-02T00:00'), until: T('2026-11-03T00:00') }; // one day
const W2 = { since: T('2026-11-02T00:00'), until: T('2026-11-04T00:00') }; // two days
const W7 = { since: T('2026-11-02T00:00'), until: T('2026-11-09T00:00') }; // one week (Mon to Mon)
const WS = { since: T('2026-11-02T07:00'), until: T('2026-11-03T07:00') }; // support: a day shift and a night shift
const WM = { since: T('2026-11-02T00:00'), until: T('2026-11-04T00:00') }; // meals: two whole dates
const WM7 = { since: T('2026-11-02T07:00'), until: T('2026-11-04T00:00') }; // meals: a period starting mid-morning

// A tiny example site (made up).
const ENTITIES = [
  { id: 'site-1', type: 'site', name: 'Example site', utcOffsetMinutes: 0 },
  { id: 'dept-op', type: 'department', name: 'Outpatients', parentId: 'site-1' },
  { id: 'ward-a1', type: 'ward', name: 'Ward A1', parentId: 'site-1' },
  { id: 'ward-a2', type: 'ward', name: 'Ward A2', parentId: 'site-1' },
  { id: 'ward-a3', type: 'ward', name: 'Ward A3', parentId: 'site-1' },
  { id: 'ward-m1', type: 'ward', name: 'Maternity one', parentId: 'site-1', unitType: 'maternity' },
  { id: 'ward-m2', type: 'ward', name: 'Maternity two', parentId: 'site-1', unitType: 'maternity' },
  { id: 'bed-a1-01', type: 'bed', name: 'Bed 1', parentId: 'ward-a1' },
  { id: 'bed-a1-02', type: 'bed', name: 'Bed 2', parentId: 'ward-a1' },
  { id: 'store-main', type: 'store', name: 'Main store', parentId: 'site-1' },
  { id: 'amb-1', type: 'asset', kind: 'vehicle', name: 'Vehicle 1', parentId: 'site-1' },
  { id: 'amb-2', type: 'asset', kind: 'vehicle', name: 'Vehicle 2', parentId: 'site-1' },
  { id: 'an-1', type: 'asset', kind: 'lab', name: 'Analyser 1', parentId: 'site-1' },
  { id: 'xr-1', type: 'asset', kind: 'imaging', name: 'X-ray room 1', parentId: 'site-1' },
];

// A log builder: events in the order written; finish() orders them by time (stable), numbers them
// 1, 2, 3 as the core does, and turns an { undoOf: event } reference into that event's seq.
function makeLog() {
  const list = [];
  const add = (type, subject, at, data = null) => { const e = { type, subject, actorRole: 'system', at, data }; list.push(e); return e; };
  return { add, list };
}
function finish(list) {
  const sorted = list.map((e, i) => [e, i]).sort((a, b) => (a[0].at < b[0].at ? -1 : a[0].at > b[0].at ? 1 : a[1] - b[1])).map((x) => x[0]);
  sorted.forEach((e, i) => { e.seq = i + 1; });
  return sorted.map((e) => ({ seq: e.seq, type: e.type, subject: e.subject, actorRole: e.actorRole, at: e.at, recordedAt: e.at,
    data: e.data && e.data.undoOf ? { seq: e.data.undoOf.seq } : e.data }));
}
const entry = (id) => { const e = KPI_REGISTRY.find((x) => x.id === id); assert.ok(e, `${id} is in the registry`); return e; };
const count = (id, events, w, entities = ENTITIES) => computeAt(entry(id), events, { since: w.since, until: w.until, now: w.until,
  offsetMinutes: 0, utcOffsetMinutes: 0, bedCount: entities.filter((e) => e.type === 'bed').length, entities });
const near = (got, want, what) => assert.ok(got != null && Math.abs(got - want) < 1e-6, `${what}: expected ${want}, got ${got}`);

// ======================================================================= critical care (window W1)
const cc = makeLog();
{
  const { add } = cc;
  const open = (code, at, service = 'ed', kind = 'critical-care-stay') => add('code.opened', code, T(at), { kind, service, source: 'referral' });
  open('pc-00007', '2026-10-31T00:00', 'ward');
  add('critcare.admitted', 'pc-00007', T('2026-10-31T01:00'), { bedId: 'ccu-bed-05' });
  open('pc-00006', '2026-11-01T10:00');
  add('critcare.admitted', 'pc-00006', T('2026-11-01T12:00'), { bedId: 'ccu-bed-04' });
  open('pc-00001', '2026-11-01T20:00');
  add('critcare.ready', 'pc-00006', T('2026-11-01T20:00'));
  add('critcare.ready', 'pc-00007', T('2026-11-01T22:00'));
  add('critcare.left', 'pc-00007', T('2026-11-02T00:00'), { destination: 'ward', wardId: 'ward-a1' }); // exactly at since: in
  add('critcare.admitted', 'pc-00001', T('2026-11-02T02:00'), { bedId: 'ccu-bed-01' });
  open('pc-00002', '2026-11-02T03:00', 'ward');
  add('critcare.admitted', 'pc-00002', T('2026-11-02T04:00'), { bedId: 'ccu-bed-02' });
  open('pc-00003', '2026-11-02T05:00', 'theatres');
  open('pc-00004', '2026-11-02T06:00');
  open('pc-00005', '2026-11-02T06:30');
  open('pc-00008', '2026-11-02T06:40', 'ed', 'maternity-stay'); // another kind of code: not a referral here
  add('critcare.admitted', 'pc-00008', T('2026-11-02T06:50'), { bedId: 'ccu-bed-06' }); // so this admission is not one
  add('critcare.referral-ended', 'pc-00004', T('2026-11-02T07:00'), { reason: 'not-needed' }); // not a capacity reason
  const mistake = add('critcare.admitted', 'pc-00005', T('2026-11-02T08:00'), { bedId: 'ccu-bed-03' });
  add('critcare.undone', 'pc-00005', T('2026-11-02T08:05'), { undoOf: mistake }); // undone: never admitted
  add('critcare.referral-ended', 'pc-00003', T('2026-11-02T09:00'), { reason: 'no-bed' });
  add('critcare.ready', 'pc-00001', T('2026-11-02T10:00'));
  add('critcare.bed-closed', 'ccu-bed-08', T('2026-11-02T12:00'), { reason: 'equipment' });
  add('critcare.left', 'pc-00002', T('2026-11-02T12:00'), { destination: 'ward', wardId: 'ward-a2' }); // no "ready" recorded
  add('critcare.left', 'pc-00001', T('2026-11-02T23:00'), { destination: 'ward', wardId: 'ward-a1' });
  add('critcare.left', 'pc-00006', T('2026-11-03T00:00'), { destination: 'ward', wardId: 'ward-a1' }); // exactly at until: out
}
// By hand, 2 Nov:
//   moves to a ward in the day: pc-00007 at 00:00 (ready 22:00 the day before: 2 h), pc-00002 at 12:00 (no ready),
//   pc-00001 at 23:00 (ready 10:00: 13 h); pc-00006 left at 00:00 on 3 Nov, outside.
//   step-down: median of 2 and 13 = 7.5 h, n 2, 1 with no ready.
//   out of hours (22:00 to 06:59): pc-00007 (00:00) and pc-00001 (23:00) of 3 moves -> 2 of 3.
//   turned away: pc-00003 (no bed) = 1; admitted in the day: pc-00001, pc-00002 (pc-00005 undone, pc-00008 not a referral) = 2 -> 1 of 3.
//   bed wait: pc-00001 20:00 -> 02:00 = 6 h, pc-00002 03:00 -> 04:00 = 1 h -> median 3.5 h, n 2.
//   occupancy: occupied bed-hours bed 1 02:00-23:00 = 21, bed 2 04:00-12:00 = 8, bed 4 all day = 24 -> 53;
//   open bed-hours 8 beds x 24 h = 192, less bed 8 closed from 12:00 (12 h) = 180. 53 of 180.
const CC = { ccStepDown: 7.5, ccOohNum: 2, ccOohDen: 3, ccAwayNum: 1, ccAwayDen: 3, ccBedWait: 3.5, ccOccNum: 53, ccOccDen: 180 };

test('critical care: each measure recounted by hand from a made-up day (undone admission, other code kinds and the period edges left out)', () => {
  const ev = finish(cc.list);
  const sd = count('critical-care.cc-step-down-delay', ev, W1);
  assert.equal(sd.status, 'counted');
  near(sd.value, CC.ccStepDown, 'step-down median hours');
  assert.equal(sd.detail.n, 2); assert.equal(sd.detail.noReady, 1);
  const ooh = count('critical-care.cc-out-of-hours', ev, W1);
  assert.deepEqual([ooh.numerator, ooh.denominator], [CC.ccOohNum, CC.ccOohDen], 'out-of-hours moves: 2 of 3');
  const away = count('critical-care.cc-turned-away', ev, W1);
  assert.deepEqual([away.numerator, away.denominator], [CC.ccAwayNum, CC.ccAwayDen], 'turned away: 1 of 3 (undone admission and the other kind left out)');
  const wait = count('critical-care.cc-bed-wait', ev, W1);
  near(wait.value, CC.ccBedWait, 'bed wait median hours'); assert.equal(wait.detail.n, 2);
  const occ = count('critical-care.cc-occupancy', ev, W1);
  near(occ.numerator, CC.ccOccNum, 'occupied bed-hours'); near(occ.denominator, CC.ccOccDen, 'open bed-hours');
});

// ======================================================================= patient feedback (window W7)
const fb = makeLog();
{
  const { add } = fb;
  const logged = (id, at, kind = 'complaint') => add('feedback.logged', id, T(at), { kind, channel: 'letter', serviceId: 'ward-a1', receivedAt: T(at) });
  logged('fb-00002', '2026-10-20T12:00');
  add('feedback.acknowledged', 'fb-00002', T('2026-10-21T09:00'), { channel: 'letter' });
  logged('fb-00003', '2026-10-21T08:00');
  logged('fb-00005', '2026-10-22T10:00');
  logged('fb-00007', '2026-10-23T09:00');
  logged('fb-00006', '2026-10-26T10:00');
  logged('fb-00001', '2026-10-28T09:00');
  logged('fb-00004', '2026-10-30T09:00', 'concern');
  logged('fb-00008', '2026-10-30T10:00', 'compliment');
  const act = (id, a, due, at) => add('feedback.action-agreed', id, T(at), { actionId: `${id}-${a}`, what: 'process', ownerRole: 'ward-nurse', dueAt: T(due) });
  act('fb-00002', 'a2', '2026-11-01T00:00', '2026-10-30T11:00'); // due before the period
  act('fb-00002', 'a1', '2026-11-05T12:00', '2026-10-30T11:00');
  act('fb-00004', 'a1', '2026-11-06T00:00', '2026-10-31T09:00'); // a concern's action counts
  act('fb-00008', 'a1', '2026-11-07T00:00', '2026-10-31T09:00'); // a compliment's does not
  act('fb-00001', 'a1', '2026-11-04T00:00', '2026-11-01T09:00');
  act('fb-00001', 'a2', '2026-11-09T00:00', '2026-11-01T09:00'); // due exactly at until: out
  add('feedback.acknowledged', 'fb-00003', T('2026-11-02T00:00'), { channel: 'letter' }); // exactly at since: in
  add('feedback.acknowledged', 'fb-00001', T('2026-11-02T09:00'), { channel: 'letter' });
  add('feedback.acknowledged', 'fb-00004', T('2026-11-02T10:00'), { channel: 'letter' }); // a concern: not in the complaint times
  add('feedback.replied', 'fb-00002', T('2026-11-03T12:00'), { channel: 'letter' });
  add('feedback.closed', 'fb-00005', T('2026-11-03T10:00'), { outcome: 'withdrawn' });
  add('feedback.replied', 'fb-00001', T('2026-11-03T21:00'), { channel: 'letter' });
  add('feedback.action-closed', 'fb-00001', T('2026-11-04T00:00'), { actionId: 'fb-00001-a1' });
  add('feedback.action-closed', 'fb-00004', T('2026-11-05T00:00'), { actionId: 'fb-00004-a1' });
  add('feedback.replied', 'fb-00003', T('2026-11-05T08:00'), { channel: 'letter' });
  add('feedback.action-closed', 'fb-00002', T('2026-11-06T00:00'), { actionId: 'fb-00002-a1' });
  add('feedback.acknowledged', 'fb-00006', T('2026-11-09T00:00'), { channel: 'letter' }); // exactly at until: out
}
// By hand, week of 2 Nov:
//   acknowledged in the week (complaints): fb-00003 21 Oct 08:00 -> 2 Nov 00:00 = 11.667 days; fb-00001 28 Oct 09:00 -> 2 Nov 09:00 = 5 days.
//     median 8.333 -> 8.3 (one decimal); 2 complaints.
//   replied in the week: fb-00002 14 days, fb-00001 6.5 days, fb-00003 15 days -> median 14.0; 3 complaints.
//   reply due in the week (10 working days): fb-00002 Tue 3 Nov 12:00 (replied 12:00: on time), fb-00003 Wed 4 Nov 08:00 (replied 5 Nov: late),
//     fb-00005 Thu 5 Nov (withdrawn, left out), fb-00007 Fri 6 Nov 09:00 (no reply: not on time); fb-00006 Mon 9 Nov 10:00 and fb-00001 11 Nov out.
//     1 of 3 -> 33%.
//   actions due in the week: fb-00001 a1 (closed at its due time: on time), fb-00002 a1 (closed a day late), fb-00004 a1 (concern, closed early) -> 2 of 3 = 67%.
const FB = { ack: 8.3, ackN: 2, resp: 14, respN: 3, onTime: 33, onTimeNum: 1, onTimeDen: 3, actions: 67, actionsNum: 2, actionsDen: 3 };

test('feedback: each measure recounted by hand (concerns and compliments, a withdrawn complaint and the period edges handled as defined)', () => {
  const ev = finish(fb.list);
  const ack = count('feedback.feedback-ack-time', ev, W7);
  assert.deepEqual([ack.value, ack.denominator], [FB.ack, FB.ackN]);
  const resp = count('feedback.feedback-response-time', ev, W7);
  assert.deepEqual([resp.value, resp.denominator], [FB.resp, FB.respN]);
  const on = count('feedback.feedback-responses-on-time', ev, W7);
  assert.deepEqual([on.value, on.numerator, on.denominator], [FB.onTime, FB.onTimeNum, FB.onTimeDen]);
  const acts = count('feedback.feedback-actions-closed', ev, W7);
  assert.deepEqual([acts.value, acts.numerator, acts.denominator], [FB.actions, FB.actionsNum, FB.actionsDen]);
});

// ======================================================================= pharmacy (window W7)
const rx = makeLog();
{
  const { add } = rx;
  const raised = (id, at, kind = 'discharge') => add('pharmacy.request-raised', id, T(at), { wardId: 'ward-a1', kind, priority: 'routine', items: 2, ...(kind === 'discharge' ? { planned: 'this-afternoon' } : {}) });
  const step = (id, s, at, data = null) => add(`pharmacy.request-${s}`, id, T(at), data);
  raised('rx-00005', '2026-11-01T09:00'); step('rx-00005', 'started', '2026-11-01T09:30'); step('rx-00005', 'checked', '2026-11-01T10:00');
  step('rx-00005', 'ready', '2026-11-02T00:00'); // exactly at since: in
  raised('rx-00001', '2026-11-02T09:00'); step('rx-00001', 'started', '2026-11-02T09:10'); step('rx-00001', 'checked', '2026-11-02T09:30');
  step('rx-00001', 'ready', '2026-11-02T10:00'); step('rx-00001', 'collected', '2026-11-02T10:40');
  raised('rx-00002', '2026-11-03T10:00'); step('rx-00002', 'started', '2026-11-03T10:20'); step('rx-00002', 'checked', '2026-11-03T10:50');
  step('rx-00002', 'ready', '2026-11-03T12:00'); step('rx-00002', 'collected', '2026-11-03T12:10');
  add('pharmacy.step-undone', 'rx-00002', T('2026-11-03T12:12'), { step: 'collected' }); // tapped by mistake
  step('rx-00002', 'collected', '2026-11-03T12:30');
  raised('rx-00003', '2026-11-04T19:00'); step('rx-00003', 'started', '2026-11-04T19:05'); step('rx-00003', 'checked', '2026-11-04T19:20');
  step('rx-00003', 'ready', '2026-11-04T19:50'); // raised outside the working day: not in the headline
  raised('rx-00004', '2026-11-05T09:00', 'ward-request'); step('rx-00004', 'started', '2026-11-05T09:15'); step('rx-00004', 'checked', '2026-11-05T09:30');
  step('rx-00004', 'ready', '2026-11-05T09:45');
  raised('rx-00007', '2026-11-06T09:00'); step('rx-00007', 'started', '2026-11-06T09:05'); step('rx-00007', 'checked', '2026-11-06T09:25');
  step('rx-00007', 'ready', '2026-11-06T09:55'); step('rx-00007', 'cancelled', '2026-11-06T10:30', { reason: 'discharge-postponed' }); // cancelled: out of all three
  raised('rx-00008', '2026-11-06T11:00'); step('rx-00008', 'started', '2026-11-06T11:10'); step('rx-00008', 'checked', '2026-11-06T11:30');
  step('rx-00008', 'ready', '2026-11-06T11:40');
  add('pharmacy.step-undone', 'rx-00008', T('2026-11-06T11:41'), { step: 'ready' });
  step('rx-00008', 'ready', '2026-11-06T12:20');
  raised('rx-00006', '2026-11-08T09:00'); step('rx-00006', 'started', '2026-11-08T09:10'); step('rx-00006', 'checked', '2026-11-08T09:20');
  step('rx-00006', 'ready', '2026-11-09T00:00'); // exactly at until: out
}
// By hand, week of 2 Nov:
//   discharge turnaround (raised in the working day, ready in the week, not cancelled): rx-00005 900, rx-00001 60, rx-00002 120,
//     rx-00008 80 (the undone Ready does not count) -> median of 60, 80, 120, 900 = 100 min. rx-00003 (19:00) shown apart; rx-00004 not discharge.
//   stage times (later step in the week): raised->started 10, 20, 5, 15, 10, 10 -> 10; started->checked 20, 30, 15, 15, 10, 20 -> 17.5;
//     checked->ready 840, 30, 70, 30, 15, 50 -> 40. The headline is the longest median: 40 min; 18 steps in all.
//   collection wait: rx-00001 40, rx-00002 30 (ready 12:00 -> collected again 12:30; the undone 12:10 is not used) -> 35 min.
const RX = { turnaround: 100, stage: 40, stageN: 18, collect: 35 };

test('pharmacy: each measure recounted by hand (undone steps, a cancelled request, ward requests and the period edges left out)', () => {
  const ev = finish(rx.list);
  assert.equal(count('pharmacy.discharge-turnaround', ev, W7).value, RX.turnaround);
  const st = count('pharmacy.stage-times', ev, W7);
  assert.deepEqual([st.value, st.detail.n], [RX.stage, RX.stageN]);
  assert.equal(count('pharmacy.collection-wait', ev, W7).value, RX.collect);
});

// ======================================================================= stores (window W7)
const so = makeLog();
{
  const { add } = so;
  const L = (...pairs) => pairs.map(([itemId, qty]) => ({ itemId, qty }));
  add('stock.received', 'store-main', T('2026-11-01T00:00'), { lines: L(['gloves-l', 20], ['gauze-swabs', 10]) });
  add('stock.level-set', 'ward-a1', T('2026-11-01T00:00'), { itemId: 'gloves-m', level: 20 });
  add('stock.received', 'ward-a1', T('2026-11-01T00:00'), { lines: L(['gloves-m', 10]) });
  add('stock.counted', 'ward-a1', T('2026-11-03T00:00'), { lines: L(['gloves-m', 0], ['gloves-l', 0]) }); // critical item at zero from here
  add('stock.received', 'ward-a1', T('2026-11-04T12:00'), { lines: L(['gloves-m', 5]) }); // ... to here: 1.5 days
  add('stock.received', 'ward-a2', T('2026-11-05T00:00'), { lines: L(['syringe-5', 4]) }); // held from 5 Nov: 4 days
  add('stock.stock-out-started', 'so-00001', T('2026-11-06T00:00'), { itemId: 'syringe-5', placeId: 'ward-a2', cause: 'Other' });
  add('stock.stock-out-ended', 'so-00001', T('2026-11-06T12:00'), { careAffected: false }); // declared: 0.5 day
  add('stock.stock-out-started', 'so-00002', T('2026-11-06T00:00'), { itemId: 'made-up-medicine', placeId: 'ward-a2', cause: 'Other' }); // not a supplies item
  // requests (raised by the ward, issued by the store)
  const req = (id, at, lines) => add('stock.requested', id, T(at), { placeId: 'ward-a1', fromPlaceId: 'store-main', lines: L(...lines) });
  const issue = (id, at, lines) => add('stock.issued', id, T(at), { lines: L(...lines) });
  req('req-00005', '2026-11-01T20:00', [['gloves-l', 1]]); issue('req-00005', '2026-11-02T00:00', [['gloves-l', 1]]); // raised before, issued at since
  req('req-00001', '2026-11-02T08:00', [['gloves-l', 5], ['gauze-swabs', 2]]); issue('req-00001', '2026-11-02T14:00', [['gloves-l', 5], ['gauze-swabs', 2]]);
  req('req-00002', '2026-11-03T08:00', [['gloves-l', 4]]); issue('req-00002', '2026-11-03T10:00', [['gloves-l', 2]]); issue('req-00002', '2026-11-04T08:00', [['gloves-l', 2]]);
  req('req-00003', '2026-11-04T08:00', [['gauze-swabs', 3], ['gloves-l', 3]]); issue('req-00003', '2026-11-04T09:00', [['gauze-swabs', 3]]);
  req('req-00004', '2026-11-05T08:00', [['gloves-l', 1]]); add('stock.request-cancelled', 'req-00004', T('2026-11-05T09:00'), { reason: 'Other' });
  req('req-00006', '2026-11-08T20:00', [['gloves-l', 1]]); issue('req-00006', '2026-11-09T00:00', [['gloves-l', 1]]); // issued exactly at until
  // orders
  const order = (id, at, lines) => add('stores.order-step', id, T(at), { step: 'requested', placeId: 'store-main', lines: L(...lines) });
  const ostep = (id, step, at, extra = {}) => add('stores.order-step', id, T(at), { step, ...extra });
  const receive = (id, at, lines) => add('stock.received', 'store-main', T(at), { lines: L(...lines), orderRef: id });
  order('ord-00005', '2026-10-25T00:00', [['gloves-l', 1]]); ostep('ord-00005', 'approved', '2026-10-25T06:00');
  order('ord-00001', '2026-11-01T00:00', [['gloves-l', 10]]); ostep('ord-00001', 'approved', '2026-11-01T06:00');
  order('ord-00002', '2026-11-02T00:00', [['gauze-swabs', 10]]); ostep('ord-00002', 'approved', '2026-11-02T01:00');
  order('ord-00003', '2026-11-03T00:00', [['gloves-l', 3]]); ostep('ord-00003', 'cancelled', '2026-11-03T02:00', { reason: 'Other' });
  receive('ord-00002', '2026-11-03T00:00', [['gauze-swabs', 5]]); // part
  receive('ord-00001', '2026-11-04T00:00', [['gloves-l', 10]]);
  order('ord-00004', '2026-11-05T00:00', [['gloves-l', 2]]);
  receive('ord-00004', '2026-11-06T00:00', [['gloves-l', 2]]); // received in full before the approval
  ostep('ord-00004', 'approved', '2026-11-07T00:00');
  receive('ord-00002', '2026-11-08T12:00', [['gauze-swabs', 5]]); // the rest
  receive('ord-00005', '2026-11-09T00:00', [['gloves-l', 1]]); // exactly at until: out
}
// By hand, week of 2 Nov:
//   stock-out rate (critical items only): gloves-m on ward A1 held all 7 days, nothing usable 3 Nov 00:00 -> 4 Nov 12:00 = 1.5 days;
//     syringe-5 on ward A2 held from 5 Nov = 4 days, declared out 0.5 day. 2.0 of 11 item-days = 18.18% -> 18.2.
//     (gloves-l and gauze are not critical items; the made-up medicine is not a supplies item.)
//   request wait (issued in full in the week): req-00005 4 h, req-00001 6 h, req-00002 24 h -> 6 h. req-00006 issued at until: out.
//   order cycle (received in full in the week): ord-00001 3 days, ord-00002 6.5 days, ord-00004 1 day (full at its receipt) -> 3.0 days.
//   fill rate (lines raised in the week, cancelled left out): req-00001 2 of 2, req-00002 1 of 1, req-00003 1 of 2, req-00006 1 of 1 = 5 of 6 = 83.3%.
const ST = { stockOut: 18.2, stockOutNum: 2, stockOutDen: 11, wait: 6, waitN: 3, cycle: 3, cycleN: 3, fill: 83.3, fillNum: 5, fillDen: 6 };

test('stores: each measure recounted by hand (non-critical items, other modules\' items, a cancelled request and order, the period edges)', () => {
  const ev = finish(so.list);
  const out = count('stores.stores-tracer-stock-out-rate', ev, W7);
  assert.deepEqual([out.value, out.numerator, out.denominator], [ST.stockOut, ST.stockOutNum, ST.stockOutDen]);
  const w = count('stores.stores-request-wait', ev, W7);
  assert.deepEqual([w.value, w.detail.n], [ST.wait, ST.waitN]);
  const c = count('stores.stores-order-cycle', ev, W7);
  assert.deepEqual([c.value, c.detail.n], [ST.cycle, ST.cycleN]);
  const f = count('stores.stores-fill-rate', ev, W7);
  assert.deepEqual([f.value, f.numerator, f.denominator], [ST.fill, ST.fillNum, ST.fillDen]);
});

// ======================================================================= support (windows WS, WM)
const sp = makeLog();
{
  const { add } = sp;
  // bed cleans (the bed board's own events)
  add('bed.vacated', 'bed-a1-02', T('2026-11-01T06:00'));
  add('bed.cleaned', 'bed-a1-02', T('2026-11-02T07:00')); // exactly at since: in (1500 min)
  add('bed.vacated', 'bed-a1-01', T('2026-11-02T08:00'));
  add('bed.clean-started', 'bed-a1-01', T('2026-11-02T08:20'));
  add('bed.cleaned', 'bed-a1-01', T('2026-11-02T09:00')); // 60 min
  add('bed.vacated', 'bed-a1-02', T('2026-11-02T10:00'));
  add('bed.cleaned', 'bed-a1-02', T('2026-11-02T10:30')); // 30 min, no start
  add('bed.vacated', 'bed-a1-01', T('2026-11-02T12:00'));
  add('patient.admitted', 'enc-000001', T('2026-11-02T12:10'), { bedId: 'bed-a1-01' }); // used again before a clean: left out
  add('bed.vacated', 'bed-a1-01', T('2026-11-02T14:00'));
  add('bed.cleaned', 'bed-a1-01', T('2026-11-03T07:00')); // exactly at until: out
  add('bed.vacated', 'ccu-bed-01', T('2026-11-02T15:00')); // not a bed of the hospital model: out
  add('bed.cleaned', 'ccu-bed-01', T('2026-11-02T15:05'));
  // transport jobs
  const ask = (id, kind, at) => add('task.requested', id, T(at), { kind, locationId: 'ward-a1', toLocationId: 'ward-a2', priority: 'routine', detail: null });
  ask('task-00005', 'patient-move', '2026-11-02T06:00'); add('task.started', 'task-00005', T('2026-11-02T06:30'));
  add('task.completed', 'task-00005', T('2026-11-02T07:00')); // exactly at since: in (60 min)
  ask('task-00001', 'patient-move', '2026-11-02T08:00'); add('task.started', 'task-00001', T('2026-11-02T08:05')); add('task.completed', 'task-00001', T('2026-11-02T08:25'));
  ask('task-00002', 'item-run', '2026-11-02T09:00'); add('task.completed', 'task-00002', T('2026-11-02T09:40'));
  ask('task-00003', 'room-clean', '2026-11-02T09:00'); add('task.completed', 'task-00003', T('2026-11-02T09:10')); // cleaning, not transport
  ask('task-00004', 'equipment-move', '2026-11-02T10:00'); add('task.cancelled', 'task-00004', T('2026-11-02T10:30'), { reason: 'Other' });
  ask('task-00006', 'patient-move', '2026-11-03T06:00'); add('task.completed', 'task-00006', T('2026-11-03T07:00')); // exactly at until: out
  // cleanliness audits
  const audit = (place, id, at, passed, failed) => add('support.audit-recorded', place, T(at), { auditId: id, riskCategory: 'high', passed, failed });
  audit('ward-a1', 'aud-00001', '2026-11-02T09:00', ['floor', 'bed-frame', 'bedside'], ['toilet']);
  audit('ward-a2', 'aud-00002', '2026-11-02T12:00', ['floor', 'floor', 'made-up-item'], ['bins']);
  audit('ward-a1', 'aud-00001', '2026-11-02T13:00', ['floor', 'bins', 'toilet'], []); // the same audit id again: ignored
  audit('ward-a3', 'aud-00004', '2026-11-02T14:00', ['floor'], ['floor']); // failed wins
  audit('ward-a1', 'aud-00003', '2026-11-03T07:00', ['floor'], []); // exactly at until: out
  // linen (the shared stock item)
  const L = (itemId, qty) => [{ itemId, qty }];
  add('stock.counted', 'ward-a1', T('2026-11-02T06:00'), { lines: L('bed-sheet', 10) });
  add('stock.received', 'store-main', T('2026-11-02T06:00'), { lines: L('bed-sheet', 100) }); // the store is not an area
  add('stock.counted', 'ward-a1', T('2026-11-02T10:00'), { lines: L('bed-sheet', 0) });
  add('stock.counted', 'ward-a3', T('2026-11-02T11:00'), { lines: L('syringe-10', 0) }); // another module's item
  add('stock.received', 'ward-a1', T('2026-11-02T12:00'), { lines: L('bed-sheet', 5) });
  add('stock.counted', 'ward-a1', T('2026-11-02T20:00'), { lines: L('bed-sheet', 5) });
  add('stock.counted', 'ward-a2', T('2026-11-02T21:00'), { lines: L('towel', 3) });
  // meals
  const meal = (ward, at, date, mealId, delivered, returned) => add('support.meals-recorded', ward, T(at), { date, meal: mealId, ordered: delivered, delivered, returned });
  meal('ward-a2', '2026-11-01T09:00', '2026-11-01', 'breakfast', 50, 50); // dated before
  meal('ward-a1', '2026-11-02T13:00', '2026-11-02', 'midday', 20, 4);
  meal('ward-a1', '2026-11-02T14:00', '2026-11-02', 'midday', 20, 2); // recorded again: the latest wins
  meal('store-main', '2026-11-02T14:00', '2026-11-02', 'midday', 10, 10); // not a ward or department
  meal('ward-a2', '2026-11-02T14:00', '2026-11-02', 'evening', 5, 9); // returned more than delivered: left out
  meal('ward-a1', '2026-11-03T19:00', '2026-11-03', 'evening', 10, 3);
  meal('ward-a2', '2026-11-04T09:00', '2026-11-04', 'breakfast', 40, 40); // dated after
}
// By hand, WS (2 Nov 07:00 to 3 Nov 07:00):
//   bed turnaround: cleans finished: bed 2 at 07:00 (1500 min), bed 1 at 09:00 (60), bed 2 at 10:30 (30) -> median 60, n 3.
//   transport: task-00005 60, task-00001 25, task-00002 40 -> median 40, n 3.
//   audit score: 3 of 4, 1 of 2 (repeat and made-up items ignored), 0 of 1 -> 4 of 7 = 57.14%.
//   linen: area-shifts: A1 day (zero 10:00-12:00: out), A1 night (not out), A2 night (from its first record at 21:00: not out) -> 1 of 3 = 33.3%.
// By hand, WM (dates 2 and 3 Nov): ward A1 midday 2 of 20 (latest), ward A1 evening 3 of 10 -> 5 of 30 = 16.67%.
// WM7 starts 2 Nov 07:00, so its dates are 3 Nov only (the first local midnight at or after the start): 3 of 10 = 30%.
const SP = { bed: 60, bedN: 3, porter: 40, porterN: 3, auditNum: 4, auditDen: 7, linenNum: 1, linenDen: 3, mealsNum: 5, mealsDen: 30, meals7Num: 3, meals7Den: 10 };

test('support: each measure recounted by hand (beds outside the model, cleaning jobs, repeat audits, other stock and the period edges left out)', () => {
  const ev = finish(sp.list);
  const bed = count('support.support-bed-turnaround', ev, WS);
  assert.deepEqual([bed.value, bed.detail.n], [SP.bed, SP.bedN]);
  assert.equal(bed.detail.leftOut.usedAgain, 1, 'the bed used again before its clean is counted apart');
  const p = count('support.porter-request-to-done', ev, WS);
  assert.deepEqual([p.value, p.detail.n], [SP.porter, SP.porterN]);
  const a = count('support.cleanliness-audit-score', ev, WS);
  assert.deepEqual([a.numerator, a.denominator], [SP.auditNum, SP.auditDen]); near(a.value, (100 * 4) / 7, 'audit score %');
  const l = count('support.linen-stock-outs', ev, WS);
  assert.deepEqual([l.numerator, l.denominator, l.detail.uncounted], [SP.linenNum, SP.linenDen, 0]); near(l.value, 100 / 3, 'linen %');
  const m = count('support.meal-waste', ev, WM);
  assert.deepEqual([m.numerator, m.denominator], [SP.mealsNum, SP.mealsDen]); near(m.value, (100 * 5) / 30, 'meal waste %');
  const m7 = count('support.meal-waste', ev, WM7);
  assert.deepEqual([m7.numerator, m7.denominator], [SP.meals7Num, SP.meals7Den]);
});

// ======================================================================= transfers (window W2)
const tr = makeLog();
{
  const { add } = tr;
  const asap = (id, at) => add('transfers.requested', id, T(at), { type: 'discharge', fromPlace: 'ward-a1', toOutside: 'home', needed: 'asap', mobility: 'walks', escort: 'none' });
  const booked = (id, at, forAt) => add('transfers.requested', id, T(at), { type: 'appointment', fromPlace: 'ward-a1', toOutside: 'other-hospital', needed: 'booked', bookedFor: T(forAt), mobility: 'wheelchair', escort: 'none' });
  const go = (id, steps) => { for (const [s, at] of steps) add(s === 'assigned' ? 'transfers.assigned' : `transfers.${s}`, id, T(at), s === 'assigned' ? { vehicle: 'amb-1' } : null); };
  asap('trf-00003', '2026-11-01T23:00');
  go('trf-00003', [['assigned', '2026-11-01T23:05'], ['arrived-pickup', '2026-11-01T23:30'], ['departed', '2026-11-02T00:00'], ['arrived-destination', '2026-11-02T00:40'], ['handed-over', '2026-11-02T01:00']]);
  asap('trf-00001', '2026-11-02T08:00');
  go('trf-00001', [['assigned', '2026-11-02T08:05'], ['arrived-pickup', '2026-11-02T08:20'], ['departed', '2026-11-02T08:30'], ['arrived-destination', '2026-11-02T09:00'], ['handed-over', '2026-11-02T09:10']]);
  asap('trf-00002', '2026-11-02T10:00');
  go('trf-00002', [['assigned', '2026-11-02T10:05'], ['arrived-pickup', '2026-11-02T10:30'], ['departed', '2026-11-02T11:00'], ['arrived-destination', '2026-11-02T11:20'], ['handed-over', '2026-11-02T11:50']]);
  asap('trf-00005', '2026-11-02T11:00'); go('trf-00005', [['assigned', '2026-11-02T11:05']]);
  add('transfers.cancelled', 'trf-00005', T('2026-11-02T11:30'), { reason: 'no-vehicle' });
  asap('trf-00006', '2026-11-02T12:00');
  go('trf-00006', [['assigned', '2026-11-02T12:05'], ['departed', '2026-11-02T12:30'], // out of order: ignored
    ['arrived-pickup', '2026-11-02T12:40'], ['departed', '2026-11-02T12:50'], ['arrived-destination', '2026-11-02T13:05'], ['handed-over', '2026-11-02T13:30']]);
  asap('trf-00004', '2026-11-03T20:00');
  go('trf-00004', [['assigned', '2026-11-03T20:05'], ['arrived-pickup', '2026-11-03T22:30'], ['departed', '2026-11-03T23:00'], ['arrived-destination', '2026-11-04T00:00'], ['handed-over', '2026-11-04T00:10']]);
  // booked journeys
  booked('trf-00017', '2026-11-01T12:00', '2026-11-02T00:00'); go('trf-00017', [['assigned', '2026-11-01T23:00'], ['arrived-pickup', '2026-11-02T00:15']]); // at since; arrived at the window's end: on time
  booked('trf-00010', '2026-11-01T12:00', '2026-11-02T09:00'); go('trf-00010', [['assigned', '2026-11-02T08:00'], ['arrived-pickup', '2026-11-02T09:10']]);
  booked('trf-00011', '2026-11-01T12:00', '2026-11-02T14:00'); go('trf-00011', [['assigned', '2026-11-02T13:00'], ['arrived-pickup', '2026-11-02T14:20']]); // late
  booked('trf-00012', '2026-11-01T12:00', '2026-11-02T15:00');
  add('transfers.delayed', 'trf-00012', T('2026-11-02T14:50'), { reason: 'patient-not-ready' }); // the ward's reason: left out
  booked('trf-00013', '2026-11-01T12:00', '2026-11-02T16:00'); go('trf-00013', [['assigned', '2026-11-02T15:00']]);
  add('transfers.delayed', 'trf-00013', T('2026-11-02T15:50'), { reason: 'no-vehicle' });
  go('trf-00013', [['arrived-pickup', '2026-11-02T16:10']]); // transport delay, still within the window: on time
  booked('trf-00015', '2026-11-01T12:00', '2026-11-03T10:00'); go('trf-00015', [['assigned', '2026-11-03T09:00']]); // never arrived: not on time
  booked('trf-00014', '2026-11-01T12:00', '2026-11-03T23:50'); // window closes after until: pending, out
  booked('trf-00016', '2026-11-01T12:00', '2026-11-04T00:00'); // exactly at until: out
  // vehicles
  add('transfers.vehicle-off-road', 'amb-1', T('2026-11-02T10:00'), { reason: 'fault' });
  add('transfers.vehicle-back', 'amb-1', T('2026-11-02T13:00'), { reason: 'repaired' });
  add('transfers.vehicle-off-road', 'amb-2', T('2026-11-03T18:00'), { reason: 'service' });
  add('transfers.vehicle-back', 'amb-2', T('2026-11-04T08:00'), { reason: 'service-done' });
  add('transfers.vehicle-off-road', 'amb-9', T('2026-11-02T08:00'), { reason: 'fault' }); // not a vehicle of the model
}
// By hand, 2 and 3 Nov:
//   transfer wait (asap, departed in the period): trf-00003 60, trf-00001 30, trf-00002 60, trf-00006 50 (the out-of-order departure ignored),
//     trf-00004 180 -> median of 30, 50, 60, 60, 180 = 60 min. trf-00005 cancelled.
//   on-time pickup (booked time in the period): trf-00017 on time, trf-00010 on time, trf-00011 late, trf-00013 on time (transport delay but
//     arrived in the window), trf-00015 not arrived -> 3 of 5 = 60%; trf-00012 left out (ward's reason), trf-00014 pending, trf-00016 out.
//   handover (handed over in the period): 20, 10, 30, 25 -> 22.5 min. vehicle time (arrived at destination in the period): 40, 30, 20, 15 -> 25 min.
//   fleet: 2 vehicles x 2 days x 12 scheduled hours = 48; out of service amb-1 10:00-13:00 (3 h), amb-2 18:00-19:00 on 3 Nov (1 h) -> 44 of 48 = 91.67%.
const TR = { wait: 60, waitN: 5, onTimeNum: 3, onTimeDen: 5, handover: 22.5, vehicle: 25, fleetNum: 44, fleetDen: 48 };

test('transfers: each measure recounted by hand (cancelled, out-of-order and requester-delayed journeys, unknown vehicles and the period edges)', () => {
  const ev = finish(tr.list);
  const w = count('transfers.transfer-wait', ev, W2);
  assert.deepEqual([w.value, w.detail.n], [TR.wait, TR.waitN]);
  const o = count('transfers.on-time-pickup', ev, W2);
  assert.deepEqual([o.numerator, o.denominator, o.value], [TR.onTimeNum, TR.onTimeDen, 60]);
  assert.equal(count('transfers.handover-time', ev, W2).value, TR.handover);
  assert.equal(count('transfers.vehicle-time', ev, W2).value, TR.vehicle);
  const f = count('transfers.fleet-availability', ev, W2);
  near(f.numerator, TR.fleetNum, 'in-service vehicle-hours'); near(f.denominator, TR.fleetDen, 'scheduled vehicle-hours');
  near(f.value, (100 * 44) / 48, 'fleet availability %');
});

// ======================================================================= clinics (window W7)
const cl = makeLog();
{
  const { add } = cl;
  const plan = (id, date, start, minutes, slotMinutes, { service = 'diabetes', sessionType = 'clinic', released = true } = {}) =>
    add('session.planned', id, T(`${date}T00:00`) < T('2026-10-27T00:00') ? T(`${date}T00:00`) : T('2026-10-27T00:00'),
      { sessionType, service, placeId: 'dept-op', date, start, minutes, slotMinutes, slotTypes: ['new'], runByRole: 'clinic-nurse', released });
  const book = (id, ses, slotTime, code, sessionType = 'clinic') => add('appointment.booked', id, T('2026-10-28T00:00'), { sessionId: ses, slotTime, code, slotType: 'new', sessionType, bookedFrom: 'referral' });
  const step = (id, s, at, data = null) => add(`appointment.${s}`, id, T(at), data);
  const referral = (code, at, service = 'diabetes') => {
    add('code.opened', code, T(at), { kind: 'outpatient-referral', service, placeId: 'dept-op', source: 'referral' });
    add('code.stage', code, T(at), { stage: 'referral.accepted' });
  };
  plan('ses-00007', '2026-11-01', '09:00', 30, 15); // before the period
  plan('ses-00008', '2026-11-02', '00:00', 30, 15); // starts exactly at since
  plan('ses-00001', '2026-11-02', '09:00', 60, 15);
  plan('ses-00002', '2026-11-03', '14:00', 60, 20, { service: 'eye' });
  plan('ses-00006', '2026-11-03', '10:00', 60, 30, { sessionType: 'home-visit' }); // another module's session type
  plan('ses-00003', '2026-11-04', '09:00', 60, 30);
  plan('ses-00004', '2026-11-05', '09:00', 60, 30, { released: false }); // not released for booking
  plan('ses-00005', '2026-11-09', '09:00', 60, 30, { service: 'eye' }); // exactly at until
  book('apt-00011', 'ses-00007', '09:00', 'pc-00211'); step('apt-00011', 'no-show', '2026-11-01T09:20', { reason: 'Did not arrive' }); add('session.held', 'ses-00007', T('2026-11-01T09:40'));
  book('apt-00012', 'ses-00008', '00:00', 'pc-00212');
  book('apt-00001', 'ses-00001', '09:00', 'pc-00201'); book('apt-00002', 'ses-00001', '09:15', 'pc-00202');
  book('apt-00003', 'ses-00001', '09:30', 'pc-00203'); book('apt-00004', 'ses-00001', '09:45', 'pc-00204');
  book('apt-00005', 'ses-00002', '14:00', 'pc-00205'); book('apt-00006', 'ses-00002', '14:20', 'pc-00206');
  book('apt-00010', 'ses-00006', '10:00', 'pc-00210', 'home-visit');
  book('apt-00007', 'ses-00003', '09:00', 'pc-00207'); book('apt-00008', 'ses-00004', '09:00', 'pc-00208'); book('apt-00009', 'ses-00005', '09:00', 'pc-00209');
  // referrals accepted (whole days before each first finished visit)
  referral('pc-00201', '2026-10-23T09:25'); referral('pc-00203', '2026-10-31T09:50'); referral('pc-00205', '2026-10-27T14:45', 'eye');
  referral('pc-00206', '2026-10-24T15:00', 'eye'); referral('pc-00208', '2026-10-31T08:50'); referral('pc-00212', '2026-11-01T00:10'); referral('pc-00202', '2026-10-20T09:00');
  step('apt-00004', 'cancelled', '2026-10-30T10:00', { by: 'patient', reason: 'Patient asked to cancel' }); // before the day: not due
  step('apt-00012', 'arrived', '2026-11-01T23:55'); step('apt-00012', 'called', '2026-11-02T00:05'); step('apt-00012', 'finished', '2026-11-02T00:10');
  add('session.held', 'ses-00008', T('2026-11-02T00:30'));
  step('apt-00001', 'arrived', '2026-11-02T08:55'); step('apt-00001', 'called', '2026-11-02T09:10');
  step('apt-00003', 'arrived', '2026-11-02T09:20'); step('apt-00001', 'finished', '2026-11-02T09:25');
  step('apt-00002', 'no-show', '2026-11-02T09:35', { reason: 'Did not arrive' });
  step('apt-00003', 'called', '2026-11-02T09:40'); step('apt-00003', 'finished', '2026-11-02T09:50');
  add('session.held', 'ses-00001', T('2026-11-02T10:10'));
  add('session.reduced', 'ses-00002', T('2026-11-03T08:00'), { removeSlotTimes: ['14:40'], reason: 'Staff short' });
  step('apt-00010', 'no-show', '2026-11-03T10:20', { reason: 'No answer at the door' }); add('session.held', 'ses-00006', T('2026-11-03T11:00'));
  step('apt-00005', 'arrived', '2026-11-03T13:50'); step('apt-00006', 'arrived', '2026-11-03T14:10');
  step('apt-00006', 'called', '2026-11-03T14:12'); step('apt-00006', 'step-undone', '2026-11-03T14:13', { undo: 'called', reason: 'Marked by mistake' });
  step('apt-00005', 'called', '2026-11-03T14:30'); step('apt-00005', 'finished', '2026-11-03T14:45');
  step('apt-00006', 'called', '2026-11-03T14:50'); step('apt-00006', 'finished', '2026-11-03T15:00');
  add('session.held', 'ses-00002', T('2026-11-03T15:05'));
  step('apt-00007', 'cancelled', '2026-11-04T08:00', { by: 'site', reason: 'Session cancelled or reduced' }); // on the day: still due
  add('session.cancelled', 'ses-00003', T('2026-11-04T08:00'), { reason: 'Staff short' });
  step('apt-00008', 'arrived', '2026-11-05T08:50'); step('apt-00008', 'seen-no-times', '2026-11-05T10:00');
  add('session.held', 'ses-00004', T('2026-11-05T10:05'));
}
// By hand, week of 2 Nov (clinic sessions only):
//   missed: due in the week: apt 12, 1, 2 (missed), 3, 5, 6, 7 (cancelled on the day), 8 -> 1 of 8. (apt 4 cancelled before the day,
//     apt 9 due at until, apt 11 before the week, apt 10 a home visit: all out.)
//   slot utilisation (held, released, started in the week): ses 8 1 of 2, ses 1 3 of 4 (the cancelled-before booking frees its slot),
//     ses 2 2 of 2 (after the reduction) -> 6 of 8. ses 4 not released, ses 3 cancelled.
//   start punctuality: ses 8 first call 5 min after start (on time), ses 1 10 min (on time), ses 2 30 min (late; the undone 14:12 call
//     does not count); ses 4 nobody called (seen, no times) -> 2 of 3.
//   clinic wait (arrived to called, called in the week): 10, 15, 20, 40, 40 (apt 6 from 14:10 to its real call 14:50) -> 20 min, n 5.
//   referral to first visit (first finished visit in the week): 10, 2, 7, 10, 5 (seen, no times: from arrival), 1 days -> median 6, n 6;
//     pc-00202 (missed) still waiting -> 1.
const CL = { missedNum: 1, missedDen: 8, utilNum: 6, utilDen: 8, punctNum: 2, punctDen: 3, wait: 20, waitN: 5, ref: 6, refN: 6, refWaiting: 1 };

test('clinics: each measure recounted by hand (an undone call, another session type, cancelled and unreleased sessions and the period edges)', () => {
  const ev = finish(cl.list);
  const m = count('clinics.missed-appointment-rate', ev, W7);
  assert.deepEqual([m.numerator, m.denominator], [CL.missedNum, CL.missedDen]);
  const u = count('clinics.slot-utilisation', ev, W7);
  assert.deepEqual([u.numerator, u.denominator], [CL.utilNum, CL.utilDen]);
  const p = count('clinics.clinic-start-punctuality', ev, W7);
  assert.deepEqual([p.numerator, p.denominator], [CL.punctNum, CL.punctDen]);
  const w = count('clinics.clinic-wait', ev, W7);
  assert.deepEqual([w.value, w.detail.n], [CL.wait, CL.waitN]);
  const r = count('clinics.referral-to-first-appointment', ev, W7);
  assert.deepEqual([r.value, r.detail.n, r.detail.waiting], [CL.ref, CL.refN, CL.refWaiting]);
});

// ======================================================================= maternity (window W1)
const mt = makeLog();
{
  const { add } = mt;
  const open = (code, at, unit = 'ward-m1') => { add('code.opened', code, T(at), { kind: 'maternity-stay', service: 'maternity-care', placeId: unit, source: 'walk-in' }); add('code.stage', code, T(at), { stage: 'assessment' }); };
  const to = (code, stage, at) => add('code.stage', code, T(at), { stage });
  const close = (code, reason, at) => add('code.closed', code, T(at), { reason });
  open('pc-00108', '2026-11-01T10:00'); to('pc-00108', 'postnatal', '2026-11-01T12:00'); // left assessment before the day
  open('pc-00103', '2026-11-01T23:00'); to('pc-00103', 'birthing-room', '2026-11-02T00:00'); // left exactly at since: in
  open('pc-00109', '2026-11-02T01:00'); to('pc-00109', 'postnatal', '2026-11-02T02:00'); close('pc-00109', 'Went home', '2026-11-02T05:00'); // never marked ready
  to('pc-00108', 'ready-home', '2026-11-02T06:00'); close('pc-00108', 'Went home', '2026-11-02T07:00');
  open('pc-00101', '2026-11-02T08:00'); to('pc-00101', 'birthing-room', '2026-11-02T08:45');
  open('pc-00102', '2026-11-02T09:00'); to('pc-00102', 'birthing-room', '2026-11-02T09:05'); to('pc-00102', 'assessment.back', '2026-11-02T09:08'); // a correction
  open('pc-00105', '2026-11-02T10:00'); close('pc-00105', 'Opened in error', '2026-11-02T10:20');
  to('pc-00102', 'birthing-room', '2026-11-02T10:30');
  open('pc-00106', '2026-11-02T11:00', 'ward-m2'); to('pc-00106', 'birthing-room', '2026-11-02T11:10'); // the other unit
  to('pc-00101', 'postnatal', '2026-11-02T12:00');
  open('pc-00107', '2026-11-02T12:00'); // still waiting
  open('pc-00110', '2026-11-02T20:00'); to('pc-00110', 'postnatal', '2026-11-02T21:00'); to('pc-00110', 'ready-home', '2026-11-02T22:00');
  to('pc-00101', 'ready-home', '2026-11-02T20:00'); close('pc-00101', 'Went home', '2026-11-02T22:30');
  open('pc-00104', '2026-11-02T23:30'); to('pc-00104', 'birthing-room', '2026-11-03T00:00'); // exactly at until: out
  close('pc-00110', 'Went home', '2026-11-03T00:00'); // exactly at until: out
  // neonatal care spaces, declared by a person
  const declare = (unit, at, open_, used) => add('maternity.capacity-declared', unit, T(at), { roomsOpen: 4, spacesOpen: open_, spacesInUse: used });
  declare('ward-m1', '2026-11-01T12:00', 4, 2);
  declare('ward-m1', '2026-11-02T06:00', 4, 4);
  declare('ward-m2', '2026-11-02T08:00', 10, 0); // the other unit
  declare('ward-m1', '2026-11-02T18:00', 2, 1);
}
// By hand, 2 Nov, the first maternity unit (ward-m1):
//   assessment wait (left assessment in the day): pc-00103 60, pc-00109 60, pc-00101 45, pc-00102 90 (the 09:05 move taken back
//     within 10 min is a correction), pc-00110 60 -> median 60, n 5. pc-00105 opened in error, pc-00106 other unit, pc-00104 at until, pc-00107 waiting.
//   ready to left (went home in the day): pc-00108 06:00 -> 07:00 = 60, pc-00101 20:00 -> 22:30 = 150 -> median 105, n 2; pc-00109 not marked ready.
//   care spaces: 00-06 2 of 4, 06-18 4 of 4, 18-24 1 of 2 -> in use 12 + 48 + 6 = 66 of 12 + ... open 24 + 48 + 12 = 84 -> 78.57% -> 78.6.
const MT = { wait: 60, waitN: 5, ready: 105, readyN: 2, notMarked: 1, occ: 78.6, occNum: 66, occDen: 84 };

test('maternity: each measure recounted by hand on the first unit (corrections, opened in error, the other unit and the period edges)', () => {
  const ev = finish(mt.list);
  const w = count('maternity.assessment-wait', ev, W1);
  assert.deepEqual([w.value, w.detail.n, w.detail.unitId], [MT.wait, MT.waitN, 'ward-m1']);
  const r = count('maternity.ready-to-left', ev, W1);
  assert.deepEqual([r.value, r.detail.n, r.detail.notMarked], [MT.ready, MT.readyN, MT.notMarked]);
  const o = count('maternity.care-space-occupancy', ev, W1);
  assert.deepEqual([o.value, o.numerator, o.denominator], [MT.occ, MT.occNum, MT.occDen]);
});

// ======================================================================= diagnostics (window W1)
const dx = makeLog();
{
  const { add } = dx;
  const req = (id, at) => add('diagnostics.request-made', id, T(at), { sourceId: 'ward-a1', testGroup: 'chemistry', urgency: 'routine' });
  const s = (id, what, at, data = null) => add(`diagnostics.${what}`, id, T(at), data);
  for (let i = 1; i <= 8; i++) req(`dx-0000${i}`, '2026-11-01T20:00');
  s('dx-00007', 'specimen-received', '2026-11-02T00:00'); // exactly at since: in
  s('dx-00001', 'specimen-received', '2026-11-02T08:00');
  s('dx-00002', 'specimen-rejected', '2026-11-02T09:00', { reason: 'unlabelled' });
  s('dx-00003', 'specimen-received', '2026-11-02T10:00'); s('dx-00003', 'specimen-rejected', '2026-11-02T11:00', { reason: 'unlabelled' }); // rejected after receipt
  s('dx-00004', 'specimen-received', '2026-11-02T11:00'); s('dx-00004', 'specimen-undone', '2026-11-02T11:02'); // receipt undone: never reached
  s('dx-00005', 'specimen-rejected', '2026-11-02T12:00', { reason: 'unlabelled' }); s('dx-00005', 'specimen-undone', '2026-11-02T12:01');
  s('dx-00005', 'specimen-received', '2026-11-02T12:10'); // rejection undone, then received
  s('dx-00008', 'request-cancelled', '2026-11-02T13:00', { reason: 'not-needed' });
  s('dx-00006', 'specimen-received', '2026-11-03T00:00'); // exactly at until: out
  // equipment
  add('diagnostics.equipment-down', 'xr-1', T('2026-11-01T20:00'), { reason: 'breakdown', backup: 'none' });
  add('diagnostics.equipment-up', 'xr-1', T('2026-11-02T03:00'));
  add('diagnostics.equipment-down', 'an-1', T('2026-11-02T06:00'), { reason: 'breakdown', backup: 'none' });
  add('diagnostics.equipment-up', 'an-1', T('2026-11-02T12:00'));
  add('diagnostics.equipment-down', 'an-1', T('2026-11-02T14:00'), { scope: 'part', reason: 'qc-failed', backup: 'none', testGroups: ['chemistry'] }); // partly down counts as in service
  add('diagnostics.equipment-up', 'an-1', T('2026-11-02T16:00'));
  add('diagnostics.equipment-down', 'amb-1', T('2026-11-02T06:00'), { reason: 'breakdown', backup: 'none' }); // not lab or imaging equipment
}
// By hand, 2 Nov:
//   rejection: reached the lab in the day: dx 7, 1, 2 (rejected), 3 (rejected after its receipt), 5 (rejection undone, received) = 5;
//     dx 4's receipt was undone, dx 8 cancelled, dx 6 at until -> 2 of 5 = 40%.
//   equipment: 2 assets x 24 h = 48; down: analyser 6 h, X-ray 3 h (from 00:00) -> 39 of 48 = 81.25% -> 81.3 (one decimal).
const DX = { rej: 40, rejNum: 2, rejDen: 5, eq: 81.3 };

test('diagnostics: each counted measure recounted by hand (undone receipt and rejection, cancelled request, non-lab assets, the edges)', () => {
  const ev = finish(dx.list);
  const r = count('diagnostics.specimen-rejection-rate', ev, W1);
  assert.deepEqual([r.value, r.numerator, r.denominator], [DX.rej, DX.rejNum, DX.rejDen]);
  assert.equal(count('diagnostics.equipment-availability', ev, W1).value, DX.eq);
});

// ======================================================================= facilities (window W1)
const fa = makeLog();
{
  const { add } = fa;
  const out = (id, utility, cause, from, to) => { add('facilities.outage-started', id, T(from), { utility, placeId: 'site-1', cause }); if (to) add('facilities.outage-ended', id, T(to), {}); };
  out('out-00002', 'water', 'outside-supply', '2026-11-01T22:00', '2026-11-02T02:00'); // 2 h inside
  out('out-00001', 'power', 'outside-supply', '2026-11-02T08:00', '2026-11-02T09:30'); // 1.5 h
  out('out-00003', 'power', 'planned-shutdown', '2026-11-02T10:00', '2026-11-02T12:00'); // planned: apart
  out('out-00004', 'power', 'equipment-fault', '2026-11-02T23:00', null); // still open: 1 h to until
  out('out-00005', 'power', 'outside-supply', '2026-11-03T00:00', '2026-11-03T01:00'); // exactly at until: out
  const waste = (id, at, stream, outcome, n) => add('facilities.waste-recorded', id, T(at), { placeId: 'site-1', stream, outcome, ...(outcome === 'collected' ? { containers: n } : { reason: 'did-not-come' }) });
  waste('wst-00005', '2026-11-02T00:00', 'general', 'collected', 2); // exactly at since: in
  waste('wst-00001', '2026-11-02T08:00', 'general', 'collected', 3);
  waste('wst-00002', '2026-11-02T09:00', 'infectious', 'missed');
  waste('wst-00006', '2026-11-02T10:00', 'sharps', 'collected', 7); // 7 is not on the pick list: left out
  waste('wst-00003', '2026-11-02T15:00', 'infectious', 'collected', 5);
  waste('wst-00004', '2026-11-03T00:00', 'sharps', 'collected', 20); // exactly at until: out
}
// By hand, 2 Nov: unplanned outage hours 2 + 1.5 + 1 = 4.5 (planned 2 h apart). Waste: 4 collections recorded, 1 missed = 25%;
// containers collected 2 + 3 + 5 = 10.
const FA = { hours: 4.5, planned: 2, missed: 25, missedNum: 1, missedDen: 4, containers: 10 };

test('facilities: each counted measure recounted by hand (planned shutdowns apart, an open outage to the end, off-list records, the edges)', () => {
  const ev = finish(fa.list);
  const h = count('facilities.utility-outage-hours', ev, W1);
  assert.deepEqual([h.value, h.detail.plannedHours], [FA.hours, FA.planned]);
  const m = count('facilities.waste-missed-share', ev, W1);
  assert.deepEqual([m.value, m.numerator, m.denominator], [FA.missed, FA.missedNum, FA.missedDen]);
  assert.equal(count('facilities.waste-containers', ev, W1).value, FA.containers);
});

// ======================================================================= across the registry
// Every counted module KPI has a hand recount above (a new counting function fails this until one is added).
const RECOUNTED = {
  'critical-care': ['cc-occupancy', 'cc-step-down-delay', 'cc-out-of-hours', 'cc-turned-away', 'cc-bed-wait'],
  feedback: ['feedback-ack-time', 'feedback-response-time', 'feedback-responses-on-time', 'feedback-actions-closed'],
  pharmacy: ['discharge-turnaround', 'stage-times', 'collection-wait'],
  stores: ['stores-tracer-stock-out-rate', 'stores-request-wait', 'stores-order-cycle', 'stores-fill-rate'],
  support: ['support-bed-turnaround', 'porter-request-to-done', 'cleanliness-audit-score', 'linen-stock-outs', 'meal-waste'],
  transfers: ['transfer-wait', 'on-time-pickup', 'handover-time', 'vehicle-time', 'fleet-availability'],
  clinics: ['missed-appointment-rate', 'slot-utilisation', 'referral-to-first-appointment', 'clinic-wait', 'clinic-start-punctuality'],
  maternity: ['assessment-wait', 'ready-to-left', 'care-space-occupancy'],
  diagnostics: ['specimen-rejection-rate', 'equipment-availability'],
  facilities: ['utility-outage-hours', 'waste-missed-share', 'waste-containers'],
};
const NOT_COUNTED = ['diagnostics.lab-turnaround', 'facilities.generator-load-test-compliance', 'facilities.generator-test-compliance'];

test('every module KPI with a counting function has a hand recount here; the ones without are exactly the three named', () => {
  const counted = KPI_REGISTRY.filter((e) => e.module !== 'core' && e.counted).map((e) => e.id).sort();
  const mine = Object.entries(RECOUNTED).flatMap(([m, ids]) => ids.map((k) => `${m}.${k}`)).sort();
  assert.deepEqual(counted, mine);
  assert.deepEqual(KPI_REGISTRY.filter((e) => e.module !== 'core' && !e.counted).map((e) => e.id).sort(), NOT_COUNTED);
  assert.equal(MODULE_PACKS.reduce((n, p) => n + (p.KPIS || []).length, 0), counted.length + NOT_COUNTED.length);
});

test('a KPI with no counting function reads "Not counted yet" with value null, even on a log full of its own events', () => {
  const ev = finish([...dx.list, ...fa.list]);
  for (const id of NOT_COUNTED) {
    for (const w of [W1, W7]) {
      const r = count(id, ev, w);
      assert.deepEqual([r.counted, r.status, r.text, r.value, r.numerator, r.denominator], [false, 'not-counted-yet', 'Not counted yet', null, null, null], id);
    }
  }
});

const isTotal = (e) => /^None \(a total/.test(e.outOf || '');
test('an empty log: every median and share reads "No data" (value null), never 0; a total reads 0 or no data', () => {
  // critical-care.cc-occupancy is checked on its own below (a named defect), so it is not counted twice here.
  for (const e of KPI_REGISTRY.filter((x) => x.module !== 'core' && x.counted && x.id !== 'critical-care.cc-occupancy')) {
    for (const w of [W1, W7]) {
      const r = count(e.id, [], w, []);
      assert.equal(r.counted, true, e.id);
      if (isTotal(e)) assert.ok(r.value === 0 || r.value === null, `${e.id} (a total): ${r.value}`);
      else assert.deepEqual([r.status, r.value, r.text], ['no-data', null, 'No data'], `${e.id} on an empty log reads ${r.value}`);
    }
  }
});

test('a quiet period inside a busy log: every event-based median and share reads "No data", never 0', () => {
  const all = finish([cc.list, fb.list, rx.list, so.list, sp.list, tr.list, cl.list, mt.list, dx.list, fa.list].flat());
  const quiet = { since: T('2026-09-01T00:00'), until: T('2026-09-08T00:00') }; // before any event
  // Time-weighted measures over things that exist (vehicles, analysers, beds) are counted over the hours they were there.
  const overHours = new Set(['transfers.fleet-availability', 'diagnostics.equipment-availability', 'critical-care.cc-occupancy']);
  for (const e of KPI_REGISTRY.filter((x) => x.module !== 'core' && x.counted && !isTotal(x) && !overHours.has(x.id))) {
    const r = count(e.id, all, quiet);
    assert.deepEqual([r.status, r.value], ['no-data', null], `${e.id} in a quiet week reads ${r.value}`);
  }
});

// ---- named reds: real defects found by this recount (kept red until fixed; never weakened) ----
test('DEFECT: every KPI whose unit is "%" reads on the 0 to 100 scale (critical care and clinics give a 0 to 1 fraction)', () => {
  // Hand values from the logs above: a reporting page reads value + unit, so 0.75 with unit "%" would show as "0.75%".
  const want = {
    'critical-care.cc-occupancy': [cc, W1, (100 * CC.ccOccNum) / CC.ccOccDen],
    'critical-care.cc-out-of-hours': [cc, W1, (100 * 2) / 3],
    'critical-care.cc-turned-away': [cc, W1, 100 / 3],
    'clinics.missed-appointment-rate': [cl, W7, 100 / 8],
    'clinics.slot-utilisation': [cl, W7, 75],
    'clinics.clinic-start-punctuality': [cl, W7, (100 * 2) / 3],
    // already on the 0 to 100 scale (control):
    'stores.stores-fill-rate': [so, W7, 83.3],
    'maternity.care-space-occupancy': [mt, W1, 78.6],
  };
  const wrong = [];
  for (const [id, [log, w, pct]] of Object.entries(want)) {
    assert.equal(entry(id).unit, '%', id);
    const r = count(id, finish(log.list), w);
    if (!(Math.abs(r.value - pct) < 0.051)) wrong.push(`${id}: ${r.value} (expected ${Math.round(pct * 10) / 10})`);
  }
  assert.deepEqual(wrong, [], `"%" KPIs not on the 0 to 100 scale:\n  ${wrong.join('\n  ')}`);
});

test('DEFECT: critical care occupancy on a site with no critical care record at all reads "No data", not 0%', () => {
  // The unit's eight beds are configuration in the module, so a hospital that never used the module still gets 0 of 192 bed-hours.
  const r = count('critical-care.cc-occupancy', [], W1, []);
  assert.deepEqual([r.status, r.value], ['no-data', null], `got status ${r.status}, value ${r.value}`);
});

// ---- the core: the same numbers through ctx.kpis, and again after a reload ----
const EXPECT = [
  ['critical-care.cc-step-down-delay', W1, CC.ccStepDown], ['critical-care.cc-bed-wait', W1, CC.ccBedWait],
  ['feedback.feedback-ack-time', W7, FB.ack], ['feedback.feedback-response-time', W7, FB.resp], ['feedback.feedback-responses-on-time', W7, FB.onTime], ['feedback.feedback-actions-closed', W7, FB.actions],
  ['pharmacy.discharge-turnaround', W7, RX.turnaround], ['pharmacy.stage-times', W7, RX.stage], ['pharmacy.collection-wait', W7, RX.collect],
  ['stores.stores-tracer-stock-out-rate', W7, ST.stockOut], ['stores.stores-request-wait', W7, ST.wait], ['stores.stores-order-cycle', W7, ST.cycle], ['stores.stores-fill-rate', W7, ST.fill],
  ['support.support-bed-turnaround', WS, SP.bed], ['support.porter-request-to-done', WS, SP.porter], ['support.cleanliness-audit-score', WS, (100 * 4) / 7],
  ['support.linen-stock-outs', WS, 100 / 3], ['support.meal-waste', WM, (100 * 5) / 30],
  ['transfers.transfer-wait', W2, TR.wait], ['transfers.on-time-pickup', W2, 60], ['transfers.handover-time', W2, TR.handover], ['transfers.vehicle-time', W2, TR.vehicle], ['transfers.fleet-availability', W2, (100 * 44) / 48],
  ['clinics.clinic-wait', W7, CL.wait], ['clinics.referral-to-first-appointment', W7, CL.ref],
  ['maternity.assessment-wait', W1, MT.wait], ['maternity.ready-to-left', W1, MT.ready], ['maternity.care-space-occupancy', W1, MT.occ],
  ['diagnostics.specimen-rejection-rate', W1, DX.rej], ['diagnostics.equipment-availability', W1, DX.eq],
  ['facilities.utility-outage-hours', W1, FA.hours], ['facilities.waste-missed-share', W1, FA.missed], ['facilities.waste-containers', W1, FA.containers],
  // run 7: the six "%" KPIs below were checked here by their counts only; their values on the 0 to 100 scale are the hand
  // numbers the DEFECT test above already expects, so every counted module KPI now has its value checked through ctx.kpis too.
  ['critical-care.cc-occupancy', W1, (100 * CC.ccOccNum) / CC.ccOccDen], ['critical-care.cc-out-of-hours', W1, (100 * CC.ccOohNum) / CC.ccOohDen],
  ['critical-care.cc-turned-away', W1, (100 * CC.ccAwayNum) / CC.ccAwayDen],
  ['clinics.missed-appointment-rate', W7, (100 * CL.missedNum) / CL.missedDen], ['clinics.slot-utilisation', W7, (100 * CL.utilNum) / CL.utilDen],
  ['clinics.clinic-start-punctuality', W7, (100 * CL.punctNum) / CL.punctDen],
];
const NUMDEN = [ // the % KPIs whose scale is in question are compared by their counts
  ['critical-care.cc-occupancy', W1, CC.ccOccNum, CC.ccOccDen], ['critical-care.cc-out-of-hours', W1, 2, 3], ['critical-care.cc-turned-away', W1, 1, 3],
  ['clinics.missed-appointment-rate', W7, 1, 8], ['clinics.slot-utilisation', W7, 6, 8], ['clinics.clinic-start-punctuality', W7, 2, 3],
];

test('the same hand numbers through the core\'s ctx.kpis on one log of every module, and again after a reload of the same storage', async () => {
  const adapter = new MemoryAdapter();
  const clock = () => new Date('2026-11-20T10:00:00.000Z');
  const core = await Core.open({ adapter, clock });
  await core.putEntities(ENTITIES, 'system', 'recount site');
  const all = finish([cc.list, fb.list, rx.list, so.list, sp.list, tr.list, cl.list, mt.list, dx.list, fa.list].flat());
  await core.appendEvents(all.map(({ type, subject, actorRole, at, data }) => ({ type, subject, actorRole, at, data })), 'system', 'recount log');
  const stored = await core.events();
  assert.deepEqual(stored.map((e) => [e.seq, e.type, e.subject, e.at]), all.map((e) => [e.seq, e.type, e.subject, e.at]), 'the core keeps the log as written, numbered the same');
  const read = async (c) => {
    const k = kpiReads(c);
    const out = {};
    for (const [id, w] of [...EXPECT, ...NUMDEN]) { const r = await k.get(id, w); out[`${id}@${w.since}`] = [r.status, r.value, r.numerator, r.denominator]; }
    for (const id of NOT_COUNTED) { const r = await k.get(id, W7); out[id] = [r.status, r.value]; }
    return out;
  };
  const before = await read(core);
  // A "%" value may be rounded to one decimal by its module (as stores and maternity are), so those allow 0.05.
  for (const [id, w, want] of EXPECT) {
    const got = before[`${id}@${w.since}`][1];
    if (entry(id).unit === '%') assert.ok(got != null && Math.abs(got - want) < 0.051, `${id} through ctx.kpis: expected ${want}, got ${got}`);
    else near(got, want, `${id} through ctx.kpis`);
  }
  for (const [id, w, n, d] of NUMDEN) { const [, , num, den] = before[`${id}@${w.since}`]; near(num, n, `${id} numerator`); near(den, d, `${id} denominator`); }
  for (const id of NOT_COUNTED) assert.deepEqual(before[id], ['not-counted-yet', null], id);
  // Reload: a new core over the same storage (what the app does when it opens again offline), nothing re-sent.
  const again = await Core.open({ adapter, clock });
  assert.equal(await again.eventCount(), all.length);
  assert.deepEqual(await read(again), before, 'the same numbers after the reload');
});

// ---- run 7: every KPI of every pack, by pack ----
test('every KPI of every pack is either recounted by hand above or named as not counted yet, pack by pack (42 KPIs, 39 counted, 3 not)', () => {
  // Read from the packs' own KPIS lists, not from the registry, so a KPI the registry dropped would show here.
  const notCounted = new Set(NOT_COUNTED);
  const missing = [];
  let all = 0;
  for (const p of MODULE_PACKS) {
    for (const k of p.KPIS || []) {
      all += 1;
      const id = `${p.id}.${k.id}`;
      const recounted = (RECOUNTED[p.id] || []).includes(k.id);
      if (recounted === notCounted.has(id)) missing.push(`${id} (${recounted ? 'both recounted and named not counted' : 'neither recounted nor named'})`);
      if (!KPI_REGISTRY.some((e) => e.id === id)) missing.push(`${id} (not in the registry)`);
    }
  }
  assert.deepEqual(missing, [], `pack KPIs with no hand recount:\n  ${missing.join('\n  ')}`);
  // The counts by hand from the ten packs on this branch: feedback 4, support 5, stores 4, facilities 5 (2 not counted),
  // transfers 5, clinics 5, diagnostics 3 (1 not counted), pharmacy 3, maternity 3, critical care 5 = 42; 39 counted.
  assert.equal(all, 42);
  assert.equal(Object.values(RECOUNTED).flat().length, 39);
  assert.equal(NOT_COUNTED.length, 3);
});
