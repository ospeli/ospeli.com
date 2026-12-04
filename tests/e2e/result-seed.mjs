// Walks made through the command layer for the Result tab tests (walk-first week, crew night 3).
// Synthetic only: a made-up imaging visit at a fictional site; made-up step names and times.
// The page's clock must be installed (openPage with clock); time is moved between taps.

export const ME = { type: 'human', role: 'ops-manager' };
// #133: real time between two commands used to be added to the walk, because the page's clock
// (installed by openPage) keeps running while the next command is sent: on a slow machine a 4 min
// wait read "4 min 1 s". Each seed now holds the page's clock still from its first command to its
// last; only fastForward moves it. It is let go again at the end, as the tests expect. Nested seeds
// (twoWalkMap calls walkIt) hold it once.
const holding = new WeakMap();
async function held(page, seed) {
  const depth = holding.get(page) || 0;
  if (!depth) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  holding.set(page, depth + 1);
  try { return await seed(); } finally { holding.set(page, depth); if (!depth) await page.clock.resume(); }
}

const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);

// The six-step list of the first walk: [name, role].
export const IMAGING = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Cannula or prep', 'Radiology nurse'], ['Scan', 'Imaging staff'], ['Left', 'Patient']];

// A walk. steps: { wait, work, name?, role? (first walk), off?: [name, role] (not on the list),
// again?: list step number (done again), stopAfter?, stood? (interrupted after stopAfter s of
// work, stood still for stood s, then carried on) }. mapId: walk that map again.
async function walkItSeed(page, steps, { title = 'Outpatient CT', mapId = null, department = 'imaging', leftover = null } = {}) {
  await run(page, 'ospeli_walks_start', { ...(mapId ? { mapId } : { title }), guidanceSeen: true, department });
  for (const s of steps) {
    await page.clock.fastForward(s.wait * 1000);
    await run(page, 'ospeli_walks_step_start');
    if (s.stopAfter) {
      await page.clock.fastForward(s.stopAfter * 1000);
      await run(page, 'ospeli_walks_step_done', { interrupted: true });
      if (!mapId) await run(page, 'ospeli_walks_step_name', { name: s.name, role: s.role });
      await page.clock.fastForward(s.stood * 1000);
      await run(page, 'ospeli_walks_step_start', { resume: true });
      await page.clock.fastForward((s.work - s.stopAfter) * 1000);
    } else await page.clock.fastForward(s.work * 1000);
    await run(page, 'ospeli_walks_step_done');
    if (s.off) await run(page, 'ospeli_walks_step_name', { offList: true, name: s.off[0], role: s.off[1] });
    else if (s.again) await run(page, 'ospeli_walks_step_name', { listStep: s.again });
    else if (!mapId) await run(page, 'ospeli_walks_step_name', { name: s.name, role: s.role });
  }
  const out = await run(page, 'ospeli_walks_finish', leftover ? { leftover } : {});
  return out;
}

// Walk 1: the six steps, the prep step interrupted once (stood still 3 min).
//   waits 60, 240, 120, 300, 600, 60 s; hands-on 120, 180, 240, 240 (+180 stood), 900, 30 s.
export const WALK1 = [
  { wait: 60, work: 120 }, { wait: 240, work: 180 }, { wait: 120, work: 240 },
  { wait: 300, work: 240, stopAfter: 120, stood: 180 }, { wait: 600, work: 900 }, { wait: 60, work: 30 },
].map((s, i) => ({ ...s, name: IMAGING[i][0], role: IMAGING[i][1] }));
// Walk 2: an off-list step after prep, and the scan done again; the longest wait is 13 min before the scan.
export const WALK2 = [
  { wait: 30, work: 90 }, { wait: 180, work: 150 }, { wait: 90, work: 200 }, { wait: 240, work: 300 },
  { wait: 120, work: 180, off: ['Contrast check', 'Radiology nurse'] },
  { wait: 780, work: 840 }, { wait: 300, work: 400, again: 5 }, { wait: 45, work: 30 },
];

async function twoWalkMapSeed(page) {
  await walkIt(page, WALK1);
  await page.clock.fastForward(26 * 3600 * 1000);
  await walkIt(page, WALK2, { mapId: 'map-001' });
  return 'map-001';
}

// A nine-step list walked three times, for the print page.
export const NINE = [['Arrived', 'Patient'], ['Registered', 'Reception'], ['Safety questions', 'Imaging staff'], ['Changed into gown', 'Patient'], ['Cannula or prep', 'Radiology nurse'],
  ['Scan', 'Imaging staff'], ['Recovery', 'Radiology nurse'], ['Images checked', 'Imaging staff'], ['Left', 'Patient']];
