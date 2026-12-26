// Facilities and utilities: the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// Tonight's slice: the utilities log (generator tests, fuel and water readings, medical gas checks,
// outages), what is due and missed, outage hours, and a guide of two fixed rules. Building and plant
// faults are not here: they are Engineering's work orders (ospeli_workorders_*), used as they are.
// Not a building management or control system: Ospeli never switches plant, reads no sensor and
// raises no alarm. A check records what a person saw; it never says a supply is safe for patients.
// Nothing here calls a model.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, PROPOSAL_OUT, EVENT_SEQS,
  isSynthetic, sameMoment, DAY, MIN, OUTSIDE_WARDS,
} from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import { faultsFor } from '../../core/workorders.js';
import {
  CHECK_KINDS, RESULTS, RUN_MINUTES, LEVELS, GAS_BANDS, UTILITIES, CAUSES, STANDBY, AGO_MINUTES, LEVEL_PICKS, PLACE_TYPES, SCHEDULE, SCHEDULE_NOTE,
  GUIDE_RULES, DEFAULT_LEVELS, deriveChecks, deriveOutages, openOutage, nextCheckId, nextOutageId, levelsNow, guideOn, scheduleTargets,
  plannedChecksDone, outageHours, checkStatus, latestReadings, ruleLowLevel, ruleRepeatFaults, ruleRepeatFailedTests, problemChecks, checkProblem, runText, everyText,
  whenText, dueDayText, dayText, monthBounds, slotIndex, slotBounds,
  LOADS, LOAD_WORDS, LOAD_NOT_RECORDED, scheduleChecks, scheduleKindName, loadTestsDone, LOAD_TEST_DAYS, measureStart,
  CHECK_UNDO_MINUTES, CHECK_UNDO_REASONS,
  WASTE_STREAMS, WASTE_CONTAINERS, WASTE_OUTCOMES, WASTE_REASONS, deriveWaste, nextWasteId, wasteWords, wasteMissedWaiting, wasteMissedShare, wasteContainers, containersText,
} from './logic.js';

export const id = 'facilities';
export const PREFIX = 'ospeli_facilities_';
export const EVENT_PREFIX = 'facilities.';

const LOGGERS = ['estates-tech', 'facilities-assistant', 'facilities-manager'];
const OUTAGE_ROLES = [...LOGGERS, 'ops-manager'];
const MANAGER = ['facilities-manager'];
const DOUBLE_TAP = 10 * MIN; // the same check with the same picks within this time is a repeat, not a new check

// Every number has a definition and a source. Targets are example settings unless a cited source sets one.
// Said beside the measure, in plain words (ospeli/ospeli#152 point 3): only what the panel found.
export const GEN_EVIDENCE = 'Evidence: weak. No study of routine generator testing, or of how often standby power fails, was found; the nearest are a trade article and case reports of both the mains and the standby supply failing (O\'Hara 1992, PMID 1597040). This counts tests carried out; it does not show that testing makes a site safer.';
export const LEVELS_EVIDENCE = 'Evidence: weak. No study on stored water levels was found. The levels are an example setting, not a standard, and are not shown to make a site safer.';
export const KPIS = [
  { id: 'generator-test-compliance', name: 'Generator tests carried out on time', unit: '%',
    definition: 'The core measure "planned checks done by due date" (KPI dictionary D-13) for check type generator-test: scheduled generator tests recorded (pass or fail) by their due date, divided by generator tests due in the period. Each generator is due once in each period of its schedule. A failed test counts as done for this measure (the test was carried out), so this share does not say the generators work: the tests that passed are shown beside it as their own figure, failed tests are counted too, and the generator stays in Needs attention until a later test passes (an on-load failure: until an on-load test passes). A test recorded late counts for the period it was recorded in and does not fill the period it missed.',
    counts: 'Generator test periods with a test recorded inside them, settled in the period.', outOf: 'Generator test periods settled in the period: done, or ended with no test.',
    leavesOut: 'The current period while it is still open and no test has been recorded; periods that ended before the first check in this device\'s log, and periods with no test that began before it (only part of them was watched; they are counted apart). Weeks from before the log began are not counted as missed; with no check recorded at all, every period in the window counts.',
    source: 'local definition (KPI dictionary D-13). The schedule is an example setting; a site that follows a national or insurer\'s standard for standby power sets its own from that standard.',
    evidence: GEN_EVIDENCE, target: null, targetText: 'No target set here. Your site sets its own (example setting, not a standard).' },
  { id: 'utility-outage-hours', name: 'Utility outage hours', unit: 'hours',
    definition: 'For each utility, the hours from outage started to outage ended that fall in the month, summed. An outage still open counts up to now and is marked still open. Planned shutdowns are summed apart and are not in the total. When a power outage ends, one pick says whether the standby supply carried the load (yes, partly, no, no standby supply here); power hours with no supply are shown apart from hours on standby, with hours partly carried and hours not said beside them. A mains failure the standby supply carried and a loss of all supply are different events.',
    counts: 'Unplanned outage hours in the month.', outOf: 'None (a total, not a share).',
    leavesOut: 'Planned shutdowns (shown apart).', source: 'local definition', target: null, targetText: 'No target set: track the trend.' },
  // Slice 2 (20 Nov): appended after the first two, which keep their places.
  { id: 'generator-load-test-compliance', name: 'Generator on-load tests done by due date', unit: '%',
    definition: `The same shared measure as generator tests carried out on time ("planned checks done by due date", KPI dictionary D-13), for the on-load row of the schedule: on-load periods (every 4 weeks for each generator) with a generator test recorded on load inside them, divided by on-load periods settled in the last ${LOAD_TEST_DAYS} days (three periods for each generator). A failed on-load test counts as done; the on-load tests that passed are shown beside it as their own figure, and failures are counted too. The window starts at the first check in this device's log when that is less than ${LOAD_TEST_DAYS} days ago, so weeks from before the log began are not counted as missed and a new log covers fewer periods.`,
    counts: 'On-load periods with a generator test recorded on load inside them.', outOf: 'On-load periods settled in the period: done, or ended with no on-load test.',
    leavesOut: 'The current period while it is still open; periods with no on-load test that began before the first check in this device\'s log (only part of them was watched; they are counted apart); off-load runs; tests with the load not recorded (all tests recorded before the load was asked).',
    source: 'local definition (KPI dictionary D-13). The 4-week interval is an example setting, not a standard: each site sets its own.',
    evidence: GEN_EVIDENCE, target: null, targetText: 'No target set here. Your site sets its own (example setting, not a standard).' },
  { id: 'waste-missed-share', name: 'Missed waste collections', unit: '%',
    definition: 'Waste collections recorded as missed, divided by waste collections recorded (collected or missed), this month, in all and for each stream. A later collection does not cancel the miss.',
    counts: 'Collections recorded as missed this month.', outOf: 'Collections recorded this month, collected or missed.',
    leavesOut: 'Collections nobody recorded.', source: 'local definition', target: null, targetText: 'No target set: track the trend.' },
  { id: 'waste-containers', name: 'Waste containers collected by stream', unit: 'containers',
    definition: 'Containers recorded as collected this month, for each stream. A total, not a share. "20 or more" counts as 20.',
    counts: 'Containers recorded as collected this month.', outOf: 'None (a total, not a share).',
    leavesOut: 'Weight: container sizes differ, so do not compare one stream with another.', source: 'local definition', target: null, targetText: 'No target set: track the trend.' },
];
// Shown read-only or planned, with no value of this module's own.
const READ_ONLY = [
  { id: 'reactive-completion-time', name: 'Reactive work-order completion time by priority', status: 'read-only', owner: 'engineering',
    note: 'Owned by Engineering (fault reported to work order closed, team Facilities). Engineering does not show it yet, so no value is shown here; this page will not count it a second time.' },
];
const PLANNED = [
  { id: 'planned-maintenance-compliance', name: 'Planned maintenance compliance', status: 'planned', note: 'Planned, not built yet: it needs the shared planned-check object.' },
  { id: 'rooms-out-of-use', name: 'Rooms out of use', status: 'planned', note: 'Planned, not built yet: it needs a room status.' },
];
export const NOT_FOR = 'Not a building management or control system: Ospeli never switches plant, reads no sensor and raises no alarm. A check records what a person saw; it does not say a room or a supply is safe for patients. It does not score staff.';
export const GAS_FIRST = 'Follow your site\'s medical gas procedure first. This records the check; it does not say a supply is safe for patients.';
export const LOAD_NOT_FOR = 'The load pick records what you saw. It does not say the load was enough or that the generator is fit for use.';
export const WASTE_NOT_FOR = 'Not a waste consignment, tracking or billing record, and nothing is reported outside the site. It does not check what is inside a container or how waste was sorted, and names no contractor. The kinds of waste are an example list, not a standard: your site\'s waste policy names its own.';

