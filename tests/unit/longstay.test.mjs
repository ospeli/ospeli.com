// Mental health and long-stay beds (module longstay, area A9, slice 1): its commands without the
// screen; the measures recounted from a hand-built event log (hand-checked numbers); the guide rules
// and their switch; leave out and back recorded by a person only (witness rule); Undo of a person's
// own tap; follow-up actions on the shared action object; refusals and attack tests; an agent's write
// waiting for a person; and the synthetic history replaying cleanly. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital, generateHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as pack from '../../web/app/modules/longstay/commands.js';
import {
  CODE_KIND, BEDS, UNITS, WAIT_TYPES, deriveWard, countsOf, occupancy, delayDays, delayedNow, delaysNow, guideOn, ruleNoWaitType, ruleNoAction,
} from '../../web/app/modules/longstay/logic.js';

const NOW = '2026-11-06T18:00:00.000Z';
const MIN = 60e3;
const human = (role) => ({ type: 'human', role });
const agentOf = (role, agent = 'ls-bot') => ({ type: 'agent', role, agent });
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
// A person admits a patient: the shared patient code first, then the bed (as the screen does).
async function admit(run, bedId, who = 'mh-nurse', from = 'community') {
  const { code: c } = await run('ospeli_codes_open', { kind: CODE_KIND, service: from, source: 'referral' }, who);
  await run('ospeli_longstay_admit', { code: c, bedId }, who);
  return c;
}

// ---- two days on the two wards, built by hand (UTC; the site offset is passed separately) ----
// Wards M1 (12 beds) and M2 (10 beds): 22 beds.
//   pc-00001 in M1 bed 1 since 1 Oct (opening census), planned date 30 Oct, wait "placement" from 1 Nov 02:00. Still in.
//   pc-00002 in M1 bed 2 from 1 Nov 00:00, planned date 1 Nov, wait "funding" from 2 Nov 01:00, left home 2 Nov 12:00.
//   pc-00003 in M2 bed 1 from 1 Nov 12:00, on leave 14:00 (home, due back 18:00), back 20:00. No planned date.
//   pc-00004 in M2 bed 2 from 2 Nov 00:00, planned date 5 Nov (not yet).
//   M2 bed 10 closed 1 Nov 00:00 (repair), reopened 2 Nov 00:00.
const D1 = '2026-11-01T'; const D2 = '2026-11-02T';
let seq = 0;
const e = (type, subject, at, data = null) => ({ seq: ++seq, type, subject, actorRole: 'mh-nurse', at, data });
const open = (c, at) => e('code.opened', c, at, { kind: CODE_KIND, service: 'community', source: 'referral' });
function handLog() {
  seq = 0;
  return [
    e('longstay.bed-closed', 'ls-m2-bed-10', `${D1}00:00:00.000Z`, { reason: 'repair' }),
    open('pc-00001', `${D1}00:00:00.000Z`), e('longstay.admitted', 'pc-00001', `${D1}00:00:00.000Z`, { bedId: 'ls-m1-bed-01', since: '2026-10-01T00:00:00.000Z' }),
    open('pc-00002', `${D1}00:00:00.000Z`), e('longstay.admitted', 'pc-00002', `${D1}00:00:00.000Z`, { bedId: 'ls-m1-bed-02' }),
    e('longstay.planned-set', 'pc-00001', `${D1}01:00:00.000Z`, { date: '2026-10-30' }),
    e('longstay.wait-set', 'pc-00001', `${D1}02:00:00.000Z`, { waitType: 'placement' }),
    e('longstay.planned-set', 'pc-00002', `${D1}06:00:00.000Z`, { date: '2026-11-01' }),
    open('pc-00003', `${D1}12:00:00.000Z`), e('longstay.admitted', 'pc-00003', `${D1}12:00:00.000Z`, { bedId: 'ls-m2-bed-01' }),
    e('longstay.leave-out', 'pc-00003', `${D1}14:00:00.000Z`, { bedId: 'ls-m2-bed-01', place: 'home', dueBack: `${D1}18:00:00.000Z` }),
    e('longstay.leave-back', 'pc-00003', `${D1}20:00:00.000Z`, { bedId: 'ls-m2-bed-01' }),
    e('longstay.bed-reopened', 'ls-m2-bed-10', `${D2}00:00:00.000Z`),
    open('pc-00004', `${D2}00:00:00.000Z`), e('longstay.admitted', 'pc-00004', `${D2}00:00:00.000Z`, { bedId: 'ls-m2-bed-02' }),
    e('longstay.wait-set', 'pc-00002', `${D2}01:00:00.000Z`, { waitType: 'funding' }),
    e('longstay.planned-set', 'pc-00004', `${D2}03:00:00.000Z`, { date: '2026-11-05' }),
    e('longstay.left', 'pc-00002', `${D2}12:00:00.000Z`, { bedId: 'ls-m1-bed-02', to: 'home' }),
  ];
}
const P = { since: `${D1}00:00:00.000Z`, until: '2026-11-03T00:00:00.000Z' };

