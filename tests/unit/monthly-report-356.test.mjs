// Pilot pack P19 (ospeli/ospeli#356): the one-page monthly report. done_when: a synthetic month
// gives all five parts per site and for both sites (longest wait and where, before and after,
// patients seen, left before being seen, one sentence typed by a person); an empty month says "not
// recorded this month" for every part, never a 0. The sentence is a named command for managers only,
// people only, audited without its text. Synthetic data only: two fictional sites, patient codes,
// steps and roles; no person is named, timed or ranked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { monthlyReport, reportWords, defaultMonth, monthBounds, NOT_RECORDED, MONTH_NOTE_EVENT, MONTH_NOTE_MAX, BOTH, LONGEST_NAME, WAIT_SEEN_NAME } from '../../web/app/core/monthly-report.js';
import { runChart } from '../../web/app/modules/result-run.js';
import { walkRanges } from '../../web/app/core/walk.js';
import { minWords } from '../../web/app/core/durations.js';

const MIN = 60e3;
const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
  { id: 'site-b', type: 'site', name: 'Site B', utcOffsetMinutes: 0 },
  { id: 'room-b', type: 'department', name: 'Room B', parentId: 'site-b' },
];
const LIST = (id) => [
  { id: `${id}-s1`, name: 'Checked in at reception', role: 'Reception', wait: 0, work: 0, msg: false, par: false },
  { id: `${id}-s2`, name: 'Seen by a nurse', role: 'Nurse', wait: 0, work: 0, msg: false, par: false },
  { id: `${id}-s3`, name: 'Seen by a doctor', role: 'Doctor', wait: 0, work: 0, msg: false, par: false },
];
const WORK = [2, 7, 12]; // hands-on minutes per step
// A walked map, built as the walk records it: one record per walk, seconds only.
function map(id, title, walks, changeAfterWalk = null) {
  const list = LIST(id);
  const records = walks.map(([at, waits], k) => {
    const steps = list.map((s, i) => ({ stepId: s.id, waitSec: waits[i] * 60, workSec: WORK[i] * 60 }));
    const total = steps.reduce((n, s) => n + s.waitSec + s.workSec, 0);
    return { id: `walk-${id}-${k + 1}`, startedAt: at, finishedAt: new Date(Date.parse(at) + total * 1000).toISOString(), guidanceSeen: true, steps };
  });
  return { id, title, today: list, proposed: list, walk: { id: records[0].id, startedAt: records[0].startedAt }, walks: records, revision: 1, ...(changeAfterWalk ? { changeAfterWalk } : {}) };
}
const day = (d, hh = '10:00') => `2026-${d}T${hh}:00.000Z`;
// Site A: 2 walks in October and 4 in November weeks 1-2 before the change; 6 walks in weeks 3-4 after it.
const MAP_A = map('map-001', 'Clinic visit (Site A)', [
  [day('10-20'), [9, 24, 32]], [day('10-27'), [10, 25, 30]],
  [day('11-03'), [9, 24, 33]], [day('11-05'), [8, 23, 35]], [day('11-10'), [9, 26, 31]], [day('11-12'), [10, 22, 34]],
  [day('11-16'), [3, 11, 13]], [day('11-18'), [3, 10, 14]], [day('11-20'), [4, 11, 15]], [day('11-23'), [3, 12, 14]], [day('11-25'), [2, 11, 12]], [day('11-27'), [3, 10, 14]],
], 6);
// Site B: walked less often: 2 before the change and 1 after.
const MAP_B = map('map-002', 'Clinic visit (Site B)', [[day('11-04'), [5, 20, 25]], [day('11-11'), [5, 19, 24]], [day('11-24'), [5, 10, 12]]], 2);
const MAPS = [MAP_A, MAP_B];

