// Playbooks (X2), slice 1: adversarial tests for the one-page monthly report (ospeli/ospeli#289).
// Every figure below is hand-checked from a hand-built event log or from walks timed through the walk
// commands: ties, a wait over the month's end, a paused walk, an undone tap, repeated events, undo of
// a clinic step, unequal months, an empty month before records began, the site's own calendar east
// and west of UTC (and a change of clocks, left as a todo), the action's limits, and 20,000 events
// against a time budget. Synthetic data only: no real site, person or figure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError } from '../../web/app/core/commands.js';
import { walkRanges, walkRecords } from '../../web/app/core/walk.js';
import { UNDO_STEPS } from '../../web/app/core/slots.js';
import * as logic from '../../web/app/modules/playbooks/logic.js';

const END = '2026-12-04T18:00:00.000Z'; // 14:00 on 4 Dec on the example site (UTC-4)
const OFF = -240;
const PLACE = 'dept-outpatients';
const MGR = 'ops-manager';
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const val = (r, id) => r.now.values[id];
const before = (r, id) => r.before.values[id];

// ---- a hand-built clinic log ----
function log() {
  const ev = [];
  let n = 0;
  const planned = new Map();
  const e = (at, type, subject, data = null, role = 'clinic-receptionist') => { ev.push({ at, type, subject, actorRole: role, data }); return ev; };
  const api = {
    ev,
    e,
    session(date, placeId = PLACE, plannedAt = '2026-09-01T12:00:00Z') {
      n += 1; const id = `ses-${String(n).padStart(5, '0')}`;
      e(plannedAt, 'session.planned', id, { sessionType: 'clinic', service: 'eye', placeId, date, start: '09:00', minutes: 240, slotMinutes: 15, runByRole: 'clinic-nurse', released: true }, 'outpatient-manager');
      planned.set(id, plannedAt);
      return id;
    },
    // Booked an hour after the session was planned (never before it).
    book(id, sessionId, extra = {}) { return e(new Date(Date.parse(planned.get(sessionId)) + 3600e3).toISOString(), 'appointment.booked', id, { sessionId, sessionType: 'clinic', slotTime: '09:00', code: `pc-${id.slice(4)}`, slotType: 'new', ...extra }, 'booking-clerk'); },
    // arrived, called, finished at the given UTC times (null leaves the step out)
    visit(id, sessionId, arrived, called, finished) {
      api.book(id, sessionId);
      if (arrived) e(arrived, 'appointment.arrived', id);
      if (called) e(called, 'appointment.called', id);
      if (finished) e(finished, 'appointment.finished', id);
    },
    left(id, at) { return e(at, 'appointment.cancelled', id, { by: 'patient', reason: 'Left before being seen' }); },
    undo(id, at, undo) { return e(at, 'appointment.step-undone', id, { undo, reason: 'Marked by mistake' }); },
    feedback(id, at, kind = 'complaint', serviceId = PLACE) { return e(at, 'feedback.logged', id, { kind, channel: 'in-person', serviceId }, 'patient-liaison'); },
  };
  return api;
}
const report = (events, { month = '2026-11', maps = [], now = END, offsetMinutes = OFF, placeId = PLACE } = {}) => logic.buildReport(events, maps, { placeId, month, now, offsetMinutes });

// A walked map, hand-built in the shape the walk commands keep (core/walk.js recordFromWalk).
const walkMap = (id, { title = 'Clinic visit', finishedAt, steps, department = 'outpatients', today = null }) => ({
  id, title, walk: { id: `walk-${id.slice(4)}`, department, startedAt: finishedAt, finishedAt },
  today: today || steps.map((s, i) => ({ id: `${id}-s${i + 1}`, name: s.name })),
  walks: [{ id: `walk-${id.slice(4)}`, startedAt: finishedAt, finishedAt, steps: steps.map((s, i) => ({ stepId: `${id}-s${i + 1}`, waitSec: s.waitSec, workSec: 60, ...(s.waitNotSeenSec ? { waitNotSeenSec: s.waitNotSeenSec } : {}) })) }],
});