// ---- places and assets ----
const GONE_PLACE = 'a place no longer on this site';
async function siteInfo(core) {
  const all = await core.listEntities();
  const places = new Map(all.filter((e) => PLACE_TYPES.includes(e.type)).map((e) => [e.id, e]));
  const assets = all.filter((e) => e.type === 'asset');
  const offsetMinutes = all.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const anyPlace = new Map(all.filter((e) => ['site', 'building', 'department', 'ward'].includes(e.type)).map((e) => [e.id, e]));
  // An id that is not on this site is never answered as its own name (#138).
  const nameOf = (x) => { const e = assetById.get(x) || anyPlace.get(x); return e ? currentWords(e.name) : GONE_PLACE; };
  // Nor is it answered as an id: an imported id-shaped sentence never reaches a reader as one (#138).
  const idOf = (x) => (assetById.has(x) || anyPlace.has(x) ? x : null);
  const isWard = (x) => anyPlace.get(x)?.type === 'ward'; // by type, never by how the id is spelt
  return { places, assets, assetById, offsetMinutes, nameOf, idOf, isWard, targets: scheduleTargets(SCHEDULE, { assets, places }) };
}
const synth = (core) => isSynthetic(core);

// What a check record says, in plain words. showNoLoad: a generator test with no load says
// "load not recorded" (in the reads; a new save says only what was picked).
function checkWords(c, showNoLoad = true) {
  const parts = [];
  if (c.result) parts.push(RESULTS[c.result]);
  if (c.runMinutes) parts.push(runText(c.runMinutes));
  if (c.levelPct != null) parts.push(`${c.levelPct} %`);
  if (c.levelBand) parts.push(GAS_BANDS[c.levelBand]);
  if (c.load) parts.push(LOAD_WORDS[c.load]);
  else if (showNoLoad && c.checkKind === 'generator-test') parts.push(LOAD_NOT_RECORDED);
  return parts.join(', ');
}
const checkOut = (c, info) => ({
  id: c.id, kind: 'check', checkKind: c.checkKind, checkName: CHECK_KINDS[c.checkKind].name, targetId: info.idOf(c.targetId), targetName: info.nameOf(c.targetId),
  at: c.at, byRole: c.byRole, ...(c.result ? { result: c.result } : {}), ...(c.runMinutes ? { runMinutes: c.runMinutes } : {}),
  ...(c.levelPct != null ? { levelPct: c.levelPct } : {}), ...(c.levelBand ? { levelBand: c.levelBand } : {}), ...(c.load ? { load: c.load } : {}),
  // An undone check stays in the log, said so (#216); no read of the newest reading or the measures uses it.
  words: c.undone ? `${checkWords(c)} (undone)` : checkWords(c), ...(c.undone ? { undone: true, undoneAt: c.undone.at, undoneByRole: c.undone.byRole, undoReason: c.undone.reason } : {}),
});
const wasteOut = (w, info) => ({
  id: w.id, kind: 'waste', stream: w.stream, streamName: WASTE_STREAMS[w.stream], placeId: info.idOf(w.placeId), placeName: info.nameOf(w.placeId), outcome: w.outcome,
  ...(w.outcome === 'collected' ? { containers: w.containers } : { reason: w.reason, reasonName: WASTE_REASONS[w.reason] }),
  at: w.at, byRole: w.byRole, backdatedMinutes: w.backdatedMinutes, words: wasteWords(w),
});
const outageOut = (o, info, now) => ({
  id: o.id, kind: 'outage', utility: o.utility, utilityName: UTILITIES[o.utility], placeId: info.idOf(o.placeId), placeName: info.nameOf(o.placeId),
  cause: o.cause, causeName: CAUSES[o.cause], planned: o.cause === 'planned-shutdown', startedAt: o.startedAt, endedAt: o.endedAt, at: o.endedAt || o.startedAt,
  open: !o.endedAt, minutes: Math.max(0, Math.round(((o.endedAt ? Date.parse(o.endedAt) : Date.parse(now)) - Date.parse(o.startedAt)) / MIN)),
  startedByRole: o.startedByRole, endedByRole: o.endedByRole, startBackdatedMinutes: o.startBackdatedMinutes, endBackdatedMinutes: o.endBackdatedMinutes,
  ...(o.utility === 'power' && o.endedAt ? { standby: o.standby, standbyName: o.standby ? STANDBY[o.standby] : 'Standby not said' } : {}),
});
// Split whole minutes over parts so they add up exactly to the total (largest remainder).
function splitMinutes(total, parts) {
  const ids = Object.keys(parts);
  const raw = ids.map((id) => parts[id] * 60);
  const sum = raw.reduce((n, x) => n + x, 0);
  const scaled = raw.map((x) => (sum ? (x * total) / sum : 0));
  const out = scaled.map(Math.floor);
  let left = total - out.reduce((n, x) => n + x, 0);
  if (!sum) { out[ids.indexOf('notSaid')] = total; left = 0; }
  const order = scaled.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let j = 0; left > 0; j += 1, left -= 1) out[order[j % order.length][1]] += 1;
  return Object.fromEntries(ids.map((id, i) => [`${id}Minutes`, out[i]]));
}

// ---- checks ----
const CHECK_ID = { type: 'string', pattern: '^chk-[0-9]{5,}$', maxLength: 20 };
const OUTAGE_ID = { type: 'string', pattern: '^out-[0-9]{5,}$', maxLength: 20, description: 'An outage id, for example out-00004. ospeli_facilities_overview lists the open ones.' };
const KIND_IN = { type: 'string', enum: Object.keys(CHECK_KINDS), description: 'generator-test (needs assetId, result, runMinutes; load is optional), fuel-level (assetId, levelPct), water-level (placeId, levelPct), gas-check (placeId, result, levelBand).' };
const WASTE_ID = { type: 'string', pattern: '^wst-[0-9]{5,}$', maxLength: 20 };

async function checkCheck(core, input, actor, events, info) {
  const kind = CHECK_KINDS[input.checkKind];
  if (!kind.roles.includes(actor.role)) throw new CommandError('forbidden', `A ${kind.name.toLowerCase()} is recorded by: ${kind.roles.join(', ')}.`, { roles: kind.roles });
  const i = info ?? await siteInfo(core);
  if (kind.target === 'asset') {
    if (input.placeId) throw new CommandError('invalid-input', `A ${kind.name.toLowerCase()} is recorded against a plant asset: send assetId, not placeId.`);
    const a = input.assetId ? i.assetById.get(input.assetId) : null;
    if (!a || a.kind !== kind.assetKind) {
      const ok = i.assets.filter((x) => x.kind === kind.assetKind).map((x) => x.id);
      throw new CommandError('not-found', `assetId must be one of this site's ${kind.assetKind}s: ${ok.join(', ') || 'none on this site'}.`, { assets: ok });
    }
  } else {
    if (input.assetId) throw new CommandError('invalid-input', `A ${kind.name.toLowerCase()} is recorded against a place: send placeId, not assetId.`);
    if (!input.placeId || !i.places.has(input.placeId)) throw new CommandError('not-found', 'placeId must be a site, building or department of this site, for example bld-main-plant. ospeli_facilities_overview lists the scheduled places.');
  }
  for (const f of ['result', 'runMinutes', 'levelPct', 'levelBand']) {
    const need = kind.needs.includes(f);
    if (need && input[f] == null) throw new CommandError('invalid-input', `A ${kind.name.toLowerCase()} needs ${kind.needs.join(', ')}. Missing: ${f}.`, { needs: kind.needs });
    if (!need && input[f] != null) throw new CommandError('invalid-input', `A ${kind.name.toLowerCase()} takes ${kind.needs.join(', ')} only, not ${f}.`, { needs: kind.needs });
  }
  if (input.load != null && input.checkKind !== 'generator-test') throw new CommandError('invalid-input', `load is for a generator test only (${Object.keys(LOADS).join(' or ')}); a ${kind.name.toLowerCase()} takes ${kind.needs.join(', ')} only.`, { needs: kind.needs });
  const evs = events ?? await core.events({ type: ['facilities.check-recorded', 'facilities.check-undone'] }); // an undone check is no double tap (#216)
  const target = input.assetId || input.placeId;
  const recent = deriveChecks(evs).filter((c) => c.checkKind === input.checkKind && c.targetId === target && Math.abs(Date.parse(core.now()) - Date.parse(c.at)) < DOUBLE_TAP).at(-1); // either side of now: a clock put back must not make every later check a repeat
  if (recent && ['result', 'runMinutes', 'levelPct', 'levelBand', 'load'].every((f) => (recent[f] ?? null) === (input[f] ?? null))) {
    throw new CommandError('conflict', `${recent.id} with the same picks was saved a few minutes ago. No second check was saved.`, { existing: recent.id });
  }
}

// An undo (#216): the check is there and not undone yet, this role may record its kind, and it was
// saved less than CHECK_UNDO_MINUTES ago (either side of now: a clock put back never opens an old one).
async function checkUndo(core, input, actor, events) {
  const evs = events ?? await core.events({ type: ['facilities.check-recorded', 'facilities.check-undone'] });
  const c = deriveChecks(evs, { withUndone: true }).find((x) => x.id === input.checkId);
  if (!c) throw new CommandError('not-found', 'No check with that id. ospeli_facilities_log_list with { "kind": "checks" } lists the checks.');
  const kind = CHECK_KINDS[c.checkKind];
  if (!kind.roles.includes(actor.role)) throw new CommandError('forbidden', `A ${kind.name.toLowerCase()} is recorded, and undone, by: ${kind.roles.join(', ')}.`, { roles: kind.roles });
  if (c.undone) throw new CommandError('conflict', `${c.id} is already undone. Nothing changed.`, { existing: c.id });
  if (Math.abs(Date.parse(core.now()) - Date.parse(c.at)) >= CHECK_UNDO_MINUTES * MIN) {
    throw new CommandError('conflict', `A check can be undone for ${CHECK_UNDO_MINUTES} minutes only (an example setting). Log a new check instead: the newest one is the one that counts.`, { minutes: CHECK_UNDO_MINUTES });
  }
  return c;
}

