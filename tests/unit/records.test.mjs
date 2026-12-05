// Health records and information (module records, area C5), slice 1: its commands without the
// screen, Record retrieval time and the four counts recomputed from a hand-built event log
// (hand-checked numbers), the two guide rules and their switch, Undo, "already saved" on a double
// tap, refusals and attack tests, an agent's request waiting for a person, the witness rule on
// moves, and the synthetic history replaying cleanly. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { generateHospital } from '../../web/app/core/generator.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/records/commands.js';
import {
  deriveRecords, countsAt, retrievalTime, p90, lastPlaces, ruleMissingSearch, ruleLongWait, guideOn, waitingRequests, LIBRARY,
} from '../../web/app/modules/records/logic.js';

const NOW = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

// An example hospital with no module history, and n folders registered on the shelf.
async function site({ modules = false, folders = 5, end = NOW } = {}) {
  let t = Date.parse(end);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end, modules });
  if (!modules && folders) {
    await core.appendEvents(Array.from({ length: folders }, (_, i) => {
      const f = `fo-${String(i + 1).padStart(5, '0')}`;
      return { type: 'records.folder-registered', subject: f, actorRole: 'records-manager', at: new Date(Date.parse(end) - 3600e3).toISOString(), data: { folder: f, home: LIBRARY } };
    }), 'records-manager', 'test folders');
  }
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}

// ---- one day in the library, built by hand (UTC) ----
// F5: sent to ward-b1 29 Oct 09:00, back 15:00, cannot find 30 Oct 12:00 (still missing).
// 2 Nov:
//   rq-00001 F1 to Outpatients 08:00; F1 sent there 08:30 (30 min). F1 back in the library 13:00, not filed.
//   rq-00002 F2 to ward-a1 08:10; F2 sent to the emergency department 08:20 (the wrong place: the
//            request stays open); F2 sent to ward-a1 09:10 (60 min).
//   rq-00003 F3 to Outpatients 09:00; cancelled 09:05 (left out of the measure).
//   rq-00004 F4 to Primary care 10:00; F4 cannot find 10:20; found at Primary care 12:00 (120 min).
//   rq-00005 F3 to Imaging 11:00; still waiting at the end of the day.
let seq = 0;
const e = (type, subject, at, data) => ({ seq: ++seq, type, subject, actorRole: 'records-clerk', at: `${at}:00.000Z`, data });
const D = '2026-11-02T';
function handLog() {
  seq = 0;
  const reg = (f, at) => e('records.folder-registered', f, at, { folder: f, home: LIBRARY });
  const mv = (f, at, step, from, to) => e('records.folder-moved', f, at, { folder: f, from, to, step });
  const ask = (r, f, to, at) => e('records.request-made', r, at, { request: r, folder: f, to });
  return [
    reg('fo-00001', '2026-10-29T00:00'), reg('fo-00002', '2026-10-29T00:00'), reg('fo-00003', '2026-10-29T00:00'), reg('fo-00004', '2026-10-29T00:00'), reg('fo-00005', '2026-10-29T00:00'),
    mv('fo-00005', '2026-10-29T09:00', 'sent', LIBRARY, 'ward-b1'), mv('fo-00005', '2026-10-29T15:00', 'back', 'ward-b1', LIBRARY),
    e('records.folder-missing', 'fo-00005', '2026-10-30T12:00', { folder: 'fo-00005' }),
    ask('rq-00001', 'fo-00001', 'dept-outpatients', `${D}08:00`), ask('rq-00002', 'fo-00002', 'ward-a1', `${D}08:10`),
    mv('fo-00002', `${D}08:20`, 'sent', LIBRARY, 'dept-emergency'), mv('fo-00001', `${D}08:30`, 'sent', LIBRARY, 'dept-outpatients'),
    ask('rq-00003', 'fo-00003', 'dept-outpatients', `${D}09:00`), e('records.request-cancelled', 'rq-00003', `${D}09:05`, { request: 'rq-00003', reason: 'not-needed' }),
    mv('fo-00002', `${D}09:10`, 'sent', 'dept-emergency', 'ward-a1'),
    ask('rq-00004', 'fo-00004', 'dept-primary-care', `${D}10:00`), e('records.folder-missing', 'fo-00004', `${D}10:20`, { folder: 'fo-00004' }),
    ask('rq-00005', 'fo-00003', 'dept-imaging', `${D}11:00`),
    e('records.folder-found', 'fo-00004', `${D}12:00`, { folder: 'fo-00004', to: 'dept-primary-care' }),
    mv('fo-00001', `${D}13:00`, 'back', 'dept-outpatients', LIBRARY),
  ];
}
const P = { since: `${D}00:00:00.000Z`, until: '2026-11-03T00:00:00.000Z' };

