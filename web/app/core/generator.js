// Synthetic hospital generator: "Example General Hospital", and the second example site,
// "Example Polyclinic" (two outpatient sites under one owner, the first pilots' kind of site).
// Entirely fictional. Seeded and reproducible: the same seed and end time always give
// exactly the same hospital and the same 30 days of events.
// Patterns (length of stay, discharge hours, turnaround times) are generic, not taken
// from any real hospital.

import { MODULE_PACKS } from './modules.js';
import { seedBudgets } from './budgets.js';
import { SLOT_EVENT_TYPES } from './slots.js';
import { CODE_EVENT_TYPES } from './codes.js';
import { monthActions, buildExampleWalks } from './example-month.js';

// The example sites' places, their names and the setup steps that need no events live in
// example-site.js, so the app can draw its first screen without loading every module's history (swarm 4 Dec).
import { HOSPITAL_NAME, DEFAULT_SEED, UTC_OFFSET_MINUTES, EXAMPLES, WARDS, BEDS_PER_WARD, FAULTS, buildModel, buildPolyclinicModel } from './example-site.js';

export { HOSPITAL_NAME, POLYCLINIC_NAME, EXAMPLES, DEFAULT_SEED, UTC_OFFSET_MINUTES, buildModel, currentHour, setupUnfinished, startSyntheticHospital } from './example-site.js';

// mulberry32: small, fast, good enough for synthetic data.
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    // Log-normal with the given median (hours or days) and spread.
    lognormal: (median, sigma) => {
      const u = Math.max(next(), 1e-9); const v = next();
      return median * Math.exp(sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
    },
    weighted: (pairs) => { // [[value, weight], ...]
      const total = pairs.reduce((s, p) => s + p[1], 0);
      let r = next() * total;
      for (const [v, w] of pairs) { r -= w; if (r < 0) return v; }
      return pairs[pairs.length - 1][0];
    },
  };
}

// A small stable number from a module's id, to give it its own random stream.
const hashOf = (text) => [...String(text)].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);

const HOUR = 3600e3;
const MIN = 60e3;
const DAY = 24 * HOUR;
const pad = (n, w = 2) => String(n).padStart(w, '0');


// Snap a time to a given local hour on the same local day (plus random minutes).
const atLocalHour = (t, hour, r) => {
  const local = t + UTC_OFFSET_MINUTES * MIN;
  const dayStart = local - (local % DAY);
  return dayStart + hour * HOUR + r.int(0, 59) * MIN - UTC_OFFSET_MINUTES * MIN;
};

// Discharge hours lean to the afternoon, with a small morning share (a common pattern).
const DISCHARGE_HOURS = [[8, 1], [9, 2], [10, 4], [11, 6], [12, 8], [13, 10], [14, 12], [15, 12], [16, 11], [17, 9], [18, 6], [19, 4], [20, 2], [21, 1]];

