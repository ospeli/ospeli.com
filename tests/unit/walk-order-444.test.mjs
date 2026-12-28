// ospeli/ospeli#444: on a combining phone each walk file's walks were appended after the ones already
// there, so a map's walks were not in date order and two split rules disagreed: by walk number (the
// Result table, report part 1, the map CSV) and by date (the chart, report part 2, the owner CSV, the
// clinic-wait split). One rule now: a map's walks read in the order they started, and the change mark
// is a moment that keeps its meaning when an earlier-dated walk arrives later.
// done_when (round 6 and round 7 of the lean re-review):
//  - two walkers on one map, the second walker's file added before the first's every Friday, the change
//    marked on Mon 18 Jan straight after the 15 Jan combine: the Result table, the chart, monthly report
//    parts 1 and 2, the map CSV, the owner CSV and the clinic-wait split put every walk on the same side;
//  - a third file added after the mark with an 11 Jan walk: that walk is Before everywhere, and the add
//    message says a walk from before the mark was added;
//  - a map stored before this fix (walks out of date order, mark counted in stored order) reads the same.
// Synthetic phones with no screen, made-up step names and times on clocks moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom, addWalkFile } from '../../web/app/core/walk-pool.js';
import { recordsOf, resultModel } from '../../web/app/modules/result-view.js';
import { csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';
import { chartPoints, markAt } from '../../web/app/modules/result-chart.js';
import { runChart } from '../../web/app/modules/result-run.js';
import { monthReportData } from '../../web/app/modules/monthly-report.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { changeMarks } from '../../web/app/core/clinic-measures.js';
// The file's closing row (#124 item 5, "Each time is the moment the observer tapped.") is not a step row: these checks read the rows above it.
const dropClosing = (t) => t.replace(/"Each time is the moment the observer tapped\."\r\n$/, '');

const human = { type: 'human', role: 'ops-manager' };
const TITLE = 'Clinic visit';
const at = (d) => `2027-01-${String(d).padStart(2, '0')}T13:00:00.000Z`;
const dayOf = (iso) => Number(String(iso).slice(8, 10));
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

// One phone: walks of the same three-step visit, each on the day given (13:00 UTC).
async function phone() {
  let t = 0;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  let mapId = null;
  const walk = async (d, slow = 0) => {
    t = Date.parse(at(d));
    await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: TITLE, guidanceSeen: true });
    const names = [['Checked in at reception', 'Reception'], ['Seen by a nurse', 'Nurse'], ['Seen by a doctor', 'Doctor']];
    for (const [i, [wait, work]] of [[120, 180], [600 + slow, 240], [300, 120]].entries()) {
      t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; await tap('ospeli_walks_step_done');
      if (!mapId) await tap('ospeli_walks_step_name', { name: names[i][0], role: names[i][1] });
    }
    mapId = (await tap('ospeli_walks_finish')).mapId;
  };
  return { core, walk, file: async () => JSON.stringify((await walkFileFrom(core, human)).file), setNow: (iso) => { t = Date.parse(iso); } };
}

// The combining phone: adds a file; a visit walked on another phone is joined when asked (#387).
async function lead() {
  let t = Date.parse(at(1));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => runCommand(core, name, input, human);
  const add = async (text) => {
    let res = await addWalkFile(core, text, human);
    if (res.ask?.length) res = await addWalkFile(core, text, human, { join: Object.fromEntries(res.ask.map((q) => [q.pool, true])) });
    assert.equal(res.ok, true, res.words);
    return res;
  };
  const mapId = async () => ((await core.getMeta('process-maps', null)).maps.find((m) => m.title === TITLE)).id;
  return { core, tap, add, mapId, setNow: (iso) => { t = Date.parse(iso); } };
}

