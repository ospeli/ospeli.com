// Critical care capacity (module critical-care, area A8): its commands without the screen, the five
// measures recomputed from a hand-built event log (hand-checked numbers), the two guide rules and their
// switch, Undo, refusals and attack tests, an agent's write waiting for a person, and the synthetic
// history replaying cleanly. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/critical-care/commands.js';
import {
  deriveUnit, countsOf, occupancy, stepDownDelay, outOfHours, turnedAway, bedWait, wardOffer, waitingNow, guideOn, ruleStepDownOverLimit, ruleOutOfHoursRising, CODE_KIND,
} from '../../web/app/modules/critical-care/logic.js';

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
const refer = async (run, service = 'ed', who = 'cc-nic') => (await run('ospeli_codes_open', { kind: CODE_KIND, service, source: 'referral' }, who)).code;

// ---- a day in the unit, built by hand (UTC; the site offset is passed separately) ----
// 1 Nov. Beds 1 to 8 (ccu-bed-01..08).
//   pc-00001 ED, referred 00:00, bed 1 02:00, ready 10:00, ward bed asked 10:30 (ward-a1), left to ward-a1 14:00
//   pc-00002 theatres, referred 01:00, bed 2 01:30, ready 12:00, left to ward-a2 23:00
//   pc-00003 ward, referred 03:00, turned away (no bed) 05:00
//   pc-00004 ED, referred 04:00, bed 3 08:00, left: transfer out (no staff) 20:00
//   pc-00005 ED, referred 06:00, bed 4 06:00, left to ward-a1 22:30 with no "ready" recorded
//   bed 5 not staffed 00:00 to 12:00; bed 8 closed 00:00 to 06:00.
const D = '2026-11-01T';
let seq = 0;
const e = (type, subject, hhmm, data = null) => ({ seq: ++seq, type, subject, actorRole: 'cc-nic', at: `${D}${hhmm}:00.000Z`, data });
const open = (c, service, hhmm) => e('code.opened', c, hhmm, { kind: CODE_KIND, service, source: 'referral' });
function handLog() {
  seq = 0;
  return [
    e('critcare.bed-unstaffed', 'ccu-bed-05', '00:00'), e('critcare.bed-closed', 'ccu-bed-08', '00:00', { reason: 'equipment' }),
    open('pc-00001', 'ed', '00:00'), open('pc-00002', 'theatres', '01:00'),
    e('critcare.admitted', 'pc-00002', '01:30', { bedId: 'ccu-bed-02' }), e('critcare.admitted', 'pc-00001', '02:00', { bedId: 'ccu-bed-01' }),
    open('pc-00003', 'ward', '03:00'), open('pc-00004', 'ed', '04:00'), e('critcare.referral-ended', 'pc-00003', '05:00', { reason: 'no-bed' }),
    open('pc-00005', 'ed', '06:00'), e('critcare.admitted', 'pc-00005', '06:00', { bedId: 'ccu-bed-04' }), e('critcare.bed-reopened', 'ccu-bed-08', '06:00'),
    e('critcare.admitted', 'pc-00004', '08:00', { bedId: 'ccu-bed-03' }), e('critcare.ready', 'pc-00001', '10:00', { bedId: 'ccu-bed-01' }),
    e('critcare.ward-bed-asked', 'pc-00001', '10:30', { bedId: 'ccu-bed-01', wardId: 'ward-a1' }), e('critcare.ready', 'pc-00002', '12:00', { bedId: 'ccu-bed-02' }),
    e('critcare.bed-staffed', 'ccu-bed-05', '12:00'), e('critcare.left', 'pc-00001', '14:00', { bedId: 'ccu-bed-01', destination: 'ward', wardId: 'ward-a1' }),
    e('critcare.left', 'pc-00004', '20:00', { bedId: 'ccu-bed-03', destination: 'transfer-out', reason: 'no-staff' }),
    e('critcare.left', 'pc-00005', '22:30', { bedId: 'ccu-bed-04', destination: 'ward', wardId: 'ward-a1' }),
    e('critcare.left', 'pc-00002', '23:00', { bedId: 'ccu-bed-02', destination: 'ward', wardId: 'ward-a2' }),
  ];
}
const P = { since: `${D}00:00:00.000Z`, until: '2026-11-02T00:00:00.000Z' };