// modules: false leaves the modules' own history out (for a test of a shared object that brings its own).
// example: 'hospital' (the default) or 'polyclinic' (EXAMPLES).
export function generateHospital({ seed = DEFAULT_SEED, end, days = 30, modules = true, example = 'hospital' } = {}) {
  if (end == null) throw new Error('end time is required so output is reproducible');
  if (!EXAMPLES[example]) throw new Error(`unknown example ${example}`);
  const poly = example === 'polyclinic';
  const endMs = new Date(end).getTime();
  const startMs = endMs - days * DAY;
  const r = rng(seed);
  const entities = poly ? buildPolyclinicModel() : buildModel();
  const raw = [];
  let enc = 0;
  let wo = 0;
  const iso = (t) => new Date(Math.round(t / 1000) * 1000).toISOString();
  // Only events inside the window are kept, except the admissions of patients already in a bed at the start.
  const push = (t, type, subject, actorRole, data, early = false) => { if (t <= endMs && (t >= startMs || early)) raw.push({ t, type, subject, actorRole, data }); };

  // Emergency department journey up to the decision (and departure if not admitted).
  const aeJourney = (encId, decisionAt, admitted) => {
    const seenToDecision = r.lognormal(1.2, 0.5) * HOUR;
    const triageToSeen = r.lognormal(0.9, 0.6) * HOUR;
    const arrivalToTriage = r.lognormal(12, 0.6) * MIN;
    const seen = decisionAt - seenToDecision;
    const triaged = seen - triageToSeen;
    const arrived = triaged - arrivalToTriage;
    const acuity = r.weighted([[1, 1], [2, 12], [3, 45], [4, 30], [5, 12]]);
    push(arrived, 'ae.arrived', encId, 'ae-nic', { mode: r.chance(0.2) ? 'ambulance' : 'walk-in' });
    push(triaged, 'ae.triaged', encId, 'ae-nic', { acuity });
    push(seen, 'ae.seen', encId, 'ae-nic', null);
    push(decisionAt, admitted ? 'ae.decision-to-admit' : 'ae.decision-to-discharge', encId, 'ae-nic', null);
  };

  // Inpatient flow: each bed cycles through occupied -> vacated -> cleaned -> idle -> occupied.
  for (const w of poly ? [] : WARDS) {
    for (let i = 1; i <= BEDS_PER_WARD; i++) {
      const bedId = `${w.id}-bed-${pad(i)}`;
      // Start-of-window state: most beds already occupied by someone admitted earlier.
      let t;
      let vacatedAt = 0; // a bed is only allocated once the last patient has left it
      if (r.chance(0.88)) {
        const encId = `enc-${pad(++enc, 6)}`;
        const admittedAt = startMs - r.next() * w.losMedianDays * DAY;
        push(admittedAt, 'patient.admitted', encId, 'ward-nurse', { bedId, wardId: w.id, route: 'emergency' }, true);
        t = dischargeCycle(encId, admittedAt, startMs + HOUR);
      } else {
        t = startMs + (8 + r.next() * 10) * HOUR;
      }
      while (t < endMs) {
        const encId = `enc-${pad(++enc, 6)}`;
        const emergency = r.chance(w.emergencyShare);
        let admittedAt;
        if (emergency) {
          const decisionToBed = r.lognormal(3, 0.7) * HOUR;
          admittedAt = t;
          const decision = admittedAt - decisionToBed;
          aeJourney(encId, decision, true);
          const requested = decision + Math.min(r.lognormal(25, 0.5) * MIN, decisionToBed / 3);
          push(requested, 'bed.requested', encId, 'ae-nic', { wardId: w.id });
          push(Math.max(requested + 5 * MIN, admittedAt - r.lognormal(40, 0.5) * MIN, vacatedAt + MIN), 'bed.allocated', bedId, 'bed-manager', { encounter: encId });
        } else {
          admittedAt = atLocalHour(t + r.lognormal(4, 0.5) * HOUR, r.int(8, 14), r);
          if (admittedAt < t) admittedAt = t + r.int(30, 180) * MIN;
          push(Math.max(admittedAt - r.int(30, 120) * MIN, vacatedAt + MIN), 'bed.allocated', bedId, 'bed-manager', { encounter: encId });
        }
        push(admittedAt, 'patient.admitted', encId, 'ward-nurse', { bedId, wardId: w.id, route: emergency ? 'emergency' : 'elective' });
        t = dischargeCycle(encId, admittedAt);
      }

      function dischargeCycle(encId, admittedAt, notBefore = 0) {
        const los = Math.max(0.3, r.lognormal(w.losMedianDays, 0.6)) * DAY;
        let dischargeAt = atLocalHour(Math.max(admittedAt + los, notBefore + r.next() * 2 * DAY), r.weighted(DISCHARGE_HOURS), r);
        if (dischargeAt < notBefore) dischargeAt += DAY;
        if (dischargeAt <= admittedAt + 4 * HOUR) dischargeAt = admittedAt + 4 * HOUR + r.int(0, 120) * MIN;
        if (dischargeAt > endMs) {
          // Still in the bed at the end of the window. Some are already flagged to go home soon.
          if (dischargeAt < endMs + 30 * HOUR && r.chance(0.6)) {
            const flagAt = dischargeAt - r.lognormal(18, 0.4) * HOUR;
            if (flagAt > admittedAt) push(flagAt, 'patient.expected-discharge', encId, 'ward-nurse', { bedId, expectedAt: iso(dischargeAt) });
          }
          return endMs + 1;
        }
        if (r.chance(0.6)) push(dischargeAt - r.lognormal(18, 0.4) * HOUR, 'patient.expected-discharge', encId, 'ward-nurse', { bedId, expectedAt: iso(dischargeAt) });
        push(dischargeAt, 'patient.discharged', encId, 'ward-nurse', { bedId, wardId: w.id });
        vacatedAt = dischargeAt + r.int(1, 15) * MIN;
        push(vacatedAt, 'bed.vacated', bedId, 'ward-nurse', { encounter: encId });
        const cleanStart = dischargeAt + r.lognormal(35, 0.6) * MIN;
        const cleanDone = cleanStart + r.lognormal(40, 0.35) * MIN;
        push(cleanStart, 'bed.clean-started', bedId, 'ward-nurse', null);
        push(cleanDone, 'bed.cleaned', bedId, 'ward-nurse', null);
        return cleanDone + r.lognormal(2.5, 0.9) * HOUR; // idle until the next patient
      }
    }
  }

  // Emergency department attendances that go home (more than are admitted).
  for (let day = 0; day < (poly ? 0 : days); day++) {
    const n = r.int(55, 80);
    for (let k = 0; k < n; k++) {
      const encId = `enc-${pad(++enc, 6)}`;
      const dayStart = startMs + day * DAY;
      const hour = r.weighted([[0, 2], [2, 1], [4, 1], [6, 2], [8, 6], [10, 9], [12, 9], [14, 8], [16, 8], [18, 7], [20, 5], [22, 3]]);
      const decision = dayStart + (hour + r.next() * 2) * HOUR + 3 * HOUR;
      aeJourney(encId, decision, false);
      push(decision + r.lognormal(20, 0.6) * MIN, 'ae.departed', encId, 'ae-nic', null);
    }
  }

  // Engineering: faults, work orders and fixes.
  const assets = entities.filter((e) => e.type === 'asset' && e.kind !== 'vehicle');
  const woSpans = new Map(); // asset -> [reported, completed] of its work orders so far
  for (let day = 0; day < days; day++) {
    const n = r.int(2, 6);
    for (let k = 0; k < n; k++) {
      const asset = r.pick(assets);
      const [title, trade] = FAULTS[asset.kind];
      const priority = r.weighted([['urgent', 2], ['high', 4], ['routine', 10]]);
      let reported = startMs + day * DAY + (7 + r.next() * 13) * HOUR;
      const woId = `wo-${pad(++wo, 5)}`;
      const reporter = asset.parentId.startsWith('ward-') ? 'ward-nurse' : 'estates-tech';
      const respondH = { urgent: 0.5, high: 2, routine: 8 }[priority];
      const respond = r.lognormal(respondH, 0.6) * HOUR;
      const fixH = { urgent: 2, high: 6, routine: 30 }[priority];
      const fix = r.lognormal(fixH, 0.8) * HOUR;
      // One open work order per asset at a time (issue #24): a fault that would be reported while
      // the last one is still open is reported after that fix instead, so it failed again after a fix.
      const busy = woSpans.get(asset.id) || [];
      for (let hit; (hit = busy.find(([from, to]) => reported <= to && reported + respond + fix >= from));) reported = hit[1] + 2 * HOUR;
      const assigned = reported + respond;
      const done = assigned + fix;
      woSpans.set(asset.id, [...busy, [reported, done]]);
      push(reported, 'asset.fault-reported', asset.id, reporter, { workOrder: woId, title, trade, priority });
      push(assigned, 'workorder.assigned', woId, 'estates-tech', { asset: asset.id, trade });
      push(done, 'workorder.completed', woId, 'estates-tech', { asset: asset.id, outcome: r.chance(0.9) ? 'fixed' : 'escalated' });
    }
  }

  // A few emergency department patients decided for admission in the last hours, still waiting for a bed.
  const waitingNow = poly ? 0 : r.int(3, 6);
  for (let k = 0; k < waitingNow; k++) {
    const encId = `enc-${pad(++enc, 6)}`;
    const w = r.weighted(WARDS.map((x) => [x, x.emergencyShare]));
    const decision = endMs - Math.min(6, r.lognormal(1.5, 0.7)) * HOUR;
    aeJourney(encId, decision, true);
    push(Math.min(endMs, decision + r.lognormal(20, 0.5) * MIN), 'bed.requested', encId, 'ae-nic', { wardId: w.id });
  }

  // Each module adds its own synthetic history (core/modules.js). A module gets its own random
  // stream, so adding one never changes the events above or another module's. It may only write
  // its own kinds of event, task.* for the shared task object, stock.* when it lists stock
  // items, slot.*, session.* and appointment.* when it declares a type of session, and code.*
  // when it declares a kind of episode.
  for (const p of modules ? MODULE_PACKS : []) {
    if (typeof p.seed !== 'function') continue;
    const mine = p.seed({ r: rng((seed ^ hashOf(p.id)) >>> 0), startMs, endMs, days, entities, events: raw.map((e) => ({ ...e })) }) || [];
    for (const e of mine) {
      const stock = Array.isArray(p.STOCK_ITEMS) && p.STOCK_ITEMS.length > 0;
      const sessions = Array.isArray(p.SESSION_TYPES) && p.SESSION_TYPES.length > 0;
      const codes = Array.isArray(p.CODE_KINDS) && p.CODE_KINDS.length > 0;
      const ok = typeof e?.type === 'string' && (e.type.startsWith(p.EVENT_PREFIX) || (e.type.startsWith('task.') && Array.isArray(p.TASK_KINDS) && p.TASK_KINDS.length) || (e.type.startsWith('stock.') && stock)
        || (sessions && SLOT_EVENT_TYPES.includes(e.type) && !e.type.startsWith('code.')) || (codes && CODE_EVENT_TYPES.includes(e.type)));
      if (!ok) throw new Error(`module ${p.id}: a seed may only write ${p.EVENT_PREFIX}* events${p.TASK_KINDS?.length ? ' and task.* events' : ''}${stock ? ' and stock.* events' : ''}${sessions ? ' and slot.*, session.* and appointment.* events' : ''}${codes ? ' and code.* events' : ''}, not ${e?.type}`);
      push(e.t, e.type, e.subject, e.actorRole, e.data ?? null);
    }
  }
  // The shared budget line (core/budgets.js) brings its own example history, on its own random
  // stream, with the modules' history: an object tested on its own starts from an empty log.
  if (modules) {
    const offsetMinutes = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    for (const e of seedBudgets({ r: rng((seed ^ hashOf('budgets')) >>> 0), startMs, endMs, offsetMinutes })) push(e.t, e.type, e.subject, e.actorRole, e.data ?? null);
  }

  // Example Polyclinic's month (pilot pack P21, #358): the actions its walks led to. The walks
  // themselves are settings, not events: storeExampleWalks below.
  if (modules && poly) {
    const offsetMinutes = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    for (const e of monthActions({ endMs, offsetMinutes })) push(e.t, e.type, e.subject, e.actorRole, e.data);
  }

  raw.sort((a, b) => a.t - b.t || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) || (a.subject < b.subject ? -1 : 1));
  const events = raw.map((e) => ({ type: e.type, subject: e.subject, actorRole: e.actorRole, at: iso(e.t), data: e.data ?? null }));
  return { entities, events, meta: { seed, end: iso(endMs), days, hospital: EXAMPLES[example].name, ...(poly ? { example } : {}) } };
}