// Every place a walk's side is read, keyed by the walk's day of January.
async function sidesEverywhere(L) {
  const id = await L.mapId();
  const m = await L.tap('ospeli_maps_get', { mapId: id });
  const records = await recordsOf(L.core, m);
  const day = (iso) => new Date(iso).toUTCString().slice(0, 11);
  const model = resultModel({ m, rg: m.range, records, list: m.today.steps, day, clock: day });
  const out = {};
  const put = (where, d, side) => { (out[where] ||= {})[d] = side; };
  // The Result's own walk order: the table's walk numbers name these walks.
  const walkDays = model.walks.map((w) => dayOf(w.rec.startedAt));
  // 1. The Result table (compareModel): walk numbers on each side.
  assert.ok(model.compare?.both, 'the table compares before and after');
  for (const n of model.compare.before.walks) put('table', walkDays[n - 1], 'before');
  for (const n of model.compare.after.walks) put('table', walkDays[n - 1], 'after');
  // 2. The dated chart (markAt + the run chart's split).
  const c = runChart(chartPoints(model), markAt(model));
  for (const p of c.points) put('chart', dayOf(p.at), p.side);
  // 3. The map CSV: its walk date and its "before or after the change" column.
  const csv = dropClosing(csvOf({ title: m.title, list: m.today.steps, records, dateOf: (iso) => iso.slice(0, 10), afterWalk: model.afterWalk }));
  const iDate = CSV_HEAD.indexOf('walk date'); const iSide = CSV_HEAD.findIndex((k) => /^before or after/.test(k));
  for (const cells of csvRows(csv).slice(1)) put('mapCsv', dayOf(cells[iDate]), cells[iSide]);
  // 4. The monthly report, parts 1 and 2, and the clinic-wait split, from the stored maps.
  const maps = (await L.core.getMeta('process-maps', null)).maps;
  const events = await L.core.events();
  const rep = monthReportData(events, { month: '2027-01', maps, entities: [], now: '2027-01-31T20:00:00.000Z', offsetMinutes: 0 });
  // 5. The owner CSV's walk rows.
  const own = ownerExport({ events, maps, entities: [], now: '2027-01-31T20:00:00.000Z', offsetMinutes: 0, month: '2027-01' });
  const rows = csvRows(own.text.replace(/^﻿/, ''));
  const start = rows.findIndex((r) => r[0] === 'Walks');
  assert.ok(start >= 0, 'the owner CSV has its Walks rows');
  const head = rows[start + 1];
  const iD = head.findIndex((k) => /date/i.test(k)); const iS = head.indexOf('Before or after the change');
  assert.ok(iD >= 0 && iS >= 0, head.join(' | '));
  for (const cells of rows.slice(start + 2)) { if (cells.length < 2) break; put('ownerCsv', dayOf(cells[iD]), cells[iS].toLowerCase()); }
  assert.equal(Object.keys(out.ownerCsv || {}).length, new Set(walkDays).size, 'every walk has an owner CSV row');
  // 6. The clinic-wait split's dates (core/clinic-measures.js changeMarks, one function for the week view and the report).
  const mark = changeMarks(maps)[0];
  for (const d of walkDays) put('clinicSplit', d, Date.parse(at(d)) < mark.at ? 'before' : 'after');
  return { out, model, rep, mark, walkDays };
}

// The four-Friday case of round 7: W2's file is added before W1's every Friday; the change is marked
// on Monday 18 Jan straight after the full 15 Jan combine, after the latest walk (the picker's default).
async function fourFridays() {
  const W1 = await phone(); const W2 = await phone(); const L = await lead();
  const weeks = [[[4, 6], [5, 7]], [[11, 13], [12, 14]], [[19, 21], [20, 22]], [[26], [27]]];
  const files = [];
  for (const [k, [w1, w2]] of weeks.entries()) {
    for (const d of w1) await W1.walk(d, k >= 2 ? -400 : 0);
    for (const d of w2) await W2.walk(d, k >= 2 ? -400 : 0);
    files.push([await W2.file(), await W1.file()]);
  }
  for (const [k, [f2, f1]] of files.entries()) {
    L.setNow(at([8, 15, 22, 29][k]));
    await L.add(f2); await L.add(f1);
    if (k === 1) {
      L.setNow(at(18));
      const m = await L.tap('ospeli_maps_get', { mapId: await L.mapId(), format: 'short' });
      await L.tap('ospeli_maps_change_set', { mapId: m.id, afterWalk: m.range.count, expectedRevision: m.revision });
    }
  }
  return L;
}
const BEFORE = [4, 5, 6, 7, 11, 12, 13, 14];
const AFTER = [19, 20, 21, 22, 26, 27];
const PLACES = ['table', 'chart', 'mapCsv', 'ownerCsv', 'clinicSplit'];
const want = (before, after) => Object.fromEntries([...before.map((d) => [d, 'before']), ...after.map((d) => [d, 'after'])].sort((a, b) => a[0] - b[0]));

test('round 7 (#444): four Fridays, files added in reverse order: every walk on the same side everywhere', { timeout: 120000 }, async () => {
  const L = await fourFridays();
  const { out, model, rep, mark, walkDays } = await sidesEverywhere(L);
  assert.deepEqual(walkDays, [...BEFORE, ...AFTER], 'the Result lists the walks in date order');
  for (const where of PLACES) assert.deepEqual(out[where], want(BEFORE, AFTER), `${where} puts each walk on its side`);
  assert.equal(model.afterWalk, 8, 'the mark reads "after walk 8" (14 Jan)');
  // Report part 1 (the longest wait, both sides) and part 2 (the chart's sides, the first walk after the change).
  const lw = rep.longestWait;
  assert.ok(lw.before && lw.after, JSON.stringify(lw));
  assert.equal(lw.ofWalks, BEFORE.length, 'part 1: 8 walks before');
  assert.equal(lw.after.of, AFTER.length, 'part 1: 6 walks after');
  const ba = rep.beforeAfter[0];
  assert.equal(ba.before.walks, BEFORE.length, 'part 2: 8 walks before');
  assert.equal(ba.after.walks, AFTER.length, 'part 2: 6 walks after');
  assert.equal(dayOf(ba.firstAfter), 19, 'part 2: the first walk after the change is 19 Jan');
  // The clinic-wait split: after from 19 Jan, before up to 14 Jan.
  assert.equal(dayOf(mark.firstAfter), 19);
  assert.equal(dayOf(mark.lastBefore), 14);
});