test('the five measures, recomputed from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  // 1. Occupied bed-hours: bed 1 02:00-14:00 = 12, bed 2 01:30-23:00 = 21.5, bed 3 08:00-20:00 = 12, bed 4 06:00-22:30 = 16.5: 62.
  //    Open: 8 beds x 24 h = 192, less bed 8 closed 6 h = 186. Staffed: 186 less bed 5 not staffed 12 h = 174.
  const occ = occupancy(E, P);
  assert.deepEqual([occ.numerator, occ.denominator, occ.staffedDenominator], [62, 186, 174]);
  assert.equal(occ.value, 62 / 186);
  assert.equal(occ.staffedValue, 62 / 174);
  // 2. Moves to a ward: pc-00001 4 h (not over the 4-hour example limit), pc-00002 11 h (over), pc-00005 no "ready" (left out, counted).
  assert.deepEqual(stepDownDelay(E, P), { value: 7.5, n: 2, overLimit: 1, noReady: 1 });
  // 3. Out of hours (22:00 to 06:59): 23:00 and 22:30 of the three moves to a ward.
  assert.deepEqual(outOfHours(E, P), { value: 2 / 3, numerator: 2, denominator: 3 });
  //    At a site four hours behind UTC the same moves were at 19:00, 18:30 and 10:00: none out of hours.
  assert.deepEqual(outOfHours(E, { ...P, offsetMinutes: -240 }), { value: 0, numerator: 0, denominator: 3 });
  // 4. Turned away for capacity: 1 (pc-00003) of 1 + 4 admitted; one transfer out for no staff beside it.
  assert.deepEqual(turnedAway(E, P), { value: 1 / 5, numerator: 1, denominator: 5, transfersOut: 1 });
  // 5. Wait for a bed: 2, 0.5, 4 and 0 hours: median 1.25.
  assert.deepEqual(bedWait(E, P), { value: 1.25, n: 4 });
  // A period with nothing in it: no value, never a zero.
  assert.equal(stepDownDelay(E, { since: '2026-10-01T00:00:00.000Z', until: '2026-10-02T00:00:00.000Z' }).value, null);
});

test('the board at a moment: counts, waits longest first, occupied but not staffed is counted; an undone step is left out', () => {
  const E = handLog().filter((x) => x.at <= `${D}12:00:00.000Z`);
  const u = deriveUnit(E);
  // 12:00: beds 1, 2, 3, 4 occupied; bed 5 staffed again at 12:00; bed 8 reopened.
  assert.deepEqual(countsOf(u.beds), { beds: 8, open: 8, closed: 0, staffed: 8, occupied: 4, staffedFree: 4, occupiedNotStaffed: 0 });
  const w = waitingNow(u.stays, `${D}12:00:00.000Z`);
  assert.deepEqual(w.referrals.map((x) => x.code), []);
  assert.deepEqual(w.ready.map((x) => [x.code, x.waitMinutes]), [['pc-00001', 120], ['pc-00002', 0]]);
  // Bed 2's patient in a bed marked not staffed: counted, never hidden.
  const E2 = [...E, e('critcare.bed-unstaffed', 'ccu-bed-02', '12:05')];
  assert.equal(countsOf(deriveUnit(E2).beds).occupiedNotStaffed, 1);
  // Undo the ready of pc-00002: it is no longer on the ready list.
  const readySeq = E.find((x) => x.type === 'critcare.ready' && x.subject === 'pc-00002').seq;
  const E3 = [...E, e('critcare.undone', 'pc-00002', '12:06', { seq: readySeq })];
  assert.deepEqual(waitingNow(deriveUnit(E3).stays, `${D}12:10:00.000Z`).ready.map((x) => x.code), ['pc-00001']);
});