test('the wards and the pick lists: two fictional wards, 22 beds; wait types are named waits, never a clinical reason', () => {
  assert.deepEqual(UNITS.map((u) => [u.id, u.beds]), [['m1', 12], ['m2', 10]]);
  assert.equal(BEDS.length, 22);
  assert.equal(WAIT_TYPES.placement, 'Waiting for a placement');
  assert.equal(WAIT_TYPES.funding, 'Waiting for funding');
  for (const w of Object.values(WAIT_TYPES)) assert.ok(/^(Waiting for|Other)/.test(w), w);
  const words = JSON.stringify([WAIT_TYPES, pack.KPIS, pack.COMMANDS.map((c) => [c.summary, c.input])]).toLowerCase();
  for (const bad of ['diagnos', 'risk score', 'detain', 'section 2', 'section 3', 'sectioned', 'observation level', 'mood', 'psychosis', 'suicid', 'self-harm']) assert.ok(!words.includes(bad), `no clinical word: ${bad}`);
});

test('the three measures, recounted from a hand-built log, with hand-checked numbers', () => {
  const E = handLog();
  // 1. Occupancy over 48 hours. Open bed-hours: 22 x 48 = 1056, less M2 bed 10 closed 24 h = 1032.
  //    Occupied (a bed on leave is held, so counted): pc-00001 48, pc-00002 36, pc-00003 36, pc-00004 24 = 144. On leave: 6.
  const occ = occupancy(E, P);
  assert.deepEqual([occ.numerator, occ.denominator, occ.leaveHours], [144, 1032, 6]);
  assert.equal(occ.value, 144 / 1032);
  // 2. Delay days: past the planned date from the midnight after it. pc-00001 from 31 Oct 00:00, in the
  //    period 1 Nov 00:00 to 3 Nov 00:00 = 2.0 days; pc-00002 from 2 Nov 00:00 to leaving at 12:00 = 0.5.
  //    By the wait type recorded last: placement 2.0, funding 0.5. pc-00004's date is still ahead.
  const dd = delayDays(E, P);
  assert.deepEqual([dd.value, dd.patients], [2.5, 2]);
  assert.deepEqual(dd.byWaitType, { placement: 2, funding: 0.5 });
  //    At a site four hours behind UTC the midnight after 1 Nov is 2 Nov 04:00 UTC: pc-00002 8 h = 0.33 days.
  const dd4 = delayDays(E, { ...P, offsetMinutes: -240 });
  assert.equal(dd4.value, 2.3);
  // 3. Patients past their planned date, at a moment: at 2 Nov 06:00 pc-00001 and pc-00002 of 4 in;
  //    at 2 Nov 18:00 pc-00001 of 3 (pc-00002 has left).
  assert.deepEqual(delayedNow(E, { at: `${D2}06:00:00.000Z` }), { value: 2 / 4, numerator: 2, denominator: 4 });
  assert.deepEqual(delayedNow(E, { at: `${D2}18:00:00.000Z` }), { value: 1 / 3, numerator: 1, denominator: 3 });
  // A period with nothing in it: no value, never a zero.
  assert.equal(delayDays(E, { since: '2026-09-01T00:00:00.000Z', until: '2026-09-02T00:00:00.000Z' }).value, null);
});

