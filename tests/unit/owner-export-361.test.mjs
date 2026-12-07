// Pilot pack P24 (ospeli/ospeli#361): export for the owner. One tap on the Data page saves the month
// (walks, clinic measures, actions) as one CSV file on the device.
// done_when: the export opens in a spreadsheet with the same totals as P18 (core/clinic-measures.js).
// Here: a synthetic month -> the CSV, read back as a spreadsheet reads it (UTF-8 byte order mark,
// quoted cells, commas and quotes inside cells, CRLF lines) -> per-site and both-sites figures equal
// clinicMeasures() for the same month. Synthetic data only: two fictional sites, patient codes never
// in the file (counts only), roles never people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clinicMeasures, NOT_ENOUGH_DATA } from '../../web/app/core/clinic-measures.js';
import { minWords } from '../../web/app/core/durations.js';
import { readLikeASpreadsheet } from './csv-read.mjs';
import { ownerExportCsv, OWNER_CSV_HEAD, MEASURE_ROWS, monthPeriod, monthsToOffer, ownerExportFileName, HELD_BACK } from '../../web/app/core/owner-export.js';

// Two fictional sites; names with a comma and quotes, so the quoting is tested.
const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A, north', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
  { id: 'site-b', type: 'site', name: 'The "B" site', utcOffsetMinutes: 0 },
  { id: 'room-b', type: 'department', name: 'Room B', parentId: 'site-b' },
];

function monthLog() {
  const ev = []; let n = 0; let apt = 0;
  const e = (type, subject, at, data = {}, actorRole = 'clinic-receptionist') => ev.push({ id: `e${++n}`, type, subject, at, actorRole, data });
  const at = (date, hhmmss) => `${date}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}.000Z`;
  const session = (id, place, date, start = '09:00') => e('session.planned', id, at(date, '07:00'), { sessionType: 'clinic', service: 'general-medicine', placeId: place, date, start, minutes: 120, slotMinutes: 15, runByRole: 'clinic-nurse' });
  const book = (ses, date, slotTime) => { const id = `apt-${String(++apt).padStart(5, '0')}`; e('appointment.booked', id, at(date, '07:30'), { sessionId: ses, slotTime, code: `pc-${String(apt).padStart(5, '0')}`, slotType: 'new' }); return id; };
  const seen = (ses, date, slot, arrived, called) => { const id = book(ses, date, slot); e('appointment.arrived', id, at(date, arrived)); e('appointment.called', id, at(date, called)); };
  // Site A, three days in November.
  session('ses-00001', 'room-a', '2026-11-03'); seen('ses-00001', '2026-11-03', '09:00', '08:50', '09:20'); seen('ses-00001', '2026-11-03', '09:15', '09:10', '09:50');
  e('appointment.no-show', book('ses-00001', '2026-11-03', '09:30'), at('2026-11-03', '09:50'));
  session('ses-00002', 'room-a', '2026-11-17'); seen('ses-00002', '2026-11-17', '09:00', '08:55', '09:04');
  const left = book('ses-00002', '2026-11-17', '09:15'); e('appointment.arrived', left, at('2026-11-17', '09:10'));
  e('appointment.cancelled', left, at('2026-11-17', '10:00'), { by: 'patient', reason: 'Left before being seen' });
  session('ses-00003', 'room-a', '2026-11-30', '14:00'); seen('ses-00003', '2026-11-30', '14:00', '13:59', '14:30:30');
  // Site B, two days in November.
  session('ses-00004', 'room-b', '2026-11-05'); seen('ses-00004', '2026-11-05', '09:00', '08:58', '09:06');
  e('appointment.no-show', book('ses-00004', '2026-11-05', '09:15'), at('2026-11-05', '09:40'));
  e('appointment.no-show', book('ses-00004', '2026-11-05', '09:30'), at('2026-11-05', '09:55'));
  session('ses-00005', 'room-b', '2026-11-20'); seen('ses-00005', '2026-11-20', '09:00', '09:00', '09:25');
  // Outside November: left out of the month's figures.
  session('ses-00006', 'room-a', '2026-10-31'); seen('ses-00006', '2026-10-31', '09:00', '08:00', '11:00');
  session('ses-00007', 'room-b', '2026-12-01'); e('appointment.no-show', book('ses-00007', '2026-12-01', '09:00'), at('2026-12-01', '09:30'));
  // Actions: one raised and done in November, one still open, one closed in October (left out), one whose typed title names a person.
  e('action.created', 'act-00001', at('2026-11-04', '10:00'), { title: 'Move the scale next to the front desk, then "check" it', ownerRole: 'outpatient-manager', dueDate: '2026-11-20', placeId: 'room-a' }, 'outpatient-manager');
  e('action.status', 'act-00001', at('2026-11-18', '10:00'), { status: 'done' }, 'outpatient-manager');
  e('action.created', 'act-00002', at('2026-11-21', '10:00'), { title: 'Open the second check-in window at 08:30', ownerRole: 'clinic-receptionist', placeId: 'room-b' }, 'outpatient-manager');
  e('action.created', 'act-00003', at('2026-10-02', '10:00'), { title: 'Old action', ownerRole: 'outpatient-manager' }, 'outpatient-manager');
  e('action.status', 'act-00003', at('2026-10-09', '10:00'), { status: 'dropped', reason: 'No longer needed' }, 'outpatient-manager');
  e('action.created', 'act-00004', at('2026-11-25', '10:00'), { title: 'Ask Dr. Placeholder about the rota', ownerRole: 'outpatient-manager' }, 'outpatient-manager');
  return ev;
}
const MAPS = [{ id: 'map-001', title: 'Clinic visit', walk: { id: 'w1' }, walks: [
  { id: 'w0', startedAt: '2026-10-30T09:00:00.000Z', finishedAt: '2026-10-30T09:30:00.000Z', steps: [{ waitSec: 600, workSec: 300 }] },
  { id: 'w1', startedAt: '2026-11-12T09:00:00.000Z', finishedAt: '2026-11-12T09:41:10.000Z', steps: [{ waitSec: 120, workSec: 180 }, { waitSec: 1500, workSec: 240 }, { waitSec: 60, workSec: 30, afterVisit: true }] },
  { id: 'w2', startedAt: '2026-11-26T15:00:00.000Z', finishedAt: '2026-11-26T15:20:00.000Z', clockMoved: true, steps: [{ waitSec: 400, workSec: 200 }] },
] }];
const OPTS = { events: monthLog(), entities: ENTITIES, maps: MAPS, month: '2026-11', madeAt: '2026-12-02T08:00:00.000Z' };
const SITE_WORDS = { 'site-a': 'Site A, north', 'site-b': 'The "B" site', both: 'Both sites' };