// Where these commands act: a site, a building or a department, never a ward. An agent's call goes
// through the same gate as an asset or a job outside a ward (ospeli/ospeli#126): only an agent
// allowed on every ward of the site may propose it. An outage id that is not there gets the same
// answer, so a refusal never tells an agent which ids exist.
const outsideWards = () => OUTSIDE_WARDS;

// ---- outages ----
// The moment "minutes ago" counts back from: now, or, for an agent's proposal a person accepted,
// the moment the agent proposed it (ospeli/ospeli#157), so a late yes does not move the record.
const fromMs = (core, at) => Date.parse(at ?? core.now());

async function checkOutageStart(core, input, events, info, from) {
  const i = info ?? await siteInfo(core);
  if (!i.places.has(input.placeId)) throw new CommandError('not-found', 'placeId must be a site, building or department, for example bld-main-a or dept-emergency.');
  const all = deriveOutages(events ?? await core.events());
  const open = openOutage(all, input.utility, input.placeId);
  if (open) throw new CommandError('conflict', `${open.id} is already open for ${UTILITIES[input.utility].toLowerCase()} at ${i.nameOf(input.placeId)}, since ${open.startedAt}. End it first, or record the outage at another place.`, { existing: open.id });
  // An outage entered later may not reach back into one already recorded for the same utility
  // and place: the same hours would be counted twice (19 Nov).
  if (input.startedMinutesAgo) {
    const at = fromMs(core, from) - input.startedMinutesAgo * MIN;
    const before = [...all.values()].filter((o) => o.utility === input.utility && o.placeId === input.placeId && o.endedAt && Date.parse(o.endedAt) > at).sort((a, b) => (a.endedAt < b.endedAt ? 1 : -1))[0];
    if (before) throw new CommandError('conflict', `${before.id} already records ${UTILITIES[input.utility].toLowerCase()} off at ${i.nameOf(input.placeId)} until ${before.endedAt}. This outage cannot start before that one ended: pick a later start.`, { existing: before.id, endedAt: before.endedAt });
  }
}
// The standby pick is for power only (ospeli/ospeli#152 facilities 1).
function standbyFits(o, input) {
  if (input.standby && o.utility !== 'power') throw new CommandError('invalid-input', `standby is asked only when a power outage ends; ${o.id} is ${UTILITIES[o.utility].toLowerCase()}. Leave standby out.`);
  return o;
}
async function findOutage(core, outageId, events) {
  const o = deriveOutages(events ?? await core.events()).get(outageId);
  if (!o) throw new CommandError('not-found', 'No outage with that id. ospeli_facilities_overview lists the open outages.');
  if (o.endedAt) throw new CommandError('conflict', `${o.id} has already ended.`, { endedAt: o.endedAt });
  return o;
}

// ---- the waste log ----
async function checkWaste(core, input, events, info, from) {
  const i = info ?? await siteInfo(core);
  if (!i.places.has(input.placeId)) throw new CommandError('not-found', 'placeId must be a site, building or department of this site, for example bld-main-a. ospeli_facilities_overview lists them under choices.wastePlaces.');
  if (input.outcome === 'collected') {
    if (input.reason != null) throw new CommandError('invalid-input', 'A collection takes containers, not reason. reason is for a missed collection only.');
    if (input.containers == null) throw new CommandError('invalid-input', `A collection needs containers: ${WASTE_CONTAINERS.join(', ')} (20 means 20 or more).`);
  } else {
    if (input.containers != null) throw new CommandError('invalid-input', 'A missed collection takes reason, not containers: nothing was collected.');
    if (input.reason == null) throw new CommandError('invalid-input', `A missed collection needs reason: ${Object.entries(WASTE_REASONS).map(([k, v]) => `${k} (${v})`).join(', ')}.`);
  }
  const at = fromMs(core, from) - (input.minutesAgo || 0) * MIN;
  const recent = deriveWaste(events ?? await core.events({ type: 'facilities.waste-recorded' })).filter((w) => w.placeId === input.placeId && w.stream === input.stream && w.outcome === input.outcome
    && (w.containers ?? null) === (input.containers ?? null) && (w.reason ?? null) === (input.reason ?? null) && Math.abs(at - Date.parse(w.at)) < DOUBLE_TAP).at(-1);
  if (recent) throw new CommandError('conflict', `Already saved: ${recent.id} with the same picks was saved a few minutes ago. No second record was saved.`, { existing: recent.id });
}

// The places a waste pick offers as big tiles (issue #155 point 10): every place when there are 4 or
// fewer; otherwise up to 4 with the most waste records in the last 28 days, most first. Read from the
// log; nothing new is stored. Any other place stays in the full list.
function wasteOften(waste, places, t) {
  if (places.length <= 4) return places.map((p) => p.id);
  const n = new Map();
  for (const w of waste) if (Date.parse(w.at) > t - 28 * DAY && Date.parse(w.at) <= t) n.set(w.placeId, (n.get(w.placeId) || 0) + 1);
  return places.filter((p) => n.has(p.id)).sort((a, b) => n.get(b.id) - n.get(a.id) || (a.name < b.name ? -1 : 1)).slice(0, 4).map((p) => p.id);
}

// The pick lists a screen needs: the plant assets of each kind, the places of each place check
// (the scheduled ones, or every building when none is scheduled), and the places an outage can be at.
function choices(info) {
  const byType = (t) => [...info.places.values()].filter((p) => p.type === t).map((p) => ({ id: p.id, name: currentWords(p.name), type: p.type }));
  const out = { assets: {}, places: {}, outagePlaces: [...byType('site'), ...byType('building'), ...byType('department')] };
  out.wastePlaces = out.outagePlaces;
  for (const [k, v] of Object.entries(CHECK_KINDS)) {
    if (v.target === 'asset') out.assets[k] = info.assets.filter((a) => a.kind === v.assetKind).map((a) => ({ id: a.id, name: currentWords(a.name) }));
    else {
      const sched = info.targets.filter((t) => t.checkKind === k).map((t) => t.targetId);
      out.places[k] = (sched.length ? sched.map((x) => info.places.get(x)) : [...info.places.values()].filter((p) => p.type === 'building')).map((p) => ({ id: p.id, name: currentWords(p.name) }));
    }
  }
  return out;
}

// The on-load row's 4-week block (its own fixed period, issue #155 point 6): its dates, and the block
// the last on-load test counted in. Words only; how the periods are measured is unchanged.
function loadBlockText(s, off) {
  const span = (k) => { const b = slotBounds(k, s.everyDays, off); return `${dayText(b.start, off)} to ${dueDayText(b.due, off)}`; };
  const cur = slotIndex(Date.parse(s.periodStart), s.everyDays, off);
  const words = `This ${s.everyDays / 7}-week block: ${span(cur)}.`;
  if (!s.last) return `${words} No on-load test recorded yet.`;
  const k = slotIndex(Date.parse(s.last.at), s.everyDays, off);
  return `${words} The last on-load test counted in ${k === cur ? 'this block' : `the block ${span(k)}`}.`;
}