test('Record retrieval time, recomputed from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  // Delivered: rq-00001 30 min, rq-00002 60 min (the wrong place did not close it), rq-00004 120 min (found there).
  // Median of 30, 60, 120 = 60. 90th percentile, nearest rank: rank ceil(0.9 x 3) = 3, so 120. Cancelled rq-00003 left out; rq-00005 open.
  assert.deepEqual(retrievalTime(E, P), { value: 60, p90: 120, n: 3, open: 1 });
  assert.equal(p90([5, 1, 4, 2, 3, 10, 9, 8, 7, 6]), 9, 'rank 9 of 10');
  assert.equal(p90([7]), 7);
  // A period with nothing delivered: no value, never a zero.
  assert.deepEqual(retrievalTime(E, { since: '2026-10-01T00:00:00.000Z', until: '2026-10-02T00:00:00.000Z' }), { value: null, p90: null, n: 0, open: 0 });
  // Up to 09:00 only rq-00001 is delivered; rq-00002 is still open.
  assert.deepEqual(retrievalTime(E, { since: P.since, until: `${D}09:00:00.000Z` }), { value: 30, p90: 30, n: 1, open: 1 });
});

test('the four counts at a moment, with the oldest of each, from the hand-built log', () => {
  const s = deriveRecords(handLog());
  const c = countsAt(s, `${D}16:00:00.000Z`);
  // Waiting: rq-00005 since 11:00 = 300 min. Out: F2 at ward-a1 since 09:10 and F4 at Primary care since 12:00 (0 whole days).
  // Backlog: F1 back since 13:00 = 180 min. Missing: F5 since 30 Oct 12:00 = 3 days 4 h, 3 whole days.
  assert.deepEqual(c, {
    waiting: { count: 1, oldest: { id: 'rq-00005', folder: 'fo-00003', minutes: 300 } },
    out: { count: 2, oldest: { id: 'fo-00002', days: 0 } },
    backlog: { count: 1, oldest: { id: 'fo-00001', minutes: 180 } },
    missing: { count: 1, oldest: { id: 'fo-00005', days: 3 } },
  });
  assert.equal(s.folders.get('fo-00003').state, 'filed');
  assert.deepEqual(lastPlaces(s.folders.get('fo-00005')), [LIBRARY, 'ward-b1'], 'last places, newest first, no repeats');
  // Undo F2's move to ward-a1: rq-00002 is waiting again and F2 is back at the emergency department.
  const sent = handLog().find((x) => x.type === 'records.folder-moved' && x.subject === 'fo-00002' && x.data.to === 'ward-a1');
  const E2 = [...handLog(), e('records.undone', 'fo-00002', `${D}16:01`, { folder: 'fo-00002', seq: sent.seq })];
  const s2 = deriveRecords(E2);
  assert.equal(s2.requests.get('rq-00002').state, 'waiting');
  assert.equal(s2.folders.get('fo-00002').place, 'dept-emergency');
  assert.deepEqual(retrievalTime(E2, P), { value: 75, p90: 120, n: 2, open: 2 });
});

test('guide rules: missing over 2 days, waiting over 60 minutes; the switch', () => {
  const s = deriveRecords(handLog());
  // At 16:00 on 2 Nov F5 has been missing 3 days 4 h: over 2 days. On 1 Nov 11:00 it was 1 day 23 h: not over.
  assert.deepEqual(ruleMissingSearch(s, `${D}16:00:00.000Z`), { rule: 'missing-search', folders: [{ folder: 'fo-00005', days: 3, places: [LIBRARY, 'ward-b1'] }] });
  assert.equal(ruleMissingSearch(s, '2026-11-01T11:00:00.000Z'), null);
  // rq-00005 since 11:00: exactly 60 minutes at 12:00 is not over; at 12:01 it is.
  assert.equal(ruleLongWait(s, `${D}12:00:00.000Z`), null);
  assert.deepEqual(ruleLongWait(s, `${D}12:01:00.000Z`).requests.map((r) => [r.request, r.waitMinutes]), [['rq-00005', 61]]);
  assert.equal(guideOn([]), true, 'on unless switched off');
  assert.equal(guideOn([{ type: 'records.guide-set', data: { on: false } }]), false);
});