// ---- the site, for tests that go through the commands ----
async function site() {
  const time = { now: END };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(time.now) });
  await loadSyntheticHospital(core, { end: END, modules: false });
  const at = (iso) => { time.now = iso; };
  const tap = (n, input = {}) => runCommand(core, n, input, human(MGR));
  return { core, at, tap, time };
}
const named = (name, role) => ({ name, role, nameFrom: 'chosen', roleFrom: 'chosen' });

// ======================== longest wait ========================

test('longest wait, a tie between two clinic waits: the earlier call is named, whatever the order of the log', () => {
  const L = log();
  const s1 = L.session('2026-11-10'); const s2 = L.session('2026-11-05');
  // In the log first: 10 Nov, 30 min (13:00 to 13:30Z). Second: 5 Nov, 30 min. Both whole minutes.
  L.visit('apt-00001', s1, '2026-11-10T13:00:00Z', '2026-11-10T13:30:00Z', '2026-11-10T13:40:00Z');
  L.visit('apt-00002', s2, '2026-11-05T13:00:00Z', '2026-11-05T13:30:00Z', '2026-11-05T13:40:00Z');
  const r = report(L.ev);
  assert.equal(val(r, 'longest-wait'), 30);
  assert.equal(r.now.longest.appointmentId, 'apt-00002');
  assert.equal(r.now.longest.date, '2026-11-05');
});

test('longest wait, a tie between a clinic wait and a walk wait: the earlier one is named, as the definition says', () => {
  const L = log();
  const s = L.session('2026-11-20');
  L.visit('apt-00001', s, '2026-11-20T13:00:00Z', '2026-11-20T13:42:00Z', '2026-11-20T13:50:00Z'); // 42 min, called 20 Nov
  // A walk finished on 3 Nov with a wait of exactly 42 min (2520 s) before "Seen by a nurse".
  const maps = [walkMap('map-001', { finishedAt: '2026-11-03T15:00:00Z', steps: [{ name: 'Checked in', waitSec: 0 }, { name: 'Seen by a nurse', waitSec: 2520 }] })];
  const r = report(L.ev, { maps });
  assert.equal(val(r, 'longest-wait'), 42);
  assert.match(logic.kpiById('longest-wait').counts, /tie goes to the earlier one/);
  assert.equal(r.now.longest.from, 'walk', 'the walk (3 Nov) is earlier than the clinic call (20 Nov)');
  // And the other way round: the clinic call first, then the walk.
  const L2 = log();
  const s2 = L2.session('2026-11-02');
  L2.visit('apt-00001', s2, '2026-11-02T13:00:00Z', '2026-11-02T13:42:00Z', '2026-11-02T13:50:00Z');
  assert.equal(report(L2.ev, { maps }).now.longest.from, 'clinic');
});

test('longest wait, two equal waits on one walk and on two walks: the first step, then the earlier walk', () => {
  const maps = [
    walkMap('map-002', { title: 'Later walk', finishedAt: '2026-11-25T15:00:00Z', steps: [{ name: 'Bloods taken', waitSec: 1800 }, { name: 'Seen by a doctor', waitSec: 1800 }] }),
    walkMap('map-001', { title: 'Earlier walk', finishedAt: '2026-11-12T15:00:00Z', steps: [{ name: 'Weighed', waitSec: 600 }, { name: 'X-ray taken', waitSec: 1800 }, { name: 'Plaster on', waitSec: 1800 }] }),
  ];
  const w = logic.walkFigures(maps, { placeId: PLACE, ...logic.monthBounds('2026-11', OFF) });
  assert.equal(w.walks, 2);
  assert.equal(w.longest.minutes, 30);
  assert.equal(w.longest.title, 'Earlier walk');
  assert.equal(w.longest.step, 'X-ray taken', 'on one walk the first of two equal waits is named');
});

test('a clinic wait over the month\'s end belongs to the month the patient was called in (site\'s calendar)', () => {
  const L = log();
  const s = L.session('2026-10-31');
  // Arrived 23:50 on 31 Oct (03:50Z on 1 Nov), called 00:30 on 1 Nov (04:30Z): 40 min, November's.
  L.visit('apt-00001', s, '2026-11-01T03:50:00Z', '2026-11-01T04:30:00Z', '2026-11-01T04:45:00Z');
  const nov = report(L.ev);
  assert.equal(val(nov, 'longest-wait'), 40);
  assert.equal(val(nov, 'patients-seen'), 1);
  assert.equal(before(nov, 'longest-wait'), null, 'October has no call in it');
  const oct = report(L.ev, { month: '2026-10' });
  assert.equal(val(oct, 'longest-wait'), null);
  assert.equal(val(oct, 'patients-seen'), 0);
});

