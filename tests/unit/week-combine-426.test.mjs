// ospeli/ospeli#426 (founder decision 7 Dec): in January each person uses their own phone; walks and
// clinic taps are combined weekly from each phone's export, and a clinic wait counts from the Arrived
// tap everywhere. A phone's weekly file carries its walks and its clinic taps together; one tap on the
// Data page adds another phone's weekly file. Adding only adds: the same file twice adds nothing (walks
// by pooled id, clinic taps by pooled id), and a visit walked on two phones joins one map only after a
// person answers (#387). A patient whose Arrived tap is on phone A and whose Call in is on phone B reads
// one wait, from the Arrived tap, on the queue, Now, Both sites, the monthly report and the owner's file.
// Synthetic phones on clocks moved by hand; patient codes only; made-up site names (the own setup's defaults).
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicMeasures, waitingNow, waitMinutesOf } from '../../web/app/core/clinic-measures.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
import { flowCounts } from '../../web/app/modules/home.js';
import { sitesNowModel } from '../../web/app/modules/sites-now.js';
import { weekFileFrom, addWeekFile, readWeekFile, WEEK_FILE_FORMAT, WEEK_REFUSED } from '../../web/app/core/week-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const TITLE = 'Morning clinic visit';
const lead = { type: 'human', role: 'outpatient-manager' };

// A phone set up the same way (the own setup's defaults: Main site and Second site), on its own clock.
async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  // One new patient booked at Main site's general medicine clinic for 08:15 (the same on every phone).
  const book = async () => {
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
    return (await as('booking-clerk')('ospeli_slots_book', { sessionId: await session(), slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  };
  // A walk from the outpatient list, as the #387 tests walk it.
  const walk = async (hhmm, mapId = null) => {
    at(hhmm);
    const tap = as('ops-manager');
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: TITLE, guidanceSeen: true, department: 'outpatients' });
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 1 });
    for (const n of [2, 3, 4]) { t += 90e3; await tap('ospeli_walks_step_start', { listStep: n }); t += 150e3; await tap('ospeli_walks_step_done'); }
    // "Left" is the list's 8 on every walk: walk 1's untapped list steps 5 to 7 stay on the map since #467 item 6 (#293), and do not happen on a repeat walk either.
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 8 });
    return (await tap('ospeli_walks_finish', mapId ? { leftover: 'did-not-happen' } : {})).mapId;
  };
  const save = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  const add = (text, opts) => addWeekFile(core, text, lead, opts);
  const maps = async () => ((await core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk);
  const count = async () => (await core.events()).length;
  return { core, as, at, book, walk, save, add, maps, count, now: () => new Date(t).toISOString() };
}

// The desk phone (A) taps Arrived at 08:10 and walks the visit twice; the nurse phone (B) taps Call in
// at 08:40 for the same visit (#404: it holds no Arrived) and walks the same visit twice.
async function deskAndNurse() {
  const A = await phone(); const B = await phone();
  const a = await A.book(); const b = await B.book();
  A.at('08:10'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: a, step: 'arrived' });
  await B.core.appendEvents([{ type: 'appointment.called', subject: b, actorRole: 'clinic-nurse', at: T('08:40'), data: null }], 'clinic-nurse', 'call-in');
  const mA = await A.walk('09:00'); await A.walk('10:00', mA);
  const mB = await B.walk('11:00'); await B.walk('12:00', mB);
  return { A, B };
}

test('done_when 1 (#426): one weekly file carries walks and clinic taps; adding it adds both; the same file twice adds nothing', async () => {
  const { A } = await deskAndNurse();
  const fileA = await A.save();
  const f = JSON.parse(fileA);
  assert.equal(f.format, WEEK_FILE_FORMAT);
  assert.equal(f.walks.maps[0].walks.length, 2, 'the walks file inside');
  assert.ok(f.clinic.events.some((e) => e.type === 'appointment.arrived'), 'the clinic taps file inside');
  assert.equal(readWeekFile(fileA).error, undefined);

  const M = await phone();
  const res = await M.add(fileA);
  assert.equal(res.ok, true, res.words);
  assert.equal(res.walks.added, 2, 'walks added');
  assert.ok(res.clinic.added > 0, 'clinic taps added');
  assert.match(res.words, /^Walks: 2 new walks, 0 already here\. 1 map added\. Clinic taps: \d+ new clinic taps, 0 already here\.$/);
  const events = await M.count(); const maps = JSON.stringify(await M.maps());
  const again = await M.add(fileA);
  assert.equal(again.ok, true);
  assert.equal(again.walks.added, 0); assert.equal(again.clinic.added, 0);
  assert.match(again.words, /^Walks: 0 new walks, 2 already here\. Clinic taps: 0 new clinic taps, \d+ already here\. Nothing was changed\.$/);
  assert.equal(await M.count(), events, 'no event added the second time (the audit trail is apart from the event log)');
  assert.equal(JSON.stringify(await M.maps()), maps, 'no walk or map added the second time');
});