test('the ward at a moment: beds, leave as a place and a time, days in, days past the planned date; an undone step is left out', () => {
  const at = `${D1}16:00:00.000Z`;
  const E = handLog().filter((x) => x.at <= at);
  const w = deriveWard(E);
  const c = countsOf(w.beds);
  // 16:00 on 1 Nov: beds 1, 2 of M1 and bed 1 of M2 occupied (M2 bed 1 on leave); M2 bed 10 closed.
  assert.deepEqual([c.beds, c.open, c.closed, c.occupied, c.onLeave, c.free], [22, 21, 1, 3, 1, 18]);
  const s3 = w.stays.get('pc-00003');
  assert.deepEqual([s3.state, s3.leave.place, s3.leave.dueBack], ['in', 'home', `${D1}18:00:00.000Z`]);
  assert.equal(Object.keys(s3.leave).sort().join(), 'dueBack,out,place', 'leave holds a place and times, nothing else');
  const list = delaysNow(w.stays, `${D2}18:00:00.000Z`);
  assert.deepEqual(list.map((x) => [x.code, x.daysPast, x.daysIn, x.waitType]), [['pc-00001', 2, 32, 'placement'], ['pc-00002', 0, 1, null]]);
  // Undo the leave out: pc-00003 is not on leave.
  const outSeq = E.find((x) => x.type === 'longstay.leave-out').seq;
  const w2 = deriveWard([...E, e('longstay.undone', 'pc-00003', `${D1}14:05:00.000Z`, { seq: outSeq })]);
  assert.equal(w2.stays.get('pc-00003').leave, null);
});

test('guide rules: past the planned date with no wait type; long past it with no open follow-up action', () => {
  const E = handLog().filter((x) => x.at <= `${D1}23:00:00.000Z`);
  const w = deriveWard(E);
  // pc-00002 is past its date (1 Nov) only from 2 Nov 00:00; pc-00001 has a wait type.
  assert.equal(ruleNoWaitType(w.stays, `${D2}00:30:00.000Z`), null, 'under 2 days past');
  assert.deepEqual(ruleNoWaitType(w.stays, `${D2}00:30:00.000Z`.replace('02T', '04T')).codes.map((x) => x.code), ['pc-00002']);
  // No open action: pc-00001 21 days past on 20 Nov and pc-00002 18 days past (still in, in this log): both
  // suggested, longest first. An open action answering pc-00001: only pc-00002 is left.
  const on = '2026-11-20T09:00:00.000Z';
  assert.deepEqual(ruleNoAction(w.stays, [], on).codes.map((x) => x.code), ['pc-00001', 'pc-00002']);
  const act = { id: 'act-00001', status: 'open', sources: [{ kind: 'other', id: 'pc-00001' }] };
  assert.deepEqual(ruleNoAction(w.stays, [act], on).codes.map((x) => x.code), ['pc-00002']);
  assert.deepEqual(ruleNoAction(w.stays, [{ ...act, status: 'done' }], on).codes.map((x) => x.code), ['pc-00001', 'pc-00002'], 'a done action is not open');
  assert.equal(guideOn([]), true, 'on unless switched off');
  assert.equal(guideOn([{ type: 'longstay.guide-set', data: { on: false } }]), false);
});

