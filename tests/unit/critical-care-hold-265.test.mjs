// Critical care slice 3 (ospeli/ospeli#265): admissions expected. The charge nurse holds an empty open
// bed for a referral that is waiting, with when it is expected; the held bed is not counted as free,
// can be given only to that referral, and cannot be closed while held. Release (with a reason picked),
// Undo, an agent only proposes, and the measure "bed held to admitted" recomputed from a hand-built
// event log (hand-checked numbers). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/critical-care/commands.js';
import { deriveUnit, countsOf, holdToAdmit, occupancy, bedWait, CODE_KIND } from '../../web/app/modules/critical-care/logic.js';

const NOW = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site({ modules = false, end = NOW } = {}) {
  let t = Date.parse(end); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (t += 1000) : t) });
  await loadSyntheticHospital(core, { end, modules });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { t += m * MIN; } };
}
const refer = async (run, service = 'theatres') => (await run('ospeli_codes_open', { kind: CODE_KIND, service, source: 'referral' }, 'cc-nic')).code;

// ---- a day built by hand (UTC), 1 Nov ----
//   pc-00001 theatres, referred 08:00, bed 1 held 08:30 (expected 10:30), admitted to bed 1 at 10:00 -> 1.5 h
//   pc-00002 ED, referred 09:00, bed 2 held 09:00, released 09:45 (not coming)            -> released unused
//   pc-00003 ward, referred 11:00, bed 3 held 11:00, undone 11:05; held again bed 4 11:10, admitted bed 4 at 13:40 -> 2.5 h
//   pc-00004 theatres, referred 12:00, bed 5 held 12:00, referral ended (not needed) 12:30 -> released unused
//   pc-00005 ED, referred 14:00, bed 6 held 14:00, still held at the end                 -> held now
//   pc-00006 ED, referred 15:00, admitted bed 7 at 16:00 with no hold                      -> not counted
const D = '2026-11-01T';
let seq = 0;
const e = (type, subject, hhmm, data = null) => ({ seq: ++seq, type, subject, actorRole: 'cc-nic', at: `${D}${hhmm}:00.000Z`, data });
const open = (c, service, hhmm) => e('code.opened', c, hhmm, { kind: CODE_KIND, service, source: 'referral' });
const at = (hhmm) => `${D}${hhmm}:00.000Z`;
function handLog() {
  seq = 0;
  const log = [
    open('pc-00001', 'theatres', '08:00'), e('critcare.bed-held', 'pc-00001', '08:30', { bedId: 'ccu-bed-01', expectedAt: at('10:30') }),
    open('pc-00002', 'ed', '09:00'), e('critcare.bed-held', 'pc-00002', '09:00', { bedId: 'ccu-bed-02', expectedAt: at('10:00') }),
    e('critcare.hold-released', 'pc-00002', '09:45', { bedId: 'ccu-bed-02', reason: 'not-coming' }),
    e('critcare.admitted', 'pc-00001', '10:00', { bedId: 'ccu-bed-01' }),
    open('pc-00003', 'ward', '11:00'), e('critcare.bed-held', 'pc-00003', '11:00', { bedId: 'ccu-bed-03', expectedAt: at('12:00') }),
  ];
  const held3 = log.at(-1).seq;
  log.push(e('critcare.undone', 'pc-00003', '11:05', { seq: held3, undid: 'critcare.bed-held' }),
    e('critcare.bed-held', 'pc-00003', '11:10', { bedId: 'ccu-bed-04', expectedAt: at('13:10') }),
    open('pc-00004', 'theatres', '12:00'), e('critcare.bed-held', 'pc-00004', '12:00', { bedId: 'ccu-bed-05', expectedAt: at('14:00') }),
    e('critcare.referral-ended', 'pc-00004', '12:30', { reason: 'not-needed' }),
    e('critcare.admitted', 'pc-00003', '13:40', { bedId: 'ccu-bed-04' }),
    open('pc-00005', 'ed', '14:00'), e('critcare.bed-held', 'pc-00005', '14:00', { bedId: 'ccu-bed-06', expectedAt: at('15:00') }),
    open('pc-00006', 'ed', '15:00'), e('critcare.admitted', 'pc-00006', '16:00', { bedId: 'ccu-bed-07' }));
  return log;
}