test('done_when (#361): the CSV read as a spreadsheet gives the same per-site and both-sites totals as P18 for the month', () => {
  const text = ownerExportCsv(OPTS);
  assert.equal(text.charCodeAt(0), 0xfeff, 'UTF-8 byte order mark, so a spreadsheet reads the file as UTF-8');
  const rows = readLikeASpreadsheet(text);
  assert.deepEqual(rows[0], OWNER_CSV_HEAD);
  assert.ok(rows.every((r) => r.length === OWNER_CSV_HEAD.length), 'every row has every column');
  const col = Object.fromEntries(OWNER_CSV_HEAD.map((h, i) => [h, i]));

  const { from, to } = monthPeriod('2026-11', 0);
  const p18 = clinicMeasures(OPTS.events, { from, to, entities: ENTITIES });
  const want = { 'site-a': p18.bySite['site-a'], 'site-b': p18.bySite['site-b'], both: p18.both };
  // The synthetic month is what it says: the figures are not empty, and October and December are out.
  assert.equal(p18.both.seen, 6); assert.equal(p18.both.missed, 3); assert.equal(p18.both.leftUnseen, 1);

  const measures = rows.filter((r) => r[col.Part] === 'Clinic measures');
  for (const [key, m] of Object.entries(want)) {
    const mine = measures.filter((r) => r[col.Site] === SITE_WORDS[key]);
    assert.equal(mine.length, MEASURE_ROWS.length, `${key}: one row per measure`);
    for (const { field, measure } of MEASURE_ROWS) {
      const r = mine.find((x) => x[col.Measure] === measure);
      assert.ok(r, `${key}: ${measure}`);
      assert.equal(r[col.Date], '2026-11');
      if (m[field] == null) { assert.equal(r[col.Value], ''); assert.equal(r[col['In words']], NOT_ENOUGH_DATA); continue; }
      assert.equal(Number(r[col.Value]), m[field], `${key}: ${measure} is the P18 figure`);
      if (field === 'waitToBeSeenMedianSec') assert.equal(r[col['In words']], minWords(m[field]), 'whole minutes, by the one rounding rule');
    }
  }
  // The sites add up to both sites, as a spreadsheet SUM would show.
  for (const { field, measure } of MEASURE_ROWS.filter((x) => x.field !== 'waitToBeSeenMedianSec')) {
    const sum = measures.filter((r) => r[col.Measure] === measure && r[col.Site] !== 'Both sites').reduce((n, r) => n + Number(r[col.Value]), 0);
    assert.equal(sum, Number(measures.find((r) => r[col.Measure] === measure && r[col.Site] === 'Both sites')[col.Value]), `${measure}: sites add up to both`);
  }
});