function monthLog() {
  const E = [];
  let n = 0;
  const e = (type, subject, at, data = {}, actorRole = 'clinic-receptionist') => E.push({ id: `e${++n}`, type, subject, at, actorRole, data });
  const session = (id, place, date) => e('session.planned', id, `${date}T07:00:00.000Z`, { sessionType: 'clinic', service: 'general-medicine', placeId: place, date, start: '09:00', minutes: 120, slotMinutes: 15, runByRole: 'clinic-nurse' });
  let apt = 0;
  const book = (ses, slot, date) => { const id = `apt-${String(++apt).padStart(5, '0')}`; e('appointment.booked', id, `${date}T07:30:00.000Z`, { sessionId: ses, slotTime: slot, code: `pc-${String(apt).padStart(5, '0')}`, slotType: 'new' }); return id; };
  const seen = (ses, slot, date, arrived, called) => { const id = book(ses, slot, date); e('appointment.arrived', id, `${date}T${arrived}:00.000Z`); e('appointment.called', id, `${date}T${called}:00.000Z`); };
  // October (not this month): one patient seen at Site A.
  session('ses-00001', 'room-a', '2026-10-28'); seen('ses-00001', '09:00', '2026-10-28', '08:55', '09:05');
  // November, Site A: waits 30 and 20 min; one missed; one left before being seen.
  session('ses-00002', 'room-a', '2026-11-10');
  seen('ses-00002', '09:00', '2026-11-10', '08:50', '09:20');
  seen('ses-00002', '09:15', '2026-11-10', '09:10', '09:30');
  e('appointment.no-show', book('ses-00002', '09:30', '2026-11-10'), '2026-11-10T09:50:00.000Z');
  const left = book('ses-00002', '09:45', '2026-11-10'); e('appointment.arrived', left, '2026-11-10T09:40:00.000Z');
  e('appointment.cancelled', left, '2026-11-10T10:30:00.000Z', { by: 'patient', reason: 'Left before being seen' });
  // November, Site B: one patient, wait 10 min.
  session('ses-00003', 'room-b', '2026-11-11'); seen('ses-00003', '09:00', '2026-11-11', '08:55', '09:05');
  // The actions raised from the walks (P3): each names a place, so its map is read as that site's.
  e('action.created', 'act-00001', '2026-11-14T12:00:00.000Z', { title: 'Give each patient their own arrival time', ownerRole: 'outpatient-manager', sourceKind: 'walk', sourceId: 'map001-3', placeId: 'room-a' }, 'outpatient-manager');
  e('action.status', 'act-00001', '2026-11-15T12:00:00.000Z', { status: 'done' }, 'outpatient-manager');
  e('action.created', 'act-00002', '2026-11-15T12:00:00.000Z', { title: 'Call the next patient as soon as a room is free', ownerRole: 'clinic-nurse', sourceKind: 'walk', sourceId: 'map002-3', placeId: 'room-b' }, 'outpatient-manager');
  // The month's sentence, typed by a person, for both sites; a later one replaces an earlier one.
  e(MONTH_NOTE_EVENT, 'month-2026-11-both', '2026-12-01T09:00:00.000Z', { month: '2026-11', scope: BOTH, text: 'First draft.' }, 'outpatient-manager');
  e(MONTH_NOTE_EVENT, 'month-2026-11-both', '2026-12-01T09:05:00.000Z', { month: '2026-11', scope: BOTH, text: 'Book arrival times 10 minutes apart at both sites from 4 January.' }, 'outpatient-manager');
  return E;
}
const OPTS = { month: '2026-11', entities: ENTITIES, maps: MAPS };

