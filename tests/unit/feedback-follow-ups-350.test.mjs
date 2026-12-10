// ospeli/ospeli#350 (Expert panel, 6 Dec 2026): a complaint closes with a follow-up date and the role
// that follows it up (#340), and then nothing used either field. Now:
// 1. "Follow-ups due": closed complaints whose follow-up is not yet recorded, overdue first (oldest
//    first), then due today, then coming up. The Patient relations lead and the Quality lead see all;
//    the follow-up role sees its own. Agents read the same list.
// 2. "Followed up": one step on a closed complaint, people only (the witness flag): a date and one pick
//    (spoke with the person, could not reach them, checked the agreed change is in place), no words.
//    A person may undo their own entry within the undo minutes (a correction event; history is kept).
// 3. One measure with its count: follow-ups done by their date, n of N; a percentage only when N is 10
//    or more.
// Additive only: a log written before the new event replays exactly as before. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildModel } from '../../web/app/core/generator.js';
import { runCommand, commandByName, describeCommand, CommandError } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as L from '../../web/app/modules/feedback/logic.js';

const PL = 'patient-liaison';
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const Q = 'ospeli_experience_queue_list';
const GET = 'ospeli_experience_record_get';
const TH = 'ospeli_experience_themes_get';
const DONE = 'ospeli_experience_follow_up_done';
const DAY = 864e5;
const MIN = 6e4;
const human = (role) => ({ type: 'human', role });
const run = (core, name, input, role = PL) => runCommand(core, name, input, human(role));
const code = (c, re) => (err) => err instanceof CommandError && err.code === c && (!re || re.test(err.message));
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out), [], name);

// Site local time is UTC-4. Day 0 is Mon 2 Nov 2026, 10:00 local.
async function bareSite(start = '2026-11-02T14:00:00.000Z') {
  let t = Date.parse(start);
  const clock = () => new Date(t);
  clock.add = (ms) => { t += ms; };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await core.putEntities(buildModel(), 'system');
  return { core, clock };
}
// A complaint logged, replied to and closed today with a follow-up on `date` by `role`.
async function closed(core, date, role = PL, theme = 'waiting') {
  const { recordId } = await run(core, LOG, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme });
  await run(core, UPD, { recordId, step: 'reply', channel: 'letter' });
  await run(core, UPD, { recordId, step: 'close', outcome: 'resolved', followUpDate: date, followUpRole: role });
  return recordId;
}

test('#350 done when 1: a complaint whose follow-up date was yesterday shows first in "Follow-ups due", marked overdue; coming up after it', async () => {
  const { core, clock } = await bareSite();
  const later = await closed(core, '2026-11-09', PL, 'access');    // coming up
  const soon = await closed(core, '2026-11-03', 'ward-nurse');     // due tomorrow (day 1)
  const other = await closed(core, '2026-11-05', 'ops-manager', 'food');
  clock.add(2 * DAY); // Wed 4 Nov: `soon` was due yesterday
  const q = await run(core, Q, { view: 'open' });
  ok(Q, q);
  assert.ok(Array.isArray(q.followUpsDue), 'the queue read lists the follow-ups due');
  assert.deepEqual(q.followUpsDue.map((f) => f.recordId), [soon, other, later], 'overdue first, then by date');
  const first = q.followUpsDue[0];
  assert.equal(first.state, 'overdue');
  assert.equal(first.date, '2026-11-03');
  assert.equal(first.followUpRole, 'ward-nurse');
  assert.match(first.title, /overdue/i);
  assert.deepEqual(q.followUpsDue.map((f) => f.state), ['overdue', 'coming-up', 'coming-up']);
  assert.equal(q.counts.followUpsOverdue, 1);
  // The follow-up role sees its own; the Quality lead sees all.
  const own = await run(core, Q, { view: 'open' }, 'ward-nurse');
  assert.deepEqual(own.followUpsDue.map((f) => f.recordId), [soon]);
  assert.equal((await run(core, Q, { view: 'open' }, 'quality-lead')).followUpsDue.length, 3);
  // Today is "due today", ahead of coming up and after overdue.
  clock.add(1 * DAY); // Thu 5 Nov
  const q2 = await run(core, Q, { view: 'open' });
  assert.deepEqual(q2.followUpsDue.map((f) => [f.recordId, f.state]), [[soon, 'overdue'], [other, 'today'], [later, 'coming-up']]);
  // A withdrawn complaint has no follow-up and is never listed.
  const { recordId: w } = await run(core, LOG, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'billing' });
  await run(core, UPD, { recordId: w, step: 'close', outcome: 'withdrawn' });
  assert.ok(!(await run(core, Q, {})).followUpsDue.some((f) => f.recordId === w));
});