test('a walk over the month\'s end belongs to the month it finished in', () => {
  // Started 23:30 on 31 Oct, finished 00:40 on 1 Nov (04:40Z): a 50 min wait, November's.
  const maps = [walkMap('map-001', { finishedAt: '2026-11-01T04:40:00Z', steps: [{ name: 'Checked in', waitSec: 0 }, { name: 'Seen by a doctor', waitSec: 3000 }] })];
  assert.equal(val(report([], { maps }), 'longest-wait'), 50);
  assert.equal(val(report([], { maps, month: '2026-10' }), 'longest-wait'), null);
  // One second before midnight on the site: October's.
  const oct = [walkMap('map-001', { finishedAt: '2026-11-01T03:59:59Z', steps: [{ name: 'Seen by a doctor', waitSec: 3000 }] })];
  assert.equal(val(report([], { maps: oct, month: '2026-10' }), 'longest-wait'), 50);
  assert.equal(val(report([], { maps: oct }), 'longest-wait'), null);
});

test('a paused walk, timed through the commands: the wait is named "at least" its seen part, as the walk itself names it', async () => {
  const { core, at, tap } = await site();
  at('2026-11-20T14:00:00.000Z'); await tap('ospeli_walks_start', { title: 'Paused visit', department: 'outpatients', guidanceSeen: true });
  await tap('ospeli_walks_step_start', { offList: true });
  at('2026-11-20T14:03:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Checked in', 'Reception'));
  // 14:03 to 14:58 waiting (55 min), of which 14:10 to 14:30 not seen (paused): 35 min seen.
  at('2026-11-20T14:10:00.000Z'); await tap('ospeli_walks_pause');
  at('2026-11-20T14:30:00.000Z'); await tap('ospeli_walks_resume');
  at('2026-11-20T14:58:00.000Z'); await tap('ospeli_walks_step_start', { offList: true });
  at('2026-11-20T15:10:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Seen by a doctor', 'Doctor'));
  await tap('ospeli_walks_finish', {});
  at(END);
  const r = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  const f = r.figures.find((x) => x.id === 'longest-wait');
  assert.equal(f.value, 35);
  assert.equal(r.longestWait.now.atLeast, true);
  assert.equal(r.longestWait.now.text, 'at least 35 min');
  assert.match(r.longestWait.now.where, /before "Seen by a doctor"/);
  // The same as the walk's own result.
  const map = (await core.getMeta('process-maps')).maps.at(-1);
  const own = walkRanges(map.today, walkRecords(map)).walks[0].longest;
  assert.deepEqual(own.map((x) => [x.name, x.waitSec, !!x.atLeast]), [['Seen by a doctor', 2100, true]]);
});

test('an undone tap on a walk: the step started by mistake and taken back is in no wait', async () => {
  const { core, at, tap } = await site();
  at('2026-11-20T14:00:00.000Z'); await tap('ospeli_walks_start', { title: 'Visit with a slip', department: 'outpatients', guidanceSeen: true });
  await tap('ospeli_walks_step_start', { offList: true });
  at('2026-11-20T14:03:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Checked in', 'Reception'));
  at('2026-11-20T14:20:00.000Z'); await tap('ospeli_walks_step_start', { offList: true }); // by mistake
  at('2026-11-20T14:21:00.000Z'); assert.equal((await tap('ospeli_walks_undo')).undone, 'step-start');
  at('2026-11-20T14:58:00.000Z'); await tap('ospeli_walks_step_start', { offList: true });
  at('2026-11-20T15:10:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Seen by a doctor', 'Doctor'));
  await tap('ospeli_walks_finish', {});
  at(END);
  const r = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  // 14:03 to 14:58: 55 min, not 17 (to the slip) and not 37 (from it).
  assert.equal(r.figures.find((x) => x.id === 'longest-wait').value, 55);
  assert.equal(r.longestWait.now.atLeast, false);
});