test('a nurse\'s main task through the commands: admit, planned date, wait type, leave out and back, left; the board and the measures change', async () => {
  const { core, run } = await site();
  const b0 = await run('ospeli_longstay_board', {}, 'mh-nurse');
  out('ospeli_longstay_board', b0);
  assert.equal(b0.counts.occupied, 0);
  const c = await admit(run, 'ls-m1-bed-03');
  out('ospeli_longstay_planned_set', await run('ospeli_longstay_planned_set', { code: c, date: '2026-11-01' }, 'mh-ward-manager'));
  out('ospeli_longstay_wait_set', await run('ospeli_longstay_wait_set', { code: c, waitType: 'funding' }, 'discharge-coordinator'));
  out('ospeli_longstay_leave_out', await run('ospeli_longstay_leave_out', { code: c, place: 'family', dueBack: '2026-11-06T22:00:00.000Z' }, 'mh-nurse'));
  let b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  const bed = b.beds.find((x) => x.id === 'ls-m1-bed-03');
  assert.deepEqual([bed.code, bed.leave.place, bed.leave.dueBack, bed.leave.notBackYet], [c, 'family', '2026-11-06T22:00:00.000Z', false]);
  assert.deepEqual([b.counts.occupied, b.counts.onLeave], [1, 1], 'a bed on leave is held');
  assert.deepEqual(b.delays.map((x) => [x.code, x.daysPast, x.waitType, x.waitWord]), [[c, 4, 'funding', 'Waiting for funding']]);
  out('ospeli_longstay_leave_back', await run('ospeli_longstay_leave_back', { code: c }, 'mh-nurse'));
  const m0 = await run('ospeli_longstay_measures', { days: 1 }, 'discharge-coordinator');
  out('ospeli_longstay_measures', m0);
  out('ospeli_longstay_left', await run('ospeli_longstay_left', { code: c, to: 'placement' }, 'mh-nurse'));
  b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  assert.deepEqual([b.counts.occupied, b.delays.length, b.beds.find((x) => x.id === 'ls-m1-bed-03').code], [0, 0, null]);
  const m1 = await run('ospeli_longstay_measures', { days: 1 }, 'discharge-coordinator');
  for (const k of m1.kpis) assert.ok(k.definition && k.source && k.leavesOut, `${k.id} has a definition, what it leaves out and a source`);
  assert.ok(m1.kpis.find((k) => k.id === 'ls-delay-days').patients >= 1);
  // The role is recorded, never a person; no key names a person; leave holds no reason.
  for (const ev of await core.events({ type: ['longstay.admitted', 'longstay.leave-out', 'longstay.leave-back', 'longstay.left', 'longstay.wait-set', 'longstay.planned-set'] })) {
    assert.ok(['mh-nurse', 'mh-ward-manager', 'discharge-coordinator'].includes(ev.actorRole));
    for (const key of Object.keys(ev.data || {})) assert.ok(['bedId', 'place', 'dueBack', 'to', 'date', 'waitType'].includes(key), `${ev.type}: ${key}`);
  }
  const audit = (await core.auditLog()).map((a) => a.action);
  for (const a of ['longstay.admitted', 'longstay.leave-out', 'longstay.leave-back', 'longstay.left', 'longstay.wait-set', 'longstay.planned-set']) assert.ok(audit.includes(a), `${a} audited`);
});

test('leave: due back after it is past says "not yet recorded back" as a fact, with no alert and no suggestion', async () => {
  const { run, advance } = await site();
  const c = await admit(run, 'ls-m2-bed-04');
  await run('ospeli_longstay_leave_out', { code: c, place: 'community', dueBack: '2026-11-06T19:00:00.000Z' }, 'mh-nurse');
  advance(120);
  const b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  const bed = b.beds.find((x) => x.id === 'ls-m2-bed-04');
  assert.equal(bed.leave.notBackYet, true);
  assert.match(b.leaveNote, /does not alert anyone/);
  for (const s of b.guide.suggestions) assert.ok(!(s.codes || []).some((x) => x.code === c), 'no guide rule about leave');
});

