// ospeli/ospeli#442: after the Friday combine, the combining phone lists each phone's weekly file added
// this week (the site its visit taps are from, the roles that tapped, when the file was saved), one row
// per phone however often its file is added, and marks in mango a phone whose newest file was saved
// before the last clinic day. No name: roles and the site's own names only. No AI in any of it.
// Synthetic phones on clocks moved by hand; patient codes only; the own set-up's made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile, readWeekFile, weekFilesFor, weekFilesModel, WEEK_FILES_KEY } from '../../web/app/core/week-pool.js';

const WED = '2027-01-06'; const THU = '2027-01-07'; const FRI = '2027-01-08';
const lead = { type: 'human', role: 'outpatient-manager' };

// A phone set up the same way (Main site and Second site), on its own clock.
async function phone(day, hhmm = '07:00') {
  let t = Date.parse(`${day}T${hhmm}:00.000Z`);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (d, h) => { t = Date.parse(`${d}T${h}:00.000Z`); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const book = async () => {
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
    return (await as('booking-clerk')('ospeli_slots_book', { sessionId: await session(), slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  };
  const save = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  const add = (text) => addWeekFile(core, text, lead);
  return { core, as, at, book, save, add };
}

// The desk phone taps Arrived on Wednesday and saves its file that evening; the nurse phone taps Call
// in on Thursday and saves on Thursday evening.
async function deskAndNurse() {
  const A = await phone(WED);
  const a = await A.book();
  A.at(WED, '08:10'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: a, step: 'arrived' });
  A.at(WED, '17:05'); const fileA = await A.save();
  const B = await phone(THU);
  const b = await B.book();
  await B.core.appendEvents([{ type: 'appointment.called', subject: b, actorRole: 'clinic-nurse', at: `${THU}T08:40:00.000Z`, data: null }], 'clinic-nurse', 'call-in');
  B.at(THU, '17:30'); const fileB = await B.save();
  return { fileA, fileB };
}

test('done_when 1 (#442): after adding 2 files the combine lists both, with site, role and saved time; the same file again adds no row', async () => {
  const { fileA, fileB } = await deskAndNurse();
  assert.match(JSON.parse(fileA).phone, /^[0-9a-f]{8}$/, 'the weekly file carries the phone tag (a random label)');
  assert.notEqual(JSON.parse(fileA).phone, JSON.parse(fileB).phone, 'two phones, two tags');
  assert.equal(readWeekFile(fileA).savedAt, `${WED}T17:05:00.000Z`);

  const M = await phone(FRI, '16:00');
  assert.deepEqual((await weekFilesFor(M.core)).rows, [], 'no file added yet: no rows');
  assert.equal((await M.add(fileA)).ok, true);
  assert.equal((await M.add(fileB)).ok, true);
  let m = await weekFilesFor(M.core);
  assert.equal(m.rows.length, 2, JSON.stringify(m.rows));
  const [nurse, desk] = m.rows; // newest saved first
  assert.equal(desk.site, 'Main site'); assert.equal(desk.who, 'Clinic receptionist'); assert.equal(desk.saved, 'Wed 6 Jan, 17:05');
  assert.equal(nurse.site, 'Main site'); assert.equal(nurse.who, 'Clinic nurse'); assert.equal(nurse.saved, 'Thu 7 Jan, 17:30');

  const again = await M.add(fileA);
  assert.equal(again.ok, true);
  m = await weekFilesFor(M.core);
  assert.equal(m.rows.length, 2, 'the same file twice adds no row');
  assert.equal((await M.core.getMeta(WEEK_FILES_KEY, [])).length, 2, 'stored once per phone');
});

test('done_when 1 (#442): a newer file from the same phone replaces its row; an older one does not', async () => {
  const A = await phone(WED);
  const a = await A.book();
  A.at(WED, '08:10'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: a, step: 'arrived' });
  A.at(WED, '17:05'); const older = await A.save();
  A.at(FRI, '12:00'); const newer = await A.save();
  const M = await phone(FRI, '16:00');
  await M.add(newer); await M.add(older);
  const { rows } = await weekFilesFor(M.core);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].saved, 'Fri 8 Jan, 12:00', 'the newest file from that phone stands');
  assert.equal(rows[0].stale, false);
});

test('done_when 2 (#442): on Friday, a phone whose newest file is from Wednesday is marked (Thursday was a clinic day); the Thursday file is not', async () => {
  const { fileA, fileB } = await deskAndNurse();
  const M = await phone(FRI, '16:00');
  await M.add(fileA); await M.add(fileB);
  const m = await weekFilesFor(M.core);
  const desk = m.rows.find((r) => r.who === 'Clinic receptionist');
  const nurse = m.rows.find((r) => r.who === 'Clinic nurse');
  assert.ok(m.lastClinicDay >= THU, `last clinic day ${m.lastClinicDay}`);
  assert.equal(desk.stale, true, 'Wednesday file, later clinic day: marked');
  assert.equal(m.dayWords(desk.savedDay), 'Wed 6 Jan');
  assert.equal(nurse.stale, m.lastClinicDay > THU, 'the Thursday file is marked only if a later clinic day is known');
});

test('done_when 2 (#442): the model, with a Friday clock and a Wednesday file, marks it; with no later clinic day it does not', () => {
  const entities = [{ type: 'site', id: 's1', name: 'Main site', utcOffsetMinutes: 0 }];
  const rows = [{ key: 'aaaaaaaa', savedAt: `${WED}T17:05:00.000Z`, addedAt: `${FRI}T15:00:00.000Z`, sites: ['Main site'], roles: ['Clinic receptionist'], walks: 0, taps: 3 }];
  const thuTap = [{ type: 'appointment.arrived', subject: 'apt-1', at: `${THU}T09:00:00.000Z` }];
  const now = Date.parse(`${FRI}T16:00:00.000Z`);
  const marked = weekFilesModel({ rows, events: thuTap, entities, now });
  assert.equal(marked.rows[0].stale, true);
  assert.equal(marked.lastClinicWords, 'Thu 7 Jan');
  const wedOnly = weekFilesModel({ rows, events: [{ ...thuTap[0], at: `${WED}T09:00:00.000Z` }], entities, now });
  assert.equal(wedOnly.rows[0].stale, false, 'no clinic day after the file: not marked');
  const nextWeek = weekFilesModel({ rows, events: thuTap, entities, now: Date.parse('2027-01-11T09:00:00.000Z') });
  assert.equal(nextWeek.rows.length, 0, 'a file added last week is not listed on Monday');
});

test('done_when 3 (#442): no name in the rows or the file tag; the list needs no AI helper', async () => {
  const { fileA, fileB } = await deskAndNurse();
  const M = await phone(FRI, '16:00');
  await M.add(fileA); await M.add(fileB);
  const stored = await M.core.getMeta(WEEK_FILES_KEY, []);
  for (const r of stored) {
    assert.deepEqual(Object.keys(r).sort(), ['addedAt', 'key', 'roles', 'savedAt', 'sites', 'taps', 'walks']);
    assert.ok(r.sites.every((s) => ['Main site', 'Second site'].includes(s)), r.sites.join());
    assert.ok(r.roles.every((s) => ['Clinic receptionist', 'Clinic nurse'].includes(s)), r.roles.join());
  }
  for (const f of ['web/app/core/week-pool.js', 'web/app/modules/week-pool-card.js']) {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from ['"][^'"]*(agent|ai-|assist|llm)[^'"]*['"]/i, `${f} imports no AI helper`);
  }
});