test('a step a person marked afterwards as "after the visit" is never named, as in the walk\'s own result', async () => {
  const { core, at, tap } = await site();
  at('2026-11-20T14:00:00.000Z'); await tap('ospeli_walks_start', { title: 'Clinic visit and letter', department: 'outpatients', guidanceSeen: true });
  await tap('ospeli_walks_step_start', { offList: true });
  at('2026-11-20T14:03:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Checked in', 'Reception'));
  at('2026-11-20T14:58:00.000Z'); await tap('ospeli_walks_step_start', { offList: true }); // 55 min wait
  at('2026-11-20T15:10:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Seen by a doctor', 'Doctor'));
  at('2026-11-20T16:30:00.000Z'); await tap('ospeli_walks_step_start', { offList: true }); // 80 min after the visit
  at('2026-11-20T16:35:00.000Z'); await tap('ospeli_walks_step_done'); await tap('ospeli_walks_step_name', named('Clinic letter typed', 'Secretary'));
  const fin = await tap('ospeli_walks_finish', {});
  const mapId = fin.mapId || (await core.getMeta('process-maps')).maps.at(-1).id;
  // A person marks the letter as after the visit (the patient had gone home).
  await tap('ospeli_maps_step_update', { mapId, version: 'today', stepId: `${mapId}-s3`, afterVisit: true });
  at(END);
  const map = (await core.getMeta('process-maps')).maps.find((m) => m.id === mapId);
  const own = walkRanges(map.today, walkRecords(map)).walks[0].longest;
  assert.deepEqual(own.map((x) => [x.name, x.waitSec]), [['Seen by a doctor', 3300]], 'the walk\'s own result');
  const r = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  assert.equal(r.figures.find((x) => x.id === 'longest-wait').value, 55);
  assert.match(r.longestWait.now.where, /before "Seen by a doctor"/);
});

test('a clinic step undone by a person: the wait runs from the arrival to the real call', () => {
  const L = log();
  const s = L.session('2026-11-10');
  L.book('apt-00001', s);
  L.e('2026-11-10T13:05:00Z', 'appointment.arrived', 'apt-00001');
  L.e('2026-11-10T13:20:00Z', 'appointment.called', 'apt-00001'); // by mistake
  L.undo('apt-00001', '2026-11-10T13:21:00Z', 'called');
  L.e('2026-11-10T14:00:00Z', 'appointment.called', 'apt-00001'); // 55 min after arriving
  L.e('2026-11-10T14:10:00Z', 'appointment.finished', 'apt-00001');
  // An arrival marked on the wrong patient, undone; that patient then cancels before arriving.
  L.book('apt-00002', s);
  L.e('2026-11-10T13:06:00Z', 'appointment.arrived', 'apt-00002');
  L.undo('apt-00002', '2026-11-10T13:07:00Z', 'arrived');
  L.e('2026-11-10T13:30:00Z', 'appointment.cancelled', 'apt-00002', { by: 'patient', reason: 'Patient asked to cancel' });
  const r = report(L.ev);
  assert.equal(val(r, 'longest-wait'), 55);
  assert.equal(val(r, 'patients-seen'), 1);
  assert.equal(val(r, 'left-unseen'), 0, 'an arrival taken back is not an arrival');
  assert.equal(r.now.completeness.patientsCalled, 1);
});

// ======================== patients seen and left unseen ========================