// Load the synthetic hospital into a (normally empty) core.
export async function loadSyntheticHospital(core, { seed = DEFAULT_SEED, end, days = 30, modules = true, example = 'hospital' } = {}) {
  const { entities, events, meta } = generateHospital({ seed, end, days, modules, example });
  try { performance.mark('ospeli:site-made'); } catch { /* no marks here */ }
  // Mark setup as unfinished until every event is stored, so a reload mid-way is detected
  // and setup starts again on the next boot (issue #1).
  await core.setMeta('setup', 'started');
  await core.putEntities(entities, 'system', `${meta.hospital}, seed ${seed}`);
  try { performance.mark('ospeli:entities-stored'); } catch { /* no marks here */ }
  await storeExampleWalks(core, { seed, end: meta.end, modules, example });
  await core.appendEvents(events, 'system', `${days} days of synthetic events, seed ${seed}`);
  await core.setMeta('synthetic', true);
  await core.setMeta('generator', meta);
  await core.setMeta('setup', 'done');
  return { entities: entities.length, events: events.length, meta };
}

// chunk, onBuilt, pause, olderAfter: see Core.appendEventsInParts.
// example: the same example startSyntheticHospital stored the places of (#324).
// recentDays (pilot pack P22, ospeli/ospeli#359): the last 7 days first. The newest event is stored
// at once and a person's change is written at once from then on; after the first screen (olderAfter)
// the newest days are stored, then the older days, under any change. 'setup-fill' notes how the events
// were made, so a page closed before all are stored finishes the setup on the next open
// (resumeSyntheticHospital) and keeps those changes. null: every event in order, a change waiting
// for all of it, as before.
export const RECENT_DAYS = 7;
export async function finishSyntheticHospital(core, { seed = DEFAULT_SEED, end, days = 30, modules = true, chunk, onBuilt, pause, olderAfter, example = 'hospital', recentDays = RECENT_DAYS } = {}) {
  const { events, meta } = generateHospital({ seed, end, days, modules, example });
  try { performance.mark('ospeli:site-made'); } catch { /* no marks here */ }
  // The walks before the events: once the events are stored the setup is finished at once (and a
  // setup cut short before then is made again whole on the next open).
  await storeExampleWalks(core, { seed, end: meta.end, modules, example });
  const recentSince = recentDays == null ? null : new Date(Date.parse(meta.end) - recentDays * DAY).toISOString();
  const onNote = ({ firstSeq, count }) => core.setMeta('setup-fill', { seed, end: meta.end, days, modules, example, firstSeq, count });
  const onRecentStored = () => { try { performance.mark('ospeli:recent-stored'); } catch { /* no marks here */ } };
  await core.appendEventsInParts(events, 'system', `${days} days of synthetic events, seed ${seed}`, { chunk, onBuilt, pause, olderAfter, recentSince, onNote, onRecentStored });
  await core.setMeta('generator', meta);
  await core.setMeta('setup', 'done');
  await core.setMeta('setup-fill', null);
  try { performance.mark('ospeli:site-stored'); } catch { /* no marks here */ }
  return { events: events.length, meta };
}