test('refusals and attacks: wrong role, bad input, wrong state, made-up ids, a name, unknown fields, no clinical field', async () => {
  const { run } = await site();
  const c = await admit(run, 'ls-m1-bed-01');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z' }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_longstay_admit', { code: c, bedId: 'ls-m1-bed-02' }, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_longstay_guide_set', { on: false }, 'mh-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z', reason: 'x' }, 'mh-nurse'), code('invalid-input'), 'leave takes no reason');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z', legalStatus: 'x' }, 'mh-nurse'), code('invalid-input'), 'no legal status');
  await assert.rejects(run('ospeli_longstay_wait_set', { code: c, waitType: 'placement', riskScore: 3 }, 'mh-nurse'), code('invalid-input'), 'no risk score');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'the beach', dueBack: '2026-11-06T20:00:00.000Z' }, 'mh-nurse'), code('invalid-input'), 'place is a pick');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T17:00:00.000Z' }, 'mh-nurse'), code('invalid-input'), 'due back before now');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-12-30T17:00:00.000Z' }, 'mh-nurse'), code('invalid-input'), 'due back too far ahead');
  await assert.rejects(run('ospeli_longstay_admit', { code: 'Jane Doe', bedId: 'ls-m1-bed-02' }, 'mh-nurse'), code('invalid-input'), 'a name is not a code');
  await assert.rejects(run('ospeli_longstay_admit', { code: 'pc-99999', bedId: 'ls-m1-bed-02' }, 'mh-nurse'), code('not-found'), 'a made-up code');
  await assert.rejects(run('ospeli_longstay_admit', { code: c, bedId: 'ward-a1-bed-01' }, 'mh-nurse'), code('invalid-input'), 'only these wards\' beds');
  const c2 = (await run('ospeli_codes_open', { kind: CODE_KIND, service: 'ed', source: 'referral' }, 'mh-nurse')).code;
  await assert.rejects(run('ospeli_longstay_admit', { code: c2, bedId: 'ls-m1-bed-01' }, 'mh-nurse'), code('conflict'), 'bed has a patient');
  await assert.rejects(run('ospeli_longstay_leave_back', { code: c }, 'mh-nurse'), code('conflict'), 'not on leave');
  await assert.rejects(run('ospeli_longstay_wait_set', { code: c, waitType: 'placement' }, 'mh-nurse'), code('conflict'), 'a wait needs a planned date first');
  await assert.rejects(run('ospeli_longstay_planned_set', { code: c, date: '2026-02-30' }, 'mh-nurse'), code('invalid-input'), 'not a real date');
  await run('ospeli_longstay_planned_set', { code: c, date: '2026-11-10' }, 'mh-nurse');
  await assert.rejects(run('ospeli_longstay_planned_set', { code: c, date: '2026-11-10' }, 'mh-nurse'), code('conflict'), 'the same date again');
  await run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z' }, 'mh-nurse');
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z' }, 'mh-nurse'), code('conflict'), 'already on leave');
  await assert.rejects(run('ospeli_longstay_bed_close', { bedId: 'ls-m1-bed-01', reason: 'repair' }, 'mh-nurse'), code('conflict'), 'a held bed cannot be closed');
  await run('ospeli_longstay_bed_close', { bedId: 'ls-m1-bed-05', reason: 'repair' }, 'mh-ward-manager');
  await assert.rejects(run('ospeli_longstay_admit', { code: c2, bedId: 'ls-m1-bed-05' }, 'mh-nurse'), code('conflict'), 'a closed bed');
  await run('ospeli_longstay_bed_reopen', { bedId: 'ls-m1-bed-05' }, 'mh-ward-manager');
  await run('ospeli_longstay_planned_set', { code: c, date: null }, 'discharge-coordinator');
  // A clinics code is not one of these stays.
  const other = (await run('ospeli_codes_open', { kind: 'outpatient-referral', service: 'eye', source: 'referral' }, 'booking-clerk')).code;
  await assert.rejects(run('ospeli_longstay_admit', { code: other, bedId: 'ls-m1-bed-06' }, 'mh-nurse'), code('not-found'));
});