test('repeated events count once: a double tap, a re-sent import, the same feedback logged twice', () => {
  const L = log();
  const s = L.session('2026-11-10');
  L.visit('apt-00001', s, '2026-11-10T13:00:00Z', '2026-11-10T13:10:00Z', '2026-11-10T13:20:00Z');
  L.e('2026-11-10T13:20:01Z', 'appointment.finished', 'apt-00001'); // double tap
  L.e('2026-11-10T13:00:00Z', 'appointment.arrived', 'apt-00001');  // replayed
  L.book('apt-00001', s);                                             // a second booking with the same id
  L.visit('apt-00002', s, '2026-11-10T13:05:00Z', null, null);
  L.left('apt-00002', '2026-11-10T14:00:00Z'); L.left('apt-00002', '2026-11-10T14:00:05Z');
  L.feedback('fb-00001', '2026-11-12T15:00:00Z'); L.feedback('fb-00001', '2026-11-12T15:00:00Z'); // the same record, logged twice
  L.feedback('fb-00002', '2026-11-13T15:00:00Z', 'compliment');
  const r = report(L.ev);
  assert.equal(val(r, 'patients-seen'), 1);
  assert.equal(val(r, 'left-unseen'), 1);
  assert.equal(val(r, 'longest-wait'), 10);
  assert.equal(val(r, 'feedback-received'), 2, 'fb-00001 is one item, however often its event comes');
  assert.deepEqual(r.now.feedback, { complaint: 1, concern: 0, compliment: 1, card: 0 });
});

test('a patient who left before being seen stays left: later steps on that appointment are ignored; a new visit counts as a visit', () => {
  const L = log();
  const s = L.session('2026-11-10'); const s2 = L.session('2026-11-17');
  L.visit('apt-00001', s, '2026-11-10T13:00:00Z', null, null);
  L.left('apt-00001', '2026-11-10T14:30:00Z');
  // Steps sent after the cancel (an edited import): ignored.
  L.e('2026-11-10T14:40:00Z', 'appointment.called', 'apt-00001'); L.e('2026-11-10T14:50:00Z', 'appointment.finished', 'apt-00001');
  // Undo of a closed visit is not a step that can be undone: ignored.
  L.undo('apt-00001', '2026-11-10T15:00:00Z', 'cancelled');
  // Rebooked and seen a week later: a second visit, counted as seen (visits, not people).
  L.book('apt-00002', s2, { rebookOf: 'apt-00001' });
  L.e('2026-11-17T13:00:00Z', 'appointment.arrived', 'apt-00002'); L.e('2026-11-17T13:15:00Z', 'appointment.called', 'apt-00002'); L.e('2026-11-17T13:30:00Z', 'appointment.finished', 'apt-00002');
  L.undo('apt-00002', '2026-11-17T13:31:00Z', 'finished'); // cannot be undone: ignored
  const r = report(L.ev);
  assert.equal(val(r, 'left-unseen'), 1);
  assert.equal(val(r, 'patients-seen'), 1);
  assert.equal(val(r, 'longest-wait'), 15, 'the call after the cancel is no wait');
  assert.equal(Object.hasOwn(UNDO_STEPS, 'finished') || Object.hasOwn(UNDO_STEPS, 'cancelled'), false, 'seen and left are closed: the core has no undo for them');
});

// ======================== before and after ========================

test('unequal months: February against January whole, and a running month against the same days, never past the month before\'s end', () => {
  const p = logic.periods('2026-02', { now: END, offsetMinutes: OFF });
  assert.equal(p.partial, false);
  assert.deepEqual([p.since, p.until], ['2026-02-01T04:00:00.000Z', '2026-03-01T04:00:00.000Z']);
  assert.deepEqual([p.previous.since, p.previous.until], ['2026-01-01T04:00:00.000Z', '2026-02-01T04:00:00.000Z']);
  // 30 March 14:00 on the site: February has only 28 days, so the same days stop at its end.
  const m = logic.periods('2026-03', { now: '2026-03-30T18:00:00.000Z', offsetMinutes: OFF });
  assert.equal(m.partial, true);
  assert.equal(m.previous.until, '2026-03-01T04:00:00.000Z');
  assert.match(m.previous.label, /February 2026, 1 to 28 February \(the same days\)/);
  // A leap year: 29 February is in.
  const leap = logic.periods('2028-03', { now: '2028-03-31T12:00:00.000Z', offsetMinutes: OFF });
  assert.match(leap.previous.label, /1 to 29 February/);
  // 31 December against November's 30 days.
  const dec = logic.periods('2026-12', { now: '2026-12-31T20:00:00.000Z', offsetMinutes: OFF });
  assert.equal(dec.previous.until, '2026-12-01T04:00:00.000Z');
  assert.match(dec.label, /1 to 31 December \(month so far\)/);
  // A patient seen on 30 November counts in the 31 December comparison, and not on 3 December.
  const L = log();
  const s = L.session('2026-11-30');
  L.visit('apt-00001', s, '2026-11-30T13:00:00Z', '2026-11-30T13:10:00Z', '2026-11-30T13:20:00Z');
  assert.equal(before(report(L.ev, { month: '2026-12', now: '2026-12-31T20:00:00.000Z' }), 'patients-seen'), 1);
  assert.equal(before(report(L.ev, { month: '2026-12', now: '2026-12-03T20:00:00.000Z' }), 'patients-seen'), 0);
});

