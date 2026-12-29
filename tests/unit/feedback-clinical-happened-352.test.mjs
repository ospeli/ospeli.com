// ospeli/ospeli#352 item 2 (from #221), panel night list 28 Dec item 5: a clinical mark entered late
// keeps when it happened and when it was entered. The mark takes an optional happenedAt: not after
// the moment it is entered, not before the record was received, not before the record last came back
// from clinical review. Both times are kept and both shown; the clock (days since marked, the
// longest-marked count, "Is an update due?", the list order) counts from happenedAt. The audit names
// the role that entered it and when. The reply measures keep counting from the entry, so a mark
// entered late cannot take a complaint out of the second figure after the event. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildModel } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';
import * as L from '../../web/app/modules/feedback/logic.js';

const PL = 'patient-liaison';
const QL = 'quality-lead';
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const Q = 'ospeli_experience_queue_list';
const GET = 'ospeli_experience_record_get';
const TH = 'ospeli_experience_themes_get';
const DAY = 864e5;
const HOUR = 36e5;
const run = (core, name, input, role = PL) => runCommand(core, name, input, { type: 'human', role });
const complaint = (extra = {}) => ({ kind: 'complaint', channel: 'letter', serviceId: 'dept-outpatients', theme: 'waiting', ...extra });
const iso = (t) => new Date(t).toISOString();

async function bareSite(start = '2026-11-02T14:00:00.000Z') {
  let t = Date.parse(start);
  const clock = () => new Date(t);
  clock.add = (ms) => { t += ms; };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock });
  await core.putEntities(buildModel(), 'system');
  return { core, clock };
}
const marks = async (core) => (await core.events()).filter((e) => e.type === L.EVENT.clinical);

test('the command takes happenedAt for the clinical mark only, and says so', () => {
  const c = commandByName(UPD);
  assert.equal(c.input.properties.happenedAt.format, 'date-time');
  assert.match(c.input.properties.happenedAt.description, /clinical-review/);
  assert.match(c.input.properties.happenedAt.description, /not after now/i);
  assert.match(c.input.properties.happenedAt.description, /not before .*received/i);
});

test('limits: not after the entry, not before the record was received, only on the mark, not before it last came back', async () => {
  const { core, clock } = await bareSite();
  const received = clock().toISOString();
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add(3 * DAY);
  const now = Date.parse(clock().toISOString());
  const before = (await marks(core)).length;
  // After the moment it is entered: refused, nothing kept.
  await assert.rejects(run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: iso(now + 60e3) }, QL),
    (e) => e.code === 'invalid-input' && /after now/i.test(e.message), 'a minute ahead is refused');
  // Before the record was received: refused.
  await assert.rejects(run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: iso(Date.parse(received) - 1000) }, QL),
    (e) => e.code === 'invalid-input' && /before .*received/i.test(e.message));
  // Not a time: refused.
  await assert.rejects(run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: 'yesterday' }, QL), (e) => e.code === 'invalid-input');
  // Another step takes no happenedAt.
  await assert.rejects(run(core, UPD, { recordId: a, step: 'acknowledge', channel: 'letter', happenedAt: iso(now - HOUR) }, QL),
    (e) => e.code === 'invalid-input' && /takes no happenedAt/.test(e.message));
  // A dry run (precheck) refuses the same way.
  await assert.rejects(commandByName(UPD).precheck(core, { recordId: a, step: 'clinical-review', happenedAt: iso(now + DAY) }, { actor: { type: 'human', role: QL } }),
    (e) => e.code === 'invalid-input');
  assert.equal((await marks(core)).length, before, 'nothing was kept by a refused mark');
  // The edges are allowed: exactly when received, and exactly now.
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: received }, QL);
  await run(core, UPD, { recordId: a, step: 'clinical-return' }, QL);
  clock.add(HOUR);
  // Marked again: not before it last came back from clinical review.
  const back = now;
  await assert.rejects(run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: iso(back - 60e3) }, QL),
    (e) => e.code === 'invalid-input' && /came back from clinical review/i.test(e.message));
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: clock().toISOString() }, QL);
  assert.equal((await marks(core)).length, before + 2);
});

