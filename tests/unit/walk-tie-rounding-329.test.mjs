// ospeli/ospeli#329 (pilot pack P6): one rounding rule and one tie rule for a walk's figures, in one
// helper (web/app/core/durations.js), used by the headline, the line under the bar, the step table,
// the guide (the screen's and the core's) and Now. Synthetic walks made with the core's own functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepTime, tiedWords, minWords as coreMinWords, SECONDS_UNDER } from '../../web/app/core/durations.js';
import { newWalk, stepStart, stepDone, nameLast, mapStepsFromWalk, stepsInSeconds, suggestWalk } from '../../web/app/core/walk.js';
import { recordFromSteps, walkItems, resultTable, rowCellWords } from '../../web/app/modules/result-data.js';
import { longestOneWalk, oneWalkTop, guideTitle, waitWords, minWords } from '../../web/app/modules/result-words.js';
import { longestLine } from '../../web/app/modules/result-view.js';

const T0 = Date.parse('2026-12-02T09:00:00Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
// [name, role, wait, work]: 151 s hands-on on "Registered", 151 s wait before "Seen by a nurse";
// the waits before "Bloods" and "Seen by a doctor" tie at 200 s, the longest.
const STEPS = [['Checked in', 'Reception', 0, 60], ['Registered', 'Reception', 40, 151], ['Seen by a nurse', 'Nurse', 151, 60], ['Bloods', 'Nurse', 200, 120], ['Seen by a doctor', 'Doctor', 200, 240]];
function walked() {
  const w = newWalk({ id: 'walk-001', title: 'Clinic visit', at: at(0), role: 'ops-manager' });
  let t = 0;
  for (const [name, role, wait, work] of STEPS) { t += wait; stepStart(w, at(t)); t += work; stepDone(w, at(t)); nameLast(w, { name, role }); }
  const steps = mapStepsFromWalk({ ...w, finishedAt: at(t) }, 'map-001');
  return { steps, inSec: stepsInSeconds(steps), rec: recordFromSteps(stepsInSeconds(steps), { id: 'walk-001', startedAt: at(0), finishedAt: at(t) }) };
}
const TIED = '3 min 20 s before “Bloods” and “Seen by a doctor”';

test('#329: the rounding rule: one step\'s time keeps its seconds under 10 minutes (#430, was 5), whole minutes from 10', () => {
  assert.equal(SECONDS_UNDER, 600);
  assert.deepEqual([0, 45, 151, 240, 299, 300, 400, 599, 600, 630, 3700].map((s) => stepTime(s)), ['0 s', '45 s', '2 min 31 s', '4 min', '4 min 59 s', '5 min', '6 min 40 s', '9 min 59 s', '10 min', '11 min', '1 h 2 min']);
  assert.equal(stepTime(151.6, { floor: true }), '2 min 31 s');
  // The Result's names for it are the same functions (helper names kept for the other pilot branches).
  assert.equal(waitWords, stepTime);
  assert.equal(minWords, coreMinWords);
});

test('#329: the tie rule: every tied step in walk order, the time said once when each is plain', () => {
  assert.equal(tiedWords([{ time: '3 min 20 s', place: 'before “A”' }, { time: '3 min 20 s', place: 'before “B”' }]), '3 min 20 s before “A” and “B”');
  assert.equal(tiedWords([{ time: 'at least 3 min', place: 'before “A”', plain: false }, { time: '3 min', place: 'before “B”' }]), 'at least 3 min before “A” and 3 min before “B”');
  assert.equal(tiedWords([{ time: '40 s', place: 'before “A”', rest: ' (1 time noted during this wait)' }, { time: '40 s', place: 'after “B”' }]), '40 s before “A” (1 time noted during this wait) and 40 s after “B”');
});

test('#329: a tie names the same steps in the same words in the headline, under the bar, in the guide and in the core\'s guide', () => {
  const { steps, inSec, rec } = walked();
  const top = oneWalkTop(inSec);
  assert.deepEqual(top.map((x) => x.name), ['Bloods', 'Seen by a doctor']);
  const head = longestOneWalk(top);
  assert.equal(`${head.lead}${head.text}`, `Longest waits, tied: ${TIED}`);
  const items = walkItems(steps, rec);
  const pos = items.filter((x) => top.some((y) => y.id === x.stepId)).map((x) => x.p);
  assert.equal(longestLine(items, pos), `Longest waits, tied: ${TIED}`, 'the line under the bar');
  const core = suggestWalk(steps).find((x) => x.id.startsWith('walk-wait-'));
  assert.equal(core.title, `Longest wait on this walk, tied: ${TIED}`, 'the core guide (agents read it)');
  assert.equal(guideTitle(core, inSec), `Longest wait on this walk, tied: ${TIED}`, 'the guide on screen');
});

test('#329: 151 s reads "2 min 31 s" as a wait and as hands-on in the step table', () => {
  const { steps, rec } = walked();
  const rows = resultTable(steps, [rec]);
  const cell = (n) => { const r = rows.find((x) => x.name === n); return rowCellWords(r, r.cells[0]); };
  assert.equal(cell('Registered'), 'wait 40 s · 2 min 31 s');
  assert.equal(cell('Seen by a nurse'), 'wait 2 min 31 s · 1 min');
});
