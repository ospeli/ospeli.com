// Shared unit-test helper (ospeli/ospeli#133, point 3): load the example hospital with the test's
// clock held still.
//
// Many unit tests give the core a clock that moves one second each time it is asked. Storing the
// example hospital asks the clock about twice per event, so a ticking clock ran about 10 hours past
// the hospital's end time by the time the load was done, and a little further each time a module
// added synthetic history. A measure over a sliding window ("the last 7 days") then counted a
// different set of events, and a test failed by one for a reason that had nothing to do with it.
//
// loadHospital holds the clock at one reading while the hospital is stored (every record of the
// load is stamped with that one moment), then gives the test its own clock back, so the test
// starts one tick after the hospital's end time however much history the modules add. Only the
// test's clock is changed; the app's code is not.
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand } from '../../web/app/core/commands.js';

export async function loadHospital(core, options) {
  const tick = core.clock;
  let at;
  core.clock = () => (at ??= tick());
  try {
    return await loadSyntheticHospital(core, options);
  } finally {
    core.clock = tick;
  }
}

// Empty beds for a test of agent proposals (ospeli/ospeli#502). Flagging an expected discharge was the
// everyday example of "an agent proposes a bed change"; it is people only now, so those tests propose
// taking an empty bed out of service instead. The example hospital has few empty beds: a person
// empties and cleans occupied ones first, the way staff do. Answers n beds that are ready (available).
export async function readyBeds(core, n, wardId) {
  const who = { type: 'human', role: 'ward-nurse' };
  const board = async () => (await runCommand(core, 'ospeli_beds_board', wardId ? { wardId } : {}, who)).beds;
  for (const bed of (await board()).filter((b) => b.state === 'occupied').slice(0, n)) {
    for (const name of ['ospeli_beds_mark_vacated', 'ospeli_beds_start_clean', 'ospeli_beds_finish_clean']) await runCommand(core, name, { bedId: bed.id }, who);
  }
  const ready = (await board()).filter((b) => b.state === 'available').slice(0, n);
  if (ready.length < n) throw new Error(`only ${ready.length} of ${n} beds are ready`);
  return ready;
}