test('#350 done when 2: "Followed up" takes it off the list and is stored with the role and the date; an agent\'s call is refused and nothing is queued', async () => {
  const { core, clock } = await bareSite();
  const a = await closed(core, '2026-11-03', 'ward-nurse');
  clock.add(2 * DAY);
  // Not the owner of the follow-up, not a lead: refused.
  await assert.rejects(run(core, DONE, { recordId: a, how: 'spoke' }, 'ops-manager'), code('forbidden'));
  const res = await run(core, DONE, { recordId: a, how: 'spoke' }, 'ward-nurse');
  ok(DONE, res);
  assert.equal(res.status, 'done');
  assert.equal(res.date, '2026-11-04');
  assert.deepEqual((await run(core, Q, {})).followUpsDue, [], 'off the list');
  const ev = (await core.events()).filter((e) => e.type === L.EVENT.followedUp);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].actorRole, 'ward-nurse');
  assert.deepEqual(ev[0].data, { date: '2026-11-04', how: 'spoke' });
  const g = await run(core, GET, { recordId: a });
  ok(GET, g);
  assert.equal(g.record.followUpDoneOn, '2026-11-04');
  assert.equal(g.record.followUpHow, 'spoke');
  assert.equal(g.record.followUpState, 'done-late');
  assert.equal(g.timeline.at(-1).step, 'followed-up');
  assert.match(g.timeline.at(-1).stepName, /Followed up/);
  // A second one is refused; a date in the future is refused; how is one of three picks.
  await assert.rejects(run(core, DONE, { recordId: a, how: 'spoke' }, 'ward-nurse'), code('conflict'));
  // Undo own entry, then it is due again.
  const u = await run(core, DONE, { recordId: a, undo: true }, 'ward-nurse');
  assert.equal(u.undone, '2026-11-04');
  assert.equal((await run(core, Q, {})).followUpsDue[0].recordId, a);
  await assert.rejects(run(core, DONE, { recordId: a, how: 'spoke', date: '2026-11-05' }, 'ward-nurse'), code('invalid-input', /future/));
  await assert.rejects(run(core, DONE, { recordId: a, how: 'chatted' }, 'ward-nurse'), (e) => e instanceof CommandError);
  // An open complaint has no follow-up to record.
  const { recordId: open } = await run(core, LOG, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'access' });
  await assert.rejects(run(core, DONE, { recordId: open, how: 'spoke' }), code('conflict', /not closed|no follow-up/i));
  // An agent: refused, nothing queued, also as a dry run.
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run(core, 'ospeli_agents_add', { name: 'feedback-bot', role: PL, wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: PL, agent: 'feedback-bot' };
  const n = (await core.events()).filter((e) => e.type.startsWith('feedback.')).length;
  const p0 = (await core.proposals()).length;
  for (const opts of [{}, { dryRun: true }]) {
    await assert.rejects(runCommand(core, DONE, { recordId: a, how: 'spoke' }, bot, opts), (err) => err.code === 'forbidden' && err.detail?.peopleOnly === true);
  }
  assert.equal((await core.proposals()).length, p0, 'nothing queued');
  assert.equal((await core.events()).filter((e) => e.type.startsWith('feedback.')).length, n, 'nothing written');
  assert.equal(describeCommand(DONE).agentsMayCall, false);
  assert.equal(commandByName(DONE).witness, true);
  // Agents may read the list.
  const read = await runCommand(core, Q, {}, bot);
  assert.equal(read.followUpsDue[0].recordId, a);
  const listed = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8')).commands.map((c) => c.name);
  assert.ok(listed.includes(DONE), 'in commands.json');
});

test('#350 done when 3: the measure reads 1 of 2 for one done on time and one overdue; no percentage under 10', async () => {
  const { core, clock } = await bareSite();
  const a = await closed(core, '2026-11-03');
  const b = await closed(core, '2026-11-04', PL, 'access');
  await closed(core, '2026-11-20', PL, 'food'); // not yet due: not counted
  clock.add(1 * DAY); // Tue 3 Nov
  await run(core, DONE, { recordId: a, how: 'change-checked' });
  clock.add(2 * DAY); // Thu 5 Nov: b is overdue
  const t = await run(core, TH, {}, 'quality-lead');
  ok(TH, t);
  assert.deepEqual(t.followUps, { onTime: 1, due: 2, done: 1, overdue: 1, value: null, text: '1 of 2 follow-ups done by their date', definition: t.followUps.definition });
  assert.match(t.followUps.definition, /by their date/);
  // The pure measure, and the percentage only from 10.
  assert.equal(L.followUpText({ onTime: 7, due: 12 }), '7 of 12 follow-ups done by their date (58%)');
  assert.equal(L.followUpText({ onTime: 0, due: 0 }), 'No follow-up has fallen due yet');
  assert.ok(b);
});

test('#350 a log written before the follow-up event replays to the same records', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/feedback-old-log-221.json', import.meta.url), 'utf8'));
  const recs = [...L.deriveRecords(fx.log).values()];
  assert.equal(recs.length, fx.expected.records.length);
  for (const r of recs) assert.ok(!('followUps' in r), 'no new field on a record from an old log');
  for (const r of recs) assert.equal(L.followUpDoneOf(r), null);
});