test('done_when (#356): a synthetic month gives all five parts per site and for both sites', () => {
  const r = monthlyReport(monthLog(), OPTS);
  assert.equal(r.label, 'November 2026');
  assert.deepEqual(Object.keys(r.scopes).sort(), ['both', 'site-a', 'site-b']);
  const a = r.scopes['site-a']; const b = r.scopes['site-b']; const both = r.scopes.both;
  // 1. Longest wait on the month's walks: Site A's 10 November walks all name the doctor; the
  // longest of them 35 min. Site B: 25 min, on all 3. Both: Site A's, the longer.
  assert.deepEqual([a.longest.stepName, a.longest.walksOn, a.longest.walksInMonth, a.longest.maxSec, a.longest.mapId], ['Seen by a doctor', 10, 10, 35 * 60, 'map-001']);
  assert.equal(a.longest.words, '12 to 35 min before “Seen by a doctor”: the longest wait on all 10 walks of map “Clinic visit (Site A)” this month.');
  assert.deepEqual([b.longest.stepName, b.longest.walksOn, b.longest.maxSec], ['Seen by a doctor', 3, 25 * 60]);
  assert.equal(both.longest.mapId, 'map-001');
  // P18's median wait to be seen beside it, with its own name.
  assert.equal(a.waitToBeSeen.sec, 25 * 60); assert.equal(b.waitToBeSeen.sec, 10 * 60); assert.equal(both.waitToBeSeen.sec, 20 * 60);
  assert.equal(both.waitToBeSeen.words, '20 min, the median of 3 patients called in');
  assert.notEqual(LONGEST_NAME, WAIT_SEEN_NAME);
  // 2. Before and after: Site A, 6 walks after the mark all shorter than the middle line: the
  // walk chart's own rule calls it a shift. Site B: 1 walk after: not enough walks yet.
  assert.equal(a.change.length, 1);
  assert.deepEqual([a.change[0].verdict, a.change[0].dir, a.change[0].before, a.change[0].after, a.change[0].real], ['shift', 'down', 6, 6, true]);
  assert.match(a.change[0].words, /^A real change: the 6 walks after the mark all took less time than the middle line \(1 h 2\d min, the median of the 6 walks before the mark\)\.$/);
  assert.deepEqual(a.change[0].actions.map((x) => [x.title, x.status]), [['Give each patient their own arrival time', 'Done']]);
  assert.deepEqual([b.change[0].verdict, b.change[0].real, b.change[0].notEnough], ['not-yet', false, true]);
  assert.match(b.change[0].words, /^Not enough walks yet: 1 walk after the mark\. A real change needs 6 in a row/);
  assert.doesNotMatch(JSON.stringify(r), /improv/i, 'never "improved"');
  assert.equal(both.change.length, 2, 'both sites: each map with a mark');
  // The same verdict as the Result's chart for the same walks (one rule).
  const rg = walkRanges(MAP_A.today, MAP_A.walks);
  const pts = MAP_A.walks.map((w, k) => ({ at: w.startedAt, sec: rg.walks[k].elapsedSec }));
  assert.equal(runChart(pts, MAP_A.walks[6].startedAt).verdict, a.change[0].verdict);
  // 3 and 4. Seen, left before being seen and missed (P18), this month only.
  assert.deepEqual([a.seen.n, a.leftUnseen.n, a.missed.n], [2, 1, 1]);
  assert.deepEqual([b.seen.n, b.leftUnseen.n, b.missed.n], [1, 0, 0]);
  assert.deepEqual([both.seen.n, both.leftUnseen.n, both.missed.n], [3, 1, 1]);
  // 5. The sentence a person typed, the latest for that month and site set; none for Site A.
  assert.equal(both.note.text, 'Book arrival times 10 minutes apart at both sites from 4 January.');
  assert.equal(both.note.role, 'outpatient-manager');
  assert.equal(a.note, null);
  const w = reportWords(a);
  assert.equal(w.note, NOT_RECORDED);
  assert.equal(w.leftUnseen, '1 patient');
});

test('an empty month says "not recorded this month" for every part, never a 0', () => {
  const r = monthlyReport(monthLog(), { ...OPTS, month: '2026-09' });
  for (const [id, s] of Object.entries(r.scopes)) {
    for (const k of ['longest', 'waitToBeSeen', 'change', 'seen', 'leftUnseen', 'missed', 'note']) assert.equal(s[k], null, `${id}.${k}`);
    const w = reportWords(s);
    assert.deepEqual(w, { longest: NOT_RECORDED, waitToBeSeen: NOT_RECORDED, change: [NOT_RECORDED], seen: NOT_RECORDED, leftUnseen: NOT_RECORDED, missed: NOT_RECORDED, note: NOT_RECORDED });
    assert.doesNotMatch(JSON.stringify(w), /\b0\b/);
  }
  // October: one patient seen, no walk with a mark yet: walk parts are not recorded, the counts are.
  const oct = monthlyReport(monthLog(), { ...OPTS, month: '2026-10' }).scopes['site-a'];
  assert.equal(oct.seen.n, 1);
  assert.equal(oct.change, null, 'the mark comes in November: not in or before October');
  assert.equal(oct.longest.walksInMonth, 2);
});

