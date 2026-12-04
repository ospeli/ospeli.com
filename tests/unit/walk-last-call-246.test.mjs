// ospeli/ospeli#246 point 1 (Domain lead review of #219; Builder, 4 Dec 2026). A step the person
// walking added and marked as only a call, message or form, last in the visit (or followed only by
// steps after the visit), has no step after it to be inside, so its wait stays as timed. When that
// wait is the longest it was named by the call itself ("before “Phoned the ward”"): the patient or
// item did not move there. It is named "after <the step before>" instead, everywhere the longest
// wait is said. Its own row and every time stay as timed. Synthetic steps and times only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wholeWaits, longestWaits, suggestWalk, walkRanges } from '../../web/app/core/walk.js';
import { walksLongest } from '../../web/app/modules/result-data.js';
import { longestOneWalk, longestWalks, guideTitle } from '../../web/app/modules/result-words.js';

const s = (name, wait, work, more = {}) => ({ id: name, name, wait, work, ...more });
const info = { msg: true, inWait: true };

test('#246 point 1: one walk, an information-only last step is named "after" the step before', () => {
  const steps = [s('Handed in', 0, 10), s('Entered', 40, 20), s('Phoned the ward', 95, 15, info)];
  const before = JSON.stringify(steps);
  const top = longestWaits(wholeWaits(steps));
  assert.deepEqual(top.map((x) => [x.name, x.wait]), [['Phoned the ward', 95]], 'the time stays as timed');
  assert.equal(JSON.stringify(steps), before, 'the steps handed in are not changed');
  const said = longestOneWalk(top);
  assert.equal(`${said.lead}${said.text}`, 'Longest wait: 1 min 35 s after “Entered”');
  // The guide says it the same way, in the core and in the Result's own words.
  const saved = steps.map(({ wait, work, ...x }) => ({ ...x, waitSec: wait, workSec: work }));
  const sg = suggestWalk(saved).find((x) => x.id.startsWith('walk-wait-'));
  assert.equal(sg.title, 'Longest wait on this walk: 1 min 35 s after “Entered”');
  assert.equal(guideTitle(sg, steps), 'Longest wait on this walk: 1 min 35 s after “Entered”');
});

test('#246 point 1: followed only by steps after the visit, and two calls in a row: still "after" the last visit step', () => {
  const later = [s('Handed in', 0, 10), s('Entered', 40, 20), s('Phoned the ward', 95, 15, info), s('Report signed', 600, 60, { afterVisit: true })];
  const top = longestWaits(wholeWaits(later).filter((x) => !x.afterVisit));
  assert.equal(longestOneWalk(top).text, '1 min 35 s after “Entered”');
  const two = [s('Handed in', 0, 10), s('Entered', 40, 20), s('Call 1', 31, 5, info), s('Call 2', 90, 5, info)];
  assert.equal(longestOneWalk(longestWaits(wholeWaits(two))).text, '1 min 30 s after “Entered”');
  // A call with a step after it is read inside that step's wait, as before (#219 point 2).
  assert.equal(longestOneWalk(longestWaits(wholeWaits([s('A', 0, 10), s('Call', 60, 5, info), s('B', 10, 5)]))).text, '1 min 15 s before “B” (includes a 5 s call, message or form)');
  // A walk of nothing but a call has no step before it: it keeps its own name.
  assert.equal(longestOneWalk(longestWaits(wholeWaits([s('Call', 60, 5, info)]))).text, '1 min before “Call”');
});

test('#246 point 1: two walks, a call not on the list last on one of them: the range and the headline say "after"', () => {
  const list = [{ id: 'a', name: 'Handed in' }, { id: 'b', name: 'Entered' }, { id: 'c', name: 'Picked' }];
  const call = { stepId: null, name: 'Phoned the ward', role: 'Pharmacist', msg: true, inWait: true, waitSec: 200, workSec: 20 };
  const recs = [
    { steps: [{ stepId: 'a', waitSec: 0, workSec: 10 }, { stepId: 'b', waitSec: 40, workSec: 10 }, { stepId: 'c', waitSec: 50, workSec: 10 }] },
    { steps: [{ stepId: 'a', waitSec: 0, workSec: 10 }, { stepId: 'b', waitSec: 40, workSec: 10 }, { stepId: 'c', waitSec: 50, workSec: 10 }, call] },
  ];
  const rg = walkRanges(list, recs);
  assert.deepEqual(rg.walks[1].longest.map((l) => [l.name, l.after, l.waitSec]), [['Phoned the ward', 'Picked', 200]]);
  const lo = walksLongest(list, recs, { walks: recs.map(() => ({ usable: true })) });
  assert.deepEqual(lo.walks[1].longest.map((l) => [l.name, l.after, l.waitSec]), [['Phoned the ward', 'Picked', 200]]);
  const said = longestWalks(lo, recs);
  assert.equal(`${said.lead}${said.text}`, 'Longest wait moved: walk 1, 50 s before “Picked”; walk 2, 3 min 20 s after “Picked”');
  assert.doesNotMatch(said.text, /before “Phoned the ward”/);
});

// #246 point 2: an information-only step whose own wait a person marked planned or required. The
// existing rules decide it: a planned wait is left out of the longest wait, and the mark covers
// that wait only ("mark it only if the whole wait was needed"). So the step is not read as inside
// the next wait (that would rank planned time), and the next step's own wait is not left out with it
// (that would stretch the mark past what the person marked). The person's mark wins over the reading.
test('#246 point 2: a call whose own wait is marked planned or required is not folded into the next wait', () => {
  const steps = [s('Handed in', 0, 10), s('Entered', 40, 20), s('Phoned the ward', 120, 15, { ...info, plannedWait: true }), s('Picked', 50, 30)];
  const whole = wholeWaits(steps);
  assert.deepEqual(whole.map((x) => [x.name, x.wait, x.infoInWait || 0]), [['Handed in', 0, 0], ['Entered', 40, 0], ['Phoned the ward', 120, 0], ['Picked', 50, 0]]);
  assert.equal(longestOneWalk(longestWaits(whole)).text, '50 s before “Picked”', 'the planned wait is left out; the wait after the call is ranked as timed');
  // The same on a map with walks: the list step's mark decides for every walk.
  const list = [{ id: 'a', name: 'Handed in' }, { id: 'b', name: 'Entered' }, { id: 'c', name: 'Phoned the ward', msg: true, inWait: true, plannedWait: true }, { id: 'd', name: 'Picked' }];
  const rec = { steps: [{ stepId: 'a', waitSec: 0, workSec: 10 }, { stepId: 'b', waitSec: 40, workSec: 20 }, { stepId: 'c', waitSec: 120, workSec: 15 }, { stepId: 'd', waitSec: 50, workSec: 30 }] };
  assert.deepEqual(walkRanges(list, [rec]).walks[0].longest.map((l) => [l.name, l.waitSec, l.info || 0]), [['Picked', 50, 0]]);
  assert.deepEqual(walksLongest(list, [rec], { walks: [{ usable: true }] }).walks[0].longest.map((l) => [l.name, l.waitSec, l.info || 0]), [['Picked', 50, 0]]);
});
