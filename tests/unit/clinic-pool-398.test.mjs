// ospeli/ospeli#398 and #404 (pilot pack, phones on their own): clinic queue taps from several phones
// combine on one phone. Each phone keeps its own taps; a clinic taps file carries them to another phone
// set up the same way, and adding it there only ever adds: each tap once (by its pooled id), the same
// visit booked on two phones read as one visit, nothing here changed or removed. A file from a phone set
// up differently is refused in plain words and nothing is changed. Until taps are combined, a phone
// not linked to a server says "this phone only" beside every "Both sites" figure and names whose taps
// it holds. Synthetic phones on clocks moved by hand; patient codes only; made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core, findIdentifierValues, findIdentifierFields } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { monthMeasures, ownerExport } from '../../web/app/core/owner-export.js';
import { deriveCodes } from '../../web/app/core/codes.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
import { clinicFileFrom, addClinicFile, readClinicFile, clinicScope, CLINIC_FILE_FORMAT, CLINIC_FILE_VERSION, CLINIC_REFUSED } from '../../web/app/core/clinic-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

// A phone set up the same way (the own setup's defaults: Main site and Second site), on its own clock.
async function phone({ sites, start = '07:00' } = {}) {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, { ...ownDefaults(), ...(sites ? { sites } : {}) }, { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  // Today's general medicine clinic at site k (1 or 2).
  const session = async (k) => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === `dept-own-${k}-consulting`).sessionId;
  // Book n new patients (codes opened here, in order) into site k's clinic from 08:00, every 15 min.
  const book = async (k, n) => {
    const ses = await session(k); const out = [];
    for (let i = 0; i < n; i++) {
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in', ...(i ? { again: true } : {}) });
      const slotTime = `08:${String(i * 15).padStart(2, '0')}`;
      const { appointmentId } = await as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime, code, slotType: 'new', bookedFrom: 'referral' });
      out.push({ code, appointmentId, slotTime });
    }
    return out;
  };
  const step = (appointmentId, s, hhmm, role) => { at(hhmm); return as(role)('ospeli_slots_step', { appointmentId, step: s }); };
  const save = async () => JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
  const add = (text) => addClinicFile(core, text, { type: 'human', role: 'outpatient-manager' });
  const measures = async () => clinicMeasures(await core.events(), { from: T('00:00'), to: `2026-11-11T00:00:00.000Z`, entities: await core.listEntities() });
  return { core, at, book, step, save, add, measures };
}
// A desk at site k: 3 arrivals and 3 call-ins, each wait a different length.
async function threeSeen(p, k) {
  p.at(`07:1${k}`); // each desk books at its own moment
  const list = await p.book(k, 3);
  const waits = [[`08:0${k}`, `08:2${k}`], [`08:1${k}`, `08:4${k}`], [`08:3${k}`, `09:1${k}`]];
  for (const [i, a] of list.entries()) {
    await p.step(a.appointmentId, 'arrived', waits[i][0], 'clinic-receptionist');
    await p.step(a.appointmentId, 'called', waits[i][1], 'clinic-receptionist');
  }
  return list;
}
const allEvents = async (core) => JSON.parse(JSON.stringify(await core.events()));

