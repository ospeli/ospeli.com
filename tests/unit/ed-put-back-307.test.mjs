// Emergency department (ospeli/ospeli#307, for #266): a patient marked "Left for the ward",
// "Left the department" or "Left before being seen" by mistake can be put back after the 5 s Undo
// hold has passed. A person (never an agent) reopens the closed code with a reason from a list; the
// "Left" stage is taken back by a new event and nothing is deleted. The card comes back at its
// stage before the close, with its minutes from the first arrival, and the measures count the
// attendance once. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import { S, FINAL, SETTINGS } from '../../web/app/modules/ed/logic.js';

const NOW = '2026-12-02T12:00:00.000Z';
const ARRIVE = { kind: 'ed-attendance', service: 'emergency', source: 'walk-in', placeId: 'dept-emergency' };
const human = (role) => ({ type: 'human', role });
const isErr = (c) => (err) => err instanceof CommandError && err.code === c;

async function site() {
  let now = Date.parse(NOW); let ticking = false;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(ticking ? (now += 1000) : now) });
  await loadSyntheticHospital(core, { end: NOW, modules: false });
  ticking = true;
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (m) => { now += m * 60e3; } };
}
// What the board screen does on a "Left" tap once the hold has passed (modules/ed/view.js saveStage).
async function leave(run, code, from, stage) {
  await run('ospeli_codes_stage', { code, stage, expectedStage: from }, 'ae-nic');
  await run('ospeli_codes_close', { code, reason: 'Episode finished' }, 'ae-nic');
}

// An independent recount from the raw log, written here and not taken from the module: for each
// ED code, its stages in order; a reopening drops the code's closing and, when it names one, takes
// its last stage back. A code is "left" when its last stage is a "Left" stage.
function recount(events, since, until) {
  const codes = new Map();
  for (const e of events) {
    if (e.type === 'code.opened' && e.data?.kind === 'ed-attendance') codes.set(e.subject, { stages: [], closed: false, error: false });
    const c = codes.get(e.subject);
    if (!c) continue;
    if (e.type === 'code.stage') c.stages.push({ stage: e.data.stage, at: e.at });
    if (e.type === 'code.closed') { c.closed = true; c.error = e.data?.reason === 'Opened in error'; }
    if (e.type === 'code.reopened') { c.closed = false; if (e.data?.takeBackStage) c.stages.pop(); }
  }
  let left = 0; let within = 0; let lbs = 0;
  for (const c of codes.values()) {
    const last = c.stages.at(-1);
    if (c.error || !last || !FINAL.includes(last.stage) || !(last.at >= since && last.at < until)) continue;
    left++;
    if (last.stage === S.lbs) lbs++;
    if ((Date.parse(last.at) - Date.parse(c.stages[0].at)) / 60e3 <= SETTINGS.inDepartmentHours * 60) within++;
  }
  return { left, within, lbs };
}
async function tiles(run) {
  const o = await run('ospeli_ed_overview', {}, 'ops-manager');
  const k = Object.fromEntries(o.kpis.map((x) => [x.id, x]));
  return { o, tid: k['time-in-department'], lbs: k['left-before-seen'] };
}
async function checkRecount(core, run) {
  const { o, tid, lbs } = await tiles(run);
  const r = recount(await core.events({}), o.period.since, o.period.until);
  assert.deepEqual([tid.denominator, tid.numerator, lbs.numerator, lbs.denominator], [r.left, r.within, r.lbs, r.left], 'the tiles equal an independent recount from the log');
  return { tid, lbs };
}

test('#307: "Left for the ward" by mistake is put back by the charge nurse: a new event, the close stays, the card returns at "Bed asked for" with its minutes from arrival', async () => {
  const { core, run, advance } = await site();
  const a = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  await run('ospeli_ed_arrival_mode', { code: a, mode: 'walk-in' }, 'ae-nic');
  advance(10); await run('ospeli_codes_stage', { code: a, stage: S.triaged, expectedStage: S.arrived }, 'ae-nic');
  advance(20); await run('ospeli_codes_stage', { code: a, stage: S.seen, expectedStage: S.triaged }, 'ae-nic');
  advance(20); await run('ospeli_codes_stage', { code: a, stage: S.admit, expectedStage: S.seen }, 'ae-nic');
  advance(10); await run('ospeli_codes_stage', { code: a, stage: S.bed, expectedStage: S.admit }, 'ae-nic');
  const before = await tiles(run);
  advance(5); await leave(run, a, S.bed, S.departed);

  let b = await run('ospeli_ed_board', {}, 'ae-nic');
  assert.equal(b.patients.find((r) => r.code === a), undefined, 'the card is gone after the close');
  const recent = b.recentlyLeft?.find((r) => r.code === a);
  assert.ok(recent, 'the board lists the patient under "Left in the last 30 minutes"');
  assert.deepEqual([recent.stage, recent.leftWord], [S.departed, 'Left for the ward']);
  assert.deepEqual(validate(commandByName('ospeli_ed_board').output, b), [], 'the board answer matches its schema');
  const afterLeft = await checkRecount(core, run);
  assert.equal(afterLeft.tid.denominator, before.tid.denominator + 1, 'while gone, the patient counts as left');

  advance(3);
  const evCount = await core.eventCount();
  const cmd = commandByName('ospeli_codes_reopen');
  assert.ok(cmd, 'a command reopens a closed code');
  assert.equal(cmd.agents, false, 'people only');
  const put = await run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.departed }, 'ae-nic');
  assert.deepEqual([put.status, put.state, put.stage], ['done', 'open', S.bed]);
  assert.equal(await core.eventCount(), evCount + 1, 'one new event');
  const log = await core.events({});
  const mine = log.filter((e) => e.subject === a).map((e) => e.type);
  assert.deepEqual(mine.slice(-3), ['code.stage', 'code.closed', 'code.reopened'], 'the stage and the close stay in the log; the reopening is added after them');
  assert.deepEqual(log.at(-1).data, { reason: 'Closed by mistake', takeBackStage: S.departed });
  const audit = (await core.auditLog()).filter((x) => x.action === 'code.reopened');
  assert.equal(audit.length, 1, 'recorded in the audit');
  assert.deepEqual([audit[0].actorType, audit[0].actorRole], ['human', 'ae-nic'], 'the role, never a person');

  b = await run('ospeli_ed_board', {}, 'ae-nic');
  const row = b.patients.find((r) => r.code === a);
  assert.ok(row, 'the card is back');
  assert.deepEqual([row.stage, row.status, row.minutesIn], [S.bed, 'Waiting for a bed', 68], 'at its stage before the close; minutes from the first arrival');
  assert.ok(!b.recentlyLeft.some((r) => r.code === a), 'off the recently left list');
  assert.equal(b.counts.waitingBed, 1);
  const back = await checkRecount(core, run);
  assert.equal(back.tid.denominator, before.tid.denominator, 'no longer counted as left');

  // Later the patient really leaves: counted once.
  advance(30); await leave(run, a, S.bed, S.departed);
  const end = await checkRecount(core, run);
  assert.equal(end.tid.denominator, before.tid.denominator + 1, 'the reopened attendance counts once');
  const twice = await run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.departed }, 'ae-nic');
  assert.equal(twice.state, 'open', 'a second slip can be put back too');
});

