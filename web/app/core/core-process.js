// The core's process map and walk commands (ospeli_maps_*, ospeli_walks_*), one group of the command
// layer (core/command-registry.js holds the rules every command runs under). Read in when one of them is
// first needed, so a clinic's first screen does not read the walk's code (pilot-1 cold-start gate);
// core/commands.js reads every group in at once. The same commands, answers and refusals as before.
import {
  EXAMPLES as MAP_EXAMPLES, VERSIONS as MAP_VERSIONS, MAX_STEPS, MAX_MINUTES, newMap, analyse, suggest, applyChange, personalDetailIn, personNameIn, possibleNameIn, nameQuestion, NAME_ADVICE,
} from './processmap.js';
import {
  MAX_WALK_STEPS, WALK_STEP_CHIPS, WALK_ROLE_CHIPS, newWalk, walkState, walkReady, walkAllDone, sinceAt, stepStart, stepDone, isDoubleTap, clockMoved, nameLast, nameRunning, canNameRunning, undoLast, walkSteps, walkTotals, stoodSoFar,
  walkUnder, pausedSec, pauseWalk, noteWait, MAX_WAIT_NOTES, resumeWalk, setUnsure, waitShareOf, WALK_BEFORE, walkBefore, PLANNED_WAIT_RULE,
  mapStepsFromWalk, stepsInSeconds, dropStaleSeconds, suggestWalk, longestWaits, MIN_LONGEST_WAIT_SEC,
  canResume, stepResume, suggestStep, walkList, nextListIndex, listPlace, visitStartAt, listKeyFor, removeAgain, NAME_SOURCES, walkChips, WALK_DEPARTMENTS, WALK_TITLES_GENERAL,
  WALKS_AIM, WALKS_AIM_UP_TO, MAX_WALKS_PER_MAP, nextPlanIndex, skipNext, assignLast, planLeft, recordFromWalk, walkRecords, storedWalks, walkRanges, suggestWalks,
  WAIT_REASONS, WAIT_REASONS_BASIS, WAIT_REASON_MIN_SEC, setReason, reasonAsk,
  visitEndAt, confirmNames, nameStep, fromListCount, CONFIRM_MEANS, mapTitleOf, isInfoInWait,
} from './walk.js';
import { percentOf } from './durations.js';
import { inStartOrder, markInStartOrder } from './walk-order.js';
import { setHandsOn, HANDS_ON_KINDS } from './walk-hands-on.js';
import { CommandError, ALL_ROLES, TIME, LIMIT, TOTAL, TRUNCATED, page } from './kit.js';
import { roleById } from './model.js';
import { siteMinutes } from './site-clock.js';

// #445 point 5: what changed, one pick (stable keys; the words are the screen's). Kept in step with
// modules/result-data.js CHANGE_WHAT (a unit test checks both).
export const CHANGE_WHAT = { staffing: 'Staffing', 'room-layout': 'Room or layout', 'step-order': 'Order of steps', equipment: 'Equipment', 'booking-times': 'Booking times', other: 'Something else' };
export const CHANGE_EXPECT = { shorter: 'Shorter', longer: 'Longer', 'not-sure': 'Not sure' };
const CHANGE_WHAT_WORDS = Object.entries(CHANGE_WHAT).map(([k, w]) => `${k} (${w})`).join(', ');
// The stored record as ospeli_maps_get returns it: known keys only, each checked, the role's name added.
function markOut(mk) {
  return { at: mk.at, ...(typeof mk.role === 'string' && roleById(mk.role) ? { role: mk.role, roleName: roleById(mk.role).name } : {}),
    ...(CHANGE_WHAT[mk.what] ? { what: mk.what } : {}), ...(typeof mk.stepId === 'string' && /^map-[0-9]{3,}-s[0-9]+$/.test(mk.stepId) ? { stepId: mk.stepId } : {}),
    ...(CHANGE_EXPECT[mk.expect] ? { expect: mk.expect } : {}) };
}

