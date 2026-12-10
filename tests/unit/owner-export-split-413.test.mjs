// ospeli/ospeli#413: the owner's month CSV (P24, core/owner-export.js) must let a manager rebuild the
// report's before and after in a spreadsheet. done_when:
//  - on a synthetic map with a change marked after walk 6, the walk rows have a column "Before or
//    after the change" reading "Before" for walks 1 to 6 and "After" from walk 7 (the run chart's
//    rule: the mark sits at the start of the walk after it), and one column per step for that
//    step's wait in minutes;
//  - an action done in the month before still appears when its walk-again date falls in this month;
//  - the walk rows can be split at the change mark by a spreadsheet filter (filter on the column,
//    then read the step's wait column).
// Synthetic data only: Example Polyclinic, a made-up map, made-up times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { runChart } from '../../web/app/modules/result-run.js';
import { markAt } from '../../web/app/modules/result-chart.js';

const DAY = 86400e3;
const T0 = Date.parse('2027-01-02T13:00:00Z'); // 09:00 at a site on UTC-4
const SITE = { id: 'site-example', type: 'site', name: 'Example Polyclinic', utcOffsetMinutes: -240 };
const STEPS = [
  { id: 's1', name: 'Registration', role: 'clerk' },
  { id: 's2', name: 'Seen by a doctor', role: 'doctor' },
  { id: 's3', name: 'Pharmacy', role: 'pharmacist' },
];

// Ten walks, one a day from 2 January. The wait before "Seen by a doctor" is 40 min on walks 1 to 6
// and 15 min from walk 7 (the change). Walk 9 skips the pharmacy step.
function walkMap({ firstDay = T0, afterWalk = 6 } = {}) {
  const walks = Array.from({ length: 10 }, (_, i) => {
    const n = i + 1;
    const startedAt = new Date(firstDay + i * DAY).toISOString();
    const steps = [
      { stepId: 's1', waitSec: 300 + 30 * n, workSec: 120 },
      { stepId: 's2', waitSec: n <= 6 ? 2400 : 900, workSec: 600 },
      ...(n === 9 ? [] : [{ stepId: 's3', waitSec: 600, workSec: 60 }]),
    ];
    return { id: `w${n}@dev-1`, startedAt, finishedAt: new Date(Date.parse(startedAt) + 3 * 3600e3).toISOString(), steps };
  });
  return { id: 'map-1', title: 'Clinic visit (Example)', today: STEPS, walk: walks[9], walks, ...(afterWalk ? { changeAfterWalk: afterWalk } : {}) };
}