test('guide rules: the step-down limit, and out-of-hours rising only with enough moves in both periods', () => {
  const E = handLog().filter((x) => x.at <= `${D}12:00:00.000Z`);
  const u = deriveUnit(E);
  assert.equal(ruleStepDownOverLimit(u.stays, `${D}14:00:00.000Z`), null, 'exactly 4 hours is not over');
  assert.deepEqual(ruleStepDownOverLimit(u.stays, `${D}14:01:00.000Z`).codes.map((c) => c.code), ['pc-00001']);
  // Too few moves: silent, and says so.
  const r = ruleOutOfHoursRising(handLog(), { now: '2026-11-02T00:00:00.000Z' });
  assert.equal(r.silent, true);
  // 10 moves in each period: before 1 at night of 10, recent 5 at night of 10: rising.
  const L = []; seq = 1000;
  const move = (n, iso) => { const c = `pc-${String(n).padStart(5, '0')}`; L.push({ seq: ++seq, type: 'code.opened', subject: c, actorRole: 'cc-nic', at: iso, data: { kind: CODE_KIND, service: 'ed' } },
    { seq: ++seq, type: 'critcare.admitted', subject: c, actorRole: 'cc-nic', at: iso, data: { bedId: 'ccu-bed-01' } },
    { seq: ++seq, type: 'critcare.left', subject: c, actorRole: 'cc-nic', at: iso, data: { bedId: 'ccu-bed-01', destination: 'ward', wardId: 'ward-a1' } }); };
  const nowIso = '2026-12-01T12:00:00.000Z'; const base = Date.parse(nowIso);
  for (let i = 0; i < 10; i++) move(100 + i, new Date(base - (40 + i) * 864e5 + (i < 1 ? -10 : 0) * 36e5).toISOString().replace(/T\d\d/, i < 1 ? 'T23' : 'T12'));
  for (let i = 0; i < 10; i++) move(200 + i, new Date(base - (5 + i) * 864e5).toISOString().replace(/T\d\d/, i < 5 ? 'T23' : 'T12'));
  const rr = ruleOutOfHoursRising(L, { now: nowIso });
  assert.deepEqual([rr.silent, rr.recent.numerator, rr.recent.denominator, rr.before.numerator, rr.before.denominator], [undefined, 5, 10, 1, 10]);
  assert.equal(guideOn([]), true, 'on unless switched off');
});