test('two phones set up the same way, 3 arrivals and 3 call-ins each at its own site: combined, "Both sites" counts 6 patients seen with no doubles; the same file again adds nothing', async () => {
  const A = await phone(); const B = await phone();
  await threeSeen(A, 1); await threeSeen(B, 2);
  // Alone, each phone counts only its own taps.
  assert.equal((await A.measures()).both.seen, 3);
  assert.equal((await B.measures()).both.seen, 3);
  const before = await allEvents(A.core);
  const fileB = await B.save();
  const res = await A.add(fileB);
  assert.equal(res.ok, true, res.words);
  assert.ok(res.added > 0);
  const m = await A.measures();
  assert.equal(m.both.seen, 6, 'Both sites: 6 patients seen');
  assert.equal(m.bySite['site-own-1'].seen, 3);
  assert.equal(m.bySite['site-own-2'].seen, 3);
  // P1 to P3 were opened on each phone for other visits: maybe two people each, so the list says to check.
  assert.deepEqual([...deriveCodes(await A.core.events()).codes.values()].map((c) => c.clash), [true, true, true]);
  // Adding only adds: every event that was here is here as it was, in its place.
  const after = await allEvents(A.core);
  assert.deepEqual(after.slice(0, before.length), before, 'nothing here changed or removed');
  // The same file again adds nothing.
  const again = await A.add(fileB);
  assert.equal(again.ok, true);
  assert.equal(again.added, 0);
  assert.match(again.words, /^0 new clinic taps, \d+ already here\. Nothing was changed\.$/);
  assert.equal((await A.core.events()).length, after.length);
  assert.equal((await A.measures()).both.seen, 6);
  // B takes A's combined file: B's own taps come back as already here, A's are added once.
  const back = await B.add(await A.save());
  assert.equal(back.ok, true, back.words);
  assert.equal((await B.measures()).both.seen, 6, 'no doubles from a file that holds B\'s own taps');
  assert.equal((await B.add(await A.save())).added, 0);
  // A manager's phone set up later that day, with no taps of its own, takes both files, in either order, more than once.
  const M = await phone({ start: '14:00' });
  for (const f of [await A.save(), fileB, await B.save(), fileB]) assert.equal((await M.add(f)).ok, true);
  const mm = await M.measures();
  assert.deepEqual([mm.both.seen, mm.bySite['site-own-1'].seen, mm.bySite['site-own-2'].seen], [6, 3, 3]);
  assert.equal(mm.both.waitToBeSeenMedianSec, m.both.waitToBeSeenMedianSec, 'the same median wait on every phone that holds the same taps');
});

test('#404: the desk phone taps Arrived, the nurse phone taps Call in for the same visits; on the manager\'s phone they combine into one measured wait each, in either order (P18, P19 parts 3 and 4, P24)', async () => {
  const desk = await phone(); const nurse = await phone(); const M = await phone({ start: '14:00' }); // set up after the taps
  const dl = await desk.book(1, 3); const nl = await nurse.book(1, 3);
  assert.deepEqual(dl.map((a) => [a.code, a.slotTime]), nl.map((a) => [a.code, a.slotTime]), 'the same codes in the same slots on both phones');
  for (const [i, a] of dl.entries()) await desk.step(a.appointmentId, 'arrived', `08:0${i * 2}`, 'clinic-receptionist');
  // The nurse phone holds no Arrived tap, so Call in is written as the step command writes it (#393 lets a phone tap both).
  const callAt = ['08:20', '08:32', '08:50'];
  await nurse.core.appendEvents(nl.map((a, i) => ({ type: 'appointment.called', subject: a.appointmentId, actorRole: 'clinic-nurse', at: T(callAt[i]), data: null })), 'clinic-nurse', 'call-ins');
  assert.equal((await desk.measures()).both.seen, 0, 'alone, the desk phone measures no wait');
  assert.equal((await nurse.measures()).both.seen, 0, 'alone, the nurse phone measures no wait');
  // The nurse's file first, then the desk's: the Call in taps sit before the Arrived taps in this log.
  assert.equal((await M.add(await nurse.save())).ok, true);
  assert.equal((await M.add(await desk.save())).ok, true);
  const m = await M.measures();
  assert.equal(m.both.seen, 3, 'each visit once');
  assert.equal(m.bySite['site-own-1'].seen, 3);
  assert.equal(m.both.waitToBeSeenMedianSec, 30 * 60, 'waits 20, 30 and 46 min: median 30 min');
  const apts = new Set((await M.core.events({ type: 'appointment.booked' })).map((e) => e.subject));
  assert.equal(apts.size, 3, 'the same visit booked on two phones is one appointment here');
  const codes = [...deriveCodes(await M.core.events()).codes.values()];
  assert.deepEqual(codes.map((c) => [c.code, c.clash]), [['pc-00001', false], ['pc-00002', false], ['pc-00003', false]], 'one patient, one code: not "opened twice"');
  // P19 parts 3 and 4 and the P24 file read the same.
  const events = await M.core.events(); const entities = await M.core.listEntities();
  const r = monthReportData(events, { month: '2026-11', entities });
  assert.equal(r.both.seen, 3); assert.equal(r.both.leftUnseen, 0);
  assert.equal(monthMeasures(events, { month: '2026-11', entities }).both.seen, 3);
  const csv = ownerExport({ events, entities, now: '2026-11-20T12:00:00.000Z' });
  const bothRow = csv.text.split(/\r\n/).find((l) => l.startsWith('Both sites'));
  assert.equal(bothRow.split(',')[1], '3', 'P24: patients seen, both sites');
  // The desk phone takes the nurse's file the other way round: the same one wait each.
  assert.equal((await desk.add(await nurse.save())).ok, true);
  assert.equal((await desk.measures()).both.seen, 3);
});