test('done_when 1 (#426): a visit walked on two phones asks before joining (#387); nothing, clinic taps included, is added until a person answers', async () => {
  const { A, B } = await deskAndNurse();
  const M = await phone();
  assert.equal((await M.add(await A.save())).ok, true);
  const events = await M.count(); const maps = JSON.stringify(await M.maps());
  const fileB = await B.save();
  const ask = await M.add(fileB);
  assert.equal(ask.ok, true);
  assert.equal(ask.ask.length, 1);
  assert.equal(ask.ask[0].question, 'Add these 2 walks to Morning clinic visit?');
  assert.equal(await M.count(), events, 'asking adds no clinic tap');
  assert.equal(JSON.stringify(await M.maps()), maps, 'asking adds no walk');
  const yes = await M.add(fileB, { join: { [ask.ask[0].pool]: true } });
  assert.equal(yes.ok, true, yes.words);
  assert.equal(yes.walks.added, 2);
  assert.ok(yes.clinic.added > 0);
  const visit = (await M.maps()).filter((m) => m.title === TITLE);
  assert.equal(visit.length, 1, 'one map, never two with the same name and steps');
  assert.equal(visit[0].walks.length, 4);
  // The same file again: no question (the map now knows B's pooled id), nothing added.
  const n = await M.count();
  const again = await M.add(fileB);
  assert.equal(again.ask, undefined);
  assert.equal(again.walks.added + again.clinic.added, 0);
  assert.equal(await M.count(), n);
  // "Not now" on another lead's phone: B's walks are left out, its clinic taps are still added once.
  const L = await phone();
  await L.add(await A.save());
  const q = await L.add(fileB);
  const no = await L.add(fileB, { join: { [q.ask[0].pool]: false } });
  assert.equal(no.ok, true);
  assert.equal(no.walks.declined, 2);
  assert.ok(no.clinic.added > 0);
  assert.equal((await L.maps()).filter((m) => m.title === TITLE)[0].walks.length, 2);
});

test('the weekly control takes a walks file or a clinic taps file too; a broken or mismatched file is refused and changes nothing', async () => {
  const { A } = await deskAndNurse();
  const f = JSON.parse(await A.save());
  const M = await phone();
  const w = await M.add(JSON.stringify(f.walks));
  assert.equal(w.ok, true); assert.equal(w.walks.added, 2); assert.equal(w.clinic, null);
  const c = await M.add(JSON.stringify(f.clinic));
  assert.equal(c.ok, true); assert.ok(c.clinic.added > 0); assert.equal(c.walks, null);
  assert.equal((await M.add(await A.save())).walks.added + (await M.add(await A.save())).clinic.added, 0, 'the weekly file after its parts adds nothing');
  const n = await M.count(); const maps = JSON.stringify(await M.maps());
  for (const [text, why] of [['{"x":', /This is not an Ospeli weekly file\.$/],
    [JSON.stringify({ ...f, clinic: { ...f.clinic, setup: f.clinic.setup.map((e) => (e.type === 'site' ? { ...e, name: `${e.name} B` } : e)) } }), /set up differently/],
    [JSON.stringify({ ...f, walks: { ...f.walks, maps: [{ ...f.walks.maps[0], pool: 'x' }] } }), /walk file is damaged/]]) {
    const r = await M.add(text);
    assert.equal(r.ok, false);
    assert.ok(r.words.startsWith(WEEK_REFUSED), r.words);
    assert.match(r.words, why);
  }
  assert.equal(await M.count(), n); assert.equal(JSON.stringify(await M.maps()), maps);
});

