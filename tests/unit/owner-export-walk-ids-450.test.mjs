// ospeli/ospeli#450: on a phone that combined several walkers' weekly files, the owner's month CSV
// (Data page, month export, core/owner-export.js) repeated walk IDs: walk-001 from one phone and
// walk-001 from another both read "walk-001", so an owner joining rows by walk ID merged different
// walks. done_when: a test combines two phones' weekly files, each holding walk-001 and walk-002, and
// makes the month CSV. Every walk row has a different walk ID, and the same walk keeps the same ID
// when the file is made twice. A walk made on this phone keeps its plain ID (walk-001).
// Synthetic phones on clocks moved by hand; made-up site names (the own setup's defaults).
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const TITLE = 'Morning clinic visit';
const lead = { type: 'human', role: 'outpatient-manager' };

async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const walk = async (hhmm, mapId = null) => {
    t = Date.parse(T(hhmm));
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
  const csv = async () => ownerExport({ events: await core.events(), maps: (await core.getMeta('process-maps', null))?.maps || [], entities: await core.listEntities(), now: '2026-11-20T12:00:00.000Z', month: '2026-11' }).text;
  return { core, walk, save, add, csv };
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
function walkRows(text) {
  const out = {}; let cur = null;
  for (const r of parse(text.replace(/^﻿/, ''))) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out.Walks.rows;
}

// Two walkers' phones, each walking the same visit twice (walk-001 and walk-002 on each), combined on
// the lead's phone from their weekly files (the visit joins one map after the lead says yes, #387).
async function combined() {
  const A = await phone(); const B = await phone();
  const mA = await A.walk('09:00'); await A.walk('10:00', mA);
  const mB = await B.walk('11:00'); await B.walk('12:00', mB);
  const M = await phone();
  assert.equal((await M.add(await A.save())).ok, true);
  const fileB = await B.save();
  const ask = await M.add(fileB);
  const yes = await M.add(fileB, ask.ask?.length ? { join: { [ask.ask[0].pool]: true } } : undefined);
  assert.equal(yes.ok, true, yes.words);
  return { A, B, M };
}

test('done_when (#450): two phones\' weekly files, each with walk-001 and walk-002, give four walk rows with four different walk IDs, the same each time the file is made', async () => {
  const { M } = await combined();
  const first = walkRows(await M.csv());
  assert.equal(first.length, 4, 'four walks in the month');
  const ids = first.map((r) => r.Walk);
  assert.equal(new Set(ids).size, 4, `every walk row has its own walk ID: ${ids.join(', ')}`);
  for (const id of ids) {
    assert.match(id, /^walk-\d{3}-[a-z0-9]{6,16}$/, `a pooled walk reads as its walk number and a pool label: ${id}`);
    assert.ok(!id.includes('@'), 'no "@" in a spreadsheet cell');
  }
  // Made again: the same walks, the same IDs, the same rows.
  const second = walkRows(await M.csv());
  assert.deepEqual(second.map((r) => [r.Walk, r.Date, r['Start time']]), first.map((r) => [r.Walk, r.Date, r['Start time']]));
});

test('a walk made on this phone keeps its plain ID; one added from another phone\'s file does not take it', async () => {
  const { A, B } = await combined();
  // A alone: unchanged, walk-001 and walk-002.
  assert.deepEqual(walkRows(await A.csv()).map((r) => r.Walk), ['walk-001', 'walk-002']);
  // A adds B's file: A's own walks stay plain, B's two get B's label, four IDs in all.
  const fileB = await B.save();
  const ask = await A.add(fileB);
  const yes = await A.add(fileB, ask.ask?.length ? { join: { [ask.ask[0].pool]: true } } : undefined);
  assert.equal(yes.ok, true, yes.words);
  const ids = walkRows(await A.csv()).map((r) => r.Walk);
  assert.equal(ids.length, 4);
  assert.equal(new Set(ids).size, 4, ids.join(', '));
  assert.deepEqual(ids.slice(0, 2), ['walk-001', 'walk-002']);
  const tagB = ids[2].replace(/^walk-001-/, '');
  assert.deepEqual(ids.slice(2), [`walk-001-${tagB}`, `walk-002-${tagB}`]);
});