test('a file from a phone set up differently is refused in plain words, and nothing is changed', async () => {
  const A = await phone(); const other = await phone({ sites: ['Hilltop', 'Lakeside'] });
  await threeSeen(A, 1); await threeSeen(other, 1);
  const before = await allEvents(A.core);
  const res = await A.add(await other.save());
  assert.equal(res.ok, false);
  assert.equal(res.words, `${CLINIC_REFUSED} This file is from a phone set up differently: its sites are Hilltop and Lakeside; this phone's are Main site and Second site. Set up both phones the same way, then try again.`);
  assert.deepEqual(await allEvents(A.core), before);
  // The same sites with different hours is a different set-up too.
  const late = await (async () => {
    let t = Date.parse(T('07:00'));
    const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
    await writeOwnSetup(core, { ...ownDefaults(), opens: '09:00' }, { run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    return JSON.stringify((await clinicFileFrom(core, { type: 'human', role: 'outpatient-manager' })).file);
  })();
  const r2 = await A.add(late);
  assert.equal(r2.ok, false);
  assert.match(r2.words, /set up differently: the same sites, but other opening hours or clinics/);
  assert.deepEqual(await allEvents(A.core), before);
});

test('the file: only clinic taps and the clinic set-up, each with a pooled id; refusals in plain words; nothing personal', async () => {
  const A = await phone();
  await threeSeen(A, 1);
  const res = await clinicFileFrom(A.core, { type: 'human', role: 'outpatient-manager' });
  const f = res.file;
  assert.equal(f.format, CLINIC_FILE_FORMAT); assert.equal(f.version, CLINIC_FILE_VERSION);
  assert.ok(f.events.every((e) => /^[a-p]{16}$/.test(e.pool)), 'a pooled id of letters only');
  assert.equal(new Set(f.events.map((e) => e.pool)).size, f.events.length);
  assert.ok(!f.events.some((e) => e.type === 'clinics.wait-limit-set' || e.type === 'clinics.guide-set'), 'a phone\'s own settings stay on it');
  assert.deepEqual(f.setup.filter((e) => e.type === 'site').map((e) => e.name), ['Main site', 'Second site']);
  assert.ok(res.taps >= 6);
  assert.deepEqual(findIdentifierValues({ entities: [], events: f.events.map(({ pool, ...e }) => ({ ...e, data: { ...(e.data || {}), pool } })) }), [], 'a pooled id never reads as a personal detail');
  assert.deepEqual(findIdentifierFields({ events: f.events.map(({ pool, ...e }) => ({ ...e, data: { pool } })) }), []);
  assert.match((await A.core.auditLog()).at(-1).action, /^clinic\.taps-saved$/);
  // Refused, each in plain words, before anything is read into the phone.
  assert.equal(readClinicFile('not json').error, 'This is not an Ospeli clinic taps file.');
  assert.equal(readClinicFile(JSON.stringify({ format: 'ospeli-walks', version: 1, maps: [] })).error, 'This is a walks file. Add it under Walks from other phones.');
  assert.equal(readClinicFile(JSON.stringify({ format: 'ospeli-export', version: 1 })).error, 'This is a full data export, not a clinic taps file. Save a clinic taps file on the other phone.');
  assert.equal(readClinicFile(JSON.stringify({ ...f, version: 9 })).error, 'This clinic taps file is from a newer Ospeli. Update this phone, then try again.');
  const bad = JSON.parse(JSON.stringify(f)); bad.events[3].data = { note: 'Call 0123 456 7890' };
  assert.match(readClinicFile(JSON.stringify(bad)).error, /looks like personal details/);
  // The own setup's clinic names (serviceNames, P23 #360) travel with the set-up and are read like any value (stack-p3).
  assert.equal(readClinicFile(JSON.stringify(f)).error, undefined, 'the own setup\'s serviceNames field is the set-up\'s own');
  const named = JSON.parse(JSON.stringify(f)); const clinicPlace = named.setup.find((e) => e.serviceNames);
  assert.ok(clinicPlace, 'the own setup keeps its clinic names on its clinic places');
  clinicPlace.serviceNames[Object.keys(clinicPlace.serviceNames)[0]] = 'Call 0123 456 7890';
  assert.match(readClinicFile(JSON.stringify(named)).error, /looks like personal details/, 'a clinic name is still read as a value');
  const dup = JSON.parse(JSON.stringify(f)); dup.events[4].pool = dup.events[3].pool;
  assert.match(readClinicFile(JSON.stringify(dup)).error, /damaged/);
  const odd = JSON.parse(JSON.stringify(f)); odd.events[2].type = 'bed.vacated';
  assert.match(readClinicFile(JSON.stringify(odd)).error, /damaged/);
  const before = await allEvents(A.core);
  assert.equal((await A.add(JSON.stringify(bad))).ok, false);
  assert.deepEqual(await allEvents(A.core), before);
  // Its own file adds nothing.
  const own = await A.add(JSON.stringify(f));
  assert.equal(own.added, 0);
  assert.deepEqual(await allEvents(A.core), before);
});

test('"this phone only": a lone phone names whose taps it holds and the sites it has none from; combined, it says so; linked to a server, nothing to say', async () => {
  const A = await phone(); const B = await phone();
  const ents = await A.core.listEntities();
  const empty = clinicScope({ events: await A.core.events(), entities: ents });
  assert.equal(empty.label, 'this phone only');
  assert.equal(empty.words, 'This phone only: it holds no clinic taps yet. To count both sites, add the other phones’ clinic taps on the Data page.');
  await threeSeen(A, 1); await threeSeen(B, 2);
  const alone = clinicScope({ events: await A.core.events(), entities: ents });
  assert.equal(alone.label, 'this phone only');
  assert.deepEqual([alone.withTaps, alone.without], [['Main site'], ['Second site']]);
  assert.equal(alone.words, 'This phone only: it holds clinic taps from Main site, none from Second site. To count both sites, add the other phones’ clinic taps on the Data page.');
  await A.add(await B.save());
  const both = clinicScope({ events: await A.core.events(), entities: ents });
  assert.equal(both.label, 'this phone and files added');
  assert.equal(both.words, 'This phone and the clinic taps added from other phones: taps from Main site and Second site. A phone whose file was not added is not counted.');
  assert.equal(clinicScope({ events: await A.core.events(), entities: ents, linked: true }), null);
  assert.equal(clinicScope({ events: [], entities: ents, example: true }).label, '');
  assert.match(clinicScope({ events: [], entities: ents, example: true }).words, /^Example data, made on this phone for both sites\./);
  // A period: only the taps in it.
  const off = clinicScope({ events: await A.core.events(), entities: ents, from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' });
  assert.deepEqual(off.withTaps, []);
});
