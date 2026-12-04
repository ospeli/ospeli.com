// ospeli/ospeli#260 (design audit 4 Dec 2026), items 1 and 2. Synthetic taps; the clock is moved by hand.
//  1. The first-open sheet's walk button follows the department's `thing` word: a sample or a
//     prescription is walked, not a visit.
//  2. "Sent" (a sample in a transport bag) is one tap, a moment: nobody works on the sample while it
//     travels, so the time until "Received in lab" counts as waiting, never as hands-on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './walk-177-helper.mjs';
import { WALK_VOCAB, WALK_DEPARTMENTS, walkNowWords, stepsInSeconds } from '../../web/app/core/walk.js';
import { recordFromSteps, csvOf, CSV_HEAD } from '../../web/app/modules/result-data.js';

test('#260 item 1: the walk button and its line take the department\'s thing word', () => {
  assert.deepEqual(walkNowWords('laboratory'), { button: 'Walk a sample now', what: 'one sample' });
  assert.deepEqual(walkNowWords('pharmacy'), { button: 'Walk a prescription now', what: 'one prescription' });
  for (const d of ['imaging', 'outpatients', 'emergency', 'wards', 'whole-hospital', null, 'no-such']) {
    assert.deepEqual(walkNowWords(d), { button: 'Walk a visit now', what: 'one patient\'s visit' }, String(d));
  }
  // Every walk department with a thing word other than "patient" gets its own words, not "visit".
  for (const d of WALK_DEPARTMENTS) {
    const thing = WALK_VOCAB[d]?.thing;
    if (thing && thing !== 'patient') assert.equal(walkNowWords(d).button, `Walk a ${thing} now`, d);
  }
});

test('#260 item 2: "Sent" is a moment on the laboratory list; the imaging, pharmacy and outpatient lists are as they were', () => {
  const lab = WALK_VOCAB.laboratory.steps;
  assert.deepEqual(lab.filter((s) => s[2] === 'moment').map((s) => s[0]), ['Sample taken', 'Sent', 'Received in lab', 'Result released']);
  assert.deepEqual(lab.map((s) => s[0]), ['Sample taken', 'Labelled', 'Sent', 'Received in lab', 'Booked in', 'Prepared', 'Analysed', 'Result checked', 'Result released']);
  assert.equal(lab.find((s) => s[0] === 'Sent')[1], 'Transport assistant', 'the role stays: a moment has no hands-on time for it to gain');
});

test('#260 item 2: a lab walk counts the time in the transport bag as waiting; the CSV says "Sent" is a moment with no hands-on time', async () => {
  const x = await setup();
  await x.tap('ospeli_walks_start', { guidanceSeen: true, department: 'laboratory', title: 'Routine sample from a clinic' });
  x.tick(10); await x.tap('ospeli_walks_step_start', { listStep: 1 }); // Sample taken: the clock starts
  x.tick(30); await x.tap('ospeli_walks_step_start', { listStep: 2 }); x.tick(60); await x.tap('ospeli_walks_step_done'); // Labelled
  x.tick(120); const sent = await x.tap('ospeli_walks_step_start', { listStep: 3 }); // Sent: one tap
  assert.equal(sent.walk.state, 'waiting', 'after "Sent" the sample waits: nothing runs');
  x.tick(17 * 60); await x.tap('ospeli_walks_step_start', { listStep: 4 }); // Received in lab, 17 min in the bag
  const w = (await x.tap('ospeli_walks_get')).walk;
  const s = Object.fromEntries(w.steps.map((st) => [st.name, st]));
  assert.deepEqual([s.Sent.moment, s.Sent.workSec], [true, 0]);
  assert.equal(s['Received in lab'].waitSec, 17 * 60, 'the 17 min in transit are the wait before "Received in lab"');
  assert.equal(w.totals.workSec, 60, 'only "Labelled" is hands-on');
  x.tick(5);
  const { mapId } = await x.tap('ospeli_walks_finish');
  const m = await x.tap('ospeli_maps_get', { mapId });
  const list = stepsInSeconds(m.today.steps);
  const lines = csvOf({ title: m.title, department: 'Laboratory', deptId: 'laboratory', list, records: [recordFromSteps(list, m.walk)], dateOf: () => '2026-12-04' }).trim().split('\r\n');
  const col = (name) => CSV_HEAD.indexOf(name);
  const rows = lines.slice(1).map((l) => l.split(',').map((v) => v.replace(/"/g, '')));
  const sentRow = rows.find((r) => r[col('step')] === 'Sent');
  assert.equal(sentRow[col('moment')], 'yes');
  assert.equal(Number(sentRow[col('hands-on seconds')] || 0), 0, '"Sent" has no hands-on seconds');
  const recRow = rows.find((r) => r[col('step')] === 'Received in lab');
  assert.equal(Number(recRow[col('wait seconds')]), 17 * 60);
});