// Every screen's wait for the one patient, read by the code each screen reads.
async function screens(M) {
  const events = await M.core.events(); const entities = await M.core.listEntities(); const now = M.now();
  const run = (name, input) => runCommand(M.core, name, input, lead);
  const q = await run('ospeli_clinics_queue', {});
  const p = q.patients.find((x) => x.slotTime === '08:15');
  const flow = await flowCounts(run, { id: 'outpatients' });
  const live = waitingNow(events, { now, entities, date: DAY });
  const sites = entities.filter((e) => e.type === 'site');
  const day = await run('ospeli_clinics_day_summary', { limit: 200 });
  const waits = {}; for (const [s, g] of Object.entries(live.bySite)) if (g.longestSec != null) waits[s] = waitMinutesOf(g.longestSec);
  const both = sitesNowModel({ sites, entities, events, clinics: day, waits, nowIso: now }).sites.find((s) => s.id === 'site-own-1');
  const r = monthReportData(events, { month: '2026-11', entities, now });
  const csv = ownerExport({ events, entities, now: '2026-11-20T12:00:00.000Z' });
  const row = csv.text.split(/\r\n/).find((l) => l.startsWith('Both sites')).split(',');
  return { p, flow, both, measures: clinicMeasures(events, { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities }).both, month: r.clinicWait.month.both, csvMin: row[2], csvSec: row[3], csvSeen: row[1] };
}

for (const order of ['desk first', 'nurse first']) {
  test(`done_when 2 (#426, ${order}): Arrived on phone A, Call in on phone B: one wait from the Arrived tap on the queue, Now, Both sites, the monthly report and the owner's file`, async () => {
    const { A, B } = await deskAndNurse();
    const M = await phone();
    const fa = await A.save(); const fb = await B.save();
    // While waiting (the lead's phone at 08:30 has A's file only): 20 min since arriving on every live screen.
    if (order === 'desk first') {
      M.at('08:30');
      assert.equal((await M.add(fa)).ok, true);
      const s = await screens(M);
      assert.equal(s.p.state, 'arrived');
      assert.equal(s.p.waitSec, 20 * 60, 'queue: from the Arrived tap on phone A');
      const nowWait = s.flow.waits.filter((w) => w.unit === 'patient');
      assert.deepEqual(nowWait.map((w) => [w.minutes, w.forWords]), [[20, 'to be seen since arriving']], 'Now: the same wait');
      assert.equal(s.flow.wait?.minutes, 20, 'Now: the longest wait line');
      assert.equal(s.both.state, '1 waiting to be seen · longest wait 20 min since arriving', 'Both sites: the same wait');
    }
    // Combined, at 09:00: both files on the lead's phone (in either order).
    M.at('09:00');
    for (const f of order === 'desk first' ? [fb] : [fb, fa]) {
      const r = await M.add(f);
      if (r.ask) assert.equal((await M.add(f, { join: { [r.ask[0].pool]: true } })).ok, true);
      else assert.equal(r.ok, true, r.words);
    }
    const s = await screens(M);
    const SEC = 30 * 60; // 08:10 Arrived (A) to 08:40 Call in (B)
    assert.equal(s.p.state, 'called', 'the queue holds both taps: with the clinician');
    assert.equal(s.p.waitSec, SEC, 'queue: waited 30 min, from the Arrived tap');
    assert.equal(s.measures.waitToBeSeenMedianSec, SEC, 'Clinic day (P18)');
    assert.equal(s.measures.seen, 1, 'one visit, once');
    assert.equal(s.month.waitToBeSeenMedianSec, SEC, 'monthly report');
    assert.deepEqual([s.csvSeen, s.csvMin, s.csvSec], ['1', '30', String(SEC)], 'owner CSV: Both sites row');
    // Now and Both sites are live: the patient is with the clinician, so not shown as still waiting.
    assert.deepEqual(s.flow.waits.filter((w) => w.unit === 'patient'), [], 'Now: no stale wait');
    assert.equal(s.flow.counts.seen.n, 1, 'Now: with the clinician');
    assert.equal(s.both.state, 'No one waiting to be seen', 'Both sites: no stale wait');
    // The lead's phone can tap the visit on from the state the queue shows (with the clinician).
    M.at('09:05');
    const fin = await M.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: s.p.appointmentId, step: 'finished' });
    assert.equal(fin.status, 'done', JSON.stringify(fin));
    assert.equal((await screens(M)).measures.waitToBeSeenMedianSec, SEC, 'still the one wait from the Arrived tap');
  });
}