test('the month is the site\'s own calendar month, and the default is the last full month with data', () => {
  const { from, to } = monthBounds('2026-11', -240);
  assert.equal(new Date(from).toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(new Date(to).toISOString(), '2026-12-01T04:00:00.000Z');
  assert.equal(defaultMonth(monthLog(), MAPS, '2026-12-03T12:00:00.000Z'), '2026-11');
  assert.equal(defaultMonth([], [], '2026-12-03T12:00:00.000Z'), '2026-11', 'no data: last month, which then says not recorded');
  assert.throws(() => monthlyReport([], { month: '2026-13' }));
});

test('a walked map no action ties to a site is counted under both sites only, and a site says so', () => {
  const lone = map('map-003', 'Clinic visit', [[day('11-05'), [5, 50, 10]]]);
  const r = monthlyReport(monthLog(), { ...OPTS, maps: [...MAPS, lone] });
  assert.equal(r.scopes.both.longest.mapId, 'map-003', '50 min before the nurse, on both sites');
  assert.equal(r.scopes['site-a'].longest.mapId, 'map-001');
  assert.equal(r.scopes['site-a'].unlinkedMaps, 1);
});

// ---- the commands ----
async function site() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-03T12:00:00.000Z') });
  for (const x of ENTITIES) await core.putEntity(x, 'system');
  await core.setMeta('process-maps', { maps: MAPS, guideOn: true, nextId: 3 });
  await core.appendEvents(monthLog().filter((x) => x.type !== MONTH_NOTE_EVENT).map(({ id, ...x }) => x), 'system');
  const run = (name, input, role) => runCommand(core, name, input, { type: 'human', role });
  return { core, run };
}
const code = (c) => (err) => err instanceof CommandError && err.code === c;

test('ospeli_clinics_month_report reads the five parts; the outpatient manager saves the sentence, audited without its text', async () => {
  const { core, run } = await site();
  const out = await run('ospeli_clinics_month_report', {}, 'outpatient-manager');
  assert.deepEqual(validate(commandByName('ospeli_clinics_month_report').output, out), []);
  assert.equal(out.month, '2026-11', 'the last full month with data');
  assert.equal(out.scopes.both.words.note, NOT_RECORDED);
  assert.equal(out.scopes.both.words.seen, '3 patients');
  const text = 'Book arrival times 10 minutes apart at both sites from 4 January.';
  const w = await run('ospeli_clinics_month_note_set', { month: '2026-11', site: 'both', text }, 'outpatient-manager');
  assert.deepEqual(validate(commandByName('ospeli_clinics_month_note_set').output, w), []);
  assert.equal((await run('ospeli_clinics_month_report', { month: '2026-11' }, 'clinic-receptionist')).scopes.both.words.note, text, 'anyone may read it');
  const audit = (await core.auditLog()).filter((x) => x.action === MONTH_NOTE_EVENT);
  assert.equal(audit.length, 1);
  assert.doesNotMatch(JSON.stringify(audit), /arrival times/, 'the audit holds the month and site set, never the text');
  await assert.rejects(run('ospeli_clinics_month_note_set', { month: '2026-11', site: 'both', text }, 'outpatient-manager'), code('conflict'), 'the same sentence twice');
});

test('attack: a non-manager role, an agent, hostile or personal text, a made-up site and unknown fields are refused; script text is kept as text', async () => {
  const { core, run } = await site();
  const n = await core.eventCount();
  const ok = { month: '2026-11', site: 'both', text: 'Open the second desk window at 08:15.' };
  for (const role of ['clinic-receptionist', 'clinic-nurse', 'booking-clerk', 'ward-nurse']) await assert.rejects(run('ospeli_clinics_month_note_set', ok, role), code('forbidden'), role);
  await assert.rejects(runCommand(core, 'ospeli_clinics_month_note_set', ok, { type: 'agent', agent: 'helper', role: 'outpatient-manager' }), (e) => e instanceof CommandError, 'an agent may not write it');
  for (const bad of [{ ...ok, text: 'x'.repeat(MONTH_NOTE_MAX + 1) }, { ...ok, text: 'Line one\nline two' }, { ...ok, text: '   ' }, { ...ok, text: 'Call 0123 456 7890 about it' },
    { ...ok, text: 'Ask Dr Sarah Jones to start earlier' }, { ...ok, site: 'site-zz' }, { ...ok, month: '2026-13' }, { ...ok, author: 'x' }]) {
    await assert.rejects(run('ospeli_clinics_month_note_set', bad, 'outpatient-manager'), code('invalid-input'), JSON.stringify(bad).slice(0, 80));
  }
  assert.equal(await core.eventCount(), n, 'nothing written');
  const script = '<script>alert(1)</script> <img src=x onerror=alert(2)>';
  await run('ospeli_clinics_month_note_set', { ...ok, text: script, notAName: true }, 'ops-manager');
  assert.equal((await run('ospeli_clinics_month_report', { month: '2026-11' }, 'coo')).scopes.both.words.note, script, 'kept exactly as typed: the screen puts it on as text');
});
