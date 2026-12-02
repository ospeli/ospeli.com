// ospeli/ospeli#221 items 1 to 3 (Expert panel, decision record 2 Dec 2026: a complaint marked for
// clinical review stays on the clock). (1) The reply clock never stops: a marked record past its
// reply due date is overdue, and the guide chases it. "Back from clinical review" changes no date.
// (2) Both reply measures count every complaint; a second figure beside each leaves out the marked
// ones and says how many. (3) The clinical review view: longest marked first, the days since marked
// and since received on each row, the count and the oldest in the counts. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildModel } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as L from '../../web/app/modules/feedback/logic.js';

const PL = 'patient-liaison';
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const Q = 'ospeli_experience_queue_list';
const GET = 'ospeli_experience_record_get';
const TH = 'ospeli_experience_themes_get';
const DAY = 864e5;
const run = (core, name, input, role = PL) => runCommand(core, name, input, { type: 'human', role });
const complaint = (extra = {}) => ({ kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', ...extra });

async function bareSite(start) {
  let t = Date.parse(start);
  const clock = () => new Date(t);
  clock.add = (ms) => { t += ms; };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await core.putEntities(buildModel(), 'system');
  return { core, clock };
}

test('#221 item 1: a complaint marked on day 1 with no reply on day 30 is overdue, chased, and late in the measure', async () => {
  // Mon 2 Nov 10:00 (local time is UTC-4 at the example site; due dates count working days).
  const { core, clock } = await bareSite('2026-11-02T14:00:00.000Z');
  const a = (await run(core, LOG, complaint())).recordId;
  await run(core, UPD, { recordId: a, step: 'acknowledge', channel: 'letter' });
  clock.add(DAY);
  await run(core, UPD, { recordId: a, step: 'clinical-review' }); // day 1, well before its reply is due
  const before = (await run(core, GET, { recordId: a })).due.replyDueAt;
  clock.add(29 * DAY); // day 30: past the reply due date, no reply
  const q = await run(core, Q, { view: 'open', limit: 500 });
  assert.deepEqual(validate(commandByName(Q).output, q), []);
  const r = q.records.find((x) => x.id === a);
  assert.equal(r.clinical, true);
  assert.equal(r.overdue, true, 'past its reply due date: overdue, marked or not');
  assert.ok(r.daysToReplyDue < 0);
  assert.equal(q.counts.overdue, 1);
  assert.ok(!('replyPaused' in r), 'there is no pause any more');
  assert.ok(q.suggestions.some((s) => s.recordId === a && s.overdue), 'the guide chases it');
  const g = await run(core, GET, { recordId: a });
  assert.equal(g.due.replyDueAt, before, 'the mark changed no date');
  assert.equal(g.due.replyLate, true);
  assert.doesNotMatch(g.due.note, /not called overdue|paused|on hold/i);
  // Back from clinical review changes no date and does not make it any later than it already was.
  await run(core, UPD, { recordId: a, step: 'clinical-return' });
  const back = await run(core, GET, { recordId: a });
  assert.equal(back.due.replyDueAt, before);
  // Responses on time counts it, as late; the second figure leaves it out and says so.
  const t = await run(core, TH, {}, 'quality-lead');
  const k = t.kpis.find((x) => x.id === 'feedback-responses-on-time');
  assert.deepEqual([k.value, k.numerator, k.denominator], [0, 0, 1], 'every complaint counts: 0 of 1 on time');
  assert.deepEqual(k.withoutClinical, { marked: 1, value: null, numerator: 0, denominator: 0 });
  assert.equal(k.withoutClinicalText, 'Without the 1 marked for clinical review: none left');
  assert.equal(k.leftOutText, null, 'nothing is left out of the headline');
});

test('#221 item 2: both reply measures count every complaint, with the figure without the marked ones beside it (hand-checked)', () => {
  // Site time = UTC. Reply due: 10 working days.
  //  A received Mon 2 Nov 10:00, replied Tue 10 Nov 10:00 (8 days; due 16 Nov: on time). Never marked.
  //  B received Wed 4 Nov 09:00, replied Fri 20 Nov 09:00 (16 days; due 18 Nov: late). Never marked.
  //  C received Thu 5 Nov 10:00, marked Fri 6 Nov, replied Thu 12 Nov 10:00 (7 days; due 19 Nov: on time), marked then.
  //  D received Mon 9 Nov 12:00, marked 12:05, never replied; due Mon 23 Nov 12:00: late, marked then.
  // Response time: all 7, 8, 16 -> median 8 (3); without C -> 8, 16 -> 12 (2), 1 marked.
  // On time: A, C on time of A, B, C, D = 2 of 4 = 50%; without C and D: A of A, B = 1 of 2 = 50%, 2 marked.
  const E = (type, subject, at, data = null) => ({ type, subject, at, data, actorRole: PL });
  const logged = (id, at) => E(L.EVENT.logged, id, at, { kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', rating: null, note: null, ownerRole: PL, receivedAt: at });
  const log = [
    logged('fb-00001', '2026-11-02T10:00:00.000Z'), logged('fb-00002', '2026-11-04T09:00:00.000Z'),
    logged('fb-00003', '2026-11-05T10:00:00.000Z'), E(L.EVENT.clinical, 'fb-00003', '2026-11-06T09:00:00.000Z'),
    logged('fb-00004', '2026-11-09T12:00:00.000Z'), E(L.EVENT.clinical, 'fb-00004', '2026-11-09T12:05:00.000Z'),
    E(L.EVENT.replied, 'fb-00001', '2026-11-10T10:00:00.000Z', { channel: 'letter' }),
    E(L.EVENT.replied, 'fb-00003', '2026-11-12T10:00:00.000Z', { channel: 'letter' }),
    E(L.EVENT.replied, 'fb-00002', '2026-11-20T09:00:00.000Z', { channel: 'email' }),
  ];
  const P = { since: '2026-11-01T00:00:00.000Z', until: '2026-12-01T00:00:00.000Z', now: '2026-11-30T12:00:00.000Z', offsetMinutes: 0 };
  assert.deepEqual(L.kpiResponseTime(log, P), { value: 8, numerator: null, denominator: 3, leftOut: {}, withoutClinical: { marked: 1, value: 12, numerator: null, denominator: 2 } });
  assert.deepEqual(L.kpiResponsesOnTime(log, P), { value: 50, numerator: 2, denominator: 4, leftOut: { withdrawn: 0 }, withoutClinical: { marked: 2, value: 50, numerator: 1, denominator: 2 } });
  const rt = L.KPIS.find((k) => k.id === 'feedback-response-time');
  assert.equal(L.withoutClinicalText({ ...rt, ...L.kpiResponseTime(log, P) }), 'Without the 1 marked for clinical review: 12 calendar days (median of 2)');
  const ot = L.KPIS.find((k) => k.id === 'feedback-responses-on-time');
  assert.equal(L.withoutClinicalText({ ...ot, ...L.kpiResponsesOnTime(log, P) }), 'Without the 2 marked for clinical review: 50% (1 of 2)');
  // D is overdue at the end of the period, marked or not; the guide chases it.
  const recs = L.deriveRecords(log, { offsetMinutes: 0 });
  assert.equal(L.timing(recs.get('fb-00004'), P.now).replyOverdue, true);
  assert.ok(L.guideReplyDue([...recs.values()], P.now).some((s) => s.recordId === 'fb-00004'));
  // The words: never "paused" or "on hold"; the rule says the clock does not stop.
  for (const k of [rt, ot]) {
    assert.match(k.definition, /the reply clock does not stop for clinical review/);
    assert.doesNotMatch(`${k.definition} ${k.leavesOut}`, /paused|on hold|is left out if it was with clinical review/i);
  }
  assert.doesNotMatch(L.GUIDE_RULES[0].words, /Not while it waits/);
});

test('#221 item 3: the clinical review view lists the longest marked first, with days since marked and since received', async () => {
  const { core, clock } = await bareSite('2026-11-02T14:00:00.000Z');
  const first = (await run(core, LOG, complaint({ theme: 'access' }))).recordId;
  clock.add(DAY);
  const second = (await run(core, LOG, complaint({ theme: 'food' }))).recordId;
  await run(core, UPD, { recordId: second, step: 'clinical-review' }); // marked on day 1
  clock.add(2 * DAY);
  await run(core, UPD, { recordId: first, step: 'clinical-review' }); // marked on day 3
  clock.add(4 * DAY); // day 7
  const q = await run(core, Q, { view: 'clinical', limit: 50 });
  assert.deepEqual(validate(commandByName(Q).output, q), []);
  assert.deepEqual(q.records.map((r) => [r.id, r.clinicalDays, r.receivedDays]), [[second, 6, 6], [first, 4, 7]], 'longest marked first');
  assert.equal(q.counts.clinicalReview, 2);
  assert.equal(q.counts.clinicalOldestDays, 6);
  const open = await run(core, Q, { view: 'open', limit: 50 });
  assert.equal(open.records.find((r) => r.id === first).clinicalDays, 4);
  // None marked: no oldest.
  await run(core, UPD, { recordId: first, step: 'clinical-return' });
  await run(core, UPD, { recordId: second, step: 'clinical-return' });
  assert.equal((await run(core, Q, { view: 'open' })).counts.clinicalOldestDays, null);
});