async function threeWalkNineSeed(page) {
  await walkIt(page, NINE.map(([name, role], i) => ({ name, role, wait: 60 + 40 * i, work: 120 + 20 * i })), { title: 'Outpatient MRI' });
  await page.clock.fastForward(24 * 3600 * 1000);
  await walkIt(page, NINE.map((_, i) => ({ wait: 90 + 30 * i, work: 100 + 25 * i, ...(i === 4 ? { stopAfter: 50, stood: 120 } : {}) })), { mapId: 'map-001' });
  await page.clock.fastForward(24 * 3600 * 1000);
  await walkIt(page, [...NINE.slice(0, 6).map((_, i) => ({ wait: 50 + 70 * i, work: 110 + 15 * i })), { wait: 60, work: 90, off: ['Contrast check', 'Radiology nurse'] },
    ...NINE.slice(6).map((_, i) => ({ wait: 70 + 10 * i, work: 80 + 10 * i }))], { mapId: 'map-001' });
  return 'map-001';
}

// A first imaging walk on the department's list: steps 1 to 5 as offered next, "Cannula or prep"
// done again (picked from the list), the scan after a 2 min 30 s wait, then one step left unnamed.
async function redoWalkSeed(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  // "Arrived" (list step 1) is a one-tap moment since 2 Dec 2026 (#199 point 1): the clock starts there, no hands-on, no second tap.
  for (const n of [1, 2, 3, 4, 5]) { await tick(60); await run(page, 'ospeli_walks_step_start', { listStep: n }); if (n > 1) { await tick(120); await run(page, 'ospeli_walks_step_done'); } }
  await tick(90); await run(page, 'ospeli_walks_step_start', { listStep: 5, picked: true }); await tick(360); await run(page, 'ospeli_walks_step_done');
  await tick(150); await run(page, 'ospeli_walks_step_start', { listStep: 6 }); await tick(600); await run(page, 'ospeli_walks_step_done');
  await tick(40); await run(page, 'ospeli_walks_step_start'); await tick(60); await run(page, 'ospeli_walks_step_done');
  await tick(5);
  return run(page, 'ospeli_walks_finish');
}

// Crew night 7. Walk 1: the imaging list, "Cannula or prep" interrupted (stood still 5 min), "Report signed"
// after the visit, the names checked at Finish. Walk 2: the same steps, "Registered" done again
// for 50 s just before a 10-minute scan, and the walk paused during the wait before "Recovery".
async function nightSevenSeed(page) {
  const tickOf = (p, s) => p.clock.fastForward(s * 1000);
  const step = async (wait, work, input = {}) => { await tickOf(page, wait); await run(page, 'ospeli_walks_step_start', input); await tickOf(page, work); await run(page, 'ospeli_walks_step_done'); };
  // "Arrived" and "Left" (list steps 1 and 8) are one-tap moments since 2 Dec 2026 (#199 point 1): the clock starts at
  // "Arrived"; neither has hands-on time or a second tap. (Before: 90 s and 30 s of hands-on, and the 60 s before "Arrived" was a wait.)
  const tap = async (wait, input = {}) => { await tickOf(page, wait); await run(page, 'ospeli_walks_step_start', input); };
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  await tap(60, { listStep: 1 });
  for (const [n, wait, work] of [[2, 240, 120], [3, 90, 150], [4, 60, 180]]) await step(wait, work, { listStep: n });
  await tickOf(page, 300); await run(page, 'ospeli_walks_step_start', { listStep: 5 }); await tickOf(page, 90);
  await run(page, 'ospeli_walks_step_done', { interrupted: true }); await tickOf(page, 300);
  await run(page, 'ospeli_walks_step_start', { resume: true }); await tickOf(page, 150); await run(page, 'ospeli_walks_step_done');
  for (const [n, wait, work] of [[6, 540, 720], [7, 60, 300]]) await step(wait, work, { listStep: n });
  await tap(30, { listStep: 8 });
  await step(1800, 300, { listStep: 9, picked: true });
  await run(page, 'ospeli_walks_finish', { namesConfirmed: true });
  await tickOf(page, 26 * 3600);
  await run(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true });
  // Walk 2: "Arrived" one tap 30 s after the start (before: 60 s of hands-on after it).
  await tap(30);
  for (const [wait, work] of [[120, 100], [60, 120], [45, 150], [200, 240]]) await step(wait, work);
  // "Registered" again: 5 s after the prep, 50 s of work.
  await tickOf(page, 5); await run(page, 'ospeli_walks_step_start'); await tickOf(page, 50); await run(page, 'ospeli_walks_step_done');
  await run(page, 'ospeli_walks_step_name', { listStep: 2 });
  // The scan: 10 s after the redo, then 10 min; then the walk paused for 2 min of the wait before "Recovery".
  await step(10, 600);
  await tickOf(page, 100); await run(page, 'ospeli_walks_pause'); await tickOf(page, 120); await run(page, 'ospeli_walks_resume'); await tickOf(page, 440);
  await run(page, 'ospeli_walks_step_start'); await tickOf(page, 240); await run(page, 'ospeli_walks_step_done');
  // "Left": one tap by its place on the list, 40 s after "Recovery" (before: 30 s of hands-on). Without listStep
  // a repeat walk would start a step not on the list here (#211 item 2).
  await tap(40, { listStep: 8 });
  await run(page, 'ospeli_walks_finish');
  return 'map-001';
}