test('walks and actions of the month are in the file; times in seconds and whole minutes; nothing outside the month', () => {
  const rows = readLikeASpreadsheet(ownerExportCsv(OPTS));
  const col = Object.fromEntries(OWNER_CSV_HEAD.map((h, i) => [h, i]));
  const walks = rows.filter((r) => r[col.Part] === 'Walk');
  assert.deepEqual([...new Set(walks.map((r) => r[col.What]))], ['Clinic visit, walk 2', 'Clinic visit, walk 3'], 'the October walk is left out; numbers are the map’s own');
  const w2 = (m) => walks.find((r) => r[col.What] === 'Clinic visit, walk 2' && r[col.Measure] === m);
  assert.deepEqual([w2('Start to finish')[col.Value], w2('Start to finish')[col['In words']]], ['2470', '41 min']);
  assert.deepEqual([w2('Waiting')[col.Value], w2('Waiting')[col['In words']]], ['1620', '27 min'], 'the step after the visit is in no figure');
  assert.deepEqual([w2('Hands-on')[col.Value], w2('Hands-on')[col['In words']]], ['420', '7 min']);
  assert.equal(w2('Waiting')[col.Date], '2026-11-12');
  assert.equal(walks.find((r) => r[col.What] === 'Clinic visit, walk 3' && r[col.Measure] === 'Walk usable')[col.Value], 'clock moved back');

  const actions = rows.filter((r) => r[col.Part] === 'Action');
  assert.deepEqual(actions.map((r) => r[col.What].slice(0, 9)), ['act-00001', 'act-00002', 'act-00004'], 'the action closed in October is left out');
  const a1 = actions[0];
  assert.equal(a1[col.What], 'act-00001: Move the scale next to the front desk, then "check" it', 'commas and quotes survive');
  assert.deepEqual([a1[col.Site], a1[col.Measure], a1[col.Value], a1[col.Date]], ['Site A, north', 'Status', 'Done', '2026-11-04']);
  assert.match(a1[col['In words']], /^Owner: Outpatient manager\. Due 2026-11-20\. Done 2026-11-18\.$/);
  assert.equal(actions[1][col.Value], 'Open');
  assert.equal(actions[2][col.What], `act-00004: ${HELD_BACK}`, 'a typed title that may name a person is held back');
});

test('no patient code, and no person, is ever in the file; only roles and sites', () => {
  const text = ownerExportCsv(OPTS);
  assert.doesNotMatch(text, /pc-\d|apt-\d|ses-\d/, 'patients only as counts');
  assert.doesNotMatch(text, /Placeholder/);
});

test('a month with nothing in it still opens and says so plainly', () => {
  const rows = readLikeASpreadsheet(ownerExportCsv({ ...OPTS, month: '2026-08' }));
  const col = Object.fromEntries(OWNER_CSV_HEAD.map((h, i) => [h, i]));
  const both = rows.find((r) => r[col.Site] === 'Both sites' && r[col.Measure] === 'Wait to be seen, median');
  assert.equal(both[col['In words']], NOT_ENOUGH_DATA);
  assert.equal(rows.filter((r) => r[col.Part] === 'Walk' || r[col.Part] === 'Action').length, 0);
});

test('the month runs midnight to midnight in site time; the months offered and the file name', () => {
  const { from, to } = monthPeriod('2026-11', -240);
  assert.equal(new Date(from).toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(new Date(to).toISOString(), '2026-12-01T04:00:00.000Z');
  assert.deepEqual(monthPeriod('2026-12', 0).to, Date.parse('2027-01-01T00:00:00.000Z'));
  assert.deepEqual(monthsToOffer('2027-01-02T02:00:00.000Z', -240).map((m) => [m.month, m.words]),
    [['2027-01', 'January 2027 (so far)'], ['2026-12', 'December 2026'], ['2026-11', 'November 2026']]);
  assert.deepEqual(monthsToOffer('2027-01-01T02:00:00.000Z', -240).map((m) => m.month), ['2026-12', '2026-11', '2026-10'], 'still December at the site');
  assert.equal(ownerExportFileName('2026-11'), 'ospeli-month-2026-11.csv');
});

test('a cell a spreadsheet would run as a formula is kept as text', () => {
  const ev = [{ id: 'x1', type: 'action.created', subject: 'act-00009', at: '2026-11-02T10:00:00.000Z', actorRole: 'outpatient-manager', data: { title: '=SUM(A1:A9)', ownerRole: 'outpatient-manager' } }];
  const rows = readLikeASpreadsheet(ownerExportCsv({ ...OPTS, events: ev }));
  const a = rows.find((r) => r[0] === 'Action');
  assert.equal(a[2], "act-00009: =SUM(A1:A9)", 'the cell starts with the id, never with =');
});