test('witness rule: admit, leave out, back from leave and left are recorded by a person; an agent is refused and nothing is queued', async () => {
  const { core, run } = await site();
  const c = await admit(run, 'ls-m1-bed-07');
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'ls-bot', role: 'mh-ward-manager', wards, days: 30 }, 'coo');
  for (const name of ['ospeli_longstay_admit', 'ospeli_longstay_leave_out', 'ospeli_longstay_leave_back', 'ospeli_longstay_left']) assert.equal(commandByName(name).witness, true, `${name} is a witness command`);
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T20:00:00.000Z' }, agentOf('mh-ward-manager')), (err) => err instanceof CommandError && err.detail?.peopleOnly === true);
  await assert.rejects(run('ospeli_longstay_left', { code: c, to: 'home' }, agentOf('mh-ward-manager')), (err) => err.detail?.peopleOnly === true);
  assert.equal(await core.eventCount(), n, 'nothing written');
  assert.equal((await run('ospeli_proposals_list', {}, 'mh-ward-manager')).proposals.length, 0, 'nothing queued');
  // A planned date from an agent is a proposal that changes nothing until a person accepts.
  const p = await run('ospeli_longstay_planned_set', { code: c, date: '2026-11-20' }, agentOf('mh-ward-manager'));
  assert.equal(p.status, 'proposed');
  assert.equal((await run('ospeli_longstay_board', {}, 'mh-nurse')).beds.find((x) => x.id === 'ls-m1-bed-07').plannedDate, null);
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'porter'), code('forbidden'));
  await run('ospeli_proposals_accept', { id: p.proposal.id }, 'mh-ward-manager');
  assert.equal((await run('ospeli_longstay_board', {}, 'mh-nurse')).beds.find((x) => x.id === 'ls-m1-bed-07').plannedDate, '2026-11-20');
  // The guide switch and Undo are people only.
  await assert.rejects(run('ospeli_longstay_guide_set', { on: false }, agentOf('mh-ward-manager')), (err) => err instanceof CommandError);
  // An agent allowed on only one ward cannot propose about these wards (site-wide until they are on the bed board).
  await run('ospeli_agents_add', { name: 'one-ward-bot', role: 'mh-ward-manager', wards: [wards[0]], days: 30 }, 'coo');
  await assert.rejects(run('ospeli_longstay_planned_set', { code: c, date: '2026-11-21' }, agentOf('mh-ward-manager', 'one-ward-bot')), (err) => err instanceof CommandError);
});

test('Undo: a person\'s own tap only, within 10 minutes, when nothing happened since; never by an agent', async () => {
  const { run, advance } = await site();
  const c = await admit(run, 'ls-m2-bed-05');
  const lo = await run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T21:00:00.000Z' }, 'mh-nurse');
  let b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  const u = b.beds.find((x) => x.id === 'ls-m2-bed-05').undo;
  assert.deepEqual([u.seq, u.byRole], [lo.events[0], 'mh-nurse']);
  await assert.rejects(run('ospeli_longstay_undo', { seq: lo.events[0] }, 'mh-ward-manager'), code('forbidden'), 'not their tap');
  await assert.rejects(run('ospeli_longstay_undo', { seq: lo.events[0] }, agentOf('mh-nurse')), (err) => err instanceof CommandError);
  await assert.rejects(run('ospeli_longstay_undo', { seq: 1 }, 'mh-nurse'), code('not-found'), 'not a step of this module');
  out('ospeli_longstay_undo', await run('ospeli_longstay_undo', { seq: lo.events[0] }, 'mh-nurse'));
  b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  assert.equal(b.beds.find((x) => x.id === 'ls-m2-bed-05').leave, null, 'undone: not on leave');
  await assert.rejects(run('ospeli_longstay_undo', { seq: lo.events[0] }, 'mh-nurse'), code('conflict'), 'already undone');
  // Something later on the same patient: the earlier step cannot be undone.
  const p1 = await run('ospeli_longstay_planned_set', { code: c, date: '2026-11-08' }, 'mh-nurse');
  await run('ospeli_longstay_leave_out', { code: c, place: 'home', dueBack: '2026-11-06T21:00:00.000Z' }, 'mh-nurse');
  await assert.rejects(run('ospeli_longstay_undo', { seq: p1.events[0] }, 'mh-nurse'), code('conflict'), 'later step');
  const back = await run('ospeli_longstay_leave_back', { code: c }, 'mh-nurse');
  advance(11);
  await assert.rejects(run('ospeli_longstay_undo', { seq: back.events[0] }, 'mh-nurse'), code('conflict'), 'too late');
});