// Process maps (backlog PM1): map a process step by step, see where the time goes, and try a
// change in a Proposed version beside Today. Nothing here changes how the hospital runs, but an
// agent still only proposes; a person accepts. The guide is rule-based, explainable, and has an
// off switch (ospeli_maps_guide_set, people only). Maps are kept on this device (setting "process-maps").
const MAP_ID = { type: 'string', pattern: '^map-[0-9]{3,}$', maxLength: 16, description: 'A map id from ospeli_maps_list, e.g. map-001.' };
const STEP_ID = { type: 'string', pattern: '^map-[0-9]{3,}-s[0-9]+$', maxLength: 28, description: 'A step id from ospeli_maps_get, e.g. map-001-s3.' };
// A guide suggestion's id (#61 item 1): the shape of every id the guide makes (questions, wait-map-001-s3,
// walk-wait-map-001-s3), so no typed text is queued or reaches the audit entry it is kept in.
const SUGGESTION_ID = { type: 'string', pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', minLength: 1, maxLength: 48 };
const VERSION = { type: 'string', enum: MAP_VERSIONS, description: '"today" is the process as it runs now; "proposed" is the what-if. Defaults to today.' };
const MINUTES = { type: 'integer', minimum: 0, maximum: MAX_MINUTES };
const STEP_TEXT = { type: 'string', minLength: 1, maxLength: 140 };
const REVISION = { type: 'integer', minimum: 1, description: 'The map revision the caller last saw (from ospeli_maps_get). If the map changed since, the command is refused (conflict).' };
// What a step's hands-on time was for (#331; core/walk-hands-on.js). Absent: not recorded.
const HANDS_ON = { type: 'string', enum: HANDS_ON_KINDS, description: 'On a walk: what the step\'s hands-on time was for, as the person walking marked it with one tap. helps: it helped the patient (or the item being followed) on; other: other work, such as forms or searching. Absent: not recorded (nobody marked it, or the walk was made before the split), never read as zero. Local definition, in the manner of value-added time in value stream mapping; not a standard.' };
// A note ("Mark a moment", #219) is a time-only tap: it keeps no words, so it cannot say what happened or why.
// Said to agents in every read that returns a note count (ospeli/ospeli#223 item 2, as #205 item 3 does for reasons).
const NOTE_READ = 'Never add notes up across steps or walks, and never read a note as an interruption or a cause: it says only that something happened that the person walking wanted to ask about later.';
// When each note was made (#223 item 1), where a step's taps fell (#124 item 5) and "time unsure" (#124 item 4):
// offsets in whole seconds, never a clock time. Each is optional: a walk saved before them reads as before.
const NOTED_AT = { type: 'array', items: { type: 'integer', minimum: 0 }, description: 'How far into the wait before this step each note was made, in whole seconds from the start of that wait, one per note in notedInWait. Never a clock time. Absent on walks saved before this was kept, and once the wait was changed by hand. ' + NOTE_READ };
const TAP_AT = (which) => ({ type: 'integer', description: `When this step's "${which}" tap was made, in whole seconds from the walk's start (the clock's start: an arrival tap, or "Start the walk"). Each time is the moment the person walking tapped. Never a clock time. Absent on walks saved before this was kept, and once a time was changed by hand.` });
const UNSURE = { type: 'boolean', description: 'The person walking said the times of this step may be off (a tap came late or early). The times are kept as tapped and every figure uses them; the mark only says so. Absent: not marked.' };
const MAP_STEP = {
  type: 'object', required: ['id', 'name', 'role', 'wait', 'work', 'msg', 'par'],
  properties: {
    id: STEP_ID, name: { type: 'string', description: 'What happens, in the site\'s own words.' },
    role: { type: 'string', description: 'Who does it, in the site\'s own words (a role, never a named person).' },
    wait: { ...MINUTES, description: 'Minutes waiting before this step starts.' }, work: { ...MINUTES, description: 'Hands-on minutes.' },
    msg: { type: 'boolean', description: 'The step only passes on information (a call, message or form).' },
    par: { type: 'boolean', description: 'Starts alongside the step before instead of after it.' },
    waitSec: { type: 'integer', minimum: 0, description: 'On a map made from a walk: the measured wait in seconds. Absent once the minutes were changed by hand.' },
    workSec: { type: 'integer', minimum: 0, description: 'On a map made from a walk: the measured hands-on time in seconds.' },
    interrupted: { type: 'boolean', description: 'On a walk, the work stopped before the step was finished.' },
    edited: { type: 'boolean', description: 'A measured time on this step was changed by hand.' },
    plannedWait: { type: 'boolean', description: `The wait before this step was marked by a person as planned or required. It still counts as waiting; it is left out of the longest wait. ${PLANNED_WAIT_RULE}` },
    waitNotSeenSec: { type: 'integer', minimum: 1, description: 'On a map made from a walk: seconds of the gap before this step that were not seen (the walk was paused). Not part of waitSec. The seen part is the least the wait can have been: when it is the longest it is named as "at least" that long.' },
    workNotSeenSec: { type: 'integer', minimum: 1, description: 'On a map made from a walk: seconds inside this step that were not seen (the walk was paused). Not part of workSec.' },
    interruptedWaitSec: { type: 'integer', minimum: 1, description: 'On a map made from a walk: seconds this step stood still between "Step interrupted" and carrying on. It is waiting, inside the step: part of waitSec, not of workSec. Local definition, not a standard.' },
    interruptions: { type: 'integer', minimum: 1, description: 'On a map made from a walk: how many times the work on this step stopped before it was finished.' },
    inWait: { type: 'boolean', description: 'On a map made from a walk: the person walking added this step themselves (it was not taken from a step list) and marked it as only a call, message or form. While msg is also true, the step is read as inside the wait it happened in when the longest wait is picked: the wait before it, its own length and the wait after it are one wait before the next step. Its own times and every total are unchanged. Local definition, not a standard.' },
    handsOn: HANDS_ON,
    notedInWait: { type: 'integer', minimum: 1, description: 'On a map made from a walk: how many times the person walking noted that something happened (a call, a query) during the wait before this step. A count only: no words are kept. The wait is still one wait (local definition, not a standard). ' + NOTE_READ },
    notedAtSec: NOTED_AT, startSec: TAP_AT('Step starts'), endSec: TAP_AT('Step done'), unsure: UNSURE,
    nameFrom: { type: 'string', enum: NAME_SOURCES, description: 'On a map made from a walk: where the step name came from. list means it was the step an example list offered next and the person walking did not change it: NOT confirmed by the observer. confirmed: it came from the list and the person who walked said at Finish that it matches what they saw. Absent: not recorded.' },
    roleFrom: { type: 'string', enum: NAME_SOURCES, description: 'On a map made from a walk: where the role came from. list means it only came with the list step: do not use it to say who does what. confirmed: it came with the list step and the person who walked said at Finish that it matches what they saw. Absent: not recorded.' },
    again: { type: 'boolean', description: 'On a map made from a walk: the step was done again on that visit (its own taps). Nothing is recorded about why.' },
    afterVisit: { type: 'boolean', description: 'The step happens after the patient or item has left (for example a report being signed). It is timed from the end of the visit\'s last step and is in none of the visit\'s figures: not in start to finish, waiting, hands-on or the longest wait. Local definition, not a standard.' },
  },
};
const MAP_STATS = {
  type: 'object', required: ['steps', 'elapsed', 'work', 'wait', 'handoffs'],
  properties: {
    steps: { type: 'integer' }, elapsed: { type: 'integer', description: 'Minutes from start to finish (steps that run alongside overlap).' },
    work: { type: 'integer', description: 'Hands-on minutes, summed.' }, wait: { type: 'integer', description: 'Waiting minutes, summed.' },
    handoffs: { type: 'integer', description: 'Times the role changes from one step to the next. A step whose role is not set yet (a walk step named later) is not counted on either side: local definition.' }, infoSteps: { type: 'integer' },
    workShare: { type: ['integer', 'null'], description: 'Hands-on time as a % of start to finish.' },
    biggestWaitStepId: { type: ['string', 'null'] }, roles: { type: 'array', items: { type: 'string' } },
    afterVisit: { type: 'object', description: 'Present when the map has steps marked afterVisit: how many, and their waiting and hands-on time. They are counted in steps and roles and in no other number here.', properties: { steps: { type: 'integer' }, wait: { type: 'integer' }, work: { type: 'integer' } } },
  },
};
// ospeli_maps_summary's numbers (#134): the minutes above, and on a map made from a walk the
// measured seconds as well, the same numbers the person's map screen shows.
const MAP_SUMMARY_STATS = {
  ...MAP_STATS,
  description: 'The minute fields (elapsed, work, wait) are each step rounded to whole minutes, so on a map made from a walk use the *Sec fields: they are the measured times the map screen shows.',
  properties: {
    ...MAP_STATS.properties,
    workShare: { type: ['integer', 'null'], description: 'Hands-on time as a % of start to finish. On a map made from a walk: workSec as a % of the time seen (workSec + waitSec), from the seconds.' },
    biggestWaitStepId: { type: ['string', 'null'], description: `The step with the longest wait before it. On a map made from a walk: the same step as biggestWait, by the same rule (waits under ${MIN_LONGEST_WAIT_SEC} seconds and planned waits left out; null when the device clock moved back).` },
    elapsedSec: { type: 'integer', minimum: 0, description: 'Map made from a walk only: start to finish in seconds, the headline on the map screen. Includes notSeenSec.' },
    workSec: { type: 'integer', minimum: 0, description: 'Map made from a walk only: hands-on seconds, summed.' },
    waitSec: { type: 'integer', minimum: 0, description: 'Map made from a walk only: waiting seconds, summed (planned waits included).' },
    notSeenSec: { type: 'integer', minimum: 0, description: 'Map made from a walk only: seconds the walk was paused. Neither waiting nor hands-on; inside elapsedSec.' },
    plannedWaitSec: { type: 'integer', minimum: 0, description: 'Map made from a walk only: the part of waitSec a person marked planned or required.' },
    waitShare: { type: ['integer', 'null'], description: 'Map made from a walk only: waitSec as a % of the time seen (workSec + waitSec), as on the map screen.' },
  },
};
const SUGGESTION = {
  type: 'object', required: ['id', 'kind', 'title', 'text', 'why'],
  properties: {
    id: { type: 'string' }, kind: { type: 'string', enum: ['time', 'ask'] }, title: { type: 'string' }, text: { type: 'string' },
    why: { type: 'string', description: 'The rule or data behind it, so a person can check it.' },
    basis: { type: 'string', description: 'What the rule and its threshold rest on: a named method, a local definition, or "Example setting, not a standard".' }, stepId: STEP_ID,
    tryLabel: { type: 'string' }, tryable: { type: 'boolean', description: 'ospeli_maps_try_suggestion can apply it to the Proposed version.' },
    tried: { type: 'boolean' },
  },
};
const MAP_WRITE_OUTPUT = {
  type: 'object', required: ['status'],
  properties: {
    status: { type: 'string', enum: ['done', 'proposed'] }, mapId: MAP_ID, revision: { type: 'integer' }, stepId: STEP_ID,
    proposal: { type: 'object', description: 'When an agent asked: the proposal waiting for a person.' },
  },
};
const MAP_SOURCES = [...Object.keys(MAP_EXAMPLES), 'blank'];
const MAPS_KEY = 'process-maps';
const mapStore = (v) => v || { maps: [], guideOn: true, nextId: 1 };

async function loadMap(core, mapId) {
  const store = mapStore(await core.getMeta(MAPS_KEY, null));
  const map = store.maps.find((m) => m.id === mapId);
  if (!map) {
    throw new CommandError('not-found', `No map ${mapId}. Use ospeli_maps_list to see the maps on this device${store.maps.length ? ` (for example ${store.maps[0].id})` : ''}, or ospeli_maps_create to start one.`,
      { maps: store.maps.slice(0, 20).map((m) => ({ id: m.id, title: m.title })) });
  }
  return { store, map };
}

function checkText(input) {
  for (const k of ['name', 'role', 'title']) {
    if (input[k] == null) continue;
    const what = personalDetailIn(input[k]);
    if (what) throw new CommandError('invalid-input', `${k} looks like it holds ${what}. Describe the step and the role only; never personal details.`);
    if (personNameIn(input[k], { roleField: k === 'role' })) throw new CommandError('invalid-input', `${k} looks like it names a person. ${NAME_ADVICE}`);
    if (!String(input[k]).trim()) throw new CommandError('invalid-input', `${k} cannot be empty.`);
    // A name with no title cannot be told from ordinary words, so ask once instead of refusing (issue #38).
    const maybe = input.notAName === true ? null : possibleNameIn(input[k]);
    if (maybe) throw new CommandError('invalid-input', nameQuestion(k, maybe), { confirm: 'notAName', field: k, looksLike: maybe });
  }
}
const NOT_A_NAME = { type: 'boolean', description: 'Send true only after the command asked whether the text holds a person\'s name and it does not (for example "Yellow Sticker"). Maps are shared; never use it to keep a real name.' };

// One shape for every map write: check, change the map inside the write queue, audit (ids only,
// no free text), and bump the revision.
// agents: false makes it people only; audit may be a function of the input, and auditDetail adds
// ids or numbers (never typed text) to the audit entry. checkMap(map, input) refuses before an agent's
// call is queued; mutate checks again when it is carried out.
function mapWrite({ name, summary, required = [], props, example, mutate, audit, agents = true, auditDetail = null, checkMap = null }) {
  return {
    name, summary, kind: 'write', roles: ALL_ROLES, approval: true, ...(agents === false ? { agents: false } : {}),
    input: { type: 'object', additionalProperties: false, required: ['mapId', ...required], properties: { mapId: MAP_ID, ...props, expectedRevision: REVISION } },
    output: MAP_WRITE_OUTPUT,
    check: checkText,
    async snapshot(core, input) {
      const store = mapStore(await core.getMeta(MAPS_KEY, null));
      const m = store.maps.find((x) => x.id === input.mapId);
      return { seenRevision: input.expectedRevision ?? m?.revision ?? null };
    },
    async precheck(core, input) {
      const m = mapStore(await core.getMeta(MAPS_KEY, null)).maps.find((x) => x.id === input.mapId);
      if (!m) throw new CommandError('not-found', `No map ${input.mapId}. It may have been removed.`, { fix: 'ospeli_maps_list shows the maps on this device.' });
      if (input.expectedRevision && m.revision !== input.expectedRevision) throw new CommandError('conflict', 'This map changed since you opened it. Open it again and retry.', { revision: m.revision, fix: 'Read it again with ospeli_maps_get.' });
      if (input.stepId) stepIndex(m, input.version || 'today', input.stepId); // not-found when the version has no such step
      if (checkMap) checkMap(m, input);
    },
    async run(core, input, { actor }) {
      checkText(input);
      let out = {};
      await core.updateMeta(MAPS_KEY, async (raw) => {
        const store = mapStore(raw);
        const i = store.maps.findIndex((m) => m.id === input.mapId);
        if (i < 0) throw new CommandError('not-found', `No map ${input.mapId}. It may have been removed.`, { fix: 'ospeli_maps_list shows the maps on this device.' });
        const map = JSON.parse(JSON.stringify(store.maps[i]));
        if (input.expectedRevision && map.revision !== input.expectedRevision) {
          throw new CommandError('conflict', 'This map changed since you opened it. Open it again (ospeli_maps_get) and retry.', { revision: map.revision });
        }
        out = mutate(map, input, core, actor) || {};
        dropStaleSeconds(map.today); dropStaleSeconds(map.proposed); // a measured time changed by hand is no longer measured
        map.revision += 1; map.updatedAt = core.now();
        store.maps[i] = map;
        out.revision = map.revision;
        return store;
      });
      await core.recordAs(actor, typeof audit === 'function' ? audit(input) : audit, input.mapId, { ...(out.stepId ? { stepId: out.stepId } : {}), ...(input.version ? { version: input.version } : {}), ...(input.suggestionId ? { suggestion: input.suggestionId } : {}), ...(auditDetail ? auditDetail(input) : {}) });
      return { status: 'done', mapId: input.mapId, ...out };
    },
    example: { input: { mapId: 'map-001', ...example } },
  };
}

function stepIndex(map, version, stepId) {
  const list = map[version];
  const i = list.findIndex((s) => s.id === stepId);
  if (i < 0) throw new CommandError('not-found', `No step ${stepId} in the ${version} version of this map. Step ids come from ospeli_maps_get.`);
  return i;
}

// Seconds of a walked map that were not seen (paused): inside start to finish, neither waiting nor hands-on.
// Time not seen inside the visit: a step after the visit is in none of the visit's figures.
const notSeenOf = (inSec) => { const apart = inSec.some((y) => !y.afterVisit); return inSec.reduce((n, y) => n + (apart && y.afterVisit ? 0 : (y.waitNotSeenSec || 0) + (y.workNotSeenSec || 0)), 0); };
// Start to finish of a walked map in seconds, with the time not seen inside it: the map's headline (#149).
const startToFinishSec = (list) => { const inSec = stepsInSeconds(list); return analyse(inSec).elapsed + notSeenOf(inSec); };
const mapSummary = (m) => {
  const t = analyse(m.today); const p = analyse(m.proposed);
  return { id: m.id, title: m.title, from: m.from, steps: m.today.length, elapsedToday: t.elapsed, elapsedProposed: p.elapsed, revision: m.revision, updatedAt: m.updatedAt,
    ...(m.walk ? { walk: true, elapsedSecToday: startToFinishSec(m.today), walkCount: walkRecords(m).length } : {}) };
};
// Our way now (#389), as ospeli_maps_get returns it: null when no version is agreed.
const agreedOf = (map, withSteps) => {
  const a = map.agreed;
  if (!a || !Array.isArray(a.steps) || !a.steps.length || !a.ownerRole || !a.at) return null;
  return { version: a.version, ownerRole: a.ownerRole, ownerRoleName: roleById(a.ownerRole)?.name ?? null, at: a.at, stepCount: a.steps.length, ...(withSteps ? { steps: a.steps } : {}) };
};
// The walks of a map and their ranges (issue #124 item 1). sameHour: every walk began within the same hour of the day.
const rangesOf = (map) => walkRanges(map.today, walkRecords(map));
// The times of day are minutes since the site's midnight, on a 24-hour circle (23:40 and 00:20 are 40
// minutes apart): every walk began within 60 minutes of the others when the largest gap between
// neighbouring start times leaves 60 minutes or less for all of them (#158 point 3).
const sameHourOf = (records) => {
  if (records.length < 2) return false;
  const mins = records.map((r) => siteMinutes(r.startedAt)).sort((a, b) => a - b);
  let gap = mins[0] + 1440 - mins[mins.length - 1];
  for (let i = 1; i < mins.length; i++) gap = Math.max(gap, mins[i] - mins[i - 1]);
  return 1440 - gap <= 60;
};
// A map made from one walk gets the walk's own guide: it asks, and offers no change to try.
const guideSuggestions = (map, list, version = 'today') => (map.walk
  // Two or more walks: the guide reads the range on the walks' own version; a what-if keeps the one-walk questions.
  ? (walkRecords(map).length > 1 && version === 'today' ? suggestWalks(list, rangesOf(map), { sameHour: sameHourOf(walkRecords(map)), department: map.walk.department || null }) : suggestWalk(list, { clockMoved: !!map.walk.clockMoved, department: map.walk.department || null }))
  : suggest(list));
const visibleSuggestions = (map, list, version = 'today') => guideSuggestions(map, list, version)
  .filter((sg) => !map.hidden.includes(sg.id))
  .map(({ change, ...sg }) => ({ ...sg, tryable: !!change, tried: map.tried.includes(sg.id) }));

// #61 item 2: only an id the guide gives on this map now, on Today or What if, can be hidden; a hidden
// one may be hidden again. Checked before an agent's hide is queued and again when it is carried out.
function currentSuggestion(map, input) {
  const ids = new Set(['today', 'proposed'].flatMap((v) => guideSuggestions(map, map[v], v).map((sg) => sg.id)));
  if (ids.has(input.suggestionId)) return;
  const hideable = [...ids].filter((id) => !map.hidden.includes(id));
  throw new CommandError('invalid-input', `"${input.suggestionId}" is not one of the guide's suggestions on this map now, so there is nothing to hide. Suggestions you can hide: ${hideable.join(', ') || 'none'}.`, { hideable, fix: 'ospeli_maps_suggest lists them.' });
}

const MAP_COMMANDS = [
  {
    name: 'ospeli_maps_list',
    summary: 'The process maps on this device, with steps and start-to-finish time for Today and Proposed, plus the example processes a new map can start from. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { limit: LIMIT(20, 200, 'maps') } },
    output: { type: 'object', required: ['guideOn', 'maps', 'examples', 'total', 'truncated'], properties: {
      guideOn: { type: 'boolean' }, total: TOTAL, truncated: TRUNCATED,
      maps: { type: 'array', items: { type: 'object', required: ['id', 'title', 'steps'], properties: {
        id: MAP_ID, title: { type: 'string' }, from: { type: 'string' }, steps: { type: 'integer' },
        elapsedToday: { type: 'integer' }, elapsedProposed: { type: 'integer' }, revision: { type: 'integer' }, updatedAt: TIME,
        walk: { type: 'boolean', description: 'The map was made from a walk; its times were measured, not estimated.' }, walkCount: { type: 'integer', minimum: 1, description: 'How many walks of this step list the map holds. With two or more, read ospeli_maps_get\'s range: elapsedSecToday is the first walk only.' }, elapsedSecToday: { type: 'integer', description: 'Start to finish in seconds, for a map made from a walk, with any time not seen (paused) inside it: the same figure as the map\'s headline and ospeli_maps_summary\'s elapsedSec.' } } } },
      examples: { type: 'array', items: { type: 'object', required: ['from', 'title'], properties: { from: { type: 'string' }, title: { type: 'string' } } } } } },
    async run(core, input) {
      const store = mapStore(await core.getMeta(MAPS_KEY, null));
      const cut = page(store.maps, input.limit, 20);
      return { guideOn: store.guideOn !== false, total: cut.total, truncated: cut.truncated, maps: cut.items.map(mapSummary), examples: Object.entries(MAP_EXAMPLES).map(([from, e]) => ({ from, title: e.title })) };
    },
    example: { input: {} },
  },
  {
    name: 'ospeli_maps_get',
    summary: 'One process map: its steps (Today and Proposed) and the numbers for each: start to finish, hands-on time, waiting, handoffs and the biggest wait. Use "short" for the numbers only. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, required: ['mapId'], properties: {
      mapId: MAP_ID, format: { type: 'string', enum: ['short', 'detailed'], description: 'short: numbers only; detailed (default): steps too.' } } },
    output: { type: 'object', required: ['id', 'title', 'revision', 'today', 'proposed', 'changed', 'changeAfterWalk', 'agreed'], properties: {
      id: MAP_ID, title: { type: 'string' }, start: { type: 'string' }, revision: { type: 'integer' }, changed: { type: 'boolean', description: 'Proposed differs from Today.' },
      changeAfterWalk: { type: ['integer', 'null'], minimum: 1, description: 'Set by a person (ospeli_maps_change_set): the way this process works was changed after this walk, so walks 1 to N are before and later walks after. null when no change is marked. A difference between before and after is shown, never judged: a few walks are examples, not a sample.' },
      changeMovedAt: { type: 'string', description: 'When the change mark was last moved after a walk after it already existed (#445): the Result says "Mark moved on" that day. Absent when the mark was never moved that way.' },
      changeMark: { type: 'object', required: ['at'], additionalProperties: false, description: 'The mark as a record (#445), set by a person with ospeli_maps_change_set: when it was first marked, the role that marked it, and optionally what changed, the step expected to change and the direction expected. Absent with no mark, or on a mark saved before this was recorded. An expectation, never a finding: repeat the caution and never say a change worked.',
        properties: { at: TIME, role: { type: 'string', description: 'The role that marked it, never a person.' }, roleName: { type: ['string', 'null'] },
          what: { type: 'string', enum: Object.keys(CHANGE_WHAT), description: `One of: ${CHANGE_WHAT_WORDS}.` }, stepId: STEP_ID, expect: { type: 'string', enum: Object.keys(CHANGE_EXPECT) } } },
      tried: { type: 'array', items: { type: 'string' } },
      agreed: { type: ['object', 'null'], description: 'Our way now (ospeli_maps_agree, people only): the version a person agreed as the way the team works now, with the role that owns it and the date. A copy of the steps at that moment; later edits do not move it. null when none is agreed.',
        required: ['version', 'ownerRole', 'ownerRoleName', 'at', 'stepCount'], properties: {
          version: VERSION, ownerRole: { type: 'string', description: 'The role that owns it, never a person.' }, ownerRoleName: { type: ['string', 'null'] }, at: TIME,
          stepCount: { type: 'integer', minimum: 1 }, steps: { type: 'array', description: 'detailed only: the agreed steps.', items: MAP_STEP } } },
      walk: { type: 'object', description: 'Present when the map was made from one walk (ospeli_walks_finish). One walk is one observation, not a measurement of the process.', required: ['id', 'startedAt', 'finishedAt'],
        properties: { id: { type: 'string' }, startedAt: TIME, finishedAt: TIME, clockMoved: { type: 'boolean', description: 'Present and true when a tap was stamped earlier than the tap before it: the device clock was set back during the walk, so its times cannot be relied on.' },
          notSeenSec: { type: 'integer', minimum: 1, description: 'Seconds of the walk that were not seen (the person walking paused and stepped out). Inside start to finish; neither waiting nor hands-on.' },
          guidanceSeen: { type: 'boolean', description: 'The person confirmed the before-you-walk points before the first tap. Absent on walks made before this was recorded.' },
          department: { type: 'string', enum: WALK_DEPARTMENTS, description: 'The department chosen on the device when the walk began. Absent on walks made before this was recorded.' } } },
      range: { type: 'object', description: `Present when the map was made from a walk: every walk of this step list, and the lowest and highest value across them (ospeli_walks_start with mapId adds a walk). Local definitions, not a standard: a range is lowest to highest, never an average; no percentage is given for more than one walk; totals use the walks walked to their end on a clock that did not move back; the wait before a step is compared only on walks where the step happened and the step timed just before it was the step before it on the list (a call, message or form added inside a wait is inside the next step's wait, compared from the step before the call). ${WALKS_AIM} to ${WALKS_AIM_UP_TO} walks, spread across the times of day, is the aim before reading a range (example setting); walks from other phones are added with a walk file on the Data page. A few walks are examples, not a measurement of the service.`,
        required: ['count', 'aim', 'walks', 'totals', 'steps', 'longest'], properties: {
          count: { type: 'integer' }, usable: { type: 'integer', description: 'Walks whose clock did not move back.' }, complete: { type: 'integer', description: 'Usable walks that were walked to the end of the list.' }, aim: { type: 'integer' },
          aimUpTo: { type: 'integer', description: 'The top of the aim (the aim is aim to aimUpTo walks).' }, times: { type: 'object', description: 'The times of day the walks started in on this device\'s clock (morning before 11:00, midday to 13:59, afternoon to 16:59, evening from 17:00), and those still to walk.', properties: { walked: { type: 'array', items: { type: 'string' } }, missing: { type: 'array', items: { type: 'string' } } } },
          sameHour: { type: 'boolean', description: 'true when every walk began within 60 minutes of the others\' time of day on this device\'s clock (23:40 and 00:20 are 40 minutes apart).' },
          walks: { type: 'array', items: { type: 'object', required: ['n', 'id', 'startedAt', 'elapsedSec', 'waitSec', 'workSec'], properties: {
            n: { type: 'integer' }, id: { type: 'string' }, startedAt: TIME, finishedAt: TIME, usable: { type: 'boolean' }, complete: { type: 'boolean' }, clockMoved: { type: 'boolean' }, stoppedEarly: { type: 'boolean', description: 'List steps were left when the walk was finished and were not said to be missing: left out of the totals.' },
            guidanceSeen: { type: 'boolean' }, elapsedSec: { type: 'integer' }, waitSec: { type: 'integer' }, workSec: { type: 'integer' }, notSeenSec: { type: 'integer' }, plannedWaitSec: { type: 'integer' },
            steps: { type: 'integer' }, offList: { type: 'integer', description: 'Steps timed on this walk that are not on the saved list.' },
            longest: { type: 'array', description: 'This walk\'s own longest wait or waits (ties).', items: { type: 'object', properties: { key: { type: 'string' }, name: { type: 'string' }, after: { type: 'string', description: 'Set when the step is only a call, message or form with no visit step after it: the wait is named after this step (the one before it), never by the call itself.' }, waitSec: { type: 'integer', description: 'The wait before the step. Where info is set it holds the whole wait: ownWaitSec plus the information-only steps inside it and the waits before them.' }, atLeast: { type: 'boolean' }, info: { type: 'integer', description: 'How many steps marked as only a call, message or form are read as inside this wait.' }, infoSec: { type: 'integer', description: 'Their own length together, in seconds.' }, ownWaitSec: { type: 'integer', description: 'The wait before the step as timed, without them.' } } } } } } },
          totals: { type: 'object', description: 'Lowest and highest, in seconds, over n complete walks.', properties: { elapsed: { type: 'object' }, wait: { type: 'object' }, work: { type: 'object' } } },
          steps: { type: 'array', items: { type: 'object', required: ['stepId', 'happened', 'of'], properties: { stepId: STEP_ID, happened: { type: 'integer', description: 'Usable walks on which the step was timed.' }, of: { type: 'integer' }, didNotHappen: { type: 'integer' }, again: { type: 'integer', description: 'Walks on which the step was done more than once.' }, unsureOn: { type: 'integer', minimum: 1, description: 'Walks on which the person walking marked a time of this step unsure. Those times are in the range as tapped. Absent when none.' },
            work: { type: 'object', description: '{ min, max, n } in seconds.' }, wait: { type: 'object', description: '{ min, max, n, maxAtLeast, minAtLeast } in seconds; n is the number of walks the wait could be compared on. maxAtLeast is set whenever any of those walks was paused during the wait, because the paused walk\'s true wait may be higher than every value seen; minAtLeast only when the walk or walks that gave the lowest were paused (#182 item 1).' } } } },
          longest: { type: 'array', description: 'Where each walk\'s longest wait fell, most walks first.', items: { type: 'object', properties: { stepId: { type: ['string', 'null'] }, name: { type: 'string' }, walks: { type: 'array', items: { type: 'integer' } } } } },
          longestOf: { type: 'integer' } } },
      today: { type: 'object', required: ['stats'], properties: { stats: MAP_STATS, statsSec: { type: 'object', description: 'For a map made from a walk: the same numbers in seconds, from the measured times. elapsed is the observed time (waiting plus hands-on); notSeenSec is the paused time beside it, and startToFinish (elapsed + notSeenSec) is the headline on the map, the same figure as ospeli_maps_list and ospeli_maps_summary give. waitShare is waiting as a % of the observed time. plannedWaitSec is the part of wait a person marked planned or required (still inside wait).' }, steps: { type: 'array', items: MAP_STEP } } },
      proposed: { type: 'object', required: ['stats'], properties: { stats: MAP_STATS, statsSec: { type: 'object' }, steps: { type: 'array', items: MAP_STEP } } } } },
    async run(core, input) {
      const { map } = await loadMap(core, input.mapId);
      const part = (list) => {
        const { timed, ...stats } = analyse(list);
        const inSec = stepsInSeconds(list);
        // The longest wait is named by one rule everywhere (the guide's and ospeli_maps_summary's): a planned
        // wait is left out, a wait under the floor is not named, and a walk whose clock moved back names none (#141).
        const top = map.walk ? (map.walk.clockMoved ? null : longestWaits(inSec)[0]?.id || null) : stats.biggestWaitStepId;
        stats.biggestWaitStepId = top;
        const sec = map.walk ? (({ timed: t2, ...x }) => ({ statsSec: { ...x, biggestWaitStepId: top, waitShare: waitShareOf(x.wait, x.work),
          plannedWaitSec: inSec.reduce((n, y) => n + (y.plannedWait ? y.wait || 0 : 0), 0),
          notSeenSec: notSeenOf(inSec), startToFinish: x.elapsed + notSeenOf(inSec) } }))(analyse(inSec)) : {};
        // On a walked map the minute-rounded share could read 0% beside the measured one (#149): give the measured one.
        if (sec.statsSec) stats.workShare = sec.statsSec.workShare;
        return input.format === 'short' ? { stats, ...sec } : { stats, ...sec, steps: list };
      };
      return { id: map.id, title: map.title, start: map.start, revision: map.revision, ...(map.walk ? { walk: map.walk, range: { ...rangesOf(map), sameHour: sameHourOf(walkRecords(map)) } } : {}),
        changed: JSON.stringify(map.today) !== JSON.stringify(map.proposed), tried: [...map.tried],
        // Counted with the walks in date order, as the range is (core/walk-order.js, #444).
        changeAfterWalk: Number.isInteger(map.changeAfterWalk) && map.changeAfterWalk > 0 ? markInStartOrder(storedWalks(map), map.changeAfterWalk) || null : null,
        ...(Number.isInteger(map.changeAfterWalk) && map.changeAfterWalk > 0 && map.changeMovedAt ? { changeMovedAt: map.changeMovedAt } : {}),
        ...(Number.isInteger(map.changeAfterWalk) && map.changeAfterWalk > 0 && typeof map.changeMark?.at === 'string' ? { changeMark: markOut(map.changeMark) } : {}),
        agreed: agreedOf(map, input.format !== 'short'),
        today: part(map.today), proposed: part(map.proposed) };
    },
    example: { input: { mapId: 'map-001', format: 'short' } },
  },
  {
    name: 'ospeli_maps_summary',
    summary: 'One process map in one short call: the numbers for Today and Proposed, the difference between them, the biggest wait and the guide\'s top suggestions with their reasons. Use this to answer "where does the time go in this process?". For every step use ospeli_maps_get. Read-only; suggests only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, required: ['mapId'], properties: {
      mapId: MAP_ID, version: { ...VERSION, description: 'Which version the biggest wait and the suggestions are for: "today" (default) or "proposed". ospeli_maps_try_suggestion only takes suggestion ids from "proposed".' } } },
    output: { type: 'object', required: ['id', 'title', 'revision', 'version', 'changed', 'today', 'proposed', 'difference', 'biggestWait', 'guideOn', 'suggestions', 'suggestionsTotal'], properties: {
      id: MAP_ID, title: { type: 'string' }, revision: { type: 'integer' }, version: VERSION, changed: { type: 'boolean', description: 'Proposed differs from Today.' },
      today: MAP_SUMMARY_STATS, proposed: MAP_SUMMARY_STATS,
      difference: { type: 'object', description: 'Proposed minus Today, in minutes (handoffs as a count); on a map made from a walk also in seconds. Negative means Proposed is shorter. A what-if, not a prediction.', required: ['elapsed', 'wait', 'work', 'handoffs'], properties: { elapsed: { type: 'integer' }, wait: { type: 'integer' }, work: { type: 'integer' }, handoffs: { type: 'integer' },
        elapsedSec: { type: 'integer', description: 'Map made from a walk only.' }, waitSec: { type: 'integer', description: 'Map made from a walk only.' }, workSec: { type: 'integer', description: 'Map made from a walk only.' } } },
      biggestWait: { type: ['object', 'null'], description: `The step with the longest wait before it, in the version asked for. Null when no step has a wait. On a map made from a walk it is taken from the measured seconds, as the guide does: null when no wait reaches ${MIN_LONGEST_WAIT_SEC} seconds (an example setting, not a standard) or when the device clock moved back during the walk.`, properties: {
        stepId: STEP_ID, name: { type: 'string' }, role: { type: 'string' }, wait: MINUTES, tiedWith: { type: 'array', items: STEP_ID, description: 'Map made from a walk only: present when other steps had a wait exactly as long. Their step ids, in step order.' }, waitSec: { type: 'integer', minimum: 0, description: 'On a map made from a walk: the measured wait in seconds.' }, atLeast: { type: 'boolean', description: 'Present and true when part of this wait was not seen (the walk was paused): wait and waitSec are then the least it can have been.' }, notSeenSec: { type: 'integer', minimum: 1, description: 'Seconds of this wait that were not seen.' }, shareOfElapsed: { type: ['integer', 'null'], description: 'This wait as a % of start to finish.' } } },
      guideOn: { type: 'boolean', description: 'False when a person switched the guide off: suggestions is then empty; the numbers still work.' },
      suggestions: { type: 'array', items: SUGGESTION, description: 'The first three suggestions for the version asked for.' },
      suggestionsTotal: { type: 'integer', minimum: 0 } } },
    async run(core, input) {
      const { store, map } = await loadMap(core, input.mapId);
      const version = input.version || 'today';
      // A walked map is read in its measured seconds, by the guide's own rule (#129): two waits that
      // round to the same minute must not give a different step from the guide in the same answer,
      // and a walk whose clock was set back names no wait at all. Its totals are the measured
      // seconds the map screen shows, beside the rounded minutes (#134).
      const topsOf = (list) => (map.walk.clockMoved ? [] : longestWaits(stepsInSeconds(list)));
      const stats = (list) => {
        const { timed, ...s } = analyse(list);
        if (!map.walk) return s;
        const inSec = stepsInSeconds(list); const x = analyse(inSec);
        const notSeenSec = inSec.reduce((n, y) => n + (y.waitNotSeenSec || 0) + (y.workNotSeenSec || 0), 0);
        // The two shares are of the same whole, so they add up to 100: the hands-on share is what the
        // waiting share leaves (88 + 13 was possible when each was rounded alone; 19 Nov).
        const waitShare = waitShareOf(x.wait, x.work);
        return { ...s, workShare: waitShare == null ? null : 100 - waitShare, biggestWaitStepId: topsOf(list)[0]?.id || null,
          elapsedSec: x.elapsed + notSeenSec, workSec: x.work, waitSec: x.wait, notSeenSec,
          plannedWaitSec: inSec.reduce((n, y) => n + (y.plannedWait ? y.wait || 0 : 0), 0), waitShare };
      };
      const t = stats(map.today); const p = stats(map.proposed); const mine = version === 'today' ? t : p;
      const tops = map.walk ? topsOf(map[version]) : [];
      const worst = mine.biggestWaitStepId ? map[version].find((s) => s.id === mine.biggestWaitStepId) : null;
      const share = (w) => (map.walk ? percentOf(w.waitSec ?? w.wait * 60, mine.elapsedSec) : percentOf(w.wait, mine.elapsed));
      const guideOn = store.guideOn !== false;
      const all = guideOn ? visibleSuggestions(map, map[version]) : [];
      return {
        id: map.id, title: map.title, revision: map.revision, version,
        changed: JSON.stringify(map.today) !== JSON.stringify(map.proposed), today: t, proposed: p,
        difference: { elapsed: p.elapsed - t.elapsed, wait: p.wait - t.wait, work: p.work - t.work, handoffs: p.handoffs - t.handoffs,
          ...(map.walk ? { elapsedSec: p.elapsedSec - t.elapsedSec, waitSec: p.waitSec - t.waitSec, workSec: p.workSec - t.workSec } : {}) },
        biggestWait: worst ? { stepId: worst.id, name: worst.name, role: worst.role, wait: worst.wait, ...(tops.length > 1 ? { tiedWith: tops.slice(1).map((x) => x.id) } : {}), ...(worst.waitSec != null ? { waitSec: worst.waitSec } : {}), ...(worst.waitNotSeenSec ? { atLeast: true, notSeenSec: worst.waitNotSeenSec } : {}), shareOfElapsed: share(worst) } : null,
        guideOn, suggestions: all.slice(0, 3), suggestionsTotal: all.length,
      };
    },
    example: { input: { mapId: 'map-001' } },
  },
  {
    name: 'ospeli_maps_suggest',
    summary: 'The guide\'s suggestions for one version of a map: biggest waits, steps that only pass on information, handoffs, steps that could run alongside, missing times and walk questions. Each says why. Rule-based; empty when the guide is switched off. Suggests only; changes nothing.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, required: ['mapId'], properties: { mapId: MAP_ID, version: VERSION } },
    output: { type: 'object', required: ['guideOn', 'suggestions'], properties: {
      guideOn: { type: 'boolean' }, hidden: { type: 'integer' }, suggestions: { type: 'array', items: SUGGESTION } } },
    async run(core, input) {
      const { store, map } = await loadMap(core, input.mapId);
      if (store.guideOn === false) return { guideOn: false, hidden: map.hidden.length, suggestions: [] };
      return { guideOn: true, hidden: map.hidden.length, suggestions: visibleSuggestions(map, map[input.version || 'today'], input.version || 'today') };
    },
    example: { input: { mapId: 'map-001', version: 'today' } },
  },
  {
    name: 'ospeli_maps_create',
    summary: 'Start a new process map, from one of the example processes (see ospeli_maps_list) or blank. Proposed starts as a copy of Today.',
    kind: 'write', roles: ALL_ROLES, approval: true,
    input: { type: 'object', additionalProperties: false, required: ['from'], properties: {
      from: { type: 'string', enum: MAP_SOURCES, description: 'An example process to start from, or "blank".' },
      title: { ...STEP_TEXT, description: 'The map\'s name, e.g. "Discharge from ward 3". Defaults to the example\'s title.' }, notAName: NOT_A_NAME } },
    output: MAP_WRITE_OUTPUT,
    check: checkText,
    async run(core, input, { actor }) {
      checkText(input);
      let id = null; let revision = 1;
      await core.updateMeta(MAPS_KEY, (raw) => {
        const store = mapStore(raw);
        id = `map-${String(store.nextId).padStart(3, '0')}`;
        store.nextId += 1;
        const m = newMap({ id, from: input.from, title: input.title, at: core.now(), role: actor.role });
        revision = m.revision;
        store.maps.push(m);
        return store;
      });
      await core.recordAs(actor, 'map.created', id, { from: input.from });
      return { status: 'done', mapId: id, revision };
    },
    example: { input: { from: 'discharge' } },
  },
  mapWrite({
    name: 'ospeli_maps_step_add', audit: 'map.step-added',
    summary: 'Add a step to one version of a map: what happens, who does it, minutes waiting before it and hands-on minutes. Added at the end unless a position is given.',
    required: ['name', 'role'],
    props: { version: VERSION, name: { ...STEP_TEXT, description: 'What happens, e.g. "Bed cleaned". No personal details.' },
      role: { ...STEP_TEXT, description: 'Who does it, e.g. "Housekeeping". A role, never a person\'s name.' },
      wait: { ...MINUTES, description: 'Minutes waiting before this step starts. Default 0.' }, work: { ...MINUTES, description: 'Hands-on minutes. Default 0.' },
      msg: { type: 'boolean', description: 'True if the step only passes on information.' }, par: { type: 'boolean', description: 'True if it starts alongside the step before.' },
      position: { type: 'integer', minimum: 1, description: '1 = first. Default: last.' }, notAName: NOT_A_NAME },
    example: { version: 'today', name: 'Bed cleaned', role: 'Housekeeping', wait: 30, work: 20 },
    mutate(map, input) {
      const v = input.version || 'today'; const list = map[v];
      if (list.length >= MAX_STEPS) throw new CommandError('invalid-input', `A map holds up to ${MAX_STEPS} steps. Split the process into two maps.`);
      const step = { id: `${map.id}-s${map.nextStep}`, name: input.name.trim(), role: input.role.trim(), wait: input.wait || 0, work: input.work || 0, msg: !!input.msg, par: !!input.par };
      map.nextStep += 1;
      const at = input.position ? Math.min(input.position - 1, list.length) : list.length;
      list.splice(at, 0, step);
      return { stepId: step.id };
    },
  }),
  mapWrite({
    name: 'ospeli_maps_step_update', audit: 'map.step-updated',
    summary: 'Change a step in one version of a map: its wording, who does it, its times or its flags. Only the fields given change.',
    required: ['stepId'],
    props: { version: VERSION, stepId: STEP_ID,
      name: { ...STEP_TEXT, description: 'The step\'s new name, 1 to 140 characters, for example Bed cleaned. Says what is done, never who (no names of people).' },
      role: { ...STEP_TEXT, description: 'The new role that does the step, for example Housekeeping. A role, not a person\'s name.' },
      wait: { ...MINUTES, description: 'New waiting time before the step starts, in whole minutes.' },
      work: { ...MINUTES, description: 'New working time of the step, in whole minutes.' },
      msg: { type: 'boolean', description: 'true when the step only passes on information (a call, message or form).' },
      par: { type: 'boolean', description: 'true when the step starts alongside the step before it instead of after it.' },
      afterVisit: { type: 'boolean', description: 'true to mark the step as happening after the patient or item has left, false to take the mark off. The step happens after the patient or item has left (for example a report being signed). It is timed from the end of the visit\'s last step and is in none of the visit\'s figures: not in start to finish, waiting, hands-on or the longest wait. Local definition, not a standard. The mark is a fact about the step, so it is kept on both versions of the map.' },
      plannedWait: { type: 'boolean', description: `true to mark the wait before this step as planned or required, false to take the mark off. It records what staff said, not a judgement by Ospeli. The wait still counts as waiting; it is left out of the longest wait. The mark is a fact about the step, so it is kept on both versions of the map. ${PLANNED_WAIT_RULE}` },
      notAName: NOT_A_NAME },
    example: { version: 'proposed', stepId: 'map-001-s3', wait: 60 },
    mutate(map, input) {
      const v = input.version || 'today'; const s = map[v][stepIndex(map, v, input.stepId)];
      // On a walked map, words a person changed here are the person's own: no longer "from the list" (#170, #182).
      for (const [k, from] of [['name', 'nameFrom'], ['role', 'roleFrom']]) {
        if (input[k] == null) continue;
        const text = input[k].trim();
        if (map.walk && text !== s[k]) { s[from] = 'typed'; if (k === 'name') s.typed = true; }
        s[k] = text;
      }
      for (const k of ['wait', 'work', 'msg', 'par']) if (input[k] != null) s[k] = input[k];
      if (input.afterVisit != null) {
        if (input.afterVisit && !map[v].some((y) => y.id !== s.id && !y.afterVisit)) throw new CommandError('conflict', 'A map needs at least one step of the visit itself. This is the only one.');
        for (const ver of ['today', 'proposed']) {
          const x = map[ver].find((y) => y.id === s.id);
          if (!x) continue;
          if (input.afterVisit) x.afterVisit = true; else delete x.afterVisit;
        }
      }
      if (input.plannedWait != null) {
        for (const ver of ['today', 'proposed']) {
          const x = map[ver].find((y) => y.id === s.id);
          if (!x) continue;
          if (input.plannedWait) x.plannedWait = true; else delete x.plannedWait;
        }
      }
      return { stepId: s.id };
    },
  }),
  mapWrite({
    name: 'ospeli_maps_step_move', audit: 'map.step-moved',
    summary: 'Move a step one place up or down in one version of a map.',
    required: ['stepId', 'direction'],
    props: { version: VERSION, stepId: STEP_ID, direction: { type: 'string', enum: ['up', 'down'], description: 'up: one place earlier in the process. down: one place later.' } },
    example: { version: 'proposed', stepId: 'map-001-s3', direction: 'up' },
    mutate(map, input) {
      const v = input.version || 'today'; const list = map[v]; const i = stepIndex(map, v, input.stepId);
      const j = input.direction === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= list.length) throw new CommandError('invalid-input', `Step ${input.stepId} is already ${input.direction === 'up' ? 'first' : 'last'}.`);
      [list[i], list[j]] = [list[j], list[i]];
      return { stepId: input.stepId };
    },
  }),
  mapWrite({
    name: 'ospeli_maps_step_remove', audit: 'map.step-removed',
    summary: 'Remove a step from one version of a map.',
    required: ['stepId'],
    props: { version: VERSION, stepId: STEP_ID },
    example: { version: 'proposed', stepId: 'map-001-s3' },
    mutate(map, input) {
      const v = input.version || 'today'; map[v].splice(stepIndex(map, v, input.stepId), 1);
      return { stepId: input.stepId };
    },
  }),
  mapWrite({
    name: 'ospeli_maps_try_suggestion', audit: 'map.suggestion-tried',
    summary: 'Apply one of the guide\'s suggestions (from ospeli_maps_suggest on the proposed version, where tryable is true) to the Proposed version only. Today never changes. A what-if, not a prediction.',
    required: ['suggestionId'],
    props: { suggestionId: { ...SUGGESTION_ID, description: 'The id of a tryable suggestion from ospeli_maps_suggest (version "proposed"): lower-case letters, digits and dashes.' } },
    example: { suggestionId: 'msgs' },
    mutate(map, input, core) {
      const sg = suggest(map.proposed).find((x) => x.id === input.suggestionId);
      if (!sg || !sg.change) {
        const ids = suggest(map.proposed).filter((x) => x.change).map((x) => x.id);
        throw new CommandError('invalid-input', `"${input.suggestionId}" is not a suggestion that can be tried on this map now. Try one of: ${ids.join(', ') || 'none'}.`, { tryable: ids });
      }
      map.proposed = applyChange(map.proposed, sg.change);
      if (!map.tried.includes(sg.id)) map.tried.push(sg.id);
      return {};
    },
  }),
  mapWrite({
    name: 'ospeli_maps_hide_suggestion', audit: 'map.suggestion-hidden',
    summary: 'Hide one guide suggestion on this map (not useful here). Changes no steps.',
    required: ['suggestionId'],
    props: { suggestionId: { ...SUGGESTION_ID, description: 'The guide suggestion\'s id, for example questions: lower-case letters, digits and dashes. ospeli_maps_summary lists the guide\'s suggestions with their ids.' } },
    example: { suggestionId: 'questions' },
    checkMap: currentSuggestion,
    mutate(map, input) { currentSuggestion(map, input); if (!map.hidden.includes(input.suggestionId)) map.hidden.push(input.suggestionId); return {}; },
  }),
  mapWrite({
    name: 'ospeli_maps_reset_proposed', audit: 'map.proposed-reset',
    summary: 'Throw away every change in the Proposed version: it becomes a copy of Today again, and hidden suggestions come back.',
    props: {},
    example: {},
    mutate(map) { map.proposed = JSON.parse(JSON.stringify(map.today)); map.tried = []; map.hidden = []; return {}; },
  }),
  // A map's name after the walk is finished (SIM-1, ospeli/ospeli#484): the site lead adds the site
  // ("Morning clinic visit, Main site") so two sites' maps of the same visit stay apart (#444).
  // Checked like a walk's name: never a person's name. The audit keeps the map id only, not the words.
  mapWrite({
    name: 'ospeli_maps_rename', audit: 'map.renamed', agents: false,
    summary: 'Rename a process map, for example to add the site: "Morning clinic visit, Main site". Never a person\'s name. Steps and times are not touched. A repeat walk of this map takes the new name. People only.',
    required: ['title'],
    props: { title: { ...STEP_TEXT, maxLength: 80, description: 'What the map follows, e.g. "Morning clinic visit, Main site". Never a person\'s name.' }, notAName: NOT_A_NAME },
    example: { title: 'Morning clinic visit, Main site' },
    mutate(map, input) { map.title = input.title.trim(); return {}; },
  }),
  // Before and after a change (#189 item 6): a person says "we changed how this works after walk N".
  // Walks 1 to N are before, later walks after; N may be the walk count (the next walk is the first
  // after). 0 clears it. Only the number is stored: no free text.
  mapWrite({
    name: 'ospeli_maps_change_set', audit: (input) => (input.afterWalk ? 'map.change-marked' : 'map.change-cleared'), agents: false,
    auditDetail: (input) => (input.afterWalk ? { afterWalk: input.afterWalk, ...(input.what ? { what: input.what } : {}), ...(input.stepId ? { stepId: input.stepId } : {}), ...(input.expect ? { expect: input.expect } : {}) } : {}),
    summary: `Mark that the way this process works was changed after walk N of a map made from walks, so its walks read as before (1 to N) and after (N + 1 on); 0 removes the mark. With it a person may say what changed (one pick: ${CHANGE_WHAT_WORDS}), the step they expect to change and the direction expected (shorter, longer or not sure). The date and the person's role are kept with the mark; no typed text is kept. Ospeli shows the difference; it never says whether the change worked. People only.`,
    required: ['afterWalk'],
    props: { afterWalk: { type: 'integer', minimum: 0, maximum: MAX_WALKS_PER_MAP, description: 'The last walk before the change, from 1 to the number of walks on the map (ospeli_maps_get range.count); the same number as the walk count means the next walk is the first after the change. 0 removes the mark.' },
      what: { type: 'string', enum: Object.keys(CHANGE_WHAT), description: `Optional. What changed, one pick (no free text): ${CHANGE_WHAT_WORDS}.` },
      stepId: { ...STEP_ID, description: 'Optional. The step of the map (Today) the person expects the change to move, from ospeli_maps_get.' },
      expect: { type: 'string', enum: Object.keys(CHANGE_EXPECT), description: 'Optional. The direction the person expects for that step (or the walk): shorter, longer or not-sure (Not sure). An expectation, not a finding.' } },
    example: { afterWalk: 0 },
    mutate(map, input, core, actor) {
      const walks = walkRecords(map).length;
      if (input.afterWalk > walks) {
        throw new CommandError('invalid-input', walks ? `This map has ${walks} ${walks === 1 ? 'walk' : 'walks'}: a change can be marked after walk 1 to ${walks}, or 0 to remove the mark.` : 'This map was not made from a walk, so there is no walk to mark a change after. Only 0 (no mark) is accepted.', { walks });
      }
      // N is counted with the walks in date order, as the Result lists them (#444). The walks are saved
      // in that order with it, so walk N's start is the mark's moment (core/walk-order.js).
      if (input.afterWalk && input.stepId) stepIndex(map, 'today', input.stepId); // not-found: the step must be on the map
      if (input.afterWalk && map.walks?.length) map.walks = inStartOrder(map.walks);
      // #445 point 5 (a mark is a record): moving the mark once a walk after it exists is said on the
      // Result, in Copy as text and in the CSV ("Mark moved on 14 Dec"). Only the date is kept, the
      // latest move. The screen moves a mark as "Remove the mark" then a new mark, so a removal with a
      // walk after the mark keeps the old walk number (changeCleared, no text) until the next mark.
      // A move or removal before any after walk is a correction: nothing is kept.
      const old = Number.isInteger(map.changeAfterWalk) && map.changeAfterWalk > 0 ? map.changeAfterWalk : 0;
      const was = old && walks > old ? old : !old && Number.isInteger(map.changeCleared?.afterWalk) ? map.changeCleared.afterWalk : 0;
      // The record (#445 point 5): the date and role of the first mark, kept through a move (the move
      // has its own date and audit entry), with the latest picks. A fresh mark or a correction starts anew.
      const role = typeof actor === 'string' ? actor : actor?.role;
      const kept = was ? (old ? map.changeMark : map.changeCleared?.mark) : null;
      if (input.afterWalk) {
        if (was && input.afterWalk !== was) map.changeMovedAt = core.now();
        const picks = { ...(input.what ? { what: input.what } : {}), ...(input.stepId ? { stepId: input.stepId } : {}), ...(input.expect ? { expect: input.expect } : {}) };
        // Lead read: the first date and role stay only with the picks they made; new picks are the
        // mover's, dated now. A mark saved before records were kept gets none on a move: its date is unknown.
        const same = kept && ['what', 'stepId', 'expect'].every((k) => (kept[k] || null) === (picks[k] || null));
        const mine = role && role !== 'system' ? { role } : {};
        if (was && !kept) delete map.changeMark;
        else map.changeMark = same ? { at: kept.at, ...(kept.role ? { role: kept.role } : {}), ...picks } : { at: core.now(), ...mine, ...picks };
        map.changeAfterWalk = input.afterWalk; delete map.changeCleared;
      } else {
        const rec = map.changeMark;
        delete map.changeAfterWalk; delete map.changeMovedAt; delete map.changeCleared; delete map.changeMark;
        if (old && walks > old) map.changeCleared = { afterWalk: old, at: core.now(), ...(rec ? { mark: rec } : {}) };
      }
      return {};
    },
  }),
  // Our way now (ospeli/ospeli#389): after a change is kept, a person agrees a version of the map
  // as the way the team works now. Its steps are copied (a later edit does not move it), with the
  // ROLE that owns it (from the role list, never a name) and the date (the site's clock). Agreeing
  // again replaces it. People only: Ospeli never agrees a way itself. Needs no guide and no agent.
  mapWrite({
    name: 'ospeli_maps_agree', audit: 'map.agreed', agents: false,
    auditDetail: (input) => ({ ownerRole: input.ownerRole }),
    summary: 'Agree one version of a map (Today or Proposed) as "our way now": its steps are kept as the agreed way, with the role that owns it and today\'s date. Agreeing again replaces it. People only; Ospeli never agrees a way itself.',
    required: ['version', 'ownerRole'],
    props: { version: { ...VERSION, description: 'Which version becomes our way: "today" (as it runs now) or "proposed" (the change).' },
      ownerRole: { type: 'string', enum: ALL_ROLES, description: `The ROLE that owns the agreed way, never a person: ${ALL_ROLES.join(', ')}.` } },
    example: { version: 'today', ownerRole: 'ops-manager' },
    mutate(map, input, core) {
      const steps = map[input.version];
      if (!steps.length) throw new CommandError('invalid-input', `The ${input.version === 'proposed' ? 'What if' : 'Today'} version has no steps yet. Add a step first.`); // "What if" as on the map (#182 item 25)
      map.agreed = { version: input.version, ownerRole: input.ownerRole, at: core.now(), steps: JSON.parse(JSON.stringify(steps)) };
      return {};
    },
  }),
  {
    name: 'ospeli_maps_guide_set',
    summary: 'Switch the process-map guide on or off on this device. With it off, maps, times and editing all still work. People only.',
    kind: 'write', roles: ALL_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true shows the improvement guide beside the maps; false hides it. The maps work the same either way.' } } },
    output: { type: 'object', required: ['status', 'guideOn'], properties: { status: { type: 'string', enum: ['done'] }, guideOn: { type: 'boolean' } } },
    async run(core, input, { actor }) {
      await core.updateMeta(MAPS_KEY, (raw) => ({ ...mapStore(raw), guideOn: input.on }));
      await core.recordAs(actor, input.on ? 'map.guide-on' : 'map.guide-off', null, null);
      return { status: 'done', guideOn: input.on };
    },
    example: { input: { on: false } },
  },
];

