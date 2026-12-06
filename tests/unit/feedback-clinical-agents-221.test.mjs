// ospeli/ospeli#221 items 6 to 8 (decision record 2 Dec 2026: a complaint marked for clinical
// review stays on the clock). (6) The read that carries the reply measures gives one object: the
// figure for every complaint, the figure without the marked ones, how many were marked and the
// oldest mark still open, with a line saying never to quote one without the others. (7) The words:
// "Marked as passed to clinical review (your site's own route)", never "paused" or "on hold" in
// what the module's reads or command definitions say. (8) The queue lists open complaints and
// concerns by total age, oldest received first. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { buildModel } from '../../web/app/core/generator.js';
import { runCommand, commandByName } from '../../web/app/core/commands.js';
import { validate } from '../../web/app/core/schema.js';

const PL = 'patient-liaison';
const LOG = 'ospeli_experience_complaint_log';
const UPD = 'ospeli_experience_record_update';
const Q = 'ospeli_experience_queue_list';
const GET = 'ospeli_experience_record_get';
const TH = 'ospeli_experience_themes_get';
const DAY = 864e5;
const MARKED = "Marked as passed to clinical review (your site's own route)";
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

// Mon 2 Nov: A replied on time and never marked; B marked on day 1, never replied (late by day 30);
// C marked on day 5 and never replied (late too). Day 30: B and C are marked now; B has been marked 29 days.
async function marked() {
  const { core, clock } = await bareSite('2026-11-02T14:00:00.000Z');
  const a = (await run(core, LOG, complaint())).recordId;
  clock.add(DAY);
  const b = (await run(core, LOG, complaint({ theme: 'access' }))).recordId;
  await run(core, UPD, { recordId: b, step: 'clinical-review' });
  clock.add(DAY);
  await run(core, UPD, { recordId: a, step: 'reply', channel: 'letter' });
  clock.add(3 * DAY);
  const c = (await run(core, LOG, complaint({ theme: 'food' }))).recordId;
  await run(core, UPD, { recordId: c, step: 'clinical-review' });
  clock.add(25 * DAY);
  return { core, a, b, c };
}

test('#221 item 6: the themes read gives the reply measures, the second figure, the number marked and the oldest as one object', async () => {
  const { core } = await marked();
  for (const format of ['short', 'detailed']) {
    const t = await run(core, TH, { format }, 'quality-lead');
    assert.deepEqual(validate(commandByName(TH).output, t), [], format);
    const o = t.replyMeasures;
    assert.ok(o && typeof o === 'object', `${format}: replyMeasures is there`);
    assert.match(o.rule, /never quote one of these without the others/i);
    assert.equal(o.markedOpen, 2, 'B and C are marked now');
    assert.equal(o.oldestMarkedDays, 29, 'B was marked 29 days ago');
    assert.deepEqual(o.measures.map((m) => m.id), ['feedback-response-time', 'feedback-responses-on-time']);
    for (const m of o.measures) {
      const k = t.kpis.find((x) => x.id === m.id);
      assert.deepEqual(m.all, { value: k.value, numerator: k.numerator, denominator: k.denominator }, `${m.id}: every complaint`);
      assert.deepEqual(m.withoutMarked, { value: k.withoutClinical.value, numerator: k.withoutClinical.numerator, denominator: k.withoutClinical.denominator });
      assert.equal(m.marked, k.withoutClinical.marked);
      assert.equal(m.secondLine, k.withoutClinicalText);
      assert.equal(m.unit, k.unit);
    }
    const ot = o.measures.find((m) => m.id === 'feedback-responses-on-time');
    assert.deepEqual([ot.all.value, ot.all.numerator, ot.all.denominator], [33, 1, 3], 'A on time, B and C late: 1 of 3');
    assert.equal(ot.marked, 2);
    assert.deepEqual(ot.withoutMarked, { value: 100, numerator: 1, denominator: 1 });
    assert.equal(ot.secondLine, 'Without the 2 marked for clinical review: 100% (1 of 1)');
  }
  // The schema tells an agent the same.
  const desc = JSON.stringify(commandByName(TH).output.properties.replyMeasures);
  assert.match(desc, /never quote one of these without the others/i);
});

test('#221 item 6: with nothing marked, the object says so (0 marked, no oldest)', async () => {
  const { core } = await bareSite('2026-11-02T14:00:00.000Z');
  await run(core, LOG, complaint());
  const t = await run(core, TH, { format: 'short' }, 'quality-lead');
  assert.equal(t.replyMeasures.markedOpen, 0);
  assert.equal(t.replyMeasures.oldestMarkedDays, null);
  for (const m of t.replyMeasures.measures) { assert.equal(m.marked, 0); assert.equal(m.secondLine, null); }
});

test('#221 item 7: the mark reads "Marked as passed to clinical review (your site\'s own route)"; never "paused" or "on hold"', async () => {
  const { core, a, b } = await marked();
  const g = await run(core, GET, { recordId: b });
  assert.equal(g.timeline.find((x) => x.step === 'clinical-review').stepName, MARKED);
  assert.ok(g.due.note.startsWith(`${MARKED}.`), g.due.note);
  assert.match(commandByName(Q).output.properties.records.items.properties.clinical.description, /your site's own route/);
  // Every feedback read an agent can make, and every feedback command definition.
  const reads = [
    await run(core, TH, {}), await run(core, GET, { recordId: a }), await run(core, GET, { recordId: b }),
    ...await Promise.all(['open', 'overdue', 'clinical', 'closed', 'compliments', 'all', 'age'].map((view) => run(core, Q, { view }))),
  ];
  const cmds = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8')).commands.filter((c) => c.name.startsWith('ospeli_experience_'));
  for (const text of [...reads.map((x) => JSON.stringify(x)), ...cmds.map((c) => JSON.stringify(c))]) assert.doesNotMatch(text, /paused|on hold/i);
});

test('#221 item 8: the queue lists open complaints and concerns by total age, oldest received first', async () => {
  const { core, a, b, c } = await marked();
  const concern = (await run(core, LOG, complaint({ kind: 'concern' }))).recordId;
  const q = await run(core, Q, { view: 'age', limit: 50 });
  assert.deepEqual(validate(commandByName(Q).output, q), []);
  // A is replied but not closed, so it is still open; it is the oldest.
  assert.deepEqual(q.records.map((r) => [r.id, r.receivedDays]), [[a, 30], [b, 29], [c, 25], [concern, 0]], 'open only, oldest first');
  await run(core, UPD, { recordId: a, step: 'close', outcome: 'resolved', followUpDate: '2026-12-31', followUpRole: 'patient-liaison' }); // #340: a complaint closes with a follow-up
  assert.deepEqual((await run(core, Q, { view: 'age' })).records.map((r) => r.id), [b, c, concern], 'closed records leave the list');
  assert.match(commandByName(Q).input.properties.view.description, /age: /);
});