test('the first minute of a month: the label never names the day before the month', () => {
  const p = logic.periods('2026-12', { now: '2026-12-01T04:00:00.000Z', offsetMinutes: OFF });
  assert.equal(p.partial, true);
  assert.doesNotMatch(p.label, /November/);
  assert.doesNotMatch(p.previous.label, /October/);
});

test('an empty month before: the report says there is nothing to compare, never "up 3 from 0"', () => {
  // The department's first records are in November: October has none at all.
  const L = log();
  const s = L.session('2026-11-10', PLACE, '2026-11-02T12:00:00Z');
  L.visit('apt-00001', s, '2026-11-10T13:00:00Z', '2026-11-10T13:25:00Z', '2026-11-10T13:40:00Z');
  L.visit('apt-00002', s, '2026-11-10T13:05:00Z', '2026-11-10T13:30:00Z', '2026-11-10T13:45:00Z');
  L.visit('apt-00003', s, '2026-11-10T13:10:00Z', null, null); L.left('apt-00003', '2026-11-10T14:00:00Z');
  L.feedback('fb-00001', '2026-11-12T15:00:00Z');
  const r = report(L.ev);
  assert.deepEqual(r.now.values, { 'longest-wait': 25, 'patients-seen': 2, 'left-unseen': 1, 'feedback-received': 1 });
  for (const k of logic.KPIS) {
    assert.equal(before(r, k.id), null, `${k.id}: nothing was recorded before, so there is no figure (not 0)`);
    assert.equal(logic.changeWords(val(r, k.id), before(r, k.id), k.unit), 'No figure before to compare', k.id);
  }
  // The guide never words a comparison with nothing.
  for (const s2 of logic.guideSuggestions(r)) assert.doesNotMatch(`${s2.text} ${s2.why}`, /null|undefined|NaN/);
  assert.equal(logic.guideSuggestions(r).some((x) => x.rule === 'left-unseen-up'), false);
});

test('an empty month: a site with no records at all reports no figure, no suggestion and no error', async () => {
  const { core } = await site();
  const r = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  for (const f of r.figures) {
    assert.equal(f.value, null, `${f.id}: no figure`);
    assert.equal(f.before, null, `${f.id}: no figure before`);
    assert.doesNotMatch(f.change, /\d|Up|Down|same/, `${f.id}: no comparison is worded: "${f.change}"`);
  }
  assert.equal(r.longestWait.now, null);
  assert.deepEqual(r.guide.suggestions, []);
  assert.deepEqual(r.completeness.now, { patientsCalled: 0, walks: 0, walksLeftOut: 0, feedback: 0 });
  // A month after records began with nothing in it is a real 0, not "no figure".
  const L = log();
  const s = L.session('2026-10-10');
  L.visit('apt-00001', s, '2026-10-10T13:00:00Z', '2026-10-10T13:10:00Z', '2026-10-10T13:20:00Z');
  const quiet = report(L.ev);
  assert.equal(val(quiet, 'patients-seen'), 0);
  assert.equal(before(quiet, 'patients-seen'), 1);
  assert.equal(val(quiet, 'longest-wait'), null);
});

// ======================== the site's own calendar ========================

