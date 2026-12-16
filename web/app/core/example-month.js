// A month of Example Polyclinic (pilot pack P21, ospeli/ospeli#358): the walks and the actions that
// sit beside the clinics' own history (modules/clinics/commands.js seed), so a fresh install shows a
// dated walk chart, clinic measures and a monthly report that look real. Entirely fictional: made-up
// times at fictional sites; generic patterns only, never a real clinic's figures.
//
// The story, the same on every install and dated back from today: four weeks, both sites. In weeks 1
// and 2 most general medicine patients are told to come at the start of the clinic, so they queue
// at the desk and wait long for the doctor. At the end of week 2 the Central site's walks name that
// wait; the outpatient manager raises an action ("Give each patient their own arrival time") and it
// is done on the first day of week 3. From week 3 patients come near their own booked time at both
// sites, and the walks after the change are shorter: at Central the chart's end count (#446) reads a
// signal worth a closer look, from 6 walks before and 8 after; at Riverside, walked less often, there
// are not yet enough walks on each side to say so.
//
// Walks are made the way a person makes them: the real walk commands' own code, run on a scratch
// core in memory on a clock moved by this file, so a seeded walk has exactly the shape of a walked
// one. Only the two settings that result ('process-maps' and 'process-walks') are copied onto the
// device, as the generator stores the example's events. The commands are run by their own run(), not
// through runCommand: in the app a person's change goes only through the app's screens (the people
// door, commands.js claimPeopleDoor), and this is no person's change on the device but example data
// made on a core nobody else can see.
// Steps and roles only: no person is named, timed or ranked.

import { rng, hashOf } from './rng.js';
import { DEFAULT_SEED, buildPolyclinicModel } from './example-site.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
// The month: four weeks back from the end time. Week 3 (the change) starts two weeks before the end.
export const MONTH_WEEKS = 4;
export const changeAt = (endMs) => endMs - 2 * WEEK;
export const weekOf = (t, endMs) => MONTH_WEEKS - Math.floor((endMs - t) / WEEK); // 1..4 inside the month

// The outpatients step list (core/walk.js WALK_VOCAB.outpatients): the steps a clinic visit walk takes.
// [list step, moment, wait before (min) before the change, after it, hands-on (min)].
const VISIT = [
  [1, true, 0, 0, 0], // Arrived: the clock starts
  [2, false, 9, 3, 2], // Checked in at reception
  [3, false, 24, 11, 7], // Seen by a nurse
  [4, false, 33, 14, 12], // Seen by a doctor: the longest wait before the change
  [7, false, 4, 3, 2], // Next visit booked
  [8, true, 2, 2, 0], // Left
];
// Local times of day the walks start at (clinic hours), so the map is walked morning, midday and afternoon.
const STARTS = ['08:40', '10:20', '13:15', '09:30', '11:10', '14:05'];
export const SITE_WALKS = [
  // map title, the site it is walked at (#422: the report splits each site's clinic wait at its own map's change), walks per week
  { title: 'Clinic visit (Central)', siteId: 'site-central', perWeek: [3, 3, 4, 4], scale: 1 },
  { title: 'Clinic visit (Riverside)', siteId: 'site-riverside', perWeek: [2, 2, 2, 2], scale: 0.85 },
];

const ME = { type: 'human', role: 'outpatient-manager' };

