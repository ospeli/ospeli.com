// ospeli/ospeli#225 (from #124 item 6): the two-observer check. Two people walk the same visit at the
// same time, each on their own phone, and each phone's weekly file is added on the lead's phone. The
// check is published whatever it shows, so Ospeli must keep both walks whole and let a person read how
// far the two observers' step times differ: on the map's ranges, in the map's CSV and in the owner's
// file. Nothing here judges which observer was right. Synthetic phones on clocks moved by hand; made-up
// site names (the own setup's defaults); no real person, site or timing.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { walkRecords } from '../../web/app/core/walk.js';
import { recordsOf } from '../../web/app/modules/result-view.js';
import { csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const TITLE = 'Morning clinic visit';
const lead = { type: 'human', role: 'outpatient-manager' };

// The visit as observer A tapped it, in seconds after 09:00: Arrived (list 1, one tap), three timed
// steps (list 2 to 4, start and done) and Left (list 8, one tap). Observer B watched the same visit
// and tapped each moment a little earlier or later, as two people do.
const A_TAPS = [30, 120, 270, 360, 510, 600, 750, 780];
const B_TAPS = [35, 140, 265, 362, 530, 590, 760, 800];
const LIST_STEPS = [1, 2, 3, 4, 8]; // Arrived, Checked in at reception, Seen by a nurse, Seen by a doctor, Left

// A phone set up the same way (the own setup's defaults), on its own clock.
async function phone() {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (sec) => { t = Date.parse(T('09:00')) + sec * 1000; };
  // One first walk of the visit from the outpatient list, every tap at its own second.
  const walk = async (taps) => {
    const tap = as('ops-manager');
    at(0); await tap('ospeli_walks_start', { title: TITLE, guidanceSeen: true, department: 'outpatients' });
    at(taps[0]); await tap('ospeli_walks_step_start', { listStep: 1 });
    for (let i = 0; i < 3; i++) {
      at(taps[1 + 2 * i]); await tap('ospeli_walks_step_start', { listStep: 2 + i });
      at(taps[2 + 2 * i]); await tap('ospeli_walks_step_done');
    }
    at(taps[7]); await tap('ospeli_walks_step_start', { listStep: 8 });
    at(900); return (await tap('ospeli_walks_finish')).mapId;
  };
  const save = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  // A visit walked on another phone joins the map only after a person answers (#387): here the lead says yes.
  const add = async (text) => {
    let res = await addWeekFile(core, text, lead);
    if (res.ask?.length) {
      assert.deepEqual(res.ask.map((q) => q.title), [TITLE]);
      res = await addWeekFile(core, text, lead, { join: Object.fromEntries(res.ask.map((q) => [q.pool, true])) });
    }
    assert.equal(res.ok, true, res.words);
    return res;
  };
  const maps = async () => ((await core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk);
  const run = as('outpatient-manager');
  return { core, walk, save, add, maps, run, at };
}

// What a timed step's wait and hands-on seconds should be, from one observer's taps.
function expected(taps) {
  // Arrived: the clock starts at its tap (no wait, no hands-on); then wait = start - previous end.
  const out = [{ wait: 0, work: 0 }];
  let end = taps[0];
  for (let i = 0; i < 3; i++) { const s = taps[1 + 2 * i]; const e = taps[2 + 2 * i]; out.push({ wait: s - end, work: e - s }); end = e; }
  out.push({ wait: taps[7] - end, work: 0 });
  return out;
}

// CSV lines into cells (quoted cells with commas and doubled quotes).
function csvRows(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; } else if (c === '\r') { /* CRLF */ } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

async function twoObservers() {
  const A = await phone(); const B = await phone();
  await A.walk(A_TAPS); await B.walk(B_TAPS);
  return { A, B, fileA: await A.save(), fileB: await B.save() };
}

// The lead's view of the combined map: its record of each observer's walk, the ranges, the map CSV
// and the owner's walk rows.
async function combined(M) {
  const visit = (await M.maps()).filter((m) => m.title === TITLE);
  assert.equal(visit.length, 1, 'one map for the one visit, never one per observer');
  const m = await M.run('ospeli_maps_get', { mapId: visit[0].id });
  const records = await recordsOf(M.core, m);
  const list = m.today.steps;
  const csv = csvRows(dropClosing(csvOf({ title: m.title, list, records, dateOf: (iso) => iso.slice(0, 10) })));
  const own = csvRows(ownerExport({ events: await M.core.events(), maps: await M.maps(), entities: await M.core.listEntities(), now: '2026-11-20T12:00:00.000Z', offsetMinutes: 0, month: '2026-11' }).text.replace(/^\ufeff/, ''));
  return { map: visit[0], m, records, list, csv, own };
}

// Per walk, the timed list steps' [wait, hands-on] seconds as the map CSV gives them, by list number.
function csvTimes(csv) {
  const [head, ...rows] = csv;
  assert.deepEqual(head, CSV_HEAD);
  const c = (k) => head.indexOf(k);
  const out = {};
  for (const r of rows) {
    if (r[c('status')] !== 'timed') continue;
    ((out[r[c('walk number')]] ||= {})[r[c('step order')]] = [Number(r[c('wait seconds')]), Number(r[c('hands-on seconds')])]);
  }
  return out;
}

test('two observers walk the same visit on two phones; combined from their weekly files, both walks are kept as each observer tapped them', async () => {
  const { A, B, fileA, fileB } = await twoObservers();
  const ownA = walkRecords((await A.maps())[0])[0]; const ownB = walkRecords((await B.maps())[0])[0];
  // Each phone's own record holds its observer's times.
  for (const [rec, taps] of [[ownA, A_TAPS], [ownB, B_TAPS]]) {
    assert.deepEqual(rec.steps.map((s) => ({ wait: s.waitSec, work: s.workSec })), expected(taps));
  }
  // Each walk starts at its own Arrived tap: the two observers 5 seconds apart.
  assert.equal(Date.parse(ownB.startedAt) - Date.parse(ownA.startedAt), (B_TAPS[0] - A_TAPS[0]) * 1000);

  const M = await phone();
  await M.add(fileA); await M.add(fileB);
  const { map, m, records, csv, own } = await combined(M);
  assert.equal(map.walks.length, 2, 'two walks: one per observer, neither dropped as a copy of the other');
  assert.equal(new Set(map.walks.map((r) => r.id)).size, 2, 'each observer\'s walk keeps its own id');
  assert.equal(m.range.count, 2);
  // Neither observer's times are changed by the other's: the lead's records are the phones' own.
  assert.deepEqual(records.map((r) => r.steps.map((s) => [s.waitSec, s.workSec])), [ownA, ownB].map((r) => r.steps.map((s) => [s.waitSec, s.workSec])));

  // The map's ranges hold both observers' values for each step: lowest to highest.
  const ea = expected(A_TAPS); const eb = expected(B_TAPS);
  const ids = m.today.steps.map((s) => s.id);
  LIST_STEPS.forEach((n, k) => {
    const r = m.range.steps.find((x) => x.stepId === ids[n - 1]);
    assert.equal(r.happened, 2, `list step ${n} happened on both walks`);
    if (k === 0) return; // Arrived: the clock starts at its tap on each walk
    // Left: the step before it on the list (7) was not timed, so its wait is in no range (RANGE_BASIS.compare); the CSV still has it.
    if (n === 8) { assert.equal(r.wait.n, 0, 'Left: wait not compared'); return; }
    assert.deepEqual([r.wait.min, r.wait.max], [Math.min(ea[k].wait, eb[k].wait), Math.max(ea[k].wait, eb[k].wait)], `list step ${n}: wait range`);
    assert.deepEqual([r.work.min, r.work.max], [Math.min(ea[k].work, eb[k].work), Math.max(ea[k].work, eb[k].work)], `list step ${n}: hands-on range`);
  });

  // The map CSV: how far the two observers differ on each step can be read from it, to the second.
  const t = csvTimes(csv);
  assert.deepEqual(Object.keys(t).sort(), ['1', '2']);
  const diff = LIST_STEPS.map((n) => [Math.abs(t['1'][n][0] - t['2'][n][0]), Math.abs(t['1'][n][1] - t['2'][n][1])]);
  assert.deepEqual(diff, LIST_STEPS.map((_, k) => [Math.abs(ea[k].wait - eb[k].wait), Math.abs(ea[k].work - eb[k].work)]));
  assert.deepEqual(diff, [[0, 0], [15, 25], [7, 18], [30, 20], [10, 0]], 'the planted differences, step by step');
  const day = csv[0].indexOf('walk date');
  assert.deepEqual([...new Set(csv.slice(1).map((r) => r[day]))], [DAY], 'both walks on the same day');

  // The owner's file lists both walks, each under its own walk ID, at the same start time.
  const start = own.findIndex((r) => r[0] === 'Walks');
  assert.ok(start >= 0, 'the owner\'s file has its Walks rows');
  const head = own[start + 1];
  const rows = own.slice(start + 2).filter((r) => r[0] === TITLE);
  assert.equal(rows.length, 2, 'two walk rows');
  const iWalk = head.indexOf('Walk'); const iStart = head.indexOf('Start time');
  assert.equal(new Set(rows.map((r) => r[iWalk])).size, 2, 'two different walk IDs');
  assert.equal(rows[0][iStart], rows[1][iStart], 'the same start time, to the minute');
});

test('the two-observer check reads the same whichever weekly file is added first, and adding them again adds nothing', async () => {
  const { fileA, fileB } = await twoObservers();
  const M1 = await phone(); await M1.add(fileA); await M1.add(fileB);
  const M2 = await phone(); await M2.add(fileB); await M2.add(fileA);
  const one = await combined(M1); const two = await combined(M2);
  // The walks may be numbered the other way round (both started within seconds), but the ranges are the same.
  const ranges = (c) => c.m.range.steps.map((s) => [s.happened, s.wait.min, s.wait.max, s.work.min, s.work.max]);
  assert.deepEqual(ranges(two), ranges(one));
  const pairs = (c) => { const t = csvTimes(c.csv); return LIST_STEPS.map((n) => [t['1'][n], t['2'][n]].sort((x, y) => x[0] - y[0] || x[1] - y[1])); };
  assert.deepEqual(pairs(two), pairs(one), 'the CSV holds the same two sets of times');
  // The same weekly files again: no walk is counted twice.
  for (const f of [fileA, fileB]) {
    const res = await addWeekFile(M1.core, f, lead);
    assert.equal(res.ok, true, res.words);
    assert.equal(res.ask, undefined, 'no question the second time');
    assert.equal(res.walks.added, 0);
  }
  assert.equal((await combined(M1)).map.walks.length, 2);
});