test('the records clerk\'s main task through the commands: ask, find, sent (closes the request, the measure changes), back, filed', async () => {
  const { core, run } = await site();
  const asked = await run('ospeli_records_request', { folder: 'fo-00001', to: 'dept-outpatients' }, 'clinic-receptionist');
  out('ospeli_records_request', asked);
  assert.equal(asked.request, 'rq-00001');
  let q = await run('ospeli_records_requests', {}, 'records-clerk');
  out('ospeli_records_requests', q);
  assert.deepEqual(q.requests.map((r) => [r.request, r.folderLabel, r.toName, r.folderStateWord]), [['rq-00001', 'Folder F1', 'Outpatients', 'On the shelf']]);
  assert.ok(q.places.some((p) => p.id === 'ward-a1') && !q.places.some((p) => p.id === LIBRARY), 'places to pick, never the library itself');
  let f = await run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'records-clerk');
  out('ospeli_records_folder_find', f);
  assert.deepEqual([f.label, f.state, f.placeName, f.requests.length, f.moves.length], ['Folder F1', 'filed', 'Health records library', 1, 0]);
  const m0 = await run('ospeli_records_overview', { days: 1 }, 'records-manager');
  out('ospeli_records_overview', m0);
  assert.deepEqual([m0.kpis[0].n, m0.kpis[0].open], [0, 1]);
  const sent = await run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'sent', to: 'dept-outpatients' }, 'records-clerk');
  out('ospeli_records_folder_move', sent);
  q = await run('ospeli_records_requests', {}, 'clinic-nurse');
  assert.equal(q.total, 0, 'the request is delivered');
  const m1 = await run('ospeli_records_overview', { days: 1 }, 'records-manager');
  assert.deepEqual([m1.kpis[0].n, m1.kpis[0].open], [1, 0], 'Record retrieval time counts it');
  assert.deepEqual(m1.counts.map((c) => [c.id, c.count]), [['waiting', 0], ['out', 1], ['backlog', 0], ['missing', 0]]);
  for (const c of m1.counts) assert.ok(c.definition && c.source, `${c.id} has a definition and a source`);
  await run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'back' }, 'records-clerk');
  assert.equal((await run('ospeli_records_overview', {}, 'records-manager')).counts.find((c) => c.id === 'backlog').count, 1);
  await run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'filed' }, 'records-manager');
  f = await run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'records-clerk');
  assert.deepEqual(f.moves.map((m) => m.step), ['filed', 'back', 'sent'], 'the last three moves, newest first');
  assert.deepEqual([f.moves[2].from, f.moves[2].to], [LIBRARY, 'dept-outpatients'], 'where from is taken from the record');
  // The role is recorded, never a person; no key names a person; ids and picks only.
  for (const x of await core.events({ type: ['records.request-made', 'records.folder-moved'] })) {
    assert.ok(['clinic-receptionist', 'records-clerk', 'records-manager'].includes(x.actorRole));
    for (const k of Object.keys(x.data || {})) assert.ok(!/name|staff|address|phone|email|patient|note/i.test(k), k);
  }
  const audit = (await core.auditLog()).map((a) => a.action);
  for (const a of ['records.request-made', 'records.folder-moved']) assert.ok(audit.includes(a), `${a} audited`);
});

test('cannot find: shows the last three places; found closes the request when found where it was asked for', async () => {
  const { run } = await site();
  await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'ward-a1' }, 'records-clerk');
  await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'ward-a2' }, 'records-clerk');
  await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'back' }, 'records-clerk');
  await run('ospeli_records_request', { folder: 'fo-00002', to: 'dept-outpatients' }, 'records-clerk');
  out('ospeli_records_folder_missing', await run('ospeli_records_folder_missing', { folder: 'fo-00002', missing: true }, 'records-clerk'));
  let f = await run('ospeli_records_folder_find', { folder: 'fo-00002' }, 'records-clerk');
  assert.equal(f.state, 'missing');
  assert.deepEqual(f.checkPlaces.map((p) => p.id), [LIBRARY, 'ward-a2', 'ward-a1']);
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'dept-outpatients' }, 'records-clerk'), code('conflict'), 'found first');
  assert.equal((await run('ospeli_records_overview', {}, 'records-manager')).counts.find((c) => c.id === 'missing').count, 1);
  await run('ospeli_records_folder_missing', { folder: 'fo-00002', missing: false, to: 'dept-outpatients' }, 'records-clerk');
  f = await run('ospeli_records_folder_find', { folder: 'fo-00002' }, 'records-clerk');
  assert.deepEqual([f.state, f.place, f.requests.length], ['out', 'dept-outpatients', 0]);
});