// Walk mode (backlog PM2): a person follows one patient visit or one item and taps as things
// happen. The clock time of each tap comes from this device or server (core.now()), never from
// the caller, so a time cannot be typed in. A walk holds step names and roles only: no person's
// name, no patient detail. Every write is for people only: an agent cannot watch a visit.
// Finishing a walk makes a process map whose Today version holds the measured times.
const WALKS_KEY = 'process-walks';
const walkStore = (v) => v || { walks: [], nextId: 1 };
const WALK_ID = { type: 'string', pattern: '^walk-[0-9]{3,}$', maxLength: 16, description: 'A walk id, e.g. walk-001. Leave out to mean the walk in progress on this device.' };
const REASON_IDS = WAIT_REASONS.map((r) => r.id);
const REASON_ID_WAIT = { type: 'string', enum: REASON_IDS, description: 'What the wait before this step was waiting for, as the person walking saw it (ospeli_walks_reason). Absent when none was given. One person\'s observation on one walk, not a cause.' };
const REASON_ID_STOP = { type: 'string', enum: REASON_IDS, description: 'What stopped the work on this step the last time it was interrupted, as the person walking saw it. A step interrupted again loses the earlier answer. Absent when none was given.' };
const NAME_FROM = { type: 'string', enum: NAME_SOURCES, description: 'Where the step name came from. chosen: the person tapped that step. list: it was the step the list offered next and the person did not change it, so it is NOT confirmed by the observer. typed: the person\'s own words. confirmed: it came from the list and the person who walked said at Finish that the names match what they saw on this one walk. Absent: not recorded.' };
const ROLE_FROM = { type: 'string', enum: NAME_SOURCES, description: 'Where the role came from, kept apart from the name. list: the role the example list gives that step; the person did not choose it, so do not use it to say who does what. chosen or typed: the person\'s own answer. confirmed: it came with the list step and the person who walked said at Finish that it matches what they saw. Absent: not recorded.' };
const STEP_AGAIN = { type: 'boolean', description: 'true when the step was done again on this visit: a list step timed a second time, or marked by the person. It has its own start and end taps. Nothing is recorded about why.' };
const WALK_VIEW = {
  type: 'object', required: ['id', 'title', 'status', 'state', 'startedAt', 'since', 'steps', 'totals'],
  description: 'A walk. Times are whole seconds between taps, recomputed from the stored tap times.',
  properties: {
    id: WALK_ID, title: { type: 'string' }, status: { type: 'string', enum: ['walking', 'finished', 'discarded'] },
    state: { type: 'string', enum: ['waiting', 'step', 'paused'], description: 'waiting: no step is running, waiting time is adding up. step: a step is running, hands-on time is adding up. paused: the person walking has stepped out and nothing is being counted.' },
    under: { type: 'string', enum: ['waiting', 'step'], description: 'What is under way behind a pause, and what carries on when the person is back.' },
    sinceNotSeenSec: { type: 'integer', minimum: 0, description: 'Seconds of the present wait or step that were not seen (paused), so far.' },
    waitNotes: { type: 'integer', minimum: 1, description: 'Present while waiting when something was noted in the present wait (ospeli_walks_wait_note): how many times. ' + NOTE_READ },
    waitReason: { ...REASON_ID_WAIT, description: 'Present while waiting when a reason was given for the present wait (ospeli_walks_reason of "open"). It goes with the step that starts next. One person\'s observation on one walk, not a cause.' },
    sinceStoodSec: { type: 'integer', minimum: 0, description: 'Seconds the running step stood still between an interruption and carrying on (waiting inside the step; paused time is left out, as it is already in sinceNotSeenSec). The hands-on clock is now − presentSince − sinceNotSeenSec − sinceStoodSec.' },
    guidanceSeenAt: { type: ['string', 'null'], description: 'When the person confirmed the before-you-walk points (ospeli_walks_get lists them), or null. Only a time is kept: no name, no device.' },
    ready: { type: 'boolean', description: 'true before the first tap when the step offered first is an arrival moment: the visit\'s clock will start at that tap, so nothing is being counted yet (local definition).' },
    allDone: { type: 'boolean', description: 'true when the visit is over and only ospeli_walks_finish is left: a step has ended (a moment such as the patient leaving, or the list\'s last timed step), nothing is running, interrupted or paused, and the list offers no further step. The clock stands at the visit\'s end and totals.elapsedSec no longer grows (local definition).' },
    clockFrom: { ...TIME, description: 'When the visit\'s clock started: the first tap when it was a moment (the patient arrived), otherwise when the walk was started.' },
    startedAt: { ...TIME, description: 'When the person tapped "Start the walk". Not the start of the visit\'s clock: see clockFrom.' }, finishedAt: { type: ['string', 'null'] }, since: { ...TIME, description: 'When the present wait or step began; while paused, when the pause began.' },
    presentSince: { ...TIME, description: 'When the present wait or step began, whether or not the walk is paused.' },
    mapId: { type: ['string', 'null'], description: 'The map this walk became, once finished.' },
    department: { type: 'string', enum: WALK_DEPARTMENTS, description: 'The department chosen on the device when the walk began. It picks the step and role words offered; nothing else.' },
    canResume: { type: 'boolean', description: 'true when the step that ended last was interrupted: ospeli_walks_step_start with resume: true then carries the same step on.' },
    suggest: { type: ['object', 'null'], description: 'First walk in a department with a step list: the step offered, already chosen, as the name of the step that just ended (the next one in the department\'s usual order) and the role that usually does it. An example setting on the screen only: nothing is saved until a person says so. Null when there is none.', properties: { name: { type: 'string' }, role: { type: ['string', 'null'] } } },
    clockMoved: { type: 'boolean', description: 'true when the device clock moved back during the walk: its times cannot be trusted.' },
    repeat: { type: 'object', description: 'Present on a repeat walk (ospeli_walks_start with mapId): the saved step list it follows. A step takes its name and role from the list when it is marked done.', required: ['mapId', 'walkNo', 'aim', 'list'], properties: {
      mapId: MAP_ID, walkNo: { type: 'integer', description: 'Which walk of this map this is.' }, aim: { type: 'integer' },
      list: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, name: { type: 'string' }, role: { type: 'string' }, moment: { type: 'boolean', description: 'A moment: recorded in one tap by ospeli_walks_step_start with this listStep.' }, afterVisit: { type: 'boolean', description: 'The step happens after the patient or item has left, so it is never offered as next.' }, state: { type: 'string', enum: ['timed', 'running', 'did-not-happen', 'next', 'later'] } } } },
      next: { type: ['object', 'null'], description: 'The list step that comes next, or null when the list is used up (a further step is then named like a first walk\'s).' },
      now: { type: ['object', 'null'], description: 'The list step that is running, if the running step is on the list.' },
      left: { type: 'array', description: 'List steps not timed and not marked "did not happen".', items: { type: 'object' } } } },
    steps: { type: 'array', items: { type: 'object', required: ['n', 'name', 'role', 'waitSec', 'workSec', 'named'], properties: {
      n: { type: 'integer' }, listStep: { type: 'integer', description: 'Repeat walk: the place on the saved list (from 1) this step was timed as. Absent for a step that is not on the list.' }, name: { type: 'string' }, role: { type: 'string' }, msg: { type: 'boolean' }, interrupted: { type: 'boolean' },
      waitSec: { type: 'integer', description: 'Seconds from the end of the step before (or the start of the walk) to this step starting. 0 for a first step that is a moment: the clock starts at its tap.' },
      moment: { type: 'boolean', description: 'The step is a moment (the patient arrived, the patient left, a result came back): one tap, no hands-on time. It still has the wait before it. Which list steps are moments is an example setting, not a standard.' },
      listN: { type: 'integer', description: 'First walk: the place (from 0) on the department\'s example list this step was started from. It keeps that place when it is given other words.' },
      workSec: { type: 'integer', description: 'Seconds from "step starts" to "step done", less any time not seen.' }, named: { type: 'boolean' },
      waitNotSeenSec: { type: 'integer', description: 'Seconds of the gap before this step that were not seen (paused). Not part of waitSec.' },
      workNotSeenSec: { type: 'integer', description: 'Seconds inside this step that were not seen (paused). Not part of workSec.' },
      interruptedWaitSec: { type: 'integer', description: 'Seconds the step stood still between "Step interrupted" and carrying on: waiting, inside the step. Part of waitSec, not of workSec.' },
      interruptions: { type: 'integer', description: 'How many times the work on this step stopped before it was finished.' },
      inWait: { type: 'boolean', description: 'The person added this step themselves and marked it as only a call, message or form: read as inside the wait it happened in when the longest wait is picked. Its own times are unchanged.' },
      notedInWait: { type: 'integer', minimum: 1, description: 'How many times something was noted (ospeli_walks_wait_note) during the wait before this step. A count only; the wait is one wait. ' + NOTE_READ },
      notedAtSec: NOTED_AT, unsure: UNSURE,
      handsOn: HANDS_ON,
      waitReason: REASON_ID_WAIT, stopReason: REASON_ID_STOP,
      typed: { type: 'boolean', description: 'true when the step name was typed by the person, not chosen from the words offered.' },
      nameFrom: NAME_FROM, roleFrom: ROLE_FROM, again: STEP_AGAIN, afterVisit: { type: 'boolean', description: 'The step happens after the patient or item has left (for example a report being signed). It is timed from the end of the visit\'s last step and is in none of the visit\'s figures: not in start to finish, waiting, hands-on or the longest wait. Local definition, not a standard.' } } } },
    list: { type: 'array', description: 'First walk in a department with a step list: that list, in its usual order, with what has happened to each step on this walk. An example list a site can change, not a standard, and it never forces an order: ospeli_walks_step_start with listStep starts any of them. Absent on a repeat walk (see repeat.list) and where the department has no list.', items: { type: 'object', required: ['n', 'name', 'state'], properties: {
      n: { type: 'integer' }, name: { type: 'string' }, role: { type: ['string', 'null'], description: 'The role the list gives this step: an example, kept as roleFrom "list" until a person chooses a role.' },
      state: { type: 'string', enum: ['timed', 'running', 'next', 'later'], description: 'timed: timed at least once on this walk. running: being timed now. next: the step offered next. later: not timed yet.' },
      moment: { type: 'boolean', description: 'A moment: ospeli_walks_step_start with this listStep records it in one tap, with no step left running.' },
      savedAs: { type: 'string', description: 'The words the person gave this step on this walk, when they differ from the list\'s.' },
      times: { type: 'integer', description: 'How many times the step was timed on this walk (2 or more: done again).' }, waitSec: { type: 'integer', description: 'The wait before the step, the first time it was timed.' }, workSec: { type: 'integer', description: 'Hands-on seconds, every time it was timed, added up.' },
      afterVisit: { type: 'boolean', description: 'The step usually happens after the patient or item has left, so it is never offered as next.' } } } },
    fromList: { type: 'object', description: 'How many ended steps carry a name, and a role, that came from the example list and that the person has not confirmed (see ospeli_walks_finish namesConfirmed).', properties: { names: { type: 'integer' }, roles: { type: 'integer' } } },
    askReason: { type: ['object', 'null'], description: `A question the screen may put now, never one that must be answered: of "wait" when the wait that just ended was ${WAIT_REASON_MIN_SEC} seconds or more (a local definition) and has no reason yet; of "stop" when the step that ended last was interrupted and has no reason yet. Null otherwise. Answer with ospeli_walks_reason, or not at all.`, properties: { of: { type: 'string', enum: ['wait', 'stop'] }, waitSec: { type: 'integer' } } },
    totals: { type: 'object', required: ['steps', 'workSec', 'waitSec', 'elapsedSec'], properties: { afterVisit: { type: 'object', description: 'Present when steps after the visit were timed: how many, and their waiting (from the end of the visit\'s last step) and hands-on seconds. They are counted in steps and in no other total; elapsedSec ends at the visit\'s last step once the walk is finished.', properties: { steps: { type: 'integer' }, waitSec: { type: 'integer' }, workSec: { type: 'integer' } } }, steps: { type: 'integer' }, workSec: { type: 'integer' }, waitSec: { type: 'integer' }, interruptions: { type: 'integer', description: 'Interruptions on the walk so far. Absent when there were none.' },
      notSeenSec: { type: 'integer', description: 'Seconds not seen (paused) inside the steps and waits so far: neither waiting nor hands-on.' }, elapsedSec: { type: 'integer', description: 'The whole walk, start to finish, with any time not seen inside it. 0 while the walk is ready (before an arrival moment); it stands still once walk.allDone is true.' } } },
  },
};
const WALK_WRITE_OUTPUT = { type: 'object', required: ['status', 'walk'], properties: { status: { type: 'string', enum: ['done'] }, walk: WALK_VIEW, mapId: MAP_ID, undone: { type: 'string' },
  unsureNow: { type: 'boolean', description: 'After an Undo of a "time unsure" tap (undone "unsure"): true when that step is marked unsure again, false when the mark is taken off.' } } };