// Example Polyclinic's walks (pilot pack P21, #358; core/example-month.js): two walked maps, one per
// site, made with the real walk commands on a scratch core and stored as this device's maps and
// walks. On their own random stream, so they never change the events above. The hospital has none.
export async function storeExampleWalks(core, { seed = DEFAULT_SEED, end, modules = true, example = 'hospital' } = {}) {
  if (!modules || example !== 'polyclinic') return null;
  const offsetMinutes = buildPolyclinicModel().find((e) => e.type === 'site')?.utcOffsetMinutes ?? 0;
  const { maps, walks } = await buildExampleWalks({ r: rng((seed ^ hashOf('example-walks')) >>> 0), endMs: Date.parse(end), offsetMinutes });
  await core.setMeta('process-maps', maps);
  await core.setMeta('process-walks', walks);
  return maps.maps.length;
}

// The rest of a first visit's setup, after the page was closed with the newest days stored and the
// older ones not all (finishSyntheticHospital). The same events are made again from the note and
// the missing ones stored; every change a person made meanwhile stays. Answers how many were stored.
export async function resumeSyntheticHospital(core, fill, { chunk } = {}) {
  const { seed, end, days, modules = true, example, firstSeq } = fill;
  const { events, meta } = generateHospital({ seed, end, days, modules, example });
  if (events.length !== fill.count) throw new Error('the example events made again do not match the setup note');
  const stored = await core.resumeEventsInParts(events, firstSeq, 'system', `${days} days of synthetic events, seed ${seed}`, { chunk });
  await core.setMeta('generator', meta);
  await core.setMeta('setup', 'done');
  await core.setMeta('setup-fill', null);
  return stored;
}