// ---- the overview: due and missed checks, open outages, measures and the guide in one read ----
async function overview(core, input, wards = null) {
  const now = core.now();
  const t = Date.parse(now);
  const days = input.days ?? 30;
  const since = new Date(t - days * DAY).toISOString();
  const [events, info] = await Promise.all([core.events(), siteInfo(core)]);
  const off = info.offsetMinutes;
  const checks = deriveChecks(events);
  const outages = deriveOutages(events);
  // The schedule also reads each on-load generator test as the on-load row's check (scheduleChecks).
  // A check never recorded starts where the measures start (ospeli/ospeli#140): the first check in
  // this device's log, or with no check at all, the measure's window (the on-load window is then
  // empty, as its measure says; other checks use this read's window, as generator tests do).
  const firstLogCheck = checks.length ? checks[0].at : null;
  const status = checkStatus(scheduleChecks(checks), info.targets, { now, offsetMinutes: off, logStart: firstLogCheck,
    since: (tg) => (tg.checkKind === 'generator-load-test' ? t : Date.parse(since)) });
  const lastOut = (c) => (c ? { id: c.id, at: c.at, words: checkWords(c), atText: whenText(Date.parse(c.at), off), ...(c.checkKind.startsWith('generator') ? { load: c.load || null } : {}) } : null);
  const rows = status.map((s) => ({
    checkKind: s.checkKind, checkName: scheduleKindName(s.checkKind), targetId: s.targetId, targetName: info.nameOf(s.targetId), everyDays: s.everyDays,
    everyText: s.checkKind === 'generator-test' ? `${everyText(s.everyDays)}, on or off load` : everyText(s.everyDays),
    status: s.status, dueBy: s.dueBy, dueText: `Due by the end of ${dueDayText(Date.parse(s.dueBy), off)}`,
    overdueSince: s.overdueSince, overdueText: s.overdueSince ? `Missed: no check since ${s.last ? dayText(Date.parse(s.last.at), off) : 'the start'}; due by the end of ${dueDayText(Date.parse(s.overdueSince), off)}` : null,
    missedPeriods: s.missedPeriods, last: lastOut(s.last), lastFailed: s.last?.result === 'fail', problem: checkProblem(s.last),
    ...(s.checkKind === 'generator-load-test' ? { blockText: loadBlockText(s, off) } : {}),
  }));
  const problems = problemChecks(checks).map(({ check: c, problem }) => ({
    checkKind: c.checkKind, checkName: CHECK_KINDS[c.checkKind].name, targetId: c.targetId, targetName: info.nameOf(c.targetId), problem,
    last: lastOut(c), text: c.load === 'on-load'
      ? `${problem.words} on load: ${whenText(Date.parse(c.at), off)}. In this list until a test on load passes; a pass off load does not clear it.`
      : `${problem.words}: ${whenText(Date.parse(c.at), off)}. In this list until a later check is normal.`,
    ...(c.checkKind === 'gas-check' ? { procedure: GAS_FIRST } : {}),
  }));
  const rank = { overdue: 0, due: 1, done: 2 };
  rows.sort((a, b) => rank[a.status] - rank[b.status] || Date.parse(a.dueBy) - Date.parse(b.dueBy) || (a.targetName < b.targetName ? -1 : 1));
  const open = [...outages.values()].filter((o) => !o.endedAt).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)).map((o) => ({ ...outageOut(o, info, now), startedText: whenText(Date.parse(o.startedAt), off) }));
  const month = monthBounds(t, off);
  const hours = outageHours(outages, { since: new Date(month.start).toISOString(), until: now });
  const byMin = hours.byUtility.map((r) => ({ ...r, minutes: Math.round(r.hours * 60), plannedMinutes: Math.round(r.plannedHours * 60) }));
  // Generator tests: the last `days` days, but never before the first check in this device's log,
  // the same start as the on-load measure below (ospeli/ospeli#140). No check at all: all of it.
  const genStart = measureStart(checks, Date.parse(since));
  const genSince = new Date(genStart).toISOString();
  // A period with no test that began before the first check in the log is left out and counted
  // apart (ospeli/ospeli#248): it was only partly watched. With no check at all, nothing is left out.
  const logStart = checks.length ? checks[0].at : null;
  const gen = plannedChecksDone(checks, { since: genSince, until: now, targets: info.targets, offsetMinutes: off, checkKind: 'generator-test', logStart });
  // On-load tests: the last 84 days, but never before the first check in this device's log (weeks
  // from before the log began are not counted as missed).
  const firstCheck = checks.length ? Date.parse(checks[0].at) : t;
  const loadSince = new Date(Math.max(t - LOAD_TEST_DAYS * DAY, firstCheck)).toISOString();
  const loadKpi = loadTestsDone(checks, { since: loadSince, until: now, targets: info.targets, offsetMinutes: off, logStart });
  const waste = deriveWaste(events);
  const ch = choices(info);
  ch.wasteOften = wasteOften(waste, ch.wastePlaces, t);
  const monthSince = new Date(month.start).toISOString();
  const share = wasteMissedShare(waste, { since: monthSince, until: now });
  const cont = wasteContainers(waste, { since: monthSince, until: now });
  const waiting = wasteMissedWaiting(waste, { now }).map((w) => ({ ...wasteOut(w, info), atText: whenText(Date.parse(w.at), off),
    text: `Recorded missed ${whenText(Date.parse(w.at), off)} (${WASTE_REASONS[w.reason]}). In this list until a collection of ${WASTE_STREAMS[w.stream].toLowerCase()} waste there is recorded.` }));
  // The last full month beside the month so far (ospeli/ospeli#216 point 3): on the 1st the month
  // so far is a few hours old, so the month before is shown too, counted the same way.
  const prev = monthBounds(month.start - 1, off);
  const facEvents = events.filter((e) => e.type.startsWith('facilities.'));
  const firstAt = facEvents.length ? Date.parse(facEvents[0].at) : t;
  const prevSince = new Date(prev.start).toISOString(); const prevUntil = new Date(prev.end).toISOString();
  const prevHours = outageHours(outages, { since: prevSince, until: prevUntil });
  const prevShare = wasteMissedShare(waste, { since: prevSince, until: prevUntil });
  const prevCont = wasteContainers(waste, { since: prevSince, until: prevUntil });
  const lastMonth = { month: prev.name, since: prevSince, until: prevUntil,
    outageMinutes: prevHours.byUtility.reduce((n, r) => n + Math.round(r.hours * 60), 0),
    plannedMinutes: prevHours.byUtility.reduce((n, r) => n + Math.round(r.plannedHours * 60), 0),
    waste: { containers: prevCont.value, missed: prevShare.numerator, recorded: prevShare.denominator },
    ...(firstAt > prev.start ? { from: dayText(firstAt, off) } : {}) };
  const streamRows = Object.entries(WASTE_STREAMS).map(([id, name]) => {
    const a = share.byStream.find((x) => x.id === id); const b = cont.byStream.find((x) => x.id === id);
    return { id, name, containers: b.containers, collections: b.collections, missed: a.missed, recorded: a.recorded };
  });
  const kpiValues = {
    'generator-test-compliance': { value: gen.value, numerator: gen.numerator, denominator: gen.denominator, n: gen.n, passed: gen.numerator - gen.failed, failed: gen.failed,
      missed: gen.missed.map((m) => ({ ...m, targetName: info.nameOf(m.targetId), dueText: dueDayText(Date.parse(m.due), off) })),
      period: { since: genSince, until: now, days, beforeLog: gen.beforeLog, ...(genStart > Date.parse(since) ? { startsText: dayText(genStart, off) } : {}) } },
    // Each utility is rounded to whole minutes once and the total is their sum, so the lines under the
    // total always add up to it (ospeli/ospeli#140); hours are those minutes over 60, the total to one decimal.
    'utility-outage-hours': { value: Math.round(byMin.reduce((n, r) => n + r.minutes, 0) / 6) / 10, minutes: byMin.reduce((n, r) => n + r.minutes, 0), numerator: null, denominator: null, n: hours.n,
      plannedHours: Math.round(byMin.reduce((n, r) => n + r.plannedMinutes, 0) / 6) / 10, plannedMinutes: byMin.reduce((n, r) => n + r.plannedMinutes, 0),
      breakdown: byMin.map((r) => ({ id: r.id, name: r.name, hours: r.minutes / 60, minutes: r.minutes, plannedHours: r.plannedMinutes / 60, plannedMinutes: r.plannedMinutes, outages: r.outages, open: r.open,
        ...(r.standby ? { standby: splitMinutes(r.minutes, r.standby) } : {}) })),
      period: { since: new Date(month.start).toISOString(), until: now, month: month.name } },
    'generator-load-test-compliance': { value: loadKpi.value, numerator: loadKpi.numerator, denominator: loadKpi.denominator, n: loadKpi.n, passed: loadKpi.numerator - loadKpi.failed, failed: loadKpi.failed,
      missed: loadKpi.missed.map((m) => ({ ...m, targetName: info.nameOf(m.targetId), dueText: dueDayText(Date.parse(m.due), off) })),
      period: { since: loadSince, until: now, days: Math.round((t - Date.parse(loadSince)) / DAY), startsText: dayText(Date.parse(loadSince), off), beforeLog: loadKpi.beforeLog } },
    'waste-missed-share': { value: share.value, numerator: share.numerator, denominator: share.denominator, n: share.n,
      byStream: share.byStream.filter((x) => x.recorded), period: { since: monthSince, until: now, month: month.name } },
    'waste-containers': { value: cont.value, numerator: null, denominator: null, n: cont.n,
      byStream: cont.byStream.filter((x) => x.collections), period: { since: monthSince, until: now, month: month.name } },
  };
  const kpis = KPIS.map((k) => {
    const v = kpiValues[k.id];
    const base = { id: k.id, name: k.name, unit: k.unit, value: v.value, numerator: v.numerator, denominator: v.denominator, n: v.n, period: v.period, targetText: k.targetText, ...(k.evidence ? { evidence: k.evidence } : {}) };
    return input.format === 'short' ? base : { ...base, ...(v.failed != null ? { passed: v.passed, failed: v.failed, missed: v.missed } : {}), ...(v.breakdown ? { breakdown: v.breakdown, minutes: v.minutes, plannedHours: v.plannedHours, plannedMinutes: v.plannedMinutes } : {}),
      ...(v.byStream ? { byStream: v.byStream } : {}),
      definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source };
  });
  const levels = levelsNow(events);
  const readings = latestReadings(checks).map((c) => {
    const set = c.checkKind === 'fuel-level' ? levels.fuelPct : levels.waterPct;
    return { checkKind: c.checkKind, targetId: c.targetId, targetName: info.nameOf(c.targetId), levelPct: c.levelPct, at: c.at, atText: whenText(Date.parse(c.at), off), setPct: set, below: c.levelPct < set };
  });
  const on = guideOn(events);
  const suggestions = on ? [
    ...ruleLowLevel(latestReadings(checks), levels, { nameOf: info.nameOf, offsetMinutes: off }),
    ...ruleRepeatFaults(events, { assets: info.assetById, now, nameOf: info.nameOf, wards, isWard: info.isWard }),
    ...ruleRepeatFailedTests(checks, { now, nameOf: info.nameOf, offsetMinutes: off }),
  ] : [];
  return {
    asOf: now, synthetic: await synth(core), offsetMinutes: off,
    // Missed waste collections come after the existing items (slice 2).
    attention: { overdue: rows.filter((r) => r.status === 'overdue'), problems, openOutages: open, wasteMissed: waiting },
    checks: rows, readings, kpis, readOnly: READ_ONLY.map((x) => ({ ...x })), planned: PLANNED.map((x) => ({ ...x })),
    levels: { fuelPct: levels.fuelPct, waterPct: levels.waterPct, setAt: levels.setAt, text: `Fuel ${levels.fuelPct} %, stored water ${levels.waterPct} % (example setting, not a standard; set by this site)`, evidence: LEVELS_EVIDENCE },
    schedule: { note: SCHEDULE_NOTE, items: SCHEDULE.map((s) => ({ ...s })) },
    choices: ch,
    lastMonth,
    waste: { month: month.name, recorded: share.denominator, missed: share.numerator, containers: cont.value, byStream: streamRows, missedWaiting: waiting,
      streams: { ...WASTE_STREAMS }, containerPicks: [...WASTE_CONTAINERS], reasons: { ...WASTE_REASONS }, note: WASTE_NOT_FOR },
    loadNote: LOAD_NOT_FOR,
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    note: NOT_FOR,
  };
}