test('a double tap saves once and says "already saved"; the same move later is refused', async () => {
  const { core, run, advance } = await site();
  const n = await core.eventCount();
  const a = await run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'sent', to: 'dept-imaging' }, 'records-clerk');
  const b = await run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'sent', to: 'dept-imaging' }, 'records-clerk');
  assert.deepEqual([a.events.length, b.already, b.events], [1, true, []]);
  out('ospeli_records_folder_move', b);
  assert.equal(await core.eventCount(), n + 1, 'one event');
  // Two at once (two tabs): still one.
  const [c1, c2] = await Promise.all([
    run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'back' }, 'records-clerk'),
    run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'back' }, 'records-clerk')]);
  assert.equal([c1, c2].filter((x) => x.already).length, 1);
  assert.equal(await core.eventCount(), n + 2);
  const r1 = await run('ospeli_records_request', { folder: 'fo-00004', to: 'ward-a1' }, 'ward-nurse');
  const r2 = await run('ospeli_records_request', { folder: 'fo-00004', to: 'ward-a1' }, 'ward-nurse');
  assert.deepEqual([r2.already, r2.request], [true, r1.request]);
  advance(3);
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'back' }, 'records-clerk'), code('conflict'), 'already in the library');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00004', to: 'ward-a1' }, 'ward-nurse'), code('conflict'), 'already asked for');
});

test('refusals: wrong role, made-up codes never echoed, unknown fields, name-like values, wrong state', async () => {
  const { run } = await site();
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'sent', to: 'ward-a1' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_records_requests', {}, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_records_guide_set', { on: false }, 'records-clerk'), code('forbidden'));
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1' }, 'cleaner'), code('forbidden'));
  // A made-up folder or request: not found, and the code is not said back.
  for (const [n, i] of [['ospeli_records_folder_find', { folder: 'fo-91234' }], ['ospeli_records_folder_move', { folder: 'fo-91234', step: 'back' }], ['ospeli_records_request_cancel', { request: 'rq-91234', reason: 'other' }]]) {
    await assert.rejects(run(n, i, 'records-clerk'), (err) => err.code === 'not-found' && !/91234/.test(err.message), n);
  }
  // Unknown fields, typed text and names are refused by the schema: no free text anywhere.
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1', note: 'urgent for clinic' }, 'records-clerk'), code('invalid-input'));
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1', patient: 'pc-00001' }, 'records-clerk'), code('invalid-input'), 'no patient code');
  await assert.rejects(run('ospeli_records_folder_find', { folder: 'Jane Doe' }, 'records-clerk'), code('invalid-input'), 'a name is not a folder code');
  await assert.rejects(run('ospeli_records_folder_find', { folder: 'MRN 1234567' }, 'records-clerk'), code('invalid-input'), 'a hospital record number is not a folder code');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'Dr Smith office' }, 'records-clerk'), code('invalid-input'), 'a place is an id');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-zz' }, 'records-clerk'), (err) => err.code === 'invalid-input' && !/ward-zz/.test(err.message), 'a made-up place');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: LIBRARY }, 'records-clerk'), code('invalid-input'), 'not the library itself');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1', neededBy: '2027-06-01T00:00:00Z' }, 'records-clerk'), code('invalid-input'), 'needed by within 14 days');
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'sent' }, 'records-clerk'), code('invalid-input'), 'sent says where');
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'back', to: 'ward-a1' }, 'records-clerk'), code('invalid-input'));
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'back' }, 'records-clerk'), code('conflict'), 'already in the library');
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'filed' }, 'records-clerk'), code('conflict'), 'already on the shelf');
  await run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'sent', to: 'ward-a1' }, 'records-clerk');
  await assert.rejects(run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'filed' }, 'records-clerk'), code('conflict'), 'back first');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1' }, 'ward-nurse'), code('conflict'), 'already there');
  await assert.rejects(run('ospeli_records_folder_missing', { folder: 'fo-00001', missing: false, to: LIBRARY }, 'records-clerk'), code('conflict'), 'not missing');
  const r = await run('ospeli_records_request', { folder: 'fo-00002', to: 'ward-a1' }, 'ward-nurse');
  out('ospeli_records_request_cancel', await run('ospeli_records_request_cancel', { request: r.request, reason: 'not-needed' }, 'ward-nurse'));
  await assert.rejects(run('ospeli_records_request_cancel', { request: r.request, reason: 'gone' }, 'ward-nurse'), code('invalid-input'), 'a reason is a pick');
});