// Crew night 15. A walk-in visit in the emergency department (fictional site): "Arrived" is one tap
// 40 s after "Start the walk" (the clock starts there), four steps, then "Left department" one tap
// after a 3 min 20 s wait. second: a second walk of the same list on the next day.
async function edWalksSeed(page, { second = false } = {}) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  const step = async (wait, work, input = {}) => { await tick(wait); await run(page, 'ospeli_walks_step_start', input); await tick(work); await run(page, 'ospeli_walks_step_done'); };
  await run(page, 'ospeli_walks_start', { title: 'Walk-in visit', guidanceSeen: true, department: 'emergency' });
  await tick(40); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const [n, wait, work] of [[2, 120, 60], [3, 300, 120], [4, 900, 300], [7, 240, 180]]) await step(wait, work, { listStep: n });
  await tick(200); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  await tick(5); await run(page, 'ospeli_walks_finish', { leftover: 'did-not-happen' });
  if (second) {
    await tick(26 * 3600);
    await run(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true });
    await tick(75); await run(page, 'ospeli_walks_step_start'); // Arrived: one tap
    for (const [wait, work] of [[60, 60], [600, 100], [1200, 240], [120, 200]]) await step(wait, work);
    await tick(90); await run(page, 'ospeli_walks_step_start', { listStep: 6 }); // Left department: one tap, by its place on the list (#211 item 2)
    await tick(5); await run(page, 'ospeli_walks_finish');
  }
  return 'map-001';
}

// Crew night 15, Before and after: three imaging walks on the department's list with "Report signed"
// after the visit. Walk 2 stopped after the scan (left out of the totals); a change marked after walk 2.
async function compareAfterVisitSeed(page) {
  const tick = (s) => page.clock.fastForward(s * 1000);
  const step = async (wait, work, input = {}) => { await tick(wait); await run(page, 'ospeli_walks_step_start', input); await tick(work); await run(page, 'ospeli_walks_step_done'); };
  // "Arrived" and "Left" (list steps 1 and 8) are one-tap moments since 2 Dec 2026 (#199 point 1): one tap after
  // the wait, no hands-on (work null; before: 90 s and 30 s), and the clock starts at "Arrived".
  const visit = [[60, null], [240, 120], [90, 150], [60, 180], [300, 240], [600, 900], [60, 300], [30, null]];
  const either = async (wait, work, input = {}) => { if (work == null) { await tick(wait); await run(page, 'ospeli_walks_step_start', input); } else await step(wait, work, input); };
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  for (const [i, [wait, work]] of visit.entries()) await either(wait, work, { listStep: i + 1 });
  await step(600, 120, { listStep: 9, picked: true });
  await run(page, 'ospeli_walks_finish', { namesConfirmed: true });
  await tick(26 * 3600);
  await run(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true });
  for (const [wait, work] of [[30, null], [180, 100], [60, 120], [45, 150], [200, 240], [780, 840]]) await either(wait, work);
  await run(page, 'ospeli_walks_finish');
  await tick(26 * 3600);
  await run(page, 'ospeli_walks_start', { mapId: 'map-001', guidanceSeen: true });
  for (const [i, [wait, work]] of visit.entries()) await either(i === 5 ? 240 : wait, work, { listStep: i + 1 });
  await step(900, 120, { listStep: 9 });
  await run(page, 'ospeli_walks_finish');
  const m = await run(page, 'ospeli_maps_get', { mapId: 'map-001' });
  await run(page, 'ospeli_maps_change_set', { mapId: 'map-001', afterWalk: 2, expectedRevision: m.revision });
  return 'map-001';
}

export const walkIt = (page, ...rest) => held(page, () => walkItSeed(page, ...rest));
export const twoWalkMap = (page, ...rest) => held(page, () => twoWalkMapSeed(page, ...rest));
export const threeWalkNine = (page, ...rest) => held(page, () => threeWalkNineSeed(page, ...rest));
export const redoWalk = (page, ...rest) => held(page, () => redoWalkSeed(page, ...rest));
export const nightSeven = (page, ...rest) => held(page, () => nightSevenSeed(page, ...rest));
export const edWalks = (page, ...rest) => held(page, () => edWalksSeed(page, ...rest));
export const compareAfterVisit = (page, ...rest) => held(page, () => compareAfterVisitSeed(page, ...rest));