test('month boundaries on the site\'s own calendar, east and west of UTC and on a half hour', () => {
  // UTC+10: 00:30 on 1 Nov is 14:30Z on 31 Oct.
  assert.equal(logic.monthOf('2026-10-31T14:30:00Z', 600), '2026-11');
  assert.equal(logic.monthOf('2026-10-31T13:59:59Z', 600), '2026-10');
  assert.deepEqual(logic.monthBounds('2026-11', 600), { since: '2026-10-31T14:00:00.000Z', until: '2026-11-30T14:00:00.000Z' });
  // UTC+5:30.
  assert.deepEqual(logic.monthBounds('2026-01', 330), { since: '2025-12-31T18:30:00.000Z', until: '2026-01-31T18:30:00.000Z' });
  // UTC-4 (the example site): 23:30 on 30 Nov is 03:30Z on 1 Dec, November's.
  assert.equal(logic.monthOf('2026-12-01T03:30:00Z', OFF), '2026-11');
  // A patient seen at 00:30 on 1 Nov in a UTC+10 site is November's, not October's.
  const L = log();
  const s = L.session('2026-11-01');
  L.visit('apt-00001', s, '2026-10-31T14:00:00Z', '2026-10-31T14:20:00Z', '2026-10-31T14:30:00Z');
  const r = report(L.ev, { offsetMinutes: 600 });
  assert.equal(val(r, 'patients-seen'), 1);
  assert.equal(val(r, 'longest-wait'), 20);
  assert.equal(val(report(L.ev, { month: '2026-10', offsetMinutes: 600 }), 'patients-seen'), 0);
  // The month offered as "this month" follows the site's calendar too.
  assert.equal(logic.monthsOffered('2026-11-30T14:30:00Z', 600)[0], '2026-12');
});

test('a change of clocks inside the month (summer time ends on 1 Nov 2026 in a UTC-5/-4 zone): November ends at midnight on the site', { todo: 'ospeli/ospeli#300: the site has one fixed UTC offset (utcOffsetMinutes); a site whose clocks change needs its time zone' }, async () => {
  // A site on New York time: -4 h until 02:00 on 1 Nov 2026, then -5 h. 23:30 on 30 Nov is 04:30Z on 1 Dec.
  const { core } = await site();
  const s = (await core.listEntities()).find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  await core.putEntity({ ...s, utcOffsetMinutes: -240, timeZone: 'America/New_York' }, 'coo');
  const L = log();
  const ses = L.session('2026-11-30');
  L.visit('apt-00001', ses, '2026-12-01T04:00:00Z', '2026-12-01T04:10:00Z', '2026-12-01T04:30:00Z');
  await core.appendEvents(L.ev, 'system', 'test log');
  const r = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  assert.equal(r.period.until, '2026-12-01T05:00:00.000Z', 'midnight at the start of 1 Dec on the site, at -5 h');
  assert.equal(r.figures.find((x) => x.id === 'patients-seen').value, 1, 'seen at 23:30 on 30 Nov on the site');
});

// ======================== the one typed action ========================

test('the action: at most 80 characters, at least 3, never only spaces; HTML is kept as plain text; ids of months that cannot be are refused', async () => {
  const { core } = await site();
  const make = (over = {}, role = MGR) => runCommand(core, 'ospeli_actions_create', {
    title: 'Open a second check-in desk', ownerRole: 'outpatient-manager', source: { kind: 'report', id: 'rep-202611' }, dueDate: '2026-12-31', placeId: PLACE, ...over }, human(role));
  const eighty = 'Move the check-in queue away from the door and add a second desk on clinic days..';
  assert.equal(eighty.length, 81);
  await assert.rejects(make({ title: eighty }), code('invalid-input'), '81 characters is refused');
  assert.equal((await make({ title: eighty.slice(0, 80) })).status, 'done');
  await assert.rejects(make({ title: 'ab' }), code('invalid-input'));
  await assert.rejects(make({ title: '     ' }), code('invalid-input'));
  // HTML in the title is kept exactly as typed (the screen shows it as text: see the browser test).
  const html = '<b>Fix</b> the desk & <i>queue</i>';
  await make({ title: html });
  const list = await runCommand(core, 'ospeli_actions_list', { sourceKind: 'report', sourceId: 'rep-202611', placeId: PLACE }, human('coo'));
  assert.ok(list.actions.some((a) => a.title === html));
  // The report's id is rep-YYYYMM of a real month: a 13th month, a short or long id is not a report.
  for (const id of ['rep-202613', 'rep-202600', 'rep-1', 'rep-2026110']) await assert.rejects(make({ title: 'Walk the visit again', source: { kind: 'report', id } }), code('invalid-input'), id);
});