test('Undo: the folder\'s last move, by the same role, within 10 minutes, never by an agent; a delivered request waits again', async () => {
  const { run, advance } = await site();
  await run('ospeli_records_request', { folder: 'fo-00001', to: 'dept-outpatients' }, 'clinic-receptionist');
  await run('ospeli_records_folder_move', { folder: 'fo-00001', step: 'sent', to: 'dept-outpatients' }, 'records-clerk');
  let f = await run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'records-clerk');
  assert.ok(f.undo, 'Undo offered');
  assert.equal((await run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'records-manager')).undo, null, 'not offered to another role');
  await assert.rejects(run('ospeli_records_undo', { seq: f.undo.seq }, 'records-manager'), code('forbidden'));
  await assert.rejects(run('ospeli_records_undo', { seq: f.undo.seq }, { type: 'agent', role: 'records-clerk', agent: 'x' }), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_records_undo', { seq: 1 }, 'records-clerk'), code('not-found'), 'not a folder move');
  out('ospeli_records_undo', await run('ospeli_records_undo', { seq: f.undo.seq }, 'records-clerk'));
  f = await run('ospeli_records_folder_find', { folder: 'fo-00001' }, 'records-clerk');
  assert.deepEqual([f.state, f.requests.length], ['filed', 1], 'back on the shelf; the request waits again');
  await assert.rejects(run('ospeli_records_undo', { seq: 999999 }, 'records-clerk'), code('not-found'));
  // A later move on the folder: the earlier one cannot be undone. Too late after 10 minutes.
  const a = await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'ward-a1' }, 'records-clerk');
  await run('ospeli_records_folder_move', { folder: 'fo-00002', step: 'back' }, 'records-clerk');
  await assert.rejects(run('ospeli_records_undo', { seq: a.events[0] }, 'records-clerk'), code('conflict'));
  const b = await run('ospeli_records_folder_move', { folder: 'fo-00003', step: 'sent', to: 'ward-a1' }, 'records-clerk');
  advance(11);
  await assert.rejects(run('ospeli_records_undo', { seq: b.events[0] }, 'records-clerk'), code('conflict'), 'too late');
});

test('agents: a request is a proposal that changes nothing until a person accepts; moves and missing are refused (witness) and nothing is queued; a folder read gives counts only', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'records-bot', role: 'records-clerk', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'records-clerk', agent: 'records-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_records_request', { folder: 'fo-00001', to: 'dept-outpatients' }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
  const queued = (await core.proposals()).length;
  for (const [name, input] of [['ospeli_records_folder_move', { folder: 'fo-00002', step: 'sent', to: 'ward-a1' }], ['ospeli_records_folder_missing', { folder: 'fo-00002', missing: true }]]) {
    await assert.rejects(run(name, input, bot), (err) => err.code === 'forbidden' && err.detail?.witness === true, name);
  }
  assert.equal((await core.proposals()).length, queued, 'nothing queued for a witness step');
  assert.equal(await core.eventCount(), n);
  await assert.rejects(run('ospeli_records_undo', { seq: 1 }, bot), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_records_guide_set', { on: false }, { type: 'agent', role: 'records-manager', agent: 'records-bot' }), (err) => err instanceof CommandError);
  const read = await run('ospeli_records_folder_find', { folder: 'fo-00001' }, bot);
  out('ospeli_records_folder_find', read);
  assert.equal(read.format, 'short');
  for (const k of ['moves', 'place', 'placeName', 'requests', 'checkPlaces', 'state']) assert.ok(!(k in read), `no ${k} for an agent`);
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'porter'), code('forbidden'));
  assert.equal((await run('ospeli_proposals_accept', { id: p.proposal.id }, 'records-clerk')).status, 'accepted');
  assert.equal((await run('ospeli_records_requests', {}, 'records-clerk')).total, 1);
  // An agent allowed on one ward only cannot ask for a folder at a department (outside any ward).
  await run('ospeli_agents_add', { name: 'one-ward-bot', role: 'ward-nurse', wards: [wards[0]], days: 30 }, 'coo');
  await assert.rejects(run('ospeli_records_request', { folder: 'fo-00003', to: 'dept-outpatients' }, { type: 'agent', role: 'ward-nurse', agent: 'one-ward-bot' }), (err) => err instanceof CommandError);
});