const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was due in the period.' },
  numerator: { type: ['number', 'null'] }, denominator: { type: ['number', 'null'] }, n: { type: 'integer' }, period: { type: 'object' }, targetText: { type: 'string' },
  evidence: { type: 'string', description: 'How strong the published evidence behind the measure is, in plain words. Generator tests: weak.' },
  passed: { type: 'integer', description: 'Generator measures only: test periods done with a passed test, its own figure beside the share done (passed + failed = numerator). The share counts tests carried out; this says how many passed.' },
  failed: { type: 'integer', description: 'Generator test periods done with a failed test (counted as done).' }, missed: { type: 'array', description: 'Periods that ended with no test.' },
  breakdown: { type: 'array', description: 'Outage time by utility, with planned shutdowns apart: minutes (whole) and hours (those minutes over 60). The lines add up to the total minutes. Power also has standby: carriedMinutes (the standby supply carried the load), partlyMinutes, noSupplyMinutes (standby did not carry it, or there is none here) and notSaidMinutes (not picked, or still open), which add up to its minutes.' }, plannedHours: { type: 'number' },
  minutes: { type: 'integer', description: 'Outage hours only: the total in whole minutes, the sum of the breakdown lines.' }, plannedMinutes: { type: 'integer' },
  byStream: { type: 'array', description: 'Waste measures only: the figure for each stream that has a record this month.' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' } } };
const SUGGESTION = { type: 'object', required: ['rule', 'id', 'text', 'why', 'basis'], properties: {
  rule: { type: 'string' }, id: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' }, basis: { type: 'string' },
  workOrders: { type: 'array', items: { type: 'string' } }, action: { type: ['object', 'null'], description: 'Always null tonight: advice only. A person decides.' } } };
const AGO = (what) => ({ type: 'integer', enum: AGO_MINUTES, description: `How many minutes ago the ${what}: ${AGO_MINUTES.join(', ')}. Leave out for now.` });

export const COMMANDS = [
  {
    name: 'ospeli_facilities_overview',
    summary: 'Utilities at a glance, in one call: what needs attention first (scheduled checks missed with no check since; the newest check failed, or a medical gas supply level picked as low or on reserve, until a later check is normal (a generator test failed on load, until a test on load passes); open outages with how long), every scheduled check with its status (done, due, overdue) and due day, the newest fuel and water readings against the site\'s levels, outage hours this month by utility, the waste log this month (containers by stream, missed collections still waiting), the measures with their definitions and sources, and the guide\'s suggestions with their reasons (empty while the guide is off). Building and plant faults are Engineering\'s work orders: use ospeli_workorders_next with team estates. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      days: { type: 'integer', minimum: 7, maximum: 90, description: 'The period for generator tests carried out on time: the last this many days. Default 30. Outage hours are always for the current month.' },
      format: FORMAT('the values without their definitions', 'each value with its definition, source and breakdown') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'attention', 'checks', 'readings', 'kpis', 'readOnly', 'planned', 'levels', 'guide', 'note'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, offsetMinutes: { type: 'integer', description: 'The site\'s offset from UTC, used for due days and months.' },
      attention: { type: 'object', required: ['overdue', 'problems', 'openOutages'], properties: { overdue: { type: 'array' }, problems: { type: 'array', description: 'Each asset or place whose newest check failed, or whose medical gas supply level was picked as low or on reserve, until a later check is normal; a generator test failed on load stays until a test on load passes. It records what was seen; it never says whether a supply is safe.' }, openOutages: { type: 'array' },
        wasteMissed: { type: 'array', description: 'Waste collections recorded as missed, each until a later collection of the same stream at the same place is recorded. Oldest first.' } } },
      checks: { type: 'array', items: { type: 'object', required: ['checkKind', 'targetId', 'targetName', 'status', 'dueBy'] } },
      readings: { type: 'array', description: 'The newest fuel and water reading of each tank, with the site\'s level and whether it is below.' },
      kpis: { type: 'array', items: KPI_OUT }, readOnly: { type: 'array' }, planned: { type: 'array' },
      levels: { type: 'object', required: ['fuelPct', 'waterPct'] }, schedule: { type: 'object' },
      choices: { type: 'object', description: 'Pick lists: the generators for each asset check, the places for each place check, and the places an outage or a waste collection can be at (sites, buildings, departments).' },
      waste: { type: 'object', description: 'The waste log this month: containers collected and collections missed of recorded, by stream; the missed collections still waiting; the pick lists. Not a consignment or tracking record.' },
      lastMonth: { type: 'object', required: ['month', 'since', 'until', 'outageMinutes', 'plannedMinutes', 'waste'], description: 'The last full month, counted the same way as this month\'s figures, so the month before can be read beside the month so far (on the 1st the month so far is only hours old): unplanned outage minutes (planned shutdowns apart) and the waste log (containers collected; collections missed of recorded). from: the day this device\'s log begins, when that is inside the month.',
        properties: { month: { type: 'string' }, since: TIME, until: TIME, outageMinutes: { type: 'integer' }, plannedMinutes: { type: 'integer' },
          waste: { type: 'object', required: ['containers', 'missed', 'recorded'], properties: { containers: { type: 'integer' }, missed: { type: 'integer' }, recorded: { type: 'integer' } } },
          from: { type: 'string' } } },
      loadNote: { type: 'string' },
      guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array', items: SUGGESTION } } },
      note: { type: 'string' } } },
    async run(core, input, { wards }) { return overview(core, input, wards); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_facilities_log_list',
    summary: 'The utilities log, newest first: checks (generator tests with their load, fuel and water readings, medical gas checks) with what was picked, outages with their utility, place, cause and length, and waste collections (collected with containers, or missed with a reason). Filter by kind (checks, outages, waste) and checkKind. Each entry records the role, never a person. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', enum: ['all', 'checks', 'outages', 'waste'], description: 'all (default), checks, outages or waste.' },
      checkKind: { ...KIND_IN, description: 'Only checks of this kind.' },
      since: { ...TIME, description: 'Only entries at or after this time.' },
      format: FORMAT('id, what, where and when only', 'every field'), limit: LIMIT(20, 500, 'entries') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'entries', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, total: TOTAL, truncated: TRUNCATED, entries: { type: 'array', items: { type: 'object', required: ['id', 'kind', 'at'] } } } },
    async run(core, input) {
      const now = core.now();
      const [events, info] = await Promise.all([core.events(), siteInfo(core)]);
      const kind = input.kind || 'all';
      const since = sameMoment(input.since);
      let list = [];
      if (kind === 'all' || kind === 'checks') list.push(...deriveChecks(events, { withUndone: true }).filter((c) => !input.checkKind || c.checkKind === input.checkKind).map((c) => checkOut(c, info)));
      if ((kind === 'all' || kind === 'outages') && !input.checkKind) list.push(...[...deriveOutages(events).values()].map((o) => outageOut(o, info, now)));
      if ((kind === 'all' || kind === 'waste') && !input.checkKind) list.push(...deriveWaste(events).map((w) => wasteOut(w, info)));
      list = list.filter((x) => !since || x.at >= since).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : (a.id < b.id ? 1 : -1)));
      const cut = page(list, input.limit, 20);
      for (const x of cut.items) x.atText = whenText(Date.parse(x.at), info.offsetMinutes);
      const short = (x) => ({ id: x.id, kind: x.kind, at: x.at, atText: x.atText, what: x.kind === 'check' ? `${x.checkName}: ${x.words}` : x.kind === 'waste' ? `Waste, ${x.words}` : `${x.utilityName} outage, ${x.causeName}${x.open ? ', still open' : ''}`, where: x.targetName || x.placeName });
      return { asOf: now, synthetic: await synth(core), total: cut.total, truncated: cut.truncated, entries: cut.items.map((x) => (input.format === 'short' ? short(x) : x)) };
    },
    example: { input: { kind: 'checks', checkKind: 'generator-test', limit: 5 } },
  },
  {
    name: 'ospeli_facilities_check_record',
    summary: 'Record a utility check, by picks only (nothing typed): a generator test (generator, pass or fail, run time, and the load it ran on: on-load or off-load; only an on-load test fills the every-4-weeks on-load row of the schedule), a fuel level (generator, per cent to the nearest 10), a stored water level (place, per cent) or a medical gas check (place, pass or fail, supply level band). A generator test or a medical gas check is recorded by the facilities technician or manager; a reading may also be taken by the facilities assistant. A failed generator test does not open a work order: report it with ospeli_workorders_report_fault (fault "Generator test fault"). A gas check records what was seen after the site\'s own procedure; it never says a supply is safe. People only: every check here (generator test, fuel level, stored water level, medical gas check) is something a person looked at, at the plant, so an agent\'s call is refused and nothing is queued.',
    kind: 'write', roles: LOGGERS, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['checkKind'], properties: {
      checkKind: KIND_IN,
      assetId: { ...ID, description: 'For generator-test and fuel-level: the generator, for example asset-generator-1.' },
      placeId: { ...ID, description: 'For water-level and gas-check: the place of the tank or gas plant, for example bld-main-plant.' },
      result: { type: 'string', enum: Object.keys(RESULTS), description: 'For generator-test and gas-check: pass or fail.' },
      runMinutes: { type: 'integer', enum: RUN_MINUTES, description: 'For generator-test: how long it ran, 15, 30 or 60 (60 means 60 minutes or more).' },
      levelPct: { type: 'integer', enum: LEVELS, description: 'For fuel-level and water-level: the gauge reading to the nearest 10 per cent, 0 to 100.' },
      levelBand: { type: 'string', enum: Object.keys(GAS_BANDS), description: `For gas-check: the main supply's level band: ${Object.entries(GAS_BANDS).map(([k, v]) => `${k} (${v})`).join(', ')}.` },
      load: { type: 'string', enum: Object.keys(LOADS), description: `For generator-test only: ${Object.entries(LOADS).map(([k, v]) => `${k} (${v})`).join(', ')}. What the technician saw; it does not say the load was enough. Left out: load not recorded, which never counts as on load.` } } },
    output: { type: 'object', required: ['status'], properties: {
      status: WRITE_STATUS, checkId: CHECK_ID, checkName: { type: 'string' }, words: { type: 'string' },
      reportFault: { type: ['object', 'null'], description: 'After a failed generator test: the fault report a person may send with ospeli_workorders_report_fault (pick a priority first).' },
      events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    target: (input) => ({ id: `${input.checkKind}:${input.assetId || input.placeId || ''}`, word: 'check' }),
    async precheck(core, input, { actor }) { await checkCheck(core, input, actor); },
    async run(core, input, { actor }) {
      let checkId = null;
      const info = await siteInfo(core);
      const recs = await core.appendChecked(async (events) => {
        await checkCheck(core, input, actor, events, info);
        checkId = nextCheckId(events);
        const data = { checkKind: input.checkKind, ...(input.assetId ? { assetId: input.assetId } : { placeId: input.placeId }) };
        for (const f of ['result', 'runMinutes', 'levelPct', 'levelBand', 'load']) if (input[f] != null) data[f] = input[f];
        return [{ type: 'facilities.check-recorded', subject: checkId, actorRole: actor.role, at: core.now(), data }];
      });
      const c = deriveChecks(recs).find((x) => x.id === checkId) || { ...input };
      await core.recordAs(actor, 'facilities.check-recorded', checkId, { checkKind: input.checkKind, targetId: input.assetId || input.placeId, ...(input.result ? { result: input.result } : {}), ...(input.load ? { load: input.load } : {}) });
      const fault = 'Generator test fault';
      const a = info.assetById.get(input.assetId);
      const reportFault = input.checkKind === 'generator-test' && input.result === 'fail' && a && faultsFor(a.kind).includes(fault)
        ? { command: 'ospeli_workorders_report_fault', input: { assetId: a.id, fault }, needs: 'priority (urgent, high or routine), picked by a person' } : null;
      return { status: 'done', checkId, checkName: CHECK_KINDS[input.checkKind].name, words: checkWords(c, false), reportFault, events: recs.map((r) => r.seq) };
    },
    example: { input: { checkKind: 'generator-test', assetId: 'asset-generator-1', result: 'pass', runMinutes: 30, load: 'on-load' } },
  },
  // ospeli/ospeli#216 point 2: a reading saved by a slip stayed the newest until someone logged
  // another. A person may undo a check for a few minutes; the undo is an event of its own and the
  // check stays in the log as it was. People only: an agent did not see the gauge.
  {
    name: 'ospeli_facilities_check_undo',
    summary: `Undo a check saved by a slip (a wrong reading, the wrong generator or place, a tap by mistake), within ${CHECK_UNDO_MINUTES} minutes of saving it (an example setting), with a reason from the list. The newest reading, the schedule, the guide and the measures then read the log without it; the check and the undo both stay in the log (the log list shows it marked undone) and nothing is edited in place. Undone by a role that may record that kind of check. After the time, log a new check instead. People only: an agent's call is refused and nothing is queued.`,
    kind: 'write', roles: LOGGERS, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['checkId', 'reason'], properties: {
      checkId: { ...CHECK_ID, description: 'The check to undo, for example chk-00042: the checkId that ospeli_facilities_check_record returned.' },
      reason: { type: 'string', enum: CHECK_UNDO_REASONS, description: `Why it is undone: ${CHECK_UNDO_REASONS.join(', ')}.` } } },
    output: { type: 'object', required: ['status'], properties: {
      status: WRITE_STATUS, checkId: CHECK_ID, checkName: { type: 'string' }, words: { type: 'string', description: 'What the undone check said.' }, events: EVENT_SEQS } },
    target: (input) => ({ id: input.checkId, word: 'check' }),
    async precheck(core, input, { actor }) { await checkUndo(core, input, actor); },
    async run(core, input, { actor }) {
      let c = null;
      const recs = await core.appendChecked(async (events) => {
        c = await checkUndo(core, input, actor, events);
        return [{ type: 'facilities.check-undone', subject: c.id, actorRole: actor.role, at: core.now(), data: { reason: input.reason } }];
      });
      await core.recordAs(actor, 'facilities.check-undone', c.id, { checkKind: c.checkKind, targetId: c.targetId, reason: input.reason });
      return { status: 'done', checkId: c.id, checkName: CHECK_KINDS[c.checkKind].name, words: checkWords(c, false), events: recs.map((r) => r.seq) };
    },
    example: { input: { checkId: 'chk-00001', reason: CHECK_UNDO_REASONS[0] }, needs: `A check saved in the last ${CHECK_UNDO_MINUTES} minutes. chk-00001 is an example id: ospeli_facilities_check_record returns the checkId of a new check.` },
  },
  {
    name: 'ospeli_facilities_outage_start',
    summary: `Record that a utility supply stopped: the utility (${Object.keys(UTILITIES).join(', ')}), the site, building or department, and the cause (pick "not-known" if it is not known yet; it can be corrected when the outage ends). startedMinutesAgo records an outage noticed a little after it started. One open outage per utility and place: a second is refused and names the first. For medical gases, follow the site's medical gas procedure first; Ospeli raises no alarm and switches nothing. An agent's call becomes a proposal for a person, and only from an agent allowed on every ward of the site (the place is in no ward).`,
    kind: 'write', roles: OUTAGE_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['utility', 'placeId', 'cause'], properties: {
      utility: { type: 'string', enum: Object.keys(UTILITIES), description: `The supply that stopped: ${Object.entries(UTILITIES).map(([k, v]) => `${k} (${v})`).join(', ')}.` },
      placeId: { ...ID, description: 'The site, building or department without the supply, for example bld-main-a.' },
      cause: { type: 'string', enum: Object.keys(CAUSES), description: `${Object.entries(CAUSES).map(([k, v]) => `${k} (${v})`).join(', ')}. Planned shutdowns are counted apart from outages.` },
      startedMinutesAgo: AGO('outage started') } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, outageId: OUTAGE_ID, startedAt: TIME, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    target: (input) => ({ id: `${input.utility}:${input.placeId}`, word: 'outage' }),
    wardOf: outsideWards,
    async precheck(core, input) { await checkOutageStart(core, input); },
    async run(core, input, { actor, proposedAt }) {
      let outageId = null; let at = null;
      const info = await siteInfo(core);
      const recs = await core.appendChecked(async (events) => {
        await checkOutageStart(core, input, events, info, proposedAt);
        outageId = nextOutageId(events);
        at = new Date(fromMs(core, proposedAt) - (input.startedMinutesAgo || 0) * MIN).toISOString();
        return [{ type: 'facilities.outage-started', subject: outageId, actorRole: actor.role, at, data: { utility: input.utility, placeId: input.placeId, cause: input.cause, ...(input.startedMinutesAgo ? { backdatedMinutes: input.startedMinutesAgo } : {}) } }];
      });
      await core.recordAs(actor, 'facilities.outage-started', outageId, { utility: input.utility, placeId: input.placeId, cause: input.cause });
      return { status: 'done', outageId, startedAt: at, events: recs.map((r) => r.seq) };
    },
    example: { input: { utility: 'power', placeId: 'bld-main-a', cause: 'not-known' } },
  },
  {
    name: 'ospeli_facilities_outage_end',
    summary: 'Record that the supply is back: closes an open outage, so its length counts in the outage hours. The cause may be corrected now (for example from not-known to outside-supply). For power, standby says whether the standby supply carried the load (yes, partly, no, none-here); leave it out if not known, and it is shown as not said. endedMinutesAgo records an end noticed a little late; it never goes before the start. An outage that has already ended is refused. An agent\'s call becomes a proposal for a person, and only from an agent allowed on every ward of the site (the place is in no ward).',
    kind: 'write', roles: OUTAGE_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['outageId'], properties: {
      outageId: OUTAGE_ID,
      cause: { type: 'string', enum: Object.keys(CAUSES), description: 'The cause, if it is known now. Leave out to keep the one recorded at the start.' },
      endedMinutesAgo: AGO('supply came back'),
      standby: { type: 'string', enum: Object.keys(STANDBY), description: `Power outages only: did the standby supply carry the load? ${Object.entries(STANDBY).map(([k, v]) => `${k} (${v})`).join(', ')}. Optional; leave out if not known.` } } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, outageId: OUTAGE_ID, minutes: { type: 'integer' }, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    target: (input) => ({ id: input.outageId, word: 'outage' }),
    wardOf: outsideWards,
    async precheck(core, input) { standbyFits(await findOutage(core, input.outageId), input); },
    async run(core, input, { actor, proposedAt }) {
      let minutes = 0;
      const recs = await core.appendChecked(async (events) => {
        const o = standbyFits(await findOutage(core, input.outageId, events), input);
        const end = Math.max(Date.parse(o.startedAt), fromMs(core, proposedAt) - (input.endedMinutesAgo || 0) * MIN);
        minutes = Math.round((end - Date.parse(o.startedAt)) / MIN);
        return [{ type: 'facilities.outage-ended', subject: o.id, actorRole: actor.role, at: new Date(end).toISOString(), data: { ...(input.cause ? { cause: input.cause } : {}), ...(input.endedMinutesAgo ? { backdatedMinutes: input.endedMinutesAgo } : {}), ...(input.standby ? { standby: input.standby } : {}) } }];
      });
      await core.recordAs(actor, 'facilities.outage-ended', input.outageId, { ...(input.cause ? { cause: input.cause } : {}), ...(input.standby ? { standby: input.standby } : {}) });
      return { status: 'done', outageId: input.outageId, minutes, events: recs.map((r) => r.seq) };
    },
    example: { input: { outageId: 'out-00001', cause: 'outside-supply' }, needs: 'An open outage: ospeli_facilities_outage_start opens one, and ospeli_facilities_overview (attention.openOutages) lists the open ones with their ids.' },
  },
  {
    name: 'ospeli_facilities_waste_record',
    summary: `Record a waste collection, by picks only (nothing typed): the site, building or department, the stream (${Object.keys(WASTE_STREAMS).join(', ')}; an example list, not a standard), and either collected with how many containers, or missed with a reason. minutesAgo records a collection noticed a little later. A missed collection stays in the overview's Needs attention until a later collection of the same stream at the same place is recorded; the missed share keeps it. The same picks again within 10 minutes are refused as already saved. Not a waste consignment or tracking record: no weight, no contents, no contractor. People only: a person who was there records this; an agent's call is refused.`,
    kind: 'write', roles: LOGGERS, approval: true, witness: true, // #227: a person who was there records this
    input: { type: 'object', additionalProperties: false, required: ['placeId', 'stream', 'outcome'], properties: {
      placeId: { ...ID, description: 'The site, building or department the waste was collected from, for example bld-main-a. ospeli_facilities_overview lists them under choices.wastePlaces.' },
      stream: { type: 'string', enum: Object.keys(WASTE_STREAMS), description: `${Object.entries(WASTE_STREAMS).map(([k, v]) => `${k} (${v})`).join(', ')}.` },
      outcome: { type: 'string', enum: Object.keys(WASTE_OUTCOMES), description: 'collected (send containers) or missed (send reason).' },
      containers: { type: 'integer', enum: WASTE_CONTAINERS, description: `collected only: how many containers, ${WASTE_CONTAINERS.join(', ')} (20 means 20 or more).` },
      reason: { type: 'string', enum: Object.keys(WASTE_REASONS), description: `missed only: ${Object.entries(WASTE_REASONS).map(([k, v]) => `${k} (${v})`).join(', ')}.` },
      minutesAgo: AGO('collection happened or was missed') } },
    output: { type: 'object', required: ['status'], properties: { status: WRITE_STATUS, wasteId: WASTE_ID, at: TIME, words: { type: 'string' }, events: EVENT_SEQS, proposal: PROPOSAL_OUT } },
    target: (input) => ({ id: `${input.stream}:${input.placeId}`, word: 'waste collection' }),
    wardOf: outsideWards,
    async precheck(core, input) { await checkWaste(core, input); },
    async run(core, input, { actor, proposedAt }) {
      let wasteId = null; let at = null;
      const info = await siteInfo(core);
      const recs = await core.appendChecked(async (events) => {
        await checkWaste(core, input, events, info, proposedAt);
        wasteId = nextWasteId(events);
        at = new Date(fromMs(core, proposedAt) - (input.minutesAgo || 0) * MIN).toISOString();
        const data = { placeId: input.placeId, stream: input.stream, outcome: input.outcome,
          ...(input.outcome === 'collected' ? { containers: input.containers } : { reason: input.reason }), ...(input.minutesAgo ? { backdatedMinutes: input.minutesAgo } : {}) };
        return [{ type: 'facilities.waste-recorded', subject: wasteId, actorRole: actor.role, at, data }];
      });
      await core.recordAs(actor, 'facilities.waste-recorded', wasteId, { placeId: input.placeId, stream: input.stream, outcome: input.outcome });
      const w = deriveWaste(recs).find((x) => x.id === wasteId);
      return { status: 'done', wasteId, at, words: w ? wasteWords(w) : '', events: recs.map((r) => r.seq) };
    },
    example: { input: { placeId: 'bld-main-a', stream: 'infectious', outcome: 'collected', containers: 3 } },
  },
  {
    name: 'ospeli_facilities_levels_set',
    summary: `Set the site's levels for the guide's refill suggestion: fuel and stored water, per cent (${LEVEL_PICKS[0]} to ${LEVEL_PICKS.at(-1)}, in tens). The example starts at ${DEFAULT_LEVELS.fuelPct} % for both; it is an example setting, not a standard. People only (the facilities manager).`,
    kind: 'write', roles: MANAGER, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: {
      fuelPct: { type: 'integer', enum: LEVEL_PICKS, description: 'Suggest a fuel refill when the newest reading is below this.' },
      waterPct: { type: 'integer', enum: LEVEL_PICKS, description: 'Suggest a water refill when the newest reading is below this.' } } },
    output: { type: 'object', required: ['status', 'fuelPct', 'waterPct'], properties: { status: WRITE_STATUS, fuelPct: { type: 'integer' }, waterPct: { type: 'integer' }, events: EVENT_SEQS } },
    async precheck(core, input) {
      if (input.fuelPct == null && input.waterPct == null) throw new CommandError('invalid-input', 'Send fuelPct, waterPct or both, for example { "fuelPct": 40 }.');
      const l = levelsNow(await core.events({ type: 'facilities.levels-set' }));
      if ((input.fuelPct ?? l.fuelPct) === l.fuelPct && (input.waterPct ?? l.waterPct) === l.waterPct) throw new CommandError('conflict', `The levels are already fuel ${l.fuelPct} % and water ${l.waterPct} %.`);
    },
    async run(core, input, { actor }) {
      if (input.fuelPct == null && input.waterPct == null) throw new CommandError('invalid-input', 'Send fuelPct, waterPct or both, for example { "fuelPct": 40 }.');
      let next = null;
      const recs = await core.appendChecked(async (events) => {
        const l = levelsNow(events);
        next = { fuelPct: input.fuelPct ?? l.fuelPct, waterPct: input.waterPct ?? l.waterPct };
        if (next.fuelPct === l.fuelPct && next.waterPct === l.waterPct) throw new CommandError('conflict', `The levels are already fuel ${l.fuelPct} % and water ${l.waterPct} %.`);
        return [{ type: 'facilities.levels-set', subject: 'facilities-levels', actorRole: actor.role, at: core.now(), data: next }];
      });
      await core.recordAs(actor, 'facilities.levels-set', 'facilities-levels', next);
      return { status: 'done', ...next, events: recs.map((r) => r.seq) };
    },
    example: { input: { fuelPct: 40 } },
  },
  {
    name: 'ospeli_facilities_guide_set',
    summary: 'Switch the facilities guide on or off for this site. The guide is three fixed rules (fuel or stored water below the site\'s level; repeat leak or power faults in one place; repeat failed tests on one generator) that suggest; the facilities manager decides. With it off everything else works the same. People only.',
    kind: 'write', roles: MANAGER, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) {
      if (guideOn(await core.events({ type: 'facilities.guide-set' })) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
    },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
        return [{ type: 'facilities.guide-set', subject: 'facilities-guide', actorRole: actor.role, at: core.now(), data: { on: input.on } }];
      });
      await core.recordAs(actor, 'facilities.guide-set', 'facilities-guide', { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
];

export async function prepareExample(core, command, { run }) {
  if (command.name === 'ospeli_facilities_outage_end') {
    const made = await run('ospeli_facilities_outage_start', { utility: 'power', placeId: 'bld-main-a', cause: 'not-known' }, 'estates-tech');
    return { outageId: made.outageId };
  }
  if (command.name === 'ospeli_facilities_check_undo') { // #216: a check saved a moment ago
    const made = await run('ospeli_facilities_check_record', { checkKind: 'fuel-level', assetId: 'asset-generator-2', levelPct: 40 }, 'estates-tech');
    return { checkId: made.checkId };
  }
  return {};
}

// ---- synthetic history: thirty days of utility checks and outages ----
// Generic patterns only, entirely fictional. Weekly generator tests on both generators, one failed
// run, and Generator 2's last full week missed with no test since (so the manager has a missed check
// to see). The current week's tests are not done yet. Fuel and water readings every few days, with
// Generator 1's fuel below the example level near the end. A medical gas check most mornings, with
// one day missed. Four outages: a short power cut, a water pump fault, a planned heating shutdown and
// a water outage still open at the end.
export function seed({ r, startMs, endMs, entities }) {
  const has = (x) => entities.some((e) => e.id === x);
  const gens = entities.filter((e) => e.type === 'asset' && e.kind === 'generator').map((e) => e.id);
  const plant = 'bld-main-plant';
  if (!gens.length || !has(plant)) return [];
  const off = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const HOUR = 60 * MIN;
  const localDayStart = (t) => { const l = t + off * MIN; return l - (((l % DAY) + DAY) % DAY) - off * MIN; };
  const raw = [];
  const check = (t, data, role) => { if (t >= startMs && t < endMs) raw.push({ t, kind: 'check', data, role }); };
  // Weeks from Monday, site time (the same periods the schedule uses).
  const weekOf = (t) => { const d = new Date(t + off * MIN).getUTCDay(); return localDayStart(t) - ((d + 6) % 7) * DAY; };
  const thisWeek = weekOf(endMs);
  for (let w = weekOf(startMs); w < thisWeek; w += 7 * DAY) {
    gens.forEach((g, i) => {
      if (i === 1 && w === thisWeek - 7 * DAY) return; // Generator 2's last full week: missed
      const t = w + r.int(0, 3) * DAY + (9 + r.int(0, 3)) * HOUR + r.int(0, 59) * MIN;
      const fail = i === 0 && w === thisWeek - 14 * DAY; // one failed run, two weeks back
      check(t, { checkKind: 'generator-test', assetId: g, result: fail ? 'fail' : 'pass', runMinutes: fail ? 15 : r.pick([30, 30, 60]) }, 'estates-tech');
    });
  }
  // Fuel: every two to four days per generator, used slowly by the tests, topped up once; Generator 1 low at the end.
  gens.forEach((g, i) => {
    let level = i === 0 ? 80 : 90;
    for (let t = startMs + r.int(0, 2) * DAY; t < endMs - 2 * DAY; t += r.int(2, 4) * DAY) {
      const at = localDayStart(t) + (8 + r.int(0, 2)) * HOUR + r.int(0, 59) * MIN;
      check(at, { checkKind: 'fuel-level', assetId: g, levelPct: level }, r.chance(0.5) ? 'facilities-assistant' : 'estates-tech');
      level = level <= 60 ? 90 : level - 10;
    }
    if (i === 0) check(localDayStart(endMs - DAY) + 8 * HOUR + 20 * MIN, { checkKind: 'fuel-level', assetId: g, levelPct: 40 }, 'facilities-assistant');
  });
  // Stored water: every two to four days.
  for (let t = startMs + DAY; t < endMs - DAY; t += r.int(2, 4) * DAY) {
    check(localDayStart(t) + (8 + r.int(0, 2)) * HOUR + r.int(0, 59) * MIN, { checkKind: 'water-level', placeId: plant, levelPct: r.pick([60, 70, 70, 80, 90]) }, r.chance(0.5) ? 'facilities-assistant' : 'estates-tech');
  }
  // Medical gas plant: a check most mornings at about 08:00, one day missed.
  const missDay = localDayStart(endMs - 10 * DAY);
  for (let d = localDayStart(startMs) + DAY; d <= localDayStart(endMs); d += DAY) {
    if (d === missDay) continue;
    const at = d + 7 * HOUR + 30 * MIN + r.int(0, 50) * MIN;
    if (at >= endMs) continue;
    check(at, { checkKind: 'gas-check', placeId: plant, result: 'pass', levelBand: r.pick(['high', 'high', 'half']) }, 'estates-tech');
  }
  // Outages.
  const outages = [
    { daysBack: 22, hour: 14, minutes: 35, utility: 'power', placeId: 'bld-main-a', cause: 'outside-supply' },
    { daysBack: 12, hour: 9, minutes: 130, utility: 'water', placeId: plant, cause: 'equipment-fault' },
    { daysBack: 6, hour: 6, minutes: 180, utility: 'heating-cooling', placeId: 'bld-north-1', cause: 'planned-shutdown' },
  ].filter((o) => has(o.placeId));
  const out = [];
  raw.sort((a, b) => a.t - b.t);
  // Slice 2: each generator test gets a load, with no new random draw: the first test of each 4-week
  // on-load period (the schedule's own periods) on load, the others off load.
  const onLoadSlots = new Set();
  for (const c of raw) {
    if (c.data.checkKind !== 'generator-test') continue;
    const key = `${c.data.assetId}|${slotIndex(c.t, 28, off)}`;
    c.data.load = onLoadSlots.has(key) ? 'off-load' : 'on-load';
    onLoadSlots.add(key);
  }
  raw.forEach((c, i) => out.push({ t: c.t, type: 'facilities.check-recorded', subject: `chk-${String(i + 1).padStart(5, '0')}`, actorRole: c.role, data: c.data }));
  let n = 0;
  const outId = () => `out-${String(++n).padStart(5, '0')}`;
  for (const o of outages) {
    const s = localDayStart(endMs - o.daysBack * DAY) + o.hour * HOUR + r.int(0, 40) * MIN;
    const idOut = outId();
    out.push({ t: s, type: 'facilities.outage-started', subject: idOut, actorRole: 'estates-tech', data: { utility: o.utility, placeId: o.placeId, cause: o.cause === 'planned-shutdown' ? o.cause : 'not-known' } });
    // The short power cut: the standby supply carried the load (ospeli/ospeli#152 facilities 1).
    out.push({ t: s + o.minutes * MIN, type: 'facilities.outage-ended', subject: idOut, actorRole: 'estates-tech', data: { cause: o.cause, ...(o.utility === 'power' ? { standby: 'yes' } : {}) } });
  }
  if (has('bld-main-b')) out.push({ t: endMs - 50 * MIN, type: 'facilities.outage-started', subject: outId(), actorRole: 'estates-tech', data: { utility: 'water', placeId: 'bld-main-b', cause: 'not-known' } });
  out.push(...seedWaste({ r, startMs, endMs, has, localDayStart, off }));
  return out.filter((e) => e.t < endMs && e.t >= startMs).sort((a, b) => a.t - b.t);
}

// Slice 2: thirty days of waste collections, after everything above (so no earlier random draw moves).
// Each stream is collected two or three times a week from Building A, Building B or the Clinic building;
// one missed infectious collection at Building A is collected the next day, and one missed general
// collection at the Clinic building is still waiting at the end. Generic patterns only.
const SEED_CONTAINERS = { general: [3, 4, 5, 6, 8], infectious: [1, 2, 3, 4], sharps: [1, 2], pharmaceutical: [1], chemical: [1], recycling: [2, 3, 4, 5] };
function seedWaste({ r, startMs, endMs, has, localDayStart, off }) {
  const places = ['bld-main-a', 'bld-main-b', 'bld-north-1'].filter(has);
  if (!places.length) return [];
  const HOUR = 60 * MIN;
  const raw = [];
  const weekOf = (t) => { const d = new Date(t + off * MIN).getUTCDay(); return localDayStart(t) - ((d + 6) % 7) * DAY; };
  const lastFull = localDayStart(endMs); // collections in the history end before today
  for (const stream of Object.keys(WASTE_STREAMS)) {
    for (let w = weekOf(startMs); w < endMs; w += 7 * DAY) {
      const n = r.int(2, 3); // two or three a week
      for (let i = 0; i < n; i++) {
        const day = Math.floor((i * 5) / n); // spread over Monday to Friday
        const t = w + day * DAY + (7 + r.int(0, 7)) * HOUR + r.int(0, 59) * MIN;
        const placeId = r.pick(places);
        const containers = r.pick(SEED_CONTAINERS[stream]);
        if (t >= startMs && t < lastFull) raw.push({ t, placeId, stream, outcome: 'collected', containers });
      }
    }
  }
  const out = [];
  const missedInfectious = localDayStart(endMs - 12 * DAY) + 10 * HOUR;
  if (has('bld-main-a') && missedInfectious >= startMs) {
    raw.push({ t: missedInfectious, placeId: 'bld-main-a', stream: 'infectious', outcome: 'missed', reason: 'did-not-come' });
    raw.push({ t: missedInfectious + DAY - HOUR, placeId: 'bld-main-a', stream: 'infectious', outcome: 'collected', containers: 4 });
  }
  const general = has('bld-north-1') ? 'bld-north-1' : places[0];
  const missedGeneral = localDayStart(endMs - DAY) + 9 * HOUR;
  const kept = raw.filter((x) => !(x.stream === 'general' && x.placeId === general && x.t > missedGeneral));
  if (missedGeneral >= startMs && missedGeneral < endMs) kept.push({ t: missedGeneral, placeId: general, stream: 'general', outcome: 'missed', reason: 'did-not-come' });
  kept.sort((a, b) => a.t - b.t).forEach((x, i) => out.push({ t: x.t, type: 'facilities.waste-recorded', subject: `wst-${String(i + 1).padStart(5, '0')}`, actorRole: i % 3 === 0 ? 'estates-tech' : 'facilities-assistant',
    data: { placeId: x.placeId, stream: x.stream, outcome: x.outcome, ...(x.outcome === 'collected' ? { containers: x.containers } : { reason: x.reason }) } }));
  return out;
}