// The walk plans: per site, each walk's start time and its waits and hands-on times in seconds.
// r: a seeded random stream (generator.js rng); offsetMinutes: the site's fixed offset.
// cutMs: the latest walks kept (the end time unless set): the pre-made example (core/example-premade.js)
// is moved forward by whole weeks to a story that ends up to a week ahead and keeps no walk after now.
export function walkPlans({ r, endMs, offsetMinutes, cutMs = endMs }) {
  const change = changeAt(endMs);
  const localMidnight = (t) => { const l = t + offsetMinutes * MIN; return l - (l % DAY) - offsetMinutes * MIN; };
  return SITE_WALKS.map((site) => {
    const walks = [];
    site.perWeek.forEach((n, w) => {
      const weekStart = endMs - (MONTH_WEEKS - w) * WEEK;
      for (let i = 0; i < n; i++) {
        // Spread through the week, never on the first or the last half day of it.
        const day = localMidnight(weekStart + DAY * (0.6 + (i * 6) / n + r.next() * (5 / n) * 0.6));
        const [hh, mm] = STARTS[(w * 2 + i) % STARTS.length].split(':').map(Number);
        const at = Math.max(weekStart + HOUR, day + (hh * 60 + mm + r.int(0, 20)) * MIN);
        const after = at >= change;
        const steps = VISIT.map(([listStep, moment, before, aft, work]) => {
          const base = (after ? aft : before) * site.scale;
          const wait = Math.max(20, Math.round(base * 60 * (0.8 + r.next() * 0.4)));
          return { listStep, moment, wait, work: moment ? 0 : Math.max(60, Math.round(work * 60 * (0.8 + r.next() * 0.5))) };
        });
        walks.push({ at, after, steps });
      }
    });
    return { ...site, walks: walks.filter((x) => x.at + 4 * HOUR < Math.min(endMs, cutMs)) };
  });
}

// Walk the plans with the real commands on a scratch core. Returns the two settings to store:
// { maps: 'process-maps' value, walks: 'process-walks' value, mapIds: [per site] }.
// The walk commands are the core's own (core/core-process.js), so no module's pack is read for them.
export async function buildExampleWalks({ r, endMs, offsetMinutes, cutMs = endMs }) {
  const [{ Core }, { MemoryAdapter }, { commandByName, ensureCommand }] = await Promise.all([import('./core.js'), import('./db.js'), import('./command-registry.js')]);
  await ensureCommand('ospeli_walks_start'); // the maps and walks group (core/core-process.js), read in when first needed
  let t = endMs - 30 * DAY;
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const tap = (name, input = {}) => commandByName(name).run(core, input, { actor: ME, wards: null });
  const mapIds = [];
  for (const site of walkPlans({ r, endMs, offsetMinutes, cutMs })) {
    let mapId = null;
    let before = 0;
    for (const w of site.walks) {
      t = w.at - 2 * MIN;
      await tap('ospeli_walks_start', mapId ? { mapId, guidanceSeen: true } : { title: site.title, department: 'outpatients', guidanceSeen: true });
      t = w.at;
      for (const [i, s] of w.steps.entries()) {
        t += s.wait * 1000;
        // A first walk picks from the department's list; a repeat walk from the map's own steps.
        await tap('ospeli_walks_step_start', { listStep: mapId ? i + 1 : s.listStep });
        if (!s.moment) { t += s.work * 1000; await tap('ospeli_walks_step_done'); }
      }
      const out = await tap('ospeli_walks_finish', mapId ? {} : { namesConfirmed: true });
      mapId = out.mapId;
      if (!w.after) before += 1;
    }
    // The change, marked by a person at the start of week 3: walks 1 to `before` read as before it.
    if (mapId && before) { t = Math.min(Math.min(endMs, cutMs) - MIN, Math.max(t, changeAt(endMs)) + 5 * MIN); await tap('ospeli_maps_change_set', { mapId, afterWalk: before }); }
    mapIds.push(mapId);
  }
  // Each map says the site it was walked at (no command sets this yet: example data only, #422).
  const sites = new Map(SITE_WALKS.map((x, i) => [mapIds[i], x.siteId]));
  const stored = await core.getMeta('process-maps', null);
  for (const m of stored?.maps || []) if (sites.get(m.id)) m.siteId = sites.get(m.id);
  // #472 item 3: marked as the example's own, so every example phone pools them under one tag
  // (core/walk-pool.js) and a weekly combine of two example phones adds none of them twice.
  for (const m of stored?.maps || []) {
    m.example = true;
    if (m.walk) m.walk.example = true;
    for (const r of m.walks || []) r.example = true;
  }
  return { maps: stored, walks: await core.getMeta('process-walks', null), mapIds };
}