// A first walk's department list with what has happened to each step so far (the tap-through sheet).
function listView(w, steps) {
  const list = walkList(w);
  if (!list) return null;
  const next = nextListIndex(w);
  const names = list.map((p) => p.name);
  return list.map((p, i) => {
    // A step keeps its place on the list when it is given other words (#199 point 3).
    const at = steps.filter((s) => listPlace(names, s) === i);
    const running = !!w.current && listPlace(names, w.current) === i;
    return { n: p.n, name: p.name, role: p.role, state: running ? 'running' : at.length ? 'timed' : i === next ? 'next' : 'later',
      ...(at.length ? { times: at.length, waitSec: Math.max(0, at[0].waitSec - (at[0].interruptedWaitSec || 0)), workSec: at.reduce((n, s) => n + s.workSec, 0), ...(at[0].name !== p.name ? { savedAs: at[0].name } : {}) } : {}),
      ...(p.moment ? { moment: true } : {}), ...(p.later ? { afterVisit: true } : {}) };
  });
}
function walkView(w, now) {
  const steps = walkSteps(w).map(({ planIndex, ...s }, i) => ({ n: i + 1, ...s, ...(planIndex != null ? { listStep: planIndex + 1 } : {}), named: !!(w.steps[i].name && w.steps[i].role) }));
  let repeat = null;
  if (w.plan) {
    const next = nextPlanIndex(w); const item = (i) => (i == null ? null : { n: i + 1, name: w.plan[i].name, role: w.plan[i].role, ...(w.plan[i].moment ? { moment: true } : {}) });
    const timed = new Set(w.steps.map((x) => x.planIndex).filter((i) => i != null)); const skipped = new Set(w.skipped || []);
    repeat = { mapId: w.repeatOf, walkNo: w.walkNo, aim: WALKS_AIM, next: item(next), now: item(w.current?.planIndex ?? null), left: planLeft(w).map((p) => ({ n: p.n, name: p.name, role: p.role })),
      list: w.plan.map((p, i) => ({ n: i + 1, name: p.name, role: p.role, ...(p.moment ? { moment: true } : {}), ...(p.afterVisit ? { afterVisit: true } : {}), state: w.current?.planIndex === i ? 'running' : timed.has(i) ? 'timed' : skipped.has(i) ? 'did-not-happen' : i === next ? 'next' : 'later' })) };
  }
  // The present wait or step began at the last tap that was not a pause; paused time inside it is told apart.
  const presentFrom = w.current ? w.current.startAt : (w.steps.length ? w.steps[w.steps.length - 1].endAt : w.startedAt);
  return { id: w.id, title: w.title, status: w.status, state: walkState(w), under: walkUnder(w), ready: walkReady(w), allDone: walkAllDone(w) && !openPauseOf(w), clockFrom: visitStartAt(w), startedAt: w.startedAt, finishedAt: w.finishedAt, since: sinceAt(w), presentSince: presentFrom,
    sinceNotSeenSec: w.status === 'walking' ? pausedSec(w, presentFrom, now, now) : 0,
    sinceStoodSec: w.status === 'walking' ? stoodSoFar(w) : 0, ...(w.status === 'walking' && w.waitNotes?.length ? { waitNotes: w.waitNotes.length } : {}), ...(w.status === 'walking' && w.waitReason ? { waitReason: w.waitReason } : {}), guidanceSeenAt: w.guidanceSeenAt ?? null,
    mapId: w.mapId, clockMoved: clockMoved(w), ...(w.department ? { department: w.department } : {}), canResume: w.status === 'walking' && !openPauseOf(w) && canResume(w),
    // The offer is for a step that ended with no name yet.
    suggest: w.status === 'walking' && steps.length && !steps[steps.length - 1].named ? suggestStep(w) : null,
    askReason: w.status === 'walking' ? reasonAsk(w) : null, fromList: fromListCount(w),
    ...(repeat ? { repeat } : {}), ...(w.status === 'walking' && listView(w, steps) ? { list: listView(w, steps) } : {}),
    // The step being timed now, when it was named as it started (a list step).
    // The running step is the person's own (not from a list, not carried on): it can be named while it runs (#219 point 3).
    ...(canNameRunning(w) ? { ownRunning: { named: !!(w.current.name && w.current.role), ...(w.current.role ? { role: w.current.role } : {}), msg: !!w.current.msg } } : {}),
    ...(w.current?.name || w.current?.planIndex != null ? { running: { name: w.current.name || w.plan?.[w.current.planIndex]?.name || null, ...(w.current.again ? { again: true } : {}) } } : {}),
    steps, totals: walkTotals(w, now) };
}
const openPauseOf = (w) => walkState(w) === 'paused';
const PAUSED_FIRST = 'The walk is paused. Say you are back first (ospeli_walks_resume).';
const WALK_PEOPLE_ONLY = 'People only: a walk is a person\'s own observation on site, so this command is for people, not for agents.';
// One shape for every tap on the walk in progress: find it, change it, save, audit (ids only).
function walkWrite({ name, summary, props = {}, required = [], audit, mutate, example = {}, check }) {
  return {
    name, summary: `${summary} ${WALK_PEOPLE_ONLY}`, kind: 'write', roles: ALL_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required, properties: { walkId: WALK_ID, ...props } },
    output: WALK_WRITE_OUTPUT,
    ...(check ? { check } : {}),
    async run(core, input, { actor }) {
      if (check) check(input);
      let view = null; let extra = {};
      const now = core.now();
      await core.updateMeta(WALKS_KEY, async (raw) => {
        const store = walkStore(raw);
        const i = store.walks.findIndex((w) => w.status === 'walking' && (!input.walkId || w.id === input.walkId));
        if (i < 0) throw new CommandError('not-found', input.walkId ? `No walk ${input.walkId} is in progress on this device.` : 'No walk is in progress on this device. Start one first.', { fix: 'ospeli_walks_start starts a walk; ospeli_walks_get shows the one in progress.' });
        const w = JSON.parse(JSON.stringify(store.walks[i]));
        try { extra = mutate(w, input, now) || {}; } catch (err) { if (err instanceof CommandError) throw err; throw new CommandError('conflict', err.message, { state: walkState(w) }); }
        // A finish whose second write failed left a map of this walk behind (#129). Deleting the walk
        // takes that map with it, so "its taps are not kept" is true (#141). Read and written with
        // swapMeta: a nested updateMeta would wait for this turn for ever, and a map written by
        // another tab meanwhile is read again, not overwritten (#158).
        if (extra.dropMapsOfWalk) {
          const audit0 = extra.audit;
          await core.swapMeta(MAPS_KEY, (raw) => {
            const maps = mapStore(raw);
            const kept = maps.maps.filter((m) => m.walk?.id !== extra.dropMapsOfWalk);
            // A repeat walk's failed finish left a record on its map, not a map: that record goes too.
            let records = 0;
            for (const m of kept) if (m.walks?.some((r) => r.id === extra.dropMapsOfWalk)) { m.walks = m.walks.filter((r) => r.id !== extra.dropMapsOfWalk); records += 1; }
            extra.audit = audit0;
            if (kept.length !== maps.maps.length || records) { extra.audit = { ...(audit0 || {}), ...(kept.length !== maps.maps.length ? { mapsRemoved: maps.maps.length - kept.length } : {}), ...(records ? { recordsRemoved: records } : {}) }; maps.maps = kept; }
            return raw == null ? raw : maps;
          });
        }
        store.walks[i] = w;
        view = walkView(w, now);
        return store;
      });
      await core.recordAs(actor, audit, view.id, { steps: view.steps.length, ...(extra.audit || {}) });
      const { audit: _a, dropMapsOfWalk: _d, ...out } = extra;
      return { status: 'done', walk: view, ...out };
    },
    example: { input: example },
  };
}