test('the charge nurse\'s main task through the commands: referral, bed, ready, ward bed asked, left; the board and the measures change', async () => {
  const { core, run } = await site();
  const b0 = await run('ospeli_critcare_board', {}, 'cc-nic');
  out('ospeli_critcare_board', b0);
  assert.equal(b0.counts.occupied, 0);
  const c = await refer(run, 'theatres');
  let b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.deepEqual(b.referrals.map((x) => [x.code, x.fromWord]), [[c, 'Operating theatres']]);
  out('ospeli_critcare_admit', await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-05' }, 'cc-nic'));
  out('ospeli_critcare_set_staffed', await run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-03', staffed: false }, 'cc-nic'));
  await run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic');
  await run('ospeli_critcare_ward_bed_asked', { code: c, wardId: 'ward-b1' }, 'bed-manager');
  b = await run('ospeli_critcare_board', {}, 'cc-manager');
  assert.deepEqual([b.counts.occupied, b.counts.staffed, b.counts.open], [1, 7, 8], 'bed 3 not staffed stays open');
  assert.deepEqual(b.ready.map((x) => [x.code, x.wardId]), [[c, 'ward-b1']]);
  await run('ospeli_critcare_record_left', { code: c, destination: 'ward', wardId: 'ward-b1' }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.deepEqual([b.counts.occupied, b.ready.length, b.recent[0].code, b.recent[0].destination], [0, 0, c, 'ward']);
  const m = await run('ospeli_critcare_measures', { days: 1 }, 'cc-manager');
  out('ospeli_critcare_measures', m);
  const k = Object.fromEntries(m.kpis.map((x) => [x.id, x]));
  assert.equal(k['cc-step-down-delay'].n, 1);
  assert.equal(k['cc-bed-wait'].n, 1);
  for (const x of m.kpis) assert.ok(x.definition && x.source, `${x.id} has a definition and a source`);
  // Every event is the module's own or the shared code's; the role is recorded, never a person; no key names a person or staff.
  for (const ev_ of await core.events({ type: ['critcare.admitted', 'critcare.left', 'critcare.bed-unstaffed', 'critcare.ready', 'critcare.ward-bed-asked'] })) {
    assert.ok(['cc-nic', 'bed-manager'].includes(ev_.actorRole));
    for (const key of Object.keys(ev_.data || {})) assert.ok(!/staff|name|phone|email/i.test(key), key);
  }
  const audit = (await core.auditLog()).map((a) => a.action);
  for (const a of ['critcare.admitted', 'critcare.ready', 'critcare.ward-bed-asked', 'critcare.left']) assert.ok(audit.includes(a), `${a} audited`);
});

test('refusals: wrong role, bad input, wrong state, made-up ids, unknown fields', async () => {
  const { run } = await site();
  const c = await refer(run);
  await assert.rejects(run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-01' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-01', staffed: false }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_guide_set', { on: false }, 'cc-nic'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_admit', { code: c, bedId: 'ward-a1-bed-01' }, 'cc-nic'), code('invalid-input'), 'only the unit\'s beds');
  await assert.rejects(run('ospeli_critcare_admit', { code: 'pc-99999', bedId: 'ccu-bed-01' }, 'cc-nic'), code('not-found'), 'a made-up code');
  await assert.rejects(run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-01', severity: 3 }, 'cc-nic'), code('invalid-input'), 'no field it does not know (no score)');
  await assert.rejects(run('ospeli_critcare_admit', { code: 'Jane Doe', bedId: 'ccu-bed-01' }, 'cc-nic'), code('invalid-input'), 'a name is not a code');
  await assert.rejects(run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic'), code('conflict'), 'not in the unit yet');
  await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-01' }, 'cc-nic');
  const c2 = await refer(run, 'ward');
  await assert.rejects(run('ospeli_critcare_admit', { code: c2, bedId: 'ccu-bed-01' }, 'cc-nic'), code('conflict'), 'bed has a patient');
  await assert.rejects(run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-01', reason: 'equipment' }, 'cc-nic'), code('conflict'), 'an occupied bed cannot be closed');
  await assert.rejects(run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-02', reason: 'no-staff' }, 'cc-nic'), code('invalid-input'), 'no staffing reason to close a bed');
  await run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-02', reason: 'equipment' }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_admit', { code: c2, bedId: 'ccu-bed-02' }, 'cc-nic'), code('conflict'), 'a closed bed');
  await assert.rejects(run('ospeli_critcare_close_bed', { bedId: 'ccu-bed-02', reason: 'equipment' }, 'cc-nic'), code('conflict'), 'already closed');
  await run('ospeli_critcare_reopen_bed', { bedId: 'ccu-bed-02' }, 'cc-manager');
  await assert.rejects(run('ospeli_critcare_ward_bed_asked', { code: c, wardId: 'ward-a1' }, 'cc-nic'), code('conflict'), 'not ready yet');
  await run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic'), code('conflict'), 'twice');
  await assert.rejects(run('ospeli_critcare_ward_bed_asked', { code: c, wardId: 'ward-zz' }, 'cc-nic'), code('not-found'), 'a made-up ward');
  await assert.rejects(run('ospeli_critcare_record_left', { code: c, destination: 'ward' }, 'cc-nic'), code('invalid-input'), 'which ward');
  await assert.rejects(run('ospeli_critcare_record_left', { code: c, destination: 'transfer-out' }, 'cc-nic'), code('invalid-input'), 'why');
  await assert.rejects(run('ospeli_critcare_record_left', { code: c, destination: 'other', reason: 'no-bed' }, 'cc-nic'), code('invalid-input'));
  await run('ospeli_critcare_withdraw_ready', { code: c }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_withdraw_ready', { code: c }, 'cc-nic'), code('conflict'));
  await run('ospeli_critcare_end_referral', { code: c2, reason: 'no-bed' }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_end_referral', { code: c2, reason: 'no-bed' }, 'cc-nic'), code('conflict'), 'already ended');
  await assert.rejects(run('ospeli_critcare_admit', { code: c2, bedId: 'ccu-bed-03' }, 'cc-nic'), code('conflict'), 'an ended referral');
  await assert.rejects(run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-04', staffed: true }, 'cc-nic'), code('conflict'), 'already staffed');
  // A clinics code is not a critical care referral.
  const other = (await run('ospeli_codes_open', { kind: 'outpatient-referral', service: 'eye', source: 'referral' }, 'booking-clerk')).code;
  await assert.rejects(run('ospeli_critcare_admit', { code: other, bedId: 'ccu-bed-03' }, 'cc-nic'), code('not-found'));
});

test('Undo: within 10 minutes, only when nothing happened since, by a role that may, never by an agent', async () => {
  const { run, advance } = await site();
  const s = await run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-06', staffed: false }, 'cc-nic');
  let b = await run('ospeli_critcare_board', {}, 'cc-nic');
  const bed = b.beds.find((x) => x.id === 'ccu-bed-06');
  assert.deepEqual([bed.staffed, bed.undo.seq], [false, s.events[0]]);
  await assert.rejects(run('ospeli_critcare_undo', { seq: s.events[0] }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_undo', { seq: s.events[0] }, { type: 'agent', role: 'cc-nic', agent: 'x' }), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_critcare_undo', { seq: 1 }, 'cc-nic'), code('not-found'), 'not a step of this module');
  out('ospeli_critcare_undo', await run('ospeli_critcare_undo', { seq: s.events[0] }, 'cc-nic'));
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-06').staffed, true);
  await assert.rejects(run('ospeli_critcare_undo', { seq: s.events[0] }, 'cc-nic'), code('conflict'), 'already undone');
  // Left the unit undone: the patient is back in the bed.
  const c = await refer(run);
  await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-01' }, 'cc-nic');
  const left = await run('ospeli_critcare_record_left', { code: c, destination: 'other' }, 'cc-nic');
  await run('ospeli_critcare_undo', { seq: left.events[0] }, 'cc-nic');
  b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-01').code, c);
  // Something later on the same bed: no undo of the earlier step.
  const r = await run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic');
  const admitSeq = (await run('ospeli_critcare_board', {}, 'cc-nic')).beds.find((x) => x.id === 'ccu-bed-01').undo.seq;
  assert.equal(admitSeq, r.events[0], 'the latest step is the one offered');
  advance(11);
  await assert.rejects(run('ospeli_critcare_undo', { seq: r.events[0] }, 'cc-nic'), code('conflict'), 'too late');
});

test('Undo by the patient flow coordinator (#265): the steps that role may take, and only those', async () => {
  const { run } = await site();
  const c = await refer(run);
  await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-02' }, 'cc-nic');
  await run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic');
  // A step the coordinator did not and could not take (ready, written by the charge nurse's command): refused.
  const ready = (await run('ospeli_critcare_board', {}, 'bed-manager')).beds.find((x) => x.id === 'ccu-bed-02').undo;
  await assert.rejects(run('ospeli_critcare_undo', { seq: ready.seq }, 'bed-manager'), code('forbidden'));
  const asked = await run('ospeli_critcare_ward_bed_asked', { code: c, wardId: 'ward-a1' }, 'bed-manager');
  out('ospeli_critcare_undo', await run('ospeli_critcare_undo', { seq: asked.events[0] }, 'bed-manager'));
  const left = await run('ospeli_critcare_record_left', { code: c, destination: 'other' }, 'bed-manager');
  await run('ospeli_critcare_undo', { seq: left.events[0] }, 'bed-manager');
  const b = await run('ospeli_critcare_board', {}, 'bed-manager');
  const bed = b.beds.find((x) => x.id === 'ccu-bed-02');
  assert.deepEqual([bed.code, !!bed.readyAt, bed.wardId], [c, true, null], 'back in the bed, still ready, the ward ask undone');
  // A read-only role still may not undo anything.
  const s = await run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-06', staffed: false }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_undo', { seq: s.events[0] }, 'ops-manager'), code('forbidden'));
});

test('agents: a write is a proposal that changes nothing until a person accepts; undo and the guide switch are people only', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'cc-bot', role: 'cc-nic', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'cc-nic', agent: 'cc-bot' };
  const n = await core.eventCount();
  const p = await run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-02', staffed: false }, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
  await assert.rejects(run('ospeli_critcare_guide_set', { on: false }, { type: 'agent', role: 'cc-manager', agent: 'cc-bot' }), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'porter'), code('forbidden'));
  const acc = await run('ospeli_proposals_accept', { id: p.proposal.id }, 'cc-nic');
  assert.equal(acc.status, 'accepted');
  const b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-02').staffed, false);
  // An agent allowed on only one ward cannot propose about the unit (site-wide until it is a ward).
  await run('ospeli_agents_add', { name: 'one-ward-bot', role: 'cc-nic', wards: [wards[0]], days: 30 }, 'coo');
  await assert.rejects(run('ospeli_critcare_set_staffed', { bedId: 'ccu-bed-04', staffed: false }, { type: 'agent', role: 'cc-nic', agent: 'one-ward-bot' }), (err) => err instanceof CommandError);
});

test('the guide switch: off shows no suggestions and everything else works the same', async () => {
  const { run } = await site({ modules: true });
  const on = await run('ospeli_critcare_board', {}, 'cc-manager');
  assert.equal(on.guide.on, true);
  for (const r of on.guide.rules) assert.match(r.basis, /example setting|PMID/);
  await assert.rejects(run('ospeli_critcare_guide_set', { on: true }, 'cc-manager'), code('conflict'));
  out('ospeli_critcare_guide_set', await run('ospeli_critcare_guide_set', { on: false }, 'cc-manager'));
  const off = await run('ospeli_critcare_board', {}, 'cc-manager');
  assert.deepEqual([off.guide.on, off.guide.suggestions], [false, []]);
  assert.deepEqual(off.counts, on.counts);
  const c = await refer(run);
  const free = off.beds.find((x) => !x.closed && !x.code);
  if (free) assert.equal((await run('ospeli_critcare_admit', { code: c, bedId: free.id }, 'cc-nic')).status, 'done', 'works with the guide off');
});

test('the synthetic history: only the module\'s own and the shared code\'s events, every step applies, and the measures have values', async () => {
  const a = generateHospital({ end: NOW });
  const mine = a.events.filter((x) => x.type.startsWith('critcare.') || (x.type === 'code.opened' && x.data?.kind === CODE_KIND));
  assert.ok(mine.length > 100);
  const seqd = a.events.map((x, i) => ({ ...x, seq: i + 1 }));
  const u = deriveUnit(seqd);
  // Every admitted and left step was applied: no patient in two beds, no bed with two patients.
  const admitted = seqd.filter((x) => x.type === 'critcare.admitted').length;
  assert.equal([...u.stays.values()].filter((s) => s.admittedAt).length, admitted);
  const inUnit = [...u.stays.values()].filter((s) => s.state === 'in-unit');
  assert.equal(countsOf(u.beds).occupied, inUnit.length);
  assert.ok(inUnit.length >= 4, 'most beds full');
  const since = new Date(Date.parse(NOW) - 30 * 864e5).toISOString();
  const p = { since, until: NOW, offsetMinutes: -240 };
  const occ = occupancy(seqd, p);
  assert.ok(occ.value > 0.5 && occ.value <= 1, `occupancy ${occ.value}`);
  assert.ok(stepDownDelay(seqd, p).n > 20);
  assert.ok(turnedAway(seqd, p).numerator >= 1);
  assert.ok(outOfHours(seqd, p).numerator >= 1);
  const { core, run } = await site({ modules: true });
  const b = await run('ospeli_critcare_board', {}, 'cc-nic');
  assert.equal(b.counts.occupied, inUnit.length, 'the board reads the same record');
  // Six since slice 2 (#265): the ward bed asked to offered wait, shown on the step-down tracker.
  // Seven since slice 3 (#265): bed held to admitted, shown on Update unit.
  assert.ok(pack.KPIS.length === 7);
  assert.ok(wardOffer(seqd, p).n > 20, 'the history records ward beds offered');
  void core;
});

// ---- slice 2 (#265): the patient flow coordinator records the ward bed offered ----
test('ward bed asked to offered: hand-checked from a hand-built log; a new ask starts again; an undone offer is left out', () => {
  const L = handLog().filter((x) => x.at <= `${D}12:00:00.000Z`);
  // pc-00001 asked 10:30 (ward-a1), offered 12:00 on ward-a1: 1.5 h.
  L.push(e('critcare.ward-bed-offered', 'pc-00001', '12:00', { bedId: 'ccu-bed-01', wardId: 'ward-a1' }));
  // pc-00002 ready 12:00, asked 12:30 (ward-a2); an offer at 13:00 undone; asked again 13:30 (ward-b1), offered 15:30: 2 h from the new ask.
  L.push(e('critcare.ward-bed-asked', 'pc-00002', '12:30', { bedId: 'ccu-bed-02', wardId: 'ward-a2' }));
  const undoneOffer = e('critcare.ward-bed-offered', 'pc-00002', '13:00', { bedId: 'ccu-bed-02', wardId: 'ward-a2' });
  L.push(undoneOffer, e('critcare.undone', 'pc-00002', '13:05', { seq: undoneOffer.seq }));
  L.push(e('critcare.ward-bed-asked', 'pc-00002', '13:30', { bedId: 'ccu-bed-02', wardId: 'ward-b1' }));
  L.push(e('critcare.ward-bed-offered', 'pc-00002', '15:30', { bedId: 'ccu-bed-02', wardId: 'ward-b1' }));
  // pc-00005 (bed 4): ready 14:00, asked 14:10, no offer yet: counted as still waiting, left out of the median.
  L.push(e('critcare.ready', 'pc-00005', '14:00', { bedId: 'ccu-bed-04' }), e('critcare.ward-bed-asked', 'pc-00005', '14:10', { bedId: 'ccu-bed-04', wardId: 'ward-a1' }));
  assert.deepEqual(wardOffer(L, P), { value: 1.75, n: 2, waiting: 1 });
  const u = deriveUnit(L);
  assert.deepEqual([u.stays.get('pc-00002').offeredAt, u.stays.get('pc-00002').offeredWardId], [`${D}15:30:00.000Z`, 'ward-b1']);
  // A new ask after an offer clears the offer (the offered bed fell through).
  L.push(e('critcare.ward-bed-asked', 'pc-00002', '16:00', { bedId: 'ccu-bed-02', wardId: 'ward-a1' }));
  assert.equal(deriveUnit(L).stays.get('pc-00002').offeredAt, null);
  // Ready withdrawn clears the ask and the offer.
  L.push(e('critcare.ready-withdrawn', 'pc-00001', '16:05', { bedId: 'ccu-bed-01' }));
  assert.equal(deriveUnit(L).stays.get('pc-00001').offeredAt, null);
  // Nothing in an empty period.
  assert.deepEqual(wardOffer(L, { since: '2026-10-01T00:00:00.000Z', until: '2026-10-02T00:00:00.000Z' }), { value: null, n: 0, waiting: 0 });
});

test('the patient flow coordinator records a ward bed offered: board, measure, refusals, Undo, an agent only proposes', async () => {
  const { core, run } = await site();
  const c = await refer(run);
  await run('ospeli_critcare_admit', { code: c, bedId: 'ccu-bed-03' }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-a1' }, 'bed-manager'), code('conflict'), 'not ready');
  await run('ospeli_critcare_mark_ready', { code: c }, 'cc-nic');
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-a1' }, 'bed-manager'), code('conflict'), 'no ward bed asked for yet');
  await run('ospeli_critcare_ward_bed_asked', { code: c, wardId: 'ward-a1' }, 'bed-manager');
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-a1' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-zz' }, 'bed-manager'), code('not-found'), 'a made-up ward');
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-a1', bed: 'A1-04' }, 'bed-manager'), code('invalid-input'), 'no field it does not know');
  const o = await run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-b1' }, 'bed-manager');
  out('ospeli_critcare_ward_bed_offered', o);
  await assert.rejects(run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-b1' }, 'bed-manager'), code('conflict'), 'twice');
  let b = await run('ospeli_critcare_board', {}, 'bed-manager');
  const row = b.ready.find((x) => x.code === c);
  assert.deepEqual([row.wardId, row.offeredWardId, !!row.offeredAt, row.undo.seq], ['ward-a1', 'ward-b1', true, o.events[0]], 'offered on another ward than asked: both shown');
  assert.equal(b.beds.find((x) => x.id === 'ccu-bed-03').offeredWardId, 'ward-b1');
  const m = await run('ospeli_critcare_measures', { days: 1 }, 'cc-manager');
  out('ospeli_critcare_measures', m);
  const k = m.kpis.find((x) => x.id === 'cc-ward-offer');
  assert.ok(k && k.n === 1 && k.value >= 0 && /local definition/.test(k.source));
  // Undo by the coordinator: the offer is gone, the ask stays.
  await run('ospeli_critcare_undo', { seq: o.events[0] }, 'bed-manager');
  b = await run('ospeli_critcare_board', {}, 'bed-manager');
  assert.deepEqual([b.ready.find((x) => x.code === c).offeredAt, b.ready.find((x) => x.code === c).wardId], [null, 'ward-a1']);
  const ev_ = (await core.events({ type: ['critcare.ward-bed-offered'] })).at(-1);
  assert.deepEqual([ev_.actorRole, Object.keys(ev_.data).sort()], ['bed-manager', ['bedId', 'wardId']]);
  assert.ok((await core.auditLog()).some((a) => a.action === 'critcare.ward-bed-offered'), 'audited');
  // An agent's offer is a proposal that writes nothing.
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'flow-bot', role: 'bed-manager', wards, days: 30 }, 'coo');
  const n = await core.eventCount();
  const p = await run('ospeli_critcare_ward_bed_offered', { code: c, wardId: 'ward-a1' }, { type: 'agent', role: 'bed-manager', agent: 'flow-bot' });
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written');
});