function parse(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* CRLF */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function sections(text) {
  const out = {}; let cur = null;
  for (const r of parse(text.replace(/^﻿/, ''))) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

const COL = 'Before or after the change';
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const k = Math.floor(v.length / 2); return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };

test('done_when (#413): walk rows split at the change mark, one wait column per step, a spreadsheet filter rebuilds before and after', () => {
  const map = walkMap();
  const res = ownerExport({ events: [], maps: [map], entities: [SITE], now: '2027-01-20T15:00:00Z', month: '2027-01' });
  const s = sections(res.text);
  const w = s.Walks;
  assert.ok(w.header.includes(COL), `a "${COL}" column: ${w.header.join(' | ')}`);
  for (const st of STEPS) assert.ok(w.header.includes(`Wait before ${st.name} (min)`), `a wait column for ${st.name}`);
  // One column each, no duplicate headers (a spreadsheet filter needs unique headers).
  assert.equal(new Set(w.header).size, w.header.length, 'headers are unique');

  assert.equal(w.rows.length, 10);
  const byWalk = new Map(w.rows.map((r) => [r.Walk, r]));
  for (let n = 1; n <= 10; n++) assert.equal(byWalk.get(`w${n}`)[COL], n <= 6 ? 'Before' : 'After', `walk ${n}`);

  // Per step, the wait in whole minutes, as walked; a step not walked is an empty cell.
  assert.equal(byWalk.get('w1')['Wait before Registration (min)'], '6');
  assert.equal(byWalk.get('w6')['Wait before Seen by a doctor (min)'], '40');
  assert.equal(byWalk.get('w7')['Wait before Seen by a doctor (min)'], '15');
  assert.equal(byWalk.get('w8')['Wait before Pharmacy (min)'], '10');
  assert.equal(byWalk.get('w9')['Wait before Pharmacy (min)'], '');

  // A spreadsheet filter: keep the rows whose column says Before (then After), read the changed step.
  const filt = (v) => w.rows.filter((r) => r[COL] === v);
  assert.deepEqual(filt('Before').map((r) => r.Walk), ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']);
  assert.deepEqual(filt('After').map((r) => r.Walk), ['w7', 'w8', 'w9', 'w10']);
  const doc = (rows) => median(rows.map((r) => Number(r['Wait before Seen by a doctor (min)'])));
  assert.equal(doc(filt('Before')), 40);
  assert.equal(doc(filt('After')), 15);

  // The same split as the dated walk chart (result-run.js runChart with result-chart.js markAt).
  const model = { afterWalk: 6, walks: map.walks.map((rec, i) => ({ n: i + 1, rec })) };
  const c = runChart(map.walks.map((r, i) => ({ at: r.startedAt, sec: 1, n: i + 1 })), markAt(model));
  for (const p of c.points) assert.equal(byWalk.get(`w${p.n}`)[COL], p.side === 'before' ? 'Before' : 'After', `walk ${p.n} as the chart`);
});

test('the split counts every walk on the map, not only the month\'s: walks 1 to 6 are before even when some fell last month', () => {
  // Walks 1 to 3 on 29 to 31 December, walks 4 to 10 in January.
  const map = walkMap({ firstDay: Date.parse('2026-12-29T13:00:00Z') });
  const w = sections(ownerExport({ events: [], maps: [map], entities: [SITE], now: '2027-01-20T15:00:00Z', month: '2027-01' }).text).Walks;
  assert.deepEqual(w.rows.map((r) => [r.Walk, r[COL]]), [['w4', 'Before'], ['w5', 'Before'], ['w6', 'Before'], ['w7', 'After'], ['w8', 'After'], ['w9', 'After'], ['w10', 'After']]);
});

test('no change marked: the column is there and empty, so the file has the same columns every month', () => {
  const w = sections(ownerExport({ events: [], maps: [walkMap({ afterWalk: 0 })], entities: [SITE], now: '2027-01-20T15:00:00Z', month: '2027-01' }).text).Walks;
  assert.ok(w.header.includes(COL));
  assert.ok(w.rows.every((r) => r[COL] === ''));
});

test('two maps with a step of the same name: one column each, named with the map', () => {
  const a = walkMap(); const b = { ...walkMap(), id: 'map-2', title: 'Clinic visit (Example 2)' };
  b.walks = b.walks.map((r) => ({ ...r, id: r.id.replace('w', 'v') }));
  const w = sections(ownerExport({ events: [], maps: [a, b], entities: [SITE], now: '2027-01-20T15:00:00Z', month: '2027-01' }).text).Walks;
  assert.equal(new Set(w.header).size, w.header.length, 'headers are unique');
  assert.ok(w.header.includes('Clinic visit (Example): wait before Seen by a doctor (min)'), w.header.join(' | '));
  assert.ok(w.header.includes('Clinic visit (Example 2): wait before Seen by a doctor (min)'));
  const v7 = w.rows.find((r) => r.Walk === 'v7');
  assert.equal(v7['Clinic visit (Example 2): wait before Seen by a doctor (min)'], '15');
  assert.equal(v7['Clinic visit (Example): wait before Seen by a doctor (min)'], '', 'the other map\'s column is empty on this walk');
});

test('done_when (#413): an action done last month whose walk-again date falls in this month is in the file', () => {
  const ev = (type, subject, at, data = {}) => ({ type, subject, at, actorRole: 'outpatient-manager', data });
  const created = (id, title, checkBy) => ev('action.created', id, '2026-12-10T15:00:00Z', { title, ownerRole: 'outpatient-manager', sourceKind: 'walk', sourceId: 'map-1', ...(checkBy ? { checkBy } : {}) });
  const done = (id) => ev('action.status', id, '2026-12-30T15:00:00Z', { status: 'done' });
  const events = [
    created('act-00001', 'Call the next patient from the desk', '2027-01-10'), done('act-00001'), // walk again in January: in
    created('act-00002', 'Move the chairs', '2026-12-31'), done('act-00002'), // walk again in December: out
    created('act-00003', 'New sign', '2027-02-05'), done('act-00003'), // walk again in February: out
    created('act-00004', 'No date to walk again', null), done('act-00004'), // done in December, no date: out
    created('act-00005', 'Still open', null), // open in January: in, as before
  ];
  const res = ownerExport({ events, maps: [], entities: [SITE], now: '2027-01-12T15:00:00Z', month: '2027-01' });
  const a = sections(res.text).Actions;
  assert.deepEqual(a.rows.map((r) => r.Action), ['act-00001', 'act-00005']);
  const r1 = a.rows[0];
  assert.equal(r1.Status, 'Done');
  assert.equal(r1.Done, '2026-12-30');
  assert.equal(r1['Walk again by'], '2027-01-10');
});
