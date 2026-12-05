// ospeli/ospeli#221 items 4 and 5 (Expert panel, decision record 2 Dec 2026: a complaint marked for
// clinical review stays on the clock).
// (4) "New reply date agreed with the person who complained": a date, people only. The first reply
//     due date is kept and the headline measure stays against it. Beside "Responses on time":
//     "n had a new date agreed; m of those were met".
// (5) "Update given to the person who complained": one tap, a date, people only. For a record marked
//     for clinical review the guide asks "Is an update due?" at an example interval, to the owner
//     role, the Patient relations lead and the Quality lead. It never asks whether the review is
//     finished. The same switch as the other feedback guide rules.
// Both are new stored events, additive only: a log written before them replays to exactly what
// main made of it. A person may undo their own entry tapped by mistake (a correction event; the
// history is kept). Operations only: Ospeli records that a date was agreed and that an update was
// given, never what was said. Synthetic data only.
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
const GUIDE = 'ospeli_experience_guide_set';
const DATE = 'ospeli_experience_reply_date_set';
const UPDATE = 'ospeli_experience_update_given';
const DAY = 864e5;
const MIN = 6e4;
const human = (role) => ({ type: 'human', role });
const run = (core, name, input, role = PL) => runCommand(core, name, input, human(role));
const complaint = (extra = {}) => ({ kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', ...extra });
const code = (c, re) => (err) => err instanceof CommandError && err.code === c && (!re || re.test(err.message));
const ok = (name, out) => assert.deepEqual(validate(commandByName(name).output, out), [], name);

// The example site's local time is UTC-4. Day 0 is Mon 2 Nov 2026, 10:00 local; the reply is due
// 10 working days later, Mon 16 Nov 10:00 local (day 14).
async function bareSite(start = '2026-11-02T14:00:00.000Z') {
  let t = Date.parse(start);
  const clock = () => new Date(t);
  clock.add = (ms) => { t += ms; };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await core.putEntities(buildModel(), 'system');
  return { core, clock };
}

test('#221 item 4: a new date agreed for day 40 and a reply on day 35: the headline still counts it late; "1 had a new date agreed; 1 of those was met"', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  await run(core, UPD, { recordId: a, step: 'acknowledge', channel: 'letter' });
  const first = (await run(core, GET, { recordId: a })).due.replyDueAt;
  clock.add(10 * DAY);
  const set = await run(core, DATE, { recordId: a, date: '2026-12-12' }); // day 40
  ok(DATE, set);
  assert.equal(set.status, 'done');
  assert.equal(set.date, '2026-12-12');
  const g = await run(core, GET, { recordId: a });
  ok(GET, g);
  assert.equal(g.due.replyDueAt, first, 'the first reply due date is kept');
  assert.equal(g.record.replyDueAt, first);
  assert.equal(g.record.agreedReplyDate, '2026-12-12');
  assert.equal(g.timeline.at(-1).step, 'reply-date-agreed');
  assert.match(g.timeline.at(-1).stepName, /New reply date agreed with the person who complained/);
  clock.add(20 * DAY); // day 30: past the first date, before the agreed one
  const q = await run(core, Q, { view: 'open' });
  ok(Q, q);
  assert.equal(q.records.find((r) => r.id === a).overdue, true, 'overdue against the first date');
  clock.add(5 * DAY); // day 35
  await run(core, UPD, { recordId: a, step: 'reply', channel: 'letter' });
  const t = await run(core, TH, {}, 'quality-lead');
  ok(TH, t);
  const k = t.kpis.find((x) => x.id === 'feedback-responses-on-time');
  assert.deepEqual([k.value, k.numerator, k.denominator], [0, 0, 1], 'the headline counts it late');
  assert.deepEqual(k.newDate, { agreed: 1, met: 1 });
  assert.equal(k.newDateText, '1 had a new date agreed; 1 of those was met');
  const m = t.replyMeasures.measures.find((x) => x.id === 'feedback-responses-on-time');
  assert.deepEqual(m.newDate, { agreed: 1, met: 1 }, 'agents read it in the same object');
  assert.equal(m.newDateLine, '1 had a new date agreed; 1 of those was met');
});

test('#221 item 4: the measure line counts a missed agreed date as not met; the pure KPI only adds newDate when a date was agreed', () => {
  // Site time = UTC here. Reply due 10 working days after receipt.
  const E = (type, subject, at, data = null) => ({ type, subject, at, data, actorRole: PL });
  const logged = (id, at) => E(L.EVENT.logged, id, at, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', rating: null, note: null, ownerRole: PL, receivedAt: at });
  //  A received Mon 2 Nov, due Mon 16 Nov; new date 30 Nov agreed; replied 25 Nov: late, new date met.
  //  B received Mon 2 Nov, due 16 Nov; new date 20 Nov agreed; replied 24 Nov: late, new date missed.
  //  C received Tue 3 Nov, due 17 Nov; replied 10 Nov: on time, no new date.
  const log = [
    logged('fb-00001', '2026-11-02T10:00:00.000Z'), logged('fb-00002', '2026-11-02T11:00:00.000Z'), logged('fb-00003', '2026-11-03T10:00:00.000Z'),
    E(L.EVENT.replyDateAgreed, 'fb-00001', '2026-11-12T10:00:00.000Z', { date: '2026-11-30', dueAt: '2026-11-30T23:59:59.999Z' }),
    E(L.EVENT.replyDateAgreed, 'fb-00002', '2026-11-12T10:00:00.000Z', { date: '2026-11-20', dueAt: '2026-11-20T23:59:59.999Z' }),
    E(L.EVENT.replied, 'fb-00003', '2026-11-10T10:00:00.000Z', { channel: 'letter' }),
    E(L.EVENT.replied, 'fb-00002', '2026-11-24T10:00:00.000Z', { channel: 'letter' }),
    E(L.EVENT.replied, 'fb-00001', '2026-11-25T10:00:00.000Z', { channel: 'letter' }),
  ];
  const P = { since: '2026-11-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z', now: '2026-11-30T12:00:00.000Z', offsetMinutes: 0 };
  const v = L.kpiResponsesOnTime(log, P);
  assert.deepEqual([v.value, v.numerator, v.denominator], [33, 1, 3], 'against the first dates: 1 of 3');
  assert.deepEqual(v.newDate, { agreed: 2, met: 1 });
  assert.equal(L.newDateText(v), '2 had a new date agreed; 1 of those was met');
  // The response time headline is untouched by a new date.
  assert.equal(L.kpiResponseTime(log, P).value, 22);
  // Without a new date, the result has exactly the shape it had before.
  const plain = log.filter((e) => e.type !== L.EVENT.replyDateAgreed);
  assert.ok(!('newDate' in L.kpiResponsesOnTime(plain, P)));
  assert.equal(L.newDateText(L.kpiResponsesOnTime(plain, P)), null);
});

test('#221 items 4 and 5: an old log, written before the new events, replays to exactly what main made of it', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/feedback-old-log-221.json', import.meta.url), 'utf8'));
  const exp = fx.expected;
  assert.ok(fx.log.every((e) => ![L.EVENT.replyDateAgreed, L.EVENT.updateGiven, L.EVENT.entryUndone].includes(e.type)), 'the log has none of the new events');
  const recs = L.deriveRecords(fx.log);
  const list = [...recs.values()];
  assert.equal(list.length, exp.records.length);
  const NEW_KEYS = ['replyDates', 'updates'];
  for (const old of exp.records) {
    const r = recs.get(old.id);
    const same = Object.fromEntries(Object.keys(old).map((key) => [key, r[key]]));
    assert.deepEqual(same, old, `${old.id}: every field main had is the same`);
    assert.deepEqual(Object.keys(r).filter((key) => !(key in old)).sort(), [...NEW_KEYS].sort(), `${old.id}: only the new fields are added`);
    assert.deepEqual([r.replyDates, r.updates], [[], []], `${old.id}: and they are empty`);
    assert.equal(L.agreedReplyOf(r), null);
    assert.equal(L.lastUpdateOf(r), null);
  }
  assert.deepEqual(Object.fromEntries(list.map((r) => [r.id, L.timing(r, fx.now)])), exp.timing);
  assert.deepEqual(L.sortQueue(list.filter(L.isOpen), fx.now).map((r) => r.id), exp.queue);
  assert.deepEqual(Object.fromEntries(Object.entries(L.KPI_FUNCTIONS).map(([id, f]) => [id, f(fx.log, fx.period)])), exp.kpis);
  assert.deepEqual(L.themesBoard(list, fx.period), exp.themes);
  assert.deepEqual(L.guideReplyDue(list.filter(L.isOpen), fx.now), exp.guide);
  assert.deepEqual(Object.fromEntries(list.filter(L.isTimed).map((r) => [r.id, L.replyTemplate(r, { serviceName: 'Outpatients' })])), exp.templates);
});

test('#221 item 5: "Update given" is one tap and a date; a late or offline entry keeps when it happened and when it was entered', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add(3 * DAY + 2 * 3600e3); // Thu 5 Nov 12:00 local
  const tap = await run(core, UPDATE, { recordId: a });
  ok(UPDATE, tap);
  assert.equal(tap.date, '2026-11-05', 'one tap: today, site local');
  clock.add(4 * DAY); // Mon 9 Nov: entered now, given on Fri 6 Nov
  const late = await run(core, UPDATE, { recordId: a, date: '2026-11-06' });
  assert.equal(late.date, '2026-11-06');
  const evs = (await core.events()).filter((e) => e.type === L.EVENT.updateGiven);
  assert.deepEqual(evs.map((e) => [e.data.date, e.at]), [['2026-11-05', '2026-11-05T16:00:00.000Z'], ['2026-11-06', '2026-11-09T16:00:00.000Z']], 'the day it was given and the time it was entered');
  assert.deepEqual(Object.keys(evs[0].data), ['date'], 'a date and nothing else: no words, no names');
  const g = await run(core, GET, { recordId: a });
  ok(GET, g);
  assert.equal(g.record.lastUpdateOn, '2026-11-06');
  assert.equal(g.record.updatesGiven, 2);
  const line = g.timeline.filter((x) => x.step === 'update-given');
  assert.deepEqual(line.map((x) => [x.at, x.detail]), [['2026-11-05T16:00:00.000Z', 'Given on 2026-11-05'], ['2026-11-09T16:00:00.000Z', 'Given on 2026-11-06']]);
  assert.match(line[0].stepName, /Update given to the person who complained/);
  // Checks: not in the future, not before it was received, not twice for one day, not on a closed record.
  await assert.rejects(run(core, UPDATE, { recordId: a, date: '2026-11-10' }), code('invalid-input', /future/));
  await assert.rejects(run(core, UPDATE, { recordId: a, date: '2026-11-01' }), code('invalid-input', /before .* received/));
  await assert.rejects(run(core, UPDATE, { recordId: a, date: '2026-11-06' }), code('conflict', /already recorded/));
  await assert.rejects(run(core, UPDATE, { recordId: a, date: '2026-02-30' }), code('invalid-input'));
  await assert.rejects(run(core, UPDATE, { recordId: 'fb-09999' }), code('not-found'));
  await assert.rejects(run(core, UPDATE, { recordId: a }, 'receptionist'), code('forbidden'));
  await assert.rejects(run(core, UPDATE, { recordId: a }, 'ward-nurse'), code('forbidden'), 'not the owner role');
  await run(core, UPD, { recordId: a, step: 'set-owner', ownerRole: 'ward-nurse' });
  await run(core, UPDATE, { recordId: a }, 'ward-nurse'); // the owner role may
  await run(core, UPD, { recordId: a, step: 'close', outcome: 'withdrawn' });
  await assert.rejects(run(core, UPDATE, { recordId: a }), code('conflict', /closed/));
  // A compliment has no person waiting for a reply.
  const c = (await run(core, LOG, { kind: 'compliment', channel: 'letter', serviceId: 'dept-outpatients', theme: 'attitude' })).recordId;
  await assert.rejects(run(core, UPDATE, { recordId: c }), code('conflict'));
});