test('follow-up actions on the shared action object: raised from a long-stay wait, owner a role, a due date; done is people only', async () => {
  const { run } = await site();
  const c = await admit(run, 'ls-m1-bed-09');
  await run('ospeli_longstay_planned_set', { code: c, date: '2026-11-01' }, 'mh-nurse');
  await run('ospeli_longstay_wait_set', { code: c, waitType: 'placement' }, 'mh-nurse');
  const kinds = pack.ACTION_SOURCES.map((s) => s.kind);
  assert.deepEqual(kinds, ['other']);
  const a = await run('ospeli_actions_create', { title: 'Chase the placement panel date', ownerRole: 'discharge-coordinator', source: { kind: 'other', id: c }, dueDate: '2026-11-09' }, 'discharge-coordinator');
  let b = await run('ospeli_longstay_board', {}, 'discharge-coordinator');
  assert.deepEqual(b.delays.find((x) => x.code === c).actions, { open: 1, overdue: 0 });
  await assert.rejects(run('ospeli_actions_create', { title: 'Ring Jane Smith about it', ownerRole: 'discharge-coordinator', source: { kind: 'other', id: c } }, 'discharge-coordinator'), code('invalid-input'), 'no names in a title');
  await assert.rejects(run('ospeli_actions_create', { title: 'Chase the funding decision', ownerRole: 'discharge-coordinator', source: { kind: 'other', id: c } }, 'porter'), code('forbidden'));
  await assert.rejects(run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, agentOf('discharge-coordinator')), (err) => err instanceof CommandError, 'done is people only');
  await run('ospeli_actions_status', { actionId: a.actionId, status: 'done' }, 'discharge-coordinator');
  b = await run('ospeli_longstay_board', {}, 'discharge-coordinator');
  assert.deepEqual(b.delays.find((x) => x.code === c).actions, { open: 0, overdue: 0 });
});

test('the guide switch: off shows no suggestions and everything else works the same; each rule names its basis', async () => {
  const { run } = await site({ modules: true });
  const on = await run('ospeli_longstay_board', {}, 'discharge-coordinator');
  assert.equal(on.guide.on, true);
  for (const r of on.guide.rules) assert.match(r.basis, /example setting/);
  await assert.rejects(run('ospeli_longstay_guide_set', { on: true }, 'discharge-coordinator'), code('conflict'));
  out('ospeli_longstay_guide_set', await run('ospeli_longstay_guide_set', { on: false }, 'discharge-coordinator'));
  const off = await run('ospeli_longstay_board', {}, 'discharge-coordinator');
  assert.deepEqual([off.guide.on, off.guide.suggestions], [false, []]);
  assert.deepEqual(off.counts, on.counts);
  assert.deepEqual(off.delays.map((x) => x.code), on.delays.map((x) => x.code));
  const free = off.beds.find((x) => !x.closed && !x.code);
  assert.ok(free);
  await admit(run, free.id);
});

test('the synthetic history: only the module\'s own and the shared code\'s events, every step applies, and the measures have values', async () => {
  const a = generateHospital({ end: NOW });
  const mine = a.events.filter((x) => x.type.startsWith('longstay.') || (x.type === 'code.opened' && x.data?.kind === CODE_KIND));
  assert.ok(mine.length > 40, `${mine.length} events`);
  const seqd = a.events.map((x, i) => ({ ...x, seq: i + 1 }));
  const w = deriveWard(seqd);
  const admitted = seqd.filter((x) => x.type === 'longstay.admitted').length;
  assert.equal([...w.stays.values()].filter((s) => s.admittedAt).length, admitted, 'every admission applied');
  const c = countsOf(w.beds);
  assert.ok(c.occupied >= 14 && c.free >= 1, `most beds full, one free: ${JSON.stringify(c)}`);
  assert.ok(delaysNow(w.stays, NOW).length >= 3, 'a few patients past their planned date');
  const since = new Date(Date.parse(NOW) - 30 * 864e5).toISOString();
  const p = { since, until: NOW, offsetMinutes: -240 };
  const occ = occupancy(seqd, p);
  assert.ok(occ.value > 0.6 && occ.value <= 1, `occupancy ${occ.value}`);
  assert.ok(delayDays(seqd, p).value > 10);
  const { run } = await site({ modules: true });
  const b = await run('ospeli_longstay_board', {}, 'mh-nurse');
  assert.equal(b.counts.occupied, c.occupied, 'the board reads the same record');
  assert.equal(pack.KPIS.length, 3);
});