test('the record: a held bed belongs to its referral, is not free, and the hold ends on admission, release or the referral ending', () => {
  const u = deriveUnit(handLog());
  const b = (n) => u.beds.get(`ccu-bed-0${n}`);
  assert.deepEqual([b(1).code, b(1).heldFor], ['pc-00001', null], 'admitted to the held bed: the hold is used');
  assert.equal(b(2).heldFor, null, 'released');
  assert.equal(b(3).heldFor, null, 'undone');
  assert.deepEqual([b(4).code, b(4).heldFor], ['pc-00003', null]);
  assert.equal(b(5).heldFor, null, 'the referral ended');
  assert.deepEqual([b(6).heldFor, b(6).expectedAt, u.stays.get('pc-00005').heldBedId], ['pc-00005', at('15:00'), 'ccu-bed-06']);
  // Beds 1, 4, 7 occupied; bed 6 held; beds 2, 3, 5, 8 free and staffed.
  assert.deepEqual(countsOf(u.beds), { beds: 8, open: 8, closed: 0, staffed: 8, occupied: 3, staffedFree: 4, occupiedNotStaffed: 0 });
});

test('the measure "bed held to admitted", recomputed from the hand log (hand-checked)', () => {
  const log = handLog();
  const m = holdToAdmit(log, { since: at('00:00'), until: '2026-11-02T00:00:00.000Z' });
  // Timed: 1.5 h and 2.5 h -> median 2.0 h. Released unused: pc-00002 and pc-00004. Held now: pc-00005.
  assert.deepEqual(m, { value: 2, n: 2, released: 2, heldNow: 1 });
  // A period that ends before the second admission: only the first is timed, and pc-00003's hold is still open.
  assert.deepEqual(holdToAdmit(log, { since: at('00:00'), until: at('13:00') }), { value: 1.5, n: 1, released: 2, heldNow: 1 });
  // Holds change no other measure: the log without them gives the same occupancy and wait for a bed.
  const plain = log.filter((x) => !['critcare.bed-held', 'critcare.hold-released', 'critcare.undone'].includes(x.type));
  const p = { since: at('00:00'), until: '2026-11-02T00:00:00.000Z' };
  const r9 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v]));
  assert.deepEqual([r9(occupancy(log, p)), bedWait(log, p)], [r9(occupancy(plain, p)), bedWait(plain, p)]);
  const k = pack.KPIS.find((x) => x.id === 'cc-hold');
  assert.ok(k && k.name === 'Bed held to admitted' && /local definition/.test(k.source) && k.definition && k.leavesOut);
});