test('#221 item 4: the new reply date is checked: after the first due date, not in the past, not once replied or closed', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-11-16' }), code('invalid-input', /after the first reply due date/));
  await assert.rejects(run(core, DATE, { recordId: a, date: '2027-11-16' }), code('invalid-input', /days ahead/));
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-13-01' }), code('invalid-input'));
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-12-01' }, 'ward-nurse'), code('forbidden'));
  await run(core, DATE, { recordId: a, date: '2026-12-01' });
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-12-01' }), code('conflict', /already/));
  clock.add(40 * DAY); // 12 Dec: 1 Dec is past
  await run(core, UPD, { recordId: a, step: 'acknowledge', channel: 'letter' });
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-12-10' }), code('invalid-input', /past/));
  const later = await run(core, DATE, { recordId: a, date: '2026-12-20' });
  assert.equal(later.date, '2026-12-20', 'a second new date may be agreed');
  assert.equal((await run(core, GET, { recordId: a })).record.agreedReplyDate, '2026-12-20');
  await run(core, UPD, { recordId: a, step: 'reply', channel: 'letter' });
  await assert.rejects(run(core, DATE, { recordId: a, date: '2026-12-22' }), code('conflict', /reply is already recorded/));
});

test('#221 items 4 and 5: Undo takes back a person\'s own entry tapped by mistake; the history is kept', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  await run(core, UPD, { recordId: a, step: 'set-owner', ownerRole: 'ward-nurse' });
  await run(core, DATE, { recordId: a, date: '2026-12-01' }, 'ward-nurse');
  clock.add(MIN);
  await run(core, DATE, { recordId: a, date: '2026-12-04' }, 'ward-nurse');
  assert.equal((await run(core, GET, { recordId: a }, 'ward-nurse')).contact.undoDate, true, 'the screen offers Undo to the role that entered it');
  assert.equal((await run(core, GET, { recordId: a }, PL)).contact.undoDate, false, 'not to another role');
  await assert.rejects(run(core, DATE, { recordId: a, undo: true }, PL), code('forbidden', /own/));
  await assert.rejects(run(core, DATE, { recordId: a, undo: true, date: '2026-12-04' }, 'ward-nurse'), code('invalid-input'));
  const back = await run(core, DATE, { recordId: a, undo: true }, 'ward-nurse');
  ok(DATE, back);
  assert.equal(back.undone, '2026-12-04');
  let g = await run(core, GET, { recordId: a }, 'ward-nurse');
  assert.equal(g.record.agreedReplyDate, '2026-12-01', 'back to the date agreed before');
  assert.deepEqual(g.timeline.filter((x) => x.step !== 'received' && x.step !== 'owner-set').map((x) => x.step), ['reply-date-agreed', 'reply-date-agreed', 'entry-undone'], 'both entries and the undo stay in the history');
  assert.match(g.timeline.at(-1).detail, /2026-12-04/);
  // Only within the example time (10 minutes) of the entry.
  clock.add(11 * MIN);
  await assert.rejects(run(core, DATE, { recordId: a, undo: true }, 'ward-nurse'), code('conflict', /Nothing to undo/));
  // Update given: the same.
  await run(core, UPDATE, { recordId: a }, 'ward-nurse');
  assert.equal((await run(core, GET, { recordId: a }, 'ward-nurse')).contact.undoUpdate, true);
  const u = await run(core, UPDATE, { recordId: a, undo: true }, 'ward-nurse');
  assert.equal(u.undone, '2026-11-02');
  g = await run(core, GET, { recordId: a }, 'ward-nurse');
  assert.deepEqual([g.record.updatesGiven, g.record.lastUpdateOn, g.contact.undoUpdate], [0, null, false]);
  await assert.rejects(run(core, UPDATE, { recordId: a, undo: true }, 'ward-nurse'), code('conflict', /Nothing to undo/));
  // The undo event names what it took back and nothing else.
  const undo = (await core.events()).filter((e) => e.type === L.EVENT.entryUndone);
  assert.deepEqual(undo.map((e) => Object.keys(e.data).sort()), [['date', 'entry', 'of'], ['date', 'entry', 'of']]);
});