test('an agent cannot create the action, only propose it; the proposal is checked again and a person accepts it', async () => {
  const { core } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, human('coo'));
  await runCommand(core, 'ospeli_agents_add', { name: 'helper', role: MGR, wards, days: 30 }, human('coo'));
  const bot = { type: 'agent', role: MGR, agent: 'helper' };
  const input = { title: 'Walk one clinic visit again', ownerRole: 'outpatient-manager', source: { kind: 'report', id: 'rep-202611' }, dueDate: '2026-12-31', placeId: PLACE };
  const p = await runCommand(core, 'ospeli_actions_create', input, bot);
  assert.equal(p.status, 'proposed');
  assert.equal((await core.events({ type: 'action.created' })).length, 0);
  // The agent cannot accept its own proposal.
  await assert.rejects(runCommand(core, 'ospeli_proposals_accept', { id: p.proposal.id }, bot));
  assert.equal((await core.events({ type: 'action.created' })).length, 0);
  // A name in an agent's title is refused before it is even queued.
  await assert.rejects(runCommand(core, 'ospeli_actions_create', { ...input, title: 'Ask Dr Smith to walk the visit' }, bot), code('invalid-input'));
  // A person accepts: one action, created by the person's role.
  await runCommand(core, 'ospeli_proposals_accept', { id: p.proposal.id }, human(MGR));
  const made = await core.events({ type: 'action.created' });
  assert.equal(made.length, 1);
  assert.equal(made[0].actorRole, MGR);
  assert.equal(made[0].data.title, 'Walk one clinic visit again');
});

// ======================== a very large month ========================

test('a very large month: 20,000 events read into the report within the time budget, figures hand-checked', async () => {
  const L = log();
  // 52 sessions of 100 patients in November (5,200 appointments, 4 or 5 events each: about 21,000).
  let n = 0; let seen = 0; let left = 0;
  for (let d = 0; d < 52; d += 1) {
    const day = 2 + (d % 28);
    const date = `2026-11-${String(day).padStart(2, '0')}`;
    const s = L.session(date);
    for (let i = 0; i < 100; i += 1) {
      n += 1; const id = `apt-${String(n).padStart(5, '0')}`;
      const t0 = Date.parse(`${date}T13:00:00Z`) + i * 60e3;
      const iso = (ms) => new Date(ms).toISOString();
      if (i % 10 === 9) { L.visit(id, s, iso(t0), null, null); L.left(id, iso(t0 + 50 * 60e3)); left += 1; continue; }
      // Waits of 5 to 44 minutes; one patient on day 17 waits 97 minutes.
      const wait = (d === 15 && i === 3) ? 97 : 5 + (i % 40);
      L.visit(id, s, iso(t0), iso(t0 + wait * 60e3), iso(t0 + (wait + 10) * 60e3)); seen += 1;
    }
  }
  for (let i = 0; i < 300; i += 1) L.feedback(`fb-${String(i + 1).padStart(5, '0')}`, `2026-11-${String(2 + (i % 28)).padStart(2, '0')}T15:00:00Z`, i % 3 ? 'compliment' : 'complaint');
  assert.ok(L.ev.length >= 20000, `${L.ev.length} events`);
  let t = performance.now();
  const r = report(L.ev);
  const pure = performance.now() - t;
  assert.deepEqual(r.now.values, { 'longest-wait': 97, 'patients-seen': seen, 'left-unseen': left, 'feedback-received': 300 });
  assert.equal(seen, 4680); assert.equal(left, 520);
  assert.ok(pure < 1500, `the report from 20,000 events took ${Math.round(pure)} ms (budget 1500 ms)`);
  // Through the command, as the page and an agent read it.
  const { core } = await site();
  await core.appendEvents(L.ev, 'system', 'test log');
  t = performance.now();
  const c = await runCommand(core, 'ospeli_playbooks_report', { month: '2026-11', departmentId: PLACE }, human(MGR));
  const cmd = performance.now() - t;
  assert.equal(c.figures.find((x) => x.id === 'patients-seen').value, 4680);
  assert.ok(cmd < 4000, `the command took ${Math.round(cmd)} ms (budget 4000 ms)`);
});