test('the charge nurse holds a bed for an expected admission: board, refusals, admit, release, Undo', async () => {
  const { core, run, advance } = await site();
  const c = await refer(run);
  const other = await refer(run, 'ed');
  // Refusals first.
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 45 }, 'cc-nic'), code('invalid-input'), 'only the picks');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 60, note: 'x' }, 'cc-nic'), code('invalid-input'), 'no free text');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: 'pc-99999', bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'cc-nic'), code('not-found'));
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: '<script>', expectedInMinutes: 60 }, 'cc-nic'), code('invalid-input'));
  await run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-08', reason: 'equipment' }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-08', expectedInMinutes: 60 }, 'cc-nic'), code('conflict'), 'a closed bed');
  await run('ospeli_critcare_admit', { code: other, bedId: 'ccu-bed-01' }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-01', expectedInMinutes: 60 }, 'cc-nic'), code('conflict'), 'a bed with a patient');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: other, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'cc-nic'), code('conflict'), 'a patient already in the unit');
  // The hold.
  let b0 = await run('ospeli_critcare_board', {}, 'cc-nic');
  const h = await run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 120 }, 'cc-nic');
  out('ospeli_critcare_hold_bed', h);
  let b = await run('ospeli_critcare_board', {}, 'cc-nic');
  out('ospeli_critcare_board', b);
  const bed = b.beds.find((x) => x.id === 'ccu-bed-02');
  const ref = b.referrals.find((x) => x.code === c);
  assert.equal(bed.heldFor, c);
  assert.equal(Date.parse(bed.expectedAt) - Date.parse(b.asOf) <= 120 * MIN && Date.parse(bed.expectedAt) - Date.parse(b.asOf) > 118 * MIN, true, 'expected in about 2 hours');
  assert.deepEqual([ref.heldBedId, ref.heldBedWord, ref.expectedAt], ['ccu-bed-02', 'Bed 2', bed.expectedAt]);
  assert.deepEqual([b.counts.held, b.counts.staffedFree], [1, b0.counts.staffedFree - 1], 'a held bed is not free');
  assert.equal(bed.undo.seq, h.events[0], 'Undo on the bed');
  assert.equal(ref.undo.seq, h.events[0], 'Undo on the referral');
  assert.ok(b.picks.holdIn && b.picks.releaseReasons);
  // While held: no second hold, not given to another referral, not closed.
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-03', expectedInMinutes: 60 }, 'cc-nic'), code('conflict'), 'one hold per referral');
  const third = await refer(run, 'ward');
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: third, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'cc-nic'), code('conflict'), 'held for someone else');
  await assert.rejects(run('ospeli_critcare_admit', { code: third, bedId: 'ccu-bed-02' }, 'cc-nic'), code('conflict'), 'given only to its referral');
  await assert.rejects(run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-02', reason: 'equipment' }, 'cc-nic'), code('conflict'), 'not closed while held');
  // Undo the hold: the bed is free again, both steps stay in the record.
  await run('ospeli_critcare_undo', { seq: h.events[0] }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.deepEqual([b.beds.find((x) => x.id === 'ccu-bed-02').heldFor, b.counts.held], [null, 0]);
  // Hold again, release with a reason, undo the release (the hold is back), then admit to the held bed.
  await run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 30 }, 'cc-manager');
  await assert.rejects(run('ospeli_critcare_release_hold', { code: c, reason: 'because' }, 'cc-nic'), code('invalid-input'));
  await assert.rejects(run('ospeli_critcare_release_hold', { code: third, reason: 'other' }, 'cc-nic'), code('conflict'), 'no hold');
  const r = await run('ospeli_critcare_release_hold', { code: c, reason: 'bed-needed' }, 'cc-nic');
  out('ospeli_critcare_release_hold', r);
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.referrals.find((x) => x.code === c).heldBedId, null, 'released: still waiting, no bed held');
  assert.equal(b.referrals.find((x) => x.code === c).undo.seq, r.events[0]);
  await run('ospeli_critcare_undo', { seq: r.events[0] }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-02').heldFor, c, 'the release undone: held again');
  advance(40);
  await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-02' }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.deepEqual([b.beds.find((x) => x.id === 'ccu-bed-02').code, b.beds.find((x) => x.id === 'ccu-bed-02').heldFor, b.counts.held], [c, null, 0]);
  const m = await run('ospeli_critcare_measures', { days: 1 }, 'cc-manager');
  out('ospeli_critcare_measures', m);
  const k = m.kpis.find((x) => x.id === 'cc-hold');
  assert.ok(k.n === 1 && k.value > 0.6 && k.value < 0.75, `timed from the hold that was used: ${k.value}`);
  // Recorded by role, never a person; audited.
  const held = (await core.events({ type: ['critcare.bed-held'] })).at(-1);
  assert.deepEqual([held.actorRole, Object.keys(held.data).sort()], ['cc-manager', ['bedId', 'expectedAt']]);
  assert.ok((await core.auditLog()).some((a) => a.action === 'critcare.bed-held'), 'audited');
  // Ending a referral releases its hold.
  await run('ospeli_critcare_hold_bed', { code: third, bedId: 'ccu-bed-03', expectedInMinutes: 60 }, 'cc-nic');
  await run('ospeli_critcare_end_referral', { code: third, reason: 'not-needed' }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-03').heldFor, null);
});

test('roles and agents: the flow coordinator cannot hold; an agent\'s hold is a proposal that writes nothing', async () => {
  const { core, run } = await site();
  const c = await refer(run);
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'bed-manager'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, 'ops-manager'), code('forbidden'));
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'hold-bot', role: 'cc-nic', wards, days: 30 }, 'coo');
  const n = await core.eventCount();
  const p = await run('ospeli_critcare_hold_bed', { code: c, bedId: 'ccu-bed-02', expectedInMinutes: 60 }, { type: 'agent', role: 'cc-nic', agent: 'hold-bot' });
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
  for (const name of ['ospeli_critcare_hold_bed', 'ospeli_critcare_release_hold']) {
    const cmd = commandByName(name);
    assert.ok(cmd && cmd.kind === 'write' && cmd.approval === true, `${name} is registered as a write`);
    assert.ok(cmd.example?.input, `${name} has an example`);
  }
});

test('the synthetic history holds beds for some admissions, none left open at the end, and replays cleanly', () => {
  const end = NOW;
  const { events } = generateHospital({ end, modules: true });
  const cc = events.filter((x) => x.type.startsWith('critcare.') || x.type === 'code.opened');
  const seqd = cc.map((x, i) => ({ ...x, seq: i + 1 }));
  const holds = seqd.filter((x) => x.type === 'critcare.bed-held');
  assert.ok(holds.length >= 5, `holds in the history: ${holds.length}`);
  const u = deriveUnit(seqd);
  assert.equal([...u.beds.values()].filter((b) => b.heldFor).length, 0, 'no hold open at the end, so the example\'s counts are unchanged');
  const m = holdToAdmit(seqd, { since: new Date(Date.parse(end) - 30 * 864e5).toISOString(), until: end });
  assert.ok(m.n >= 5 && m.value > 0, `bed held to admitted: ${m.value} h, n ${m.n}`);
  assert.ok(pack.KPIS.length === 7);
});