// Where there is no department list: up to 6 step words, in the order of a visit (30 reviews, 25 Dec 2026: they ran
// backwards, "Left" first). A word of the person's own from this walk first, then the steps earlier walks on this
// device went through that this walk has not had yet, then the example words, then what this walk already had.
function generalChips(w, walks) {
  const names = (x) => x.steps.map((s) => s.name).filter((n) => n && !/^Step \d+$/.test(n));
  const now = w ? names(w) : [];
  const before = [...walks].filter((x) => x !== w).reverse().flatMap(names);
  const offered = [...before, ...WALK_STEP_CHIPS];
  return [...new Set([...[...now].reverse().filter((n) => !offered.includes(n)), ...offered.filter((n) => !now.includes(n)), ...now])].slice(0, 6);
}

const WALK_COMMANDS = [
  {
    name: 'ospeli_walks_get',
    summary: 'The walk in progress on this device (or one walk by id): its state (waiting or a step running), the steps timed so far in seconds, and short lists of step names and roles to offer. Read-only. walk is null when none is in progress.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: { walkId: WALK_ID,
      department: { type: 'string', enum: WALK_DEPARTMENTS, description: 'Before a walk starts: the department chosen on the device, to get its step words, role words and example titles. A walk in progress uses its own department.' } } },
    output: { type: 'object', required: ['walk', 'stepChips', 'roleChips'], properties: {
      titles: { type: 'array', items: { type: 'string' }, description: 'Examples for "What are you walking?". Example settings, not a standard.' },
      follows: { type: 'string', description: 'What a walk in this department follows, e.g. "one patient visit" or "one sample".' },
      thing: { type: 'string', description: 'What a walk in this department follows, in one word ("patient", "prescription", "sample"), for the question about a wait. Absent where there is no department list.' },
      ready: { type: 'string', description: 'The line shown before the first tap of a walk whose list begins with a moment, e.g. "Tap when the sample is taken.". The clock starts at that tap (ospeli/ospeli#199).' },
      momentWords: { type: 'object', description: 'The main button\'s words for a one-tap moment, by step name, where the bare step name would not say enough, e.g. { "Handed in": "Prescription handed in" }. Words only: the step keeps its name.' },
      usualRoles: { type: 'object', description: 'Department step list only: the role that usually does each step, by step name. An example setting: it is offered already chosen and changed with one tap.' },
      walk: { type: ['object', 'null'] }, now: TIME,
      waitReasons: { type: 'array', description: `The reasons a person can give for a wait or an interruption with one tap (ospeli_walks_reason). ${WAIT_REASONS_BASIS} They say what was missing, never who.`, items: { type: 'object', required: ['id', 'text'], properties: { id: { type: 'string' }, text: { type: 'string' } } } },
      before: { type: 'array', items: { type: 'string' }, description: 'The points a person confirms before the first tap of a walk, the stop rule first. Fixed text: one set for a walk that follows a patient, and the same points in other words for a walk that follows a prescription or a sample (thing).' },
      stepChips: { type: 'array', items: { type: 'string' }, description: 'Step names to offer. In a department with a step list: this walk\'s own words first, then the department\'s list from the step offered as next. Otherwise up to 6 in the order of a visit: this walk\'s own words, then steps of earlier walks on this device this walk has not had, then example ones.' },
      roleChips: { type: 'array', items: { type: 'string' }, description: 'Roles to offer: the ones used in this walk first. Up to 6 where the department has no list of its own.' } } },
    async run(core, input) {
      const store = walkStore(await core.getMeta(WALKS_KEY, null));
      const w = input.walkId ? store.walks.find((x) => x.id === input.walkId) : store.walks.find((x) => x.status === 'walking');
      if (input.walkId && !w) throw new CommandError('not-found', `No walk ${input.walkId} on this device.`);
      const uniq = (list) => [...new Set(list.filter(Boolean))];
      const used = [...store.walks].reverse().flatMap((x) => [...x.steps].reverse());
      const mine = w ? [...w.steps].reverse() : [];
      const dept = walkChips(w && w.status === 'walking' ? w : null, w?.department || input.department);
      if (dept) return { walk: w ? walkView(w, core.now()) : null, now: core.now(), before: walkBefore(dept.thing), waitReasons: WAIT_REASONS, ...dept };
      return { walk: w ? walkView(w, core.now()) : null, now: core.now(), before: WALK_BEFORE, waitReasons: WAIT_REASONS, titles: WALK_TITLES_GENERAL, follows: 'one patient visit or one item',
        stepChips: generalChips(w, store.walks),
        roleChips: uniq([...mine.map((s) => s.role), ...used.map((s) => s.role), ...WALK_ROLE_CHIPS]).slice(0, 6) };
    },
    example: { input: {} },
  },
  {
    name: 'ospeli_walks_start',
    summary: `Start a walk: follow one patient visit or one item from start to finish and time each step as it happens. The walk begins in "waiting". Where the first tap is an arrival moment (a list step with moment: true), the visit's clock starts at that tap and the time before it is in no figure; otherwise the clock starts now. In the emergency department the title "Arrival by ambulance" picks that example step list. One walk at a time on a device. ${WALK_PEOPLE_ONLY}`,
    kind: 'write', roles: ALL_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: {
      title: { ...STEP_TEXT, maxLength: 80, description: 'What is being followed, e.g. "Morning clinic visit". Never a person\'s name. Defaults to "Walk 1", "Walk 2"…; the map a walk with no title makes is named after what it follows ("Patient visit", "Prescription", "Sample", or "Visit").' },
      mapId: { ...MAP_ID, description: 'Walk a map\'s step list again (a repeat walk): the map must have been made from a walk on this device. Each step then takes its name and role from the list, and finishing adds the walk to that map as "walk 2", "walk 3"… instead of making a new map. Leave out for a first walk.' },
      guidanceSeen: { type: 'boolean', description: 'true when the person has confirmed the before-you-walk points that ospeli_walks_get lists (the patient, or on a walk that follows a prescription or a sample the team, was asked and can stop it; staff know; the stop rule). Only the time is kept. A map from a walk started without it says so.' },
      department: { type: 'string', enum: WALK_DEPARTMENTS, description: 'The department chosen on the device. It picks the step and role words offered during the walk and is shown on the map. Leave out for the general words.' },
      notAName: NOT_A_NAME } },
    output: WALK_WRITE_OUTPUT,
    check: checkText,
    async run(core, input, { actor }) {
      checkText(input);
      let view = null;
      await core.updateMeta(WALKS_KEY, async (raw) => {
        const store = walkStore(raw);
        const open = store.walks.find((w) => w.status === 'walking');
        if (open) throw new CommandError('conflict', `A walk is already in progress on this device (${open.title}). Continue it, finish it or delete it first.`, { existing: open.id });
        // A repeat walk: the saved step list is the map's steps as they stand now, less a step added on
        // walk 1 as only a call, message or form inside a wait: walk 1 keeps it (#259 point 2).
        let again = {};
        if (input.mapId) {
          const { map } = await loadMap(core, input.mapId);
          if (!map.walk) throw new CommandError('conflict', 'Only a map made from a walk can be walked again. Start a first walk without mapId.', { fix: 'ospeli_walks_start with no mapId.' });
          if (!map.today.length) throw new CommandError('conflict', 'This map has no steps to walk again.');
          const count = walkRecords(map).length;
          if (count >= MAX_WALKS_PER_MAP) throw new CommandError('conflict', `A map holds at most ${MAX_WALKS_PER_MAP} walks. Start a new first walk for a new map.`);
          again = { department: WALK_DEPARTMENTS.includes(map.walk.department) ? map.walk.department : null, walk: { plan: map.today.filter((x) => !isInfoInWait(x)).map((x) => ({ id: x.id, name: x.name, role: x.role, msg: !!x.msg, ...(x.afterVisit ? { afterVisit: true } : {}), ...(x.moment ? { moment: true } : {}) })), repeatOf: map.id, walkNo: count + 1 } };
        }
        const id = `walk-${String(store.nextId).padStart(3, '0')}`;
        const w = newWalk({ id, title: again.walk ? (await loadMap(core, input.mapId)).map.title : input.title || `Walk ${store.nextId}`, at: core.now(), role: actor.role, guidanceSeen: input.guidanceSeen === true, department: input.department || again.department || null, ...again.walk });
        store.nextId += 1;
        store.walks.push(w);
        // Finished and deleted walks are kept for the record, the newest 50.
        if (store.walks.length > 50) store.walks = store.walks.slice(-50);
        view = walkView(w, core.now());
        return store;
      });
      await core.recordAs(actor, 'walk.started', view.id, input.guidanceSeen === true || input.mapId ? { ...(input.guidanceSeen === true ? { guidanceSeen: true } : {}), ...(input.mapId ? { mapId: input.mapId, walkNo: view.repeat.walkNo } : {}) } : null);
      return { status: 'done', walk: view };
    },
    example: { input: { title: 'Morning clinic visit', guidanceSeen: true } },
  },
  walkWrite({
    name: 'ospeli_walks_pause', audit: 'walk.paused',
    summary: 'The person walking steps out now (a private moment): nothing is counted until ospeli_walks_resume. The time in between is kept as "not seen": it is neither waiting nor hands-on, it stays inside start to finish, and a wait that was partly not seen is compared by its seen part and named as "at least" that long. Works during a wait or a step.',
    mutate: (w, input, now) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', 'The walk is already paused. ospeli_walks_resume carries on.', { state: 'paused' });
      pauseWalk(w, now);
    },
  }),
  walkWrite({
    name: 'ospeli_walks_wait_note', audit: 'walk.wait-noted',
    summary: `While the patient or item waits, note that something happened (a call, a query): one tap, a time and nothing else, so no words, names or clinical detail can be kept. It does not end or split the wait: the wait before the next step stays one wait, and that step says how many notes were made (notedInWait). At most ${MAX_WAIT_NOTES} to a wait. Refused while a step runs or stands interrupted (ospeli_walks_step_done with interrupted marks a stop in a step), before the clock has started, after the list's last step, and while paused. ospeli_walks_undo takes the last note back. Local definition, not a standard.`,
    mutate: (w, input, now) => {
      try { noteWait(w, now); } catch (err) { throw new CommandError('conflict', err.message, { state: walkState(w) }); }
    },
  }),
  walkWrite({
    name: 'ospeli_walks_resume', audit: 'walk.resumed',
    summary: 'The person walking is back: the wait or step that was under way carries on from this moment. The paused time is kept as "not seen".',
    mutate: (w, input, now) => {
      if (walkState(w) !== 'paused') throw new CommandError('conflict', 'The walk is not paused.', { state: walkState(w) });
      resumeWalk(w, now);
    },
  }),
  walkWrite({
    name: 'ospeli_walks_step_start', audit: 'walk.step-started',
    summary: 'A step starts now: someone begins doing something to or for the patient or item being followed. The wait before it ends at this moment; a first step that is a moment starts the visit\'s clock and has no wait before it. A list step marked as a moment (walk.list or walk.repeat.list, moment: true) is recorded whole by this one call and nothing is left running. With resume: true the step that was just interrupted carries on as the same step: it is not saved twice, the time it stood still counts as waiting inside it, and the interruption is counted.',
    props: { resume: { type: 'boolean', description: 'true: the step that ended last was interrupted (walk.canResume) and this is the same step carrying on. Leave out for a new step.' },
      listStep: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'The step that starts is this one of the list (its place, from 1): walk.list on a first walk in a department with a step list, walk.repeat.list on a repeat walk. Any step can start at any time; the list never forces an order. It takes the list\'s name (and, on a first walk, the list\'s role, kept as roleFrom "list"). A list step already timed on this walk starts as done again. Leave out for a step that is not on the list, named afterwards. One difference on a repeat walk: with listStep left out and offList not sent, the step that starts is the one the saved list offers next (walk.repeat.next), unless that is a moment: a moment is recorded only with its listStep, except on the walk\'s first tap, which is the arrival.' },
      offList: { type: 'boolean', description: 'true: the step that starts is not on the list, whatever the list offers next. It is named afterwards (ospeli_walks_step_name). Not with listStep or resume.' },
      picked: { type: 'boolean', description: 'With listStep on a first walk: true when the person chose that step themselves (nameFrom "chosen"); false or left out when it was the step offered next (nameFrom "list").' } },
    example: { resume: false },
    mutate: (w, input, now) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      if (w.current) throw new CommandError('conflict', 'A step is already running. Mark it done first.', { state: 'step' });
      if (input.offList === true && input.resume === true) throw new CommandError('conflict', 'Send resume or offList, not both.');
      if (input.resume === true) {
        if (!canResume(w)) throw new CommandError('conflict', 'The last step was not interrupted, so there is nothing to carry on. Leave out resume to start a new step.', { state: 'waiting' });
        stepResume(w, now);
        return { audit: { resumed: true } };
      }
      if (w.steps.length >= MAX_WALK_STEPS) throw new CommandError('conflict', `A walk holds at most ${MAX_WALK_STEPS} steps. Finish this walk and start another.`);
      if (input.listStep != null) {
        const n = w.plan ? w.plan.length : (walkList(w) || []).length;
        if (!n) throw new CommandError('conflict', 'This walk has no step list. Leave out listStep and name the step afterwards (ospeli_walks_step_name).');
        if (input.listStep > n) throw new CommandError('conflict', `The list has ${n} steps.`);
      }
      if (input.offList === true && input.listStep != null) throw new CommandError('conflict', 'Send listStep or offList, not both.');
      stepStart(w, now, input.listStep != null ? { listStep: input.listStep, picked: input.picked === true } : input.offList === true ? { offList: true } : {});
      return { audit: input.listStep != null ? { listStep: input.listStep, ...(input.picked ? { picked: true } : {}) } : input.offList === true ? { offList: true } : {} };
    },
  }),
  walkWrite({
    name: 'ospeli_walks_step_skip', audit: 'walk.step-skipped',
    summary: 'Repeat walk only: the next step on the saved list did not happen on this visit. It is marked "did not happen" and the step after it comes next. No time is recorded. ospeli_walks_undo takes it back.',
    mutate: (w) => {
      if (!w.plan) throw new CommandError('conflict', 'This walk has no saved step list. Only a repeat walk (ospeli_walks_start with mapId) can mark a list step as not happening.');
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      if (w.current) throw new CommandError('conflict', 'A step is running. Mark it done first.', { state: 'step' });
      if (nextPlanIndex(w) == null) throw new CommandError('conflict', 'Every step on the list has been timed or marked.', { state: 'waiting' });
      const i = skipNext(w);
      return { audit: { listStep: i + 1 } };
    },
  }),
  walkWrite({
    name: 'ospeli_walks_step_done', audit: 'walk.step-done',
    summary: 'The running step ends now, and waiting starts again from this moment. Send interrupted: true when the work stopped before it was finished. Name the step afterwards with ospeli_walks_step_name, or leave it for later.',
    props: { interrupted: { type: 'boolean', description: 'The work stopped before the step was finished.' } },
    mutate: (w, input, now) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      if (!w.current) throw new CommandError('conflict', 'No step is running. Start one first.', { state: 'waiting' });
      if (isDoubleTap(w, now)) throw new CommandError('conflict', 'That tap came less than a second after the step started, so it was taken as a double tap. The step is still running.', { state: 'step' });
      stepDone(w, now, { interrupted: input.interrupted === true });
      return { audit: input.interrupted ? { interrupted: true } : {} };
    },
    example: { interrupted: false },
  }),
  walkWrite({
    name: 'ospeli_walks_step_name', audit: 'walk.step-named', check: checkText,
    summary: 'Say what happened in the step that just ended and which role did it (a role, never a person\'s name). nextStarted: true when the next step began the moment this one ended, so there is no wait between them.',
    props: {
      name: { ...STEP_TEXT, description: 'What happened, e.g. "Checked in at reception".' }, role: { ...STEP_TEXT, maxLength: 60, description: 'Which role did it, e.g. "Reception".' },
      msg: { type: 'boolean', description: 'The step only passed on information (a call, message or form).' },
      typed: { type: 'boolean', description: 'true when name was typed by the person and not chosen from the words offered. Kept with the step and shown in the export.' },
      nameFrom: { ...NAME_FROM, enum: ['chosen', 'list'], description: 'With name: chosen when the person picked that word themselves, list when it was the step offered next and they kept it (not confirmed by the observer). typed: true says the words are the person\'s own. Left out: nothing is recorded about where the name came from.' },
      roleFrom: { ...ROLE_FROM, enum: ['chosen', 'list', 'typed'], description: 'With role: chosen or typed when the person gave the role themselves, list when it only came with the offered step. Left out: nothing is recorded.' },
      again: { type: 'boolean', description: 'true: this step was done again on this visit. false takes the mark away (for example after a list step was tapped a second time by mistake).' },
      nextStarted: { type: 'boolean', description: 'The next step started the moment this one ended.' },
      step: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'First walk only: name this ended step (its number, from 1) and not the one that ended last, for example at "Check the names" before finishing. Send name or role (or both) with nameFrom or roleFrom; nothing else.' },
      listStep: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'Repeat walk only: the step that just ended was this step of the saved list (its place, from 1) and not the one offered: a step done again, or one out of order. It takes that step\'s name and role.' },
      offList: { type: 'boolean', description: 'Repeat walk only: the step that just ended is not on the saved list. Name it with name and role, now or in a second call.' },
      running: { type: 'boolean', description: 'true: name the step that is running now, not the one that ended last. Only for a step that is not from a step list (started with no listStep, or with offList) and has not been interrupted. Send name, role, msg, typed and roleFrom; nothing else. The step keeps them when it ends.' }, notAName: NOT_A_NAME },
    mutate: (w, input) => {
      if (input.running) {
        if (input.step != null || input.listStep != null || input.offList || input.nextStarted || input.again != null || input.nameFrom != null) throw new CommandError('conflict', 'With running, send only name, role, msg, typed and roleFrom.');
        if (input.name == null && input.role == null && input.msg == null) throw new CommandError('conflict', 'Send a name, a role or msg for the running step.');
        if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
        if (!canNameRunning(w)) throw new CommandError('conflict', 'No step of your own is running. A list step keeps the list\'s name; a step that ended is named without running.', { state: walkState(w) });
        nameRunning(w, { name: input.name, role: input.role, typed: input.typed === true, roleFrom: input.roleFrom || null, msg: typeof input.msg === 'boolean' ? input.msg : undefined });
        return { audit: { running: true } };
      }
      if (!w.steps.length) throw new CommandError('conflict', 'No step has ended yet. Start a step and mark it done first.', { state: walkState(w) });
      if (input.step != null) {
        if (input.listStep != null || input.offList || input.nextStarted || input.again != null || input.msg != null) throw new CommandError('conflict', 'With step, send only name, role, typed, nameFrom and roleFrom.');
        if (input.name == null && input.role == null) throw new CommandError('conflict', 'Send a name or a role for the step.');
        nameStep(w, input.step, { name: input.name, role: input.role, typed: input.typed === true, nameFrom: input.nameFrom || null, roleFrom: input.roleFrom || null });
        return { audit: { step: input.step } };
      }
      if (input.listStep != null || input.offList) {
        if (!w.plan) throw new CommandError('conflict', 'This walk has no saved step list. listStep and offList are for a repeat walk (ospeli_walks_start with mapId).');
        if (input.listStep != null && input.offList) throw new CommandError('conflict', 'Send listStep or offList, not both.');
        if (input.listStep != null && input.listStep > w.plan.length) throw new CommandError('conflict', `The saved list has ${w.plan.length} steps.`);
        if (input.listStep != null && (input.name != null || input.role != null)) throw new CommandError('conflict', 'A list step keeps the list\'s own name and role. Send offList with a name and role for a step that is not on the list.');
        assignLast(w, input.offList ? { offList: true } : { listIndex: input.listStep - 1 });
      }
      if (input.nextStarted && walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      if (input.nextStarted && w.current) throw new CommandError('conflict', 'The next step is already running.', { state: 'step' });
      if (input.nextStarted && w.steps.length >= MAX_WALK_STEPS) throw new CommandError('conflict', `A walk holds at most ${MAX_WALK_STEPS} steps.`);
      nameLast(w, { name: input.name, role: input.role, typed: input.typed === true, nameFrom: input.nameFrom || null, roleFrom: input.roleFrom || null, again: typeof input.again === 'boolean' ? input.again : null, msg: typeof input.msg === 'boolean' ? input.msg : undefined, nextStarted: input.nextStarted === true });
      return { audit: { ...(input.nextStarted ? { nextStarted: true } : {}), ...(input.listStep != null ? { listStep: input.listStep } : {}), ...(input.offList ? { offList: true } : {}) } };
    },
    example: { name: 'Checked in at reception', role: 'Reception' },
  }),
  walkWrite({
    name: 'ospeli_walks_reason', audit: 'walk.reason-given', required: ['of'],
    summary: `Say, with one word from a fixed list, what a wait was waiting for or what stopped a step, as the person walking saw it. Never needed: a walk is the same without it. of "wait": the wait that ended when the running step began (or, when no step runs, the wait before the step that ended last). of "stop": the step that was just interrupted. of "open": the wait under way now, while no step runs (the same wait ospeli_walks_wait_note notes in); the reason goes with the step that starts next, as its wait reason, and is refused when nothing is waiting. reason null takes the answer away. The list (ospeli_walks_get waitReasons) says what was missing, never who. ${WAIT_REASONS_BASIS}`,
    props: { of: { type: 'string', enum: ['wait', 'stop', 'open'], description: 'Which answer: the wait before the step, what stopped the step, or the wait under way now.' },
      reason: { type: ['string', 'null'], enum: [...REASON_IDS, null], description: 'A reason id from ospeli_walks_get waitReasons, or null to take the answer away.' } },
    mutate: (w, input) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      if (input.of === 'open') { try { setReason(w, { of: 'open', reason: input.reason ?? null }); } catch (err) { throw new CommandError('conflict', err.message, { state: walkState(w) }); } } else setReason(w, { of: input.of, reason: input.reason ?? null });
      return { audit: { of: input.of, reason: input.reason ?? null } };
    },
    example: { of: 'wait', reason: 'room-equipment' },
  }),
  walkWrite({
    name: 'ospeli_walks_hands_on', audit: 'walk.hands-on-marked',
    summary: 'Say, with one tap, what a step\'s hands-on time was for: kind "helps" (it helped the patient, or the item being followed, on) or "other" (other work, such as forms or searching). kind null takes the mark away. Never needed and never guessed: a step nobody marked stays unmarked and its time reads "not recorded". The step that ended last, or step (its number). A moment has no hands-on time and cannot be marked. Local definition, in the manner of value-added time in value stream mapping; not a standard.',
    props: { kind: { type: ['string', 'null'], enum: [...HANDS_ON_KINDS, null], description: '"helps", "other", or null to take the mark away.' },
      step: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'The ended step to mark (its number, from 1). Leave out for the step that ended last.' } },
    required: ['kind'],
    mutate: (w, input) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      const s = setHandsOn(w, { kind: input.kind ?? null, n: input.step ?? null });
      return { audit: { step: input.step ?? w.steps.indexOf(s) + 1, kind: input.kind ?? null } };
    },
    example: { kind: 'helps' },
  }),
  walkWrite({
    name: 'ospeli_walks_step_unsure', audit: 'walk.step-unsure', required: ['unsure'],
    summary: 'Say, with one tap, that the times of a step that has ended may be off: a tap came late or early. The times are kept as tapped and every figure still uses them; the map, the Result and the CSV say "time unsure" beside them (a range keeps the value). unsure false takes the mark away, and ospeli_walks_undo takes back the last mark. The step that ended last, or step (its number). Never needed: a walk is the same without it.',
    props: { unsure: { type: 'boolean', description: 'true marks the step\'s times as unsure; false takes the mark away.' },
      step: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'The ended step to mark (its number, from 1). Leave out for the step that ended last.' } },
    mutate: (w, input) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      const s = setUnsure(w, { on: input.unsure === true, n: input.step ?? null });
      return { audit: { step: input.step ?? w.steps.indexOf(s) + 1, unsure: input.unsure === true } };
    },
    example: { unsure: true },
  }),
  walkWrite({
    name: 'ospeli_walks_undo', audit: 'walk.tap-undone',
    summary: 'Take back the last tap on the walk in progress: a step that just started goes back to waiting; a step that just carried on after an interruption is interrupted again, as it was; a step that just ended runs again as if it had not been marked done; a pause that just began is dropped; a coming back that was just tapped is paused again; a time just marked unsure (ospeli_walks_step_unsure) is as it was before.',
    mutate: (w) => {
      if (!w.current && !w.steps.length && !(w.pauses || []).length && !(w.skipped || []).length) throw new CommandError('conflict', 'There is nothing to undo yet.', { state: 'waiting' });
      const tapped = w.last === 'unsure' ? w.unsureTap : null;
      const undone = undoLast(w);
      // Undo of a "Time unsure" tap puts the mark back as it was: say which way (security read, 29 Dec).
      return { undone, ...(undone === 'unsure' && tapped ? { unsureNow: !!w.steps[tapped.i]?.unsure } : {}), audit: { undone } };
    },
  }),
  walkWrite({
    name: 'ospeli_walks_step_remove', audit: 'walk.step-removed', required: ['step'],
    summary: 'Take out a step that was timed a second time by mistake: only a step marked as done again (again: true), by its number. Its two taps are dropped and the time it covered becomes part of the wait before the step after it. A step done again on purpose is kept by not calling this.',
    props: { step: { type: 'integer', minimum: 1, maximum: MAX_WALK_STEPS, description: 'The number (from 1) of the ended step to remove. It must be marked as done again.' } },
    mutate: (w, input) => {
      if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
      removeAgain(w, input.step);
      return { audit: { step: input.step } };
    },
    example: { step: 2 },
  }),
  walkWrite({
    name: 'ospeli_walks_rename', audit: 'walk.renamed', check: checkText, required: ['title'],
    summary: 'Say what the walk in progress follows, e.g. "Outpatient CT". The map made from it takes this title. Never a person\'s name. The clock is not touched.',
    props: { title: { ...STEP_TEXT, maxLength: 80, description: 'What is being followed, e.g. "Outpatient CT". Never a person\'s name.' }, notAName: NOT_A_NAME },
    mutate: (w, input) => {
      if (w.plan) throw new CommandError('conflict', 'A repeat walk carries the title of the map it repeats. Its title is changed on the map.');
      w.title = input.title.trim();
      // Before the first tap the title still picks the department's list (for example "Arrival by ambulance").
      if (!w.steps.length && !w.current) { const key = listKeyFor(w.department, w.title); if (key) w.listKey = key; else delete w.listKey; }
    },
    example: { title: 'Outpatient CT' },
  }),
  walkWrite({
    name: 'ospeli_walks_discard', audit: 'walk.discarded',
    summary: 'Delete the walk in progress without making a map. Its taps are not kept. If a finish that failed part-way left a map of this walk behind, that map is deleted with it.',
    mutate: (w, input, now) => { w.status = 'discarded'; w.finishedAt = now; w.steps = []; w.current = null; w.pauses = []; w.last = null; return { dropMapsOfWalk: w.id }; },
  }),
  {
    name: 'ospeli_walks_finish',
    summary: `Finish the walk in progress and make a process map from it: each step with its measured waiting and hands-on time. The map says it was measured on one walk: one observation, not a measurement of the process. A step with no name yet is called "Step 3" with the role "Not set"; change it on the map. ${WALK_PEOPLE_ONLY}`,
    kind: 'write', roles: ALL_ROLES, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: { walkId: WALK_ID,
      namesConfirmed: { type: 'boolean', description: `true when the person looked at "Check the names" and said they are right: every step name and role still marked as from the list becomes "confirmed". ${CONFIRM_MEANS} Left out or false: those marks stay on the map as not confirmed.` },
      leftover: { type: 'string', enum: ['not-seen', 'did-not-happen'], description: 'Repeat walk only, when list steps are left (walk.repeat.left): "did-not-happen" says those steps did not happen on this visit; "not-seen" (the default) says the person stopped early, and the walk is then listed on the map and left out of the totals.' } } },
    output: WALK_WRITE_OUTPUT,
    async run(core, input, { actor }) {
      const now = core.now();
      // One storage step (#107): the walk is checked, the map is made and the walk is closed inside
      // one turn of the write queue, so a second finish, a delete or a tap that arrives at the same
      // moment either runs before all of it or after all of it. The map is read and written with
      // swapMeta here: a nested updateMeta would wait for this turn for ever, and a map written by
      // another tab between the read and the write is read again, not overwritten (#158).
      let view = null; let mapId = null; let confirmed = null;
      await core.updateMeta(WALKS_KEY, async (raw) => {
        const store = walkStore(raw);
        const w = store.walks.find((x) => x.status === 'walking' && (!input.walkId || x.id === input.walkId));
        if (!w) throw new CommandError('not-found', 'No walk is in progress on this device.', { fix: 'ospeli_walks_start starts a walk.' });
        if (walkState(w) === 'paused') throw new CommandError('conflict', PAUSED_FIRST, { state: 'paused' });
        if (w.current) throw new CommandError('conflict', 'A step is still running. Mark it done, then finish the walk.', { state: 'step' });
        if (!w.steps.length) throw new CommandError('conflict', 'This walk has no steps yet. Time at least one step, or delete the walk.', { state: 'waiting' });
        // The walk ends at the visit's last step: time after that "step done" tap is not part of it,
        // and a step after the visit (a report signed later) is kept apart.
        const finishedAt = visitEndAt(w);
        if (input.namesConfirmed === true) confirmed = confirmNames(w, now);
        await core.swapMeta(MAPS_KEY, (raw) => {
          const maps = mapStore(raw);
          // A repeat walk is added to the map it repeats: no new map (issue #124 item 1). The first
          // walk's record is written beside it the first time, so the map holds every walk it shows.
          // A record of this walk left by a finish that failed part-way is made again in place.
          const home = w.plan ? maps.maps.find((x) => x.id === w.repeatOf && x.walk) : null;
          if (home) {
            // Added at the end of the stored list, so a change mark keeps its moment (core/walk-order.js, #444).
            const records = storedWalks(home).filter((r) => r.id !== w.id);
            home.walks = [...records, recordFromWalk(w, { finishedAt, leftover: input.leftover })];
            home.revision += 1; home.updatedAt = now;
            mapId = home.id;
            return maps;
          }
          // The map is written before the walk. If the walk's own write then fails (a full device),
          // the walk stays open and its map is already there: a second finish makes that map again
          // in place instead of a second map (#129).
          const left = maps.maps.findIndex((x) => x.walk?.id === w.id);
          if (left >= 0) mapId = maps.maps[left].id;
          else { mapId = `map-${String(maps.nextId).padStart(3, '0')}`; maps.nextId += 1; }
          const m = newMap({ id: mapId, from: 'blank', title: mapTitleOf(w), at: now, role: actor.role });
          m.from = 'walk';
          m.today = mapStepsFromWalk(w, mapId); m.proposed = JSON.parse(JSON.stringify(m.today)); m.nextStep = m.today.length + 1;
          const tot = walkTotals({ ...w, finishedAt });
          m.walk = { id: w.id, startedAt: visitStartAt(w), finishedAt, ...(clockMoved(w) ? { clockMoved: true } : {}),
            ...(tot.notSeenSec ? { notSeenSec: tot.notSeenSec } : {}), guidanceSeen: !!w.guidanceSeenAt, ...(w.department ? { department: w.department } : {}), ...(w.namesConfirmedAt ? { namesConfirmedAt: w.namesConfirmedAt } : {}) };
          // A repeat walk whose map was deleted meanwhile becomes a first walk of a new map.
          m.walks = [recordFromWalk({ ...w, plan: null }, { finishedAt, mapId })];
          // A person may have opened the left-behind map and named a step or marked a wait. What a
          // person changed is kept: the map is made again in place only while nobody has touched it (#141).
          const touched = left >= 0 && maps.maps[left].revision > 1;
          if (touched) return raw;
          if (left >= 0) maps.maps[left] = m; else maps.maps.push(m);
          return maps;
        });
        w.status = 'finished'; w.finishedAt = finishedAt; w.mapId = mapId;
        view = walkView(w, now);
        return store;
      });
      await core.recordAs(actor, 'walk.finished', view.id, { steps: view.steps.length, mapId, ...(confirmed ? { namesConfirmed: confirmed.names, rolesConfirmed: confirmed.roles } : {}) });
      return { status: 'done', walk: view, mapId };
    },
    example: { input: {} },
  },
];

export const COMMANDS = [...MAP_COMMANDS, ...WALK_COMMANDS];