test('#221 items 4 and 5: an agent\'s call to set the new date or the update tick is refused before anything is queued, also undo and dry runs', async () => {
  const { core } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run(core, 'ospeli_agents_add', { name: 'feedback-bot', role: PL, wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: PL, agent: 'feedback-bot' };
  const fb = async () => (await core.events()).filter((e) => e.type.startsWith('feedback.')).length;
  const n = await fb();
  const p0 = (await core.proposals()).length;
  for (const [name, input] of [[DATE, { recordId: a, date: '2026-12-01' }], [DATE, { recordId: a, undo: true }], [UPDATE, { recordId: a }], [UPDATE, { recordId: a, date: '2026-11-02' }], [UPDATE, { recordId: a, undo: true }]]) {
    for (const opts of [{}, { dryRun: true }]) {
      await assert.rejects(runCommand(core, name, input, bot, opts), (err) => err.code === 'forbidden' && err.detail?.peopleOnly === true && /a person who was there records this/.test(err.message), `${name} ${JSON.stringify(input)}`);
    }
  }
  assert.equal((await core.proposals()).length, p0, 'nothing queued');
  assert.equal(await fb(), n, 'nothing written');
  for (const name of [DATE, UPDATE]) {
    const d = describeCommand(name);
    assert.equal(d.agentsMayCall, false, name);
    assert.match(d.agentBehaviour, /people only: a person who was there records this/, name);
    assert.equal(commandByName(name).witness, true, `${name} carries the witness flag (#227)`);
  }
  const listed = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8')).commands.map((c) => c.name);
  assert.ok(listed.includes(DATE) && listed.includes(UPDATE), 'both are in commands.json');
});

test('#221 item 5: "Is an update due?" asks for a marked record with no update in the example interval, not for one updated yesterday, and never whether the review is finished', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint({ clinical: true }))).recordId; // marked on day 0, never updated
  const b = (await run(core, LOG, complaint({ theme: 'access', clinical: true }))).recordId; // marked, updated yesterday
  const c = (await run(core, LOG, complaint({ theme: 'food' }))).recordId; // not marked
  await run(core, UPD, { recordId: a, step: 'set-owner', ownerRole: 'ward-nurse' });
  clock.add((L.UPDATE_EVERY_DAYS + 1) * DAY);
  await run(core, UPDATE, { recordId: b, date: new Date(Date.parse(clock().toISOString()) - DAY - 240 * MIN).toISOString().slice(0, 10) });
  const q = await run(core, Q, { view: 'open' }, PL);
  ok(Q, q);
  assert.deepEqual(q.updatesDue.map((s) => s.recordId), [a], 'only the marked record with no update in the interval');
  const s = q.updatesDue[0];
  assert.equal(s.rule, 'update-due');
  assert.match(s.title, /Is an update due\?/);
  assert.deepEqual([...s.forRoles].sort(), ['patient-liaison', 'quality-lead', 'ward-nurse']);
  assert.equal(s.daysSinceMark, L.UPDATE_EVERY_DAYS + 1);
  assert.equal(s.lastUpdateOn, null);
  assert.match(s.why, /example setting, not a standard/i);
  const words = `${s.title} ${s.line} ${s.why} ${L.GUIDE_RULES.find((r) => r.id === 'update-due').words}`;
  assert.doesNotMatch(words, /finish|complete|is the review done|review over|paused|on hold/i, 'never asks whether the review is finished');
  assert.ok(!q.suggestions.some((x) => x.rule === 'update-due'), 'the reply reminders keep their own list');
  for (const role of ['ward-nurse', 'quality-lead']) assert.deepEqual((await run(core, Q, {}, role)).updatesDue.map((x) => x.recordId), [a], role);
  assert.deepEqual((await run(core, Q, {}, 'coo')).updatesDue, [], 'not for a role it is not for');
  assert.equal((await run(core, GET, { recordId: a })).updateDue.rule, 'update-due');
  assert.equal((await run(core, GET, { recordId: b })).updateDue, null);
  assert.equal((await run(core, GET, { recordId: c })).updateDue, null);
  // An update given today clears it.
  await run(core, UPDATE, { recordId: a }, 'ward-nurse');
  assert.deepEqual((await run(core, Q, {}, PL)).updatesDue, []);
  // The interval passes again with no update: it asks again.
  clock.add(L.UPDATE_EVERY_DAYS * DAY);
  assert.deepEqual((await run(core, Q, {}, PL)).updatesDue.map((x) => x.recordId).sort(), [a, b].sort());
  // Back from clinical review: no longer asked.
  await run(core, UPD, { recordId: b, step: 'clinical-return' });
  assert.deepEqual((await run(core, Q, {}, PL)).updatesDue.map((x) => x.recordId), [a]);
  // The same switch as the other guide rules.
  await run(core, GUIDE, { on: false }, 'quality-lead');
  const off = await run(core, Q, {}, PL);
  assert.deepEqual(off.updatesDue, []);
  assert.equal((await run(core, GET, { recordId: a })).updateDue, null);
  // With the guide off, both new steps still work.
  assert.equal((await run(core, UPDATE, { recordId: a })).status, 'done');
  assert.equal((await run(core, DATE, { recordId: a, date: '2027-01-15' })).status, 'done');
  const t = await run(core, TH, {}, 'quality-lead');
  assert.ok(t.guide.rules.some((r) => r.id === 'update-due'), 'the rule is listed with its basis');
});