test('round 6 (#444): a late file with an 11 Jan walk added after the mark counts Before everywhere, and the add says so', { timeout: 120000 }, async () => {
  const L = await fourFridays();
  const W3 = await phone(); await W3.walk(11);
  L.setNow(at(29));
  const res = await L.add(await W3.file());
  assert.match(res.words, /^1 new walk, 0 already here\. 1 walk is from before the change you marked: it counts as before the change\.$/);
  const { out, rep, mark } = await sidesEverywhere(L);
  const before = [4, 5, 6, 7, 11, 12, 13, 14].flatMap((d) => (d === 11 ? [11, 11] : [d]));
  // Two walks on 11 Jan now (W1's and W3's): both before.
  for (const where of PLACES) {
    assert.equal(out[where][11], 'before', `${where}: 11 Jan is before`);
    assert.deepEqual(Object.entries(out[where]).filter(([, s]) => s === 'before').length, new Set(before).size, `${where}: the before days`);
    for (const d of AFTER) assert.equal(out[where][d], 'after', `${where}: ${d} Jan is after`);
  }
  assert.equal(rep.beforeAfter[0].before.walks, 9, 'part 2: 9 walks before');
  assert.equal(rep.beforeAfter[0].after.walks, 6, 'part 2: 6 walks after');
  assert.equal(rep.longestWait.ofWalks, 9, 'part 1: 9 walks before');
  assert.equal(dayOf(mark.firstAfter), 19, 'the clinic-wait split still starts after the change on 19 Jan');
});

test('an existing combining phone\'s map, stored out of date order with its mark counted in stored order, reads the same everywhere', { timeout: 120000 }, async () => {
  // As stored before #444 on the lead's phone in round 7: 5, 7, 4, 6, 12, 14, 11, 13 (the mark tapped
  // after walk 8, everything so far), then 20, 22, 19, 21, 27, 26.
  const L = await lead();
  const W = await phone();
  for (const d of [5, 7, 4, 6, 12, 14, 11, 13, 20, 22, 19, 21, 27, 26]) await W.walk(d);
  await L.add(await W.file());
  await L.core.updateMeta('process-maps', (v) => {
    const m = v.maps.find((x) => x.title === TITLE);
    const byDay = new Map(m.walks.map((r) => [dayOf(r.startedAt), r]));
    m.walks = [5, 7, 4, 6, 12, 14, 11, 13, 20, 22, 19, 21, 27, 26].map((d) => byDay.get(d));
    m.changeAfterWalk = 8;
    return v;
  }, null);
  const { out, rep } = await sidesEverywhere(L);
  for (const where of PLACES) assert.deepEqual(out[where], want(BEFORE, AFTER), `${where} puts each walk on its side`);
  assert.equal(rep.beforeAfter[0].before.walks, 8);
  assert.equal(rep.longestWait.ofWalks, 8);
});

test('the mark keeps meaning the same moment: marked after 8 Jan, a 6 Jan walk added later is before; the stored shape is unchanged', { timeout: 120000 }, async () => {
  const A = await phone(); const B = await phone(); const L = await lead();
  await A.walk(4); await A.walk(8); await B.walk(5); await B.walk(12);
  await L.add(await A.file()); await L.add(await B.file());
  const id = await L.mapId();
  let m = await L.tap('ospeli_maps_get', { mapId: id, format: 'short' });
  const recs = await recordsOf(L.core, m);
  assert.deepEqual(recs.map((r) => dayOf(r.startedAt)), [4, 5, 8, 12], 'listed in date order');
  // "after walk 3" is after 8 Jan.
  await L.tap('ospeli_maps_change_set', { mapId: id, afterWalk: 3, expectedRevision: m.revision });
  m = await L.tap('ospeli_maps_get', { mapId: id, format: 'short' });
  assert.equal(m.changeAfterWalk, 3);
  const C = await phone(); await C.walk(6);
  const res = await L.add(await C.file());
  assert.match(res.words, /1 walk is from before the change you marked: it counts as before the change\./);
  m = await L.tap('ospeli_maps_get', { mapId: id, format: 'short' });
  assert.equal(m.changeAfterWalk, 4, 'now "after walk 4": 4, 5, 6 and 8 Jan are before');
  const stored = (await L.core.getMeta('process-maps', null)).maps.find((x) => x.id === id);
  assert.ok(Number.isInteger(stored.changeAfterWalk), 'the mark is still stored as one walk number');
  // The order adds no field; changeMark is the mark's own record (#445 point 5: date, role, picks), unchanged by the order.
  assert.deepEqual(Object.keys(stored).filter((k) => /change/i.test(k)).sort(), ['changeAfterWalk', 'changeMark'], 'no new stored field for the order');
  // A walk dated after the mark, added later, is after it and says nothing more.
  const D = await phone(); await D.walk(10);
  const res2 = await L.add(await D.file());
  assert.equal(res2.words, '1 new walk, 0 already here.');
});