// The actions the walks led to (the shared action object, core/actions.js), as events. Each is
// raised from a step of a walked map (core/walk-actions.js: map-001's step 4 is "map001-4"), so the
// walk's Result shows it with that step's wait before and after. Owners are roles, never people.
// The map ids are the ones buildExampleWalks makes on its fresh scratch core: Central map-001,
// Riverside map-002. The check that the first one worked is left for a person to make.
export function monthActions({ endMs, offsetMinutes }) {
  const change = changeAt(endMs);
  const date = (t) => new Date(t + offsetMinutes * MIN).toISOString().slice(0, 10);
  const out = [];
  const push = (t, type, subject, actorRole, data) => out.push({ t, type, subject, actorRole, data });
  // 1. Central, the wait before the doctor: done on the first day of week 3 (the change).
  push(change + 30 * MIN, 'action.created', 'act-00001', 'outpatient-manager', { title: 'Give each patient their own arrival time, not the clinic start', ownerRole: 'outpatient-manager', sourceKind: 'walk', sourceId: 'map001-4', dueDate: date(change + 2 * DAY), placeId: 'dept-central-consulting', checkBy: date(endMs + 2 * DAY) });
  push(change + 2 * HOUR, 'action.status', 'act-00001', 'outpatient-manager', { status: 'in-progress' });
  push(change + 20 * HOUR, 'action.status', 'act-00001', 'outpatient-manager', { status: 'done' });
  // 2. Central, the wait at the desk: still open, due next week.
  push(change + 3 * HOUR, 'action.created', 'act-00002', 'outpatient-manager', { title: 'Open the second desk window from 08:15 on clinic mornings', ownerRole: 'clinic-receptionist', sourceKind: 'walk', sourceId: 'map001-2', dueDate: date(endMs + 5 * DAY), placeId: 'dept-central-front-desk' });
  // 3. Riverside, the wait before the nurse: raised last week, in progress.
  push(endMs - 5 * DAY, 'action.created', 'act-00003', 'outpatient-manager', { title: 'Call the next patient in as soon as a room is free', ownerRole: 'clinic-nurse', sourceKind: 'walk', sourceId: 'map002-3', dueDate: date(endMs + 3 * DAY), placeId: 'dept-riverside-consulting' });
  push(endMs - 4 * DAY, 'action.status', 'act-00003', 'clinic-nurse', { status: 'in-progress' });
  return out.filter((e) => e.t < endMs);
}

// Example Polyclinic's walks (pilot pack P21, #358): two walked maps, one per site, made with the
// real walk commands on a scratch core and stored as this device's maps and walks. On their own
// random stream, so they never change the example's events. The hospital has none.
// cut: the latest time a walk is kept (the end unless set; core/example-premade.js).
// The walks alone, on a scratch core: nothing is stored.
export function exampleWalks({ seed = DEFAULT_SEED, end, cut = end }) {
  const offsetMinutes = buildPolyclinicModel().find((e) => e.type === 'site')?.utcOffsetMinutes ?? 0;
  return buildExampleWalks({ r: rng((seed ^ hashOf('example-walks')) >>> 0), endMs: Date.parse(end), offsetMinutes, cutMs: Date.parse(cut) });
}
// made: the same walks made beforehand by exampleWalks with the same seed, end and cut (the pre-made
// example makes them while its file is still arriving, core/example-premade.js).
export async function storeExampleWalks(core, { seed = DEFAULT_SEED, end, cut = end, modules = true, example = 'hospital', made = null } = {}) {
  if (!modules || example !== 'polyclinic') return null;
  const { maps, walks } = await (made || exampleWalks({ seed, end, cut }));
  await core.setMeta('process-maps', maps);
  await core.setMeta('process-walks', walks);
  return maps.maps.length;
}