test('#307: "Left before being seen" and "Left the department" put back; the measures recount from the log', async () => {
  const { core, run, advance } = await site();
  const x = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  advance(15); await leave(run, x, S.arrived, S.lbs);
  const y = (await run('ospeli_codes_open', { ...ARRIVE, source: 'referral' }, 'ae-nic')).code;
  advance(5); await run('ospeli_codes_stage', { code: y, stage: S.seen }, 'ae-nic');
  await run('ospeli_codes_stage', { code: y, stage: S.home }, 'ae-nic');
  await leave(run, y, S.home, S.departed);
  let { lbs } = await checkRecount(core, run);
  assert.equal(lbs.numerator, 1);
  let b = await run('ospeli_ed_board', {}, 'ae-nic');
  assert.deepEqual(b.recentlyLeft.map((r) => [r.code, r.leftWord]).sort(), [[x, 'Left before being seen'], [y, 'Left the department']].sort());

  await run('ospeli_codes_reopen', { code: x, reason: 'Closed by mistake', takeBackStage: S.lbs }, 'ae-nic');
  await run('ospeli_codes_reopen', { code: y, reason: 'Other', takeBackStage: S.departed }, 'ae-nic');
  b = await run('ospeli_ed_board', {}, 'ae-nic');
  const at = Object.fromEntries(b.patients.map((r) => [r.code, r]));
  assert.deepEqual([at[x]?.stage, at[x]?.minutesIn, at[y]?.stage], [S.arrived, 20, S.home]); // 15 + the 5 minutes before y was seen: from the first arrival
  assert.equal(b.counts.waitingTriage, 1, 'back in the counts');
  ({ lbs } = await checkRecount(core, run));
  assert.equal(lbs.numerator, 0, 'no longer counted as left before being seen');
  // The card can move on again from where it was put back.
  await run('ospeli_codes_stage', { code: x, stage: S.triaged, expectedStage: S.arrived }, 'ae-nic');
});

test('#307 refusals: an agent (people only, not even proposed), a role outside the list, past the 30 minutes, a stage that is not the last, an open code, a typed reason', async () => {
  const { core, run, advance } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'ed-bot', role: 'ae-nic', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ae-nic', agent: 'ed-bot' };
  const a = (await run('ospeli_codes_open', ARRIVE, 'ae-nic')).code;
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake' }, 'ae-nic'), isErr('conflict'), 'an open code is not reopened');
  advance(5); await leave(run, a, S.arrived, S.lbs);
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.lbs }, bot), (e) => e instanceof CommandError, 'an agent is refused');
  assert.equal((await run('ospeli_proposals_list', {}, 'ae-nic').catch(() => ({ proposals: [] }))).proposals?.filter((p) => p.command === 'ospeli_codes_reopen').length ?? 0, 0, 'and nothing waits as a proposal');
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.lbs }, 'ward-nurse'), isErr('forbidden'));
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'He came back from the car park', takeBackStage: S.lbs }, 'ae-nic'), isErr('invalid-input'), 'a reason is a pick, never typed text');
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.arrived }, 'ae-nic'), isErr('conflict'), 'only the last stage can be taken back');
  assert.equal(await core.eventCount(), n, 'nothing written by any refusal');
  advance(31);
  await assert.rejects(run('ospeli_codes_reopen', { code: a, reason: 'Closed by mistake', takeBackStage: S.lbs }, 'ae-nic'), isErr('conflict'), 'only within 30 minutes of the close');
  assert.ok(!(await run('ospeli_ed_board', {}, 'ae-nic')).recentlyLeft.some((r) => r.code === a), 'off the list after 30 minutes');
  // A code removed as added by mistake is not offered back on the ED list.
  const z = (await run('ospeli_codes_open', { ...ARRIVE, source: 'transfer-in' }, 'ae-nic')).code;
  await run('ospeli_codes_close', { code: z, reason: 'Opened in error', expectedStage: S.arrived }, 'ae-nic');
  assert.ok(!(await run('ospeli_ed_board', {}, 'ae-nic')).recentlyLeft.some((r) => r.code === z));
});