test('the guide switch: off shows no suggestions and everything else works the same', async () => {
  const { run } = await site({ modules: true });
  const on = await run('ospeli_records_overview', {}, 'records-manager');
  assert.equal(on.guide.on, true);
  for (const r of on.guide.rules) assert.match(r.basis, /example setting, not a standard/i);
  assert.ok(on.guide.suggestions.length >= 1, 'the example has something to suggest');
  await assert.rejects(run('ospeli_records_guide_set', { on: true }, 'records-manager'), code('conflict'));
  out('ospeli_records_guide_set', await run('ospeli_records_guide_set', { on: false }, 'records-manager'));
  const off = await run('ospeli_records_overview', {}, 'records-manager');
  assert.deepEqual([off.guide.on, off.guide.suggestions], [false, []]);
  assert.deepEqual(off.counts, on.counts);
  assert.deepEqual(off.kpis, on.kpis);
  const q = await run('ospeli_records_requests', {}, 'records-clerk');
  if (q.requests.length) assert.equal((await run('ospeli_records_request_cancel', { request: q.requests[0].request, reason: 'other' }, 'records-clerk')).status, 'done', 'works with the guide off');
  assert.match(on.comingLater, /clinic pull list, coding queue, release of information/);
  assert.match(on.notPlanned, /duplicate review/i);
});

test('an older device whose example hospital has no records library: honest empty answers, writes refused', async () => {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  const ents = generateHospital({ end: NOW, modules: false }).entities.filter((x) => x.id !== LIBRARY);
  await core.putEntities(ents, 'ops-manager', 'an older example hospital');
  const q = await runCommand(core, 'ospeli_records_requests', {}, human('records-clerk'));
  assert.deepEqual([q.libraryReady, q.total, q.requests], [false, 0, []]);
  const o = await runCommand(core, 'ospeli_records_overview', {}, human('records-manager'));
  assert.deepEqual([o.libraryReady, o.counts.map((c) => c.count)], [false, [0, 0, 0, 0]]);
  await assert.rejects(runCommand(core, 'ospeli_records_request', { folder: 'fo-00001', to: 'ward-a1' }, human('ward-nurse')), code('conflict'));
});

test('the synthetic history: only the module\'s own events, every step applies, F1 and F2 untouched, and the measures have values', async () => {
  const a = generateHospital({ end: NOW });
  const mine = a.events.filter((x) => x.type.startsWith('records.'));
  assert.ok(mine.length > 1000);
  const seqd = a.events.map((x, i) => ({ ...x, seq: i + 1 }));
  const s = deriveRecords(seqd);
  assert.equal(s.folders.size, 400);
  // Every move in the history fits the record: nothing was left out as out of order.
  const applied = [...s.folders.values()].reduce((n, f) => n + f.moves.length, 0);
  assert.equal(applied, mine.filter((x) => ['records.folder-moved', 'records.folder-missing', 'records.folder-found'].includes(x.type)).length);
  for (const f of ['fo-00001', 'fo-00002']) assert.deepEqual([s.folders.get(f).state, s.folders.get(f).moves.length], ['filed', 0]);
  assert.ok(!mine.some((x) => x.data && (x.data.folder === 'fo-00001' || x.data.folder === 'fo-00002') && x.type !== 'records.folder-registered'));
  const c = countsAt(s, NOW);
  assert.ok(c.out.count >= 5 && c.missing.count >= 1, JSON.stringify(c));
  const since = new Date(Date.parse(NOW) - 30 * 864e5).toISOString();
  const k = retrievalTime(seqd, { since, until: NOW });
  assert.ok(k.n > 200 && k.value > 0 && k.p90 >= k.value, JSON.stringify(k));
  assert.ok(waitingRequests(s.requests, NOW).length >= 1);
  // No free text: every value in the history is an id, a pick, a time or a boolean.
  for (const x of mine) for (const v of Object.values(x.data || {})) assert.ok(typeof v === 'boolean' || /^[a-z0-9-]+$/.test(v) || !Number.isNaN(Date.parse(v)), `${x.type}: ${v}`);
  assert.equal(pack.KPIS.length, 1);
  assert.match(pack.KPIS[0].source, /local definition/);
});