test('a mark entered on day 5 that happened on day 2 keeps both times, and the clock counts from day 2', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  const happened = iso(Date.parse(clock().toISOString()) + 2 * DAY);
  clock.add(5 * DAY);
  const entered = clock().toISOString();
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: happened }, QL);
  // The log: the event is at the entry, and carries when it happened.
  const [e] = await marks(core);
  assert.equal(e.at, entered);
  assert.equal(e.actorRole, QL);
  assert.deepEqual(e.data, { happenedAt: happened });
  // The record: both times, and the clock from the happened time.
  const g = await run(core, GET, { recordId: a });
  assert.deepEqual(validate(g, commandByName(GET).output), [], 'the output matches its schema');
  assert.equal(g.record.clinicalSince, happened, 'the clock starts when it happened');
  assert.equal(g.record.clinicalEnteredAt, entered, 'when it was entered is kept');
  assert.equal(g.record.clinicalEnteredBy, QL, 'and by which role');
  assert.equal(g.record.clinicalDays, 3, 'whole days since it happened, not since it was entered (0)');
  const line = g.timeline.find((x) => x.step === 'clinical-review');
  assert.equal(line.at, entered, 'the timeline line is at the entry');
  assert.equal(line.happenedAt, happened, 'and says when it happened');
  assert.equal(line.role, QL);
  // The queue: days since marked, the longest-marked count and the order use the happened time.
  const b = (await run(core, LOG, complaint({ theme: 'food', receivedAt: iso(Date.parse(entered) - 2 * DAY) }))).recordId;
  await run(core, UPD, { recordId: b, step: 'clinical-review', happenedAt: iso(Date.parse(entered) - DAY) }, QL); // happened yesterday
  const q = await run(core, Q, { view: 'clinical' }, QL);
  assert.deepEqual(validate(q, commandByName(Q).output), []);
  assert.deepEqual(q.records.map((r) => r.id), [a, b], 'longest marked first, by when it happened');
  assert.equal(q.records[0].clinicalDays, 3);
  assert.equal(q.records[0].clinicalSince, happened);
  assert.equal(q.counts.clinicalOldestDays, 3);
});

test('"Is an update due?" counts from when it happened', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add((L.UPDATE_EVERY_DAYS + 1) * DAY);
  const happened = iso(Date.parse(clock().toISOString()) - (L.UPDATE_EVERY_DAYS + 1) * DAY + HOUR);
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: happened }, QL);
  const q = await run(core, Q, { view: 'open' }, PL);
  const s = q.updatesDue.find((x) => x.recordId === a);
  assert.ok(s, 'asked at once: the mark happened more than the interval ago');
  assert.equal(s.daysSinceMark, L.UPDATE_EVERY_DAYS);
});

test('a mark without happenedAt is as before: one time, no data, the clock from the entry', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add(DAY);
  await run(core, UPD, { recordId: a, step: 'clinical-review' }, QL);
  const [e] = await marks(core);
  assert.equal(e.data, null, 'the event has the same shape as before');
  const g = await run(core, GET, { recordId: a });
  assert.equal(g.record.clinicalSince, e.at);
  assert.equal(g.record.clinicalEnteredAt, e.at);
  assert.equal(g.timeline.find((x) => x.step === 'clinical-review').happenedAt, undefined);
});

test('the audit names the role that entered the mark, when, and the time it says it happened', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  const happened = iso(Date.parse(clock().toISOString()) + DAY);
  clock.add(4 * DAY);
  const entered = clock().toISOString();
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: happened }, QL);
  const audit = (await core.auditLog()).filter((x) => x.action === 'feedback.clinical-review').at(-1);
  assert.equal(audit.actorRole, QL);
  assert.equal(audit.actorType, 'human');
  assert.equal(audit.at, entered, 'when it was entered');
  assert.equal(audit.target, a);
  assert.equal(audit.detail.happenedAt, happened, 'when it says it happened');
});

test('a late mark cannot take a complaint out of the second reply figure after the event', async () => {
  const { core, clock } = await bareSite();
  const received = Date.parse(clock().toISOString());
  const a = (await run(core, LOG, complaint())).recordId;
  // Replied late, then marked with a time before the reply was due.
  clock.add(20 * DAY);
  await run(core, UPD, { recordId: a, step: 'reply', channel: 'letter' }, QL);
  await run(core, UPD, { recordId: a, step: 'clinical-review', happenedAt: iso(received + DAY) }, QL);
  const k = (await run(core, TH, {}, QL)).kpis.find((x) => x.id === 'feedback-responses-on-time');
  assert.deepEqual([k.numerator, k.denominator], [0, 1], 'late in the headline');
  assert.equal(k.withoutClinical.marked, 0, 'not left out of the second figure: the measures count from the entry');
  assert.equal(k.withoutClinical.denominator, 1);
  // The record still says when it happened.
  assert.equal((await run(core, GET, { recordId: a })).record.clinicalSince, iso(received + DAY));
});

test('agents still cannot record the mark, with or without happenedAt', async () => {
  const { core, clock } = await bareSite();
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add(DAY);
  await assert.rejects(commandByName(UPD).precheck(core, { recordId: a, step: 'clinical-review', happenedAt: iso(Date.parse(clock().toISOString()) - HOUR) }, { actor: { type: 'agent', role: QL, agent: 'helper' } }),
    (e) => e.code === 'forbidden' && /People only/.test(e.message));
});
