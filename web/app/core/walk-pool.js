// Pool walks across phones (ospeli/ospeli#327, pilot pack P4). Each phone keeps its own walks. A walk
// file carries the maps this phone made or was given from walks, with every walk on them, to
// another phone; adding the file there combines them, each walk once.
//
// Ids are per phone: walk-001 and map-001 exist on every phone. So in a file a walk and a map are
// known by a pooled id, the local id and this phone's pool tag ("walk-001@k3f9a2c1"). The tag is a
// random label made once per set of walks on a phone (a reset makes a new one): it names no
// person and no device. A walk added from a file keeps its pooled id; a map added from a file takes a
// free local id and keeps its pooled id beside it.
//
// Adding a file only ever adds: a map already here keeps its own names, steps and walks, and gains
// the walks it does not have yet. A walk already here (by pooled id) is counted and left alone.
// Seconds and step names only, as on the map: no clock time beyond each walk's start and end.
//
// The same visit walked on two phones that never swapped files (ospeli/ospeli#387) makes two maps
// with two pooled ids. When a file's map is not known here but a map here has the same name and the
// same steps in the same order, nothing is added until a person answers "Add these 2 walks to
// Morning clinic visit?". Yes: the walks join the map here, and the map keeps the other pooled id
// beside its own (alsoPool), so later files from either phone match it without asking. Not now:
// that map's walks are left out. Ospeli suggests; the person decides.
//
// A map added from a file takes this phone's step ids (map-002-s1, not the other phone's map-001-s1),
// so its steps never share an id with a map of this phone's own. Walks and actions added to a map
// are moved onto this phone's step ids.
//
// The file also carries the actions raised from each map's Result (the core's shared action object,
// a walk source on the map's step): title, owner role, state and dates, never a name. An action
// already here (same title, same step) is not added twice; one moved on further elsewhere (in
// progress, done, checked) is moved on here too.
import { walkRecords, storedWalks, MAX_WALKS_PER_MAP, MAX_WAIT_NOTES, waitReasonText } from './walk.js';
import { inDateOrder, markInStartOrder, addedBeforeMark } from './walk-order.js';
import { personalDetailIn, personNameIn } from './processmap.js';
import { PRACTICE_REFUSED } from './core.js';
import { ACTION_EVENT_TYPES, ACTION_STATES, CHECK_RESULTS, TITLE_MAX, deriveActions, nextActionId, validDate } from './actions.js';
import { walkSourceId, stepIdOfSource } from './walk-actions.js';
import { ALL_ROLES } from './kit.js';

export const WALK_FILE_FORMAT = 'ospeli-walks';
export const WALK_FILE_VERSION = 1;
const MAPS_KEY = 'process-maps';
const MAX_FILE_CHARS = 5_000_000;
const MAX_MAPS = 200;
export const WALKS_REFUSED = 'Walks not added. Nothing was changed.';

const TAG = /^[a-z0-9]{6,16}$/;
const POOLED_WALK = /^walk-\d{3,}@[a-z0-9]{6,16}$/;
const POOLED_MAP = /^map-\d{3,}@[a-z0-9]{6,16}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/;
const isTime = (v) => typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

const pooled = (id, tag) => (String(id).includes('@') ? String(id) : `${id}@${tag}`);
// #472 item 3: the example's own maps and walks (marked `example` by core/example-month.js) are made
// the same on every phone, so they are pooled under one fixed tag, not the phone's: two example
// phones then know each other's example walks as already here, and a walk a person walks is still new.
const EXAMPLE_TAG = 'example';
const tagOf = (x, tag) => (x?.example === true ? EXAMPLE_TAG : tag);
const recKey = (r, tag) => pooled(r.id, tagOf(r, tag));
const mapKey = (m, tag) => m.pool || pooled(m.id, tagOf(m, tag));
// Every pooled id a map is known by: its own and those of maps a person joined to it (#387).
const mapKeys = (m, tag) => [mapKey(m, tag), ...(Array.isArray(m.alsoPool) ? m.alsoPool : [])];
const STEP_ID = /^map-\d{1,8}-s\d{1,6}$/;
const MAX_ALSO = 50;
const MAX_ACTIONS = 100;
const ACTION_KEYS = ['step', 'title', 'ownerRole', 'status', 'dueDate', 'checkBy', 'checkResult', 'createdAt', 'createdByRole', 'updatedAt', 'doneAt', 'doneByRole', 'checkedAt', 'checkedByRole'];
const words = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
const stepsKey = (m) => (Array.isArray(m.today) ? m.today.map((x) => words(x?.name)).join('\u0001') : '');
const sameVisit = (a, b) => words(a.title) === words(b.title) && a.today?.length > 0 && stepsKey(a) === stepsKey(b);
const prefixOf = (m) => /^(map-\d{1,8})-s\d{1,6}$/.exec(m.today?.[0]?.id || '')?.[1] || null;
// Move a step id onto another map's ids: by position for a joined map (the same steps by name), by
// map prefix for a copy of the same map.
function stepMover(from, to, byPosition) {
  if (byPosition) {
    const dict = new Map(from.today.map((x, i) => [x.id, to.today[i]?.id]));
    return (id) => (dict.has(id) ? dict.get(id) : id);
  }
  const a = prefixOf(from); const b = prefixOf(to);
  if (!a || !b || a === b) return (id) => id;
  const re = new RegExp(`(?<![\\w])${a}-s(\\d+)(?!\\d)`, 'g');
  return (id) => (typeof id === 'string' ? id.replace(re, `${b}-s$1`) : id);
}
// Every string in a value, moved (step ids inside suggestion ids too: "wait-map-001-s2").
const moveAll = (v, mv) => (typeof v === 'string' ? mv(v) : Array.isArray(v) ? v.map((x) => moveAll(x, mv)) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moveAll(x, mv)])) : v);
const roleOk = (r) => typeof r === 'string' && ALL_ROLES.includes(r);
function newTag() {
  const b = new Uint8Array(4);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const storeOf = (v) => {
  const s = v || { maps: [], guideOn: true, nextId: 1 };
  if (!TAG.test(s.poolTag || '')) s.poolTag = newTag();
  return s;
};

// This phone's walked maps as one file. Records the export in the audit trail by role, with counts.
export async function walkFileFrom(core, actor) {
  // Practice walks never leave the phone as real ones (#343; security read, 10 Dec): in practice the
  // file is empty and says why, and nothing is recorded. The weekly and clinic files refuse the same way.
  if (core.practice) return { file: { format: WALK_FILE_FORMAT, version: WALK_FILE_VERSION, exportedAt: core.now(), maps: [] }, maps: 0, walks: 0, practice: PRACTICE_REFUSED };
  let tag = null; let maps = [];
  await core.updateMeta(MAPS_KEY, (v) => { const s = storeOf(v); tag = s.poolTag; maps = clone(s.maps); return s; }, null);
  const acts = deriveActions(await core.events({ type: ACTION_EVENT_TYPES })).all.filter((a) => a.status !== 'dropped');
  // Each map's walks in date order, its mark counted in that order (core/walk-order.js, #444).
  const out = maps.filter((m) => m.walk).map(inDateOrder).map((m) => {
    const { id, ...rest } = m;
    const steps = new Set(m.today.map((x) => x.id));
    const actions = [];
    for (const a of acts) {
      const step = a.sources.map((x) => (x.kind === 'walk' ? stepIdOfSource(x.id) : null)).find((x) => x && steps.has(x));
      if (step && actions.length < MAX_ACTIONS) actions.push({ step, ...Object.fromEntries(ACTION_KEYS.slice(1).filter((k) => a[k] != null).map((k) => [k, a[k]])) });
    }
    return { ...rest, pool: mapKey(m, tag), walk: { ...m.walk, id: recKey(m.walk, tag) }, walks: walkRecords(m).map((r) => ({ ...r, id: recKey(r, tag) })), actions };
  });
  const walks = out.reduce((n, m) => n + m.walks.length, 0);
  const file = { format: WALK_FILE_FORMAT, version: WALK_FILE_VERSION, exportedAt: core.now(), maps: out };
  await core.recordAs(actor, 'walks.exported', null, { maps: out.length, walks });
  return { file, maps: out.length, walks };
}

// The plain-words reason a file is refused, or the file. Never the parser's own words.
const NOT_WALK_FILE = 'This is not an Ospeli walk file.';
const damaged = (where) => ({ error: `This walk file is damaged (${where}). Save it again on the phone it came from.` });
export function readWalkFile(text) {
  if (typeof text !== 'string' || !text.length || text.length > MAX_FILE_CHARS) return { error: NOT_WALK_FILE };
  let f;
  try { f = JSON.parse(text); } catch { return { error: NOT_WALK_FILE }; }
  if (!isObj(f)) return { error: NOT_WALK_FILE };
  if (f.format === 'ospeli-export') return { error: 'This is a full data export, not a walk file. Use Import above for it.' };
  if (f.format !== WALK_FILE_FORMAT) return { error: NOT_WALK_FILE };
  if (Number.isInteger(f.version) && f.version > WALK_FILE_VERSION) return { error: 'This walk file is from a newer Ospeli. Update this phone, then try again.' };
  if (f.version !== WALK_FILE_VERSION) return { error: 'This walk file\'s version cannot be read.' };
  if (!Array.isArray(f.maps) || f.maps.length > MAX_MAPS) return damaged('the list of maps');
  const pools = new Set();
  for (const [i, m] of f.maps.entries()) {
    const at = `map ${i + 1}`;
    if (!isObj(m) || typeof m.pool !== 'string' || !POOLED_MAP.test(m.pool) || pools.has(m.pool)) return damaged(at);
    pools.add(m.pool);
    if (typeof m.title !== 'string' || !m.title.trim() || m.title.length > 200) return damaged(`${at}, its name`);
    // Night list 2, item 5: a map's own steps get the tap-field checks a walk's steps get (tapsRead).
    const mapStep = (s) => isObj(s) && typeof s.id === 'string' && tapsRead(s);
    if (!Array.isArray(m.today) || !m.today.every(mapStep)) return damaged(`${at}, its steps`);
    if (m.proposed != null && !(Array.isArray(m.proposed) && m.proposed.every(mapStep))) return damaged(`${at}, its steps`);
    if (!isObj(m.walk) || typeof m.walk.id !== 'string' || !POOLED_WALK.test(m.walk.id)) return damaged(`${at}, its first walk`);
    if (!Array.isArray(m.walks) || !m.walks.length || m.walks.length > MAX_WALKS_PER_MAP) return damaged(`${at}, its walks`);
    if (m.alsoPool != null && (!Array.isArray(m.alsoPool) || m.alsoPool.length > MAX_ALSO || !m.alsoPool.every((p) => typeof p === 'string' && POOLED_MAP.test(p)))) return damaged(at);
    if (m.actions != null) {
      if (!Array.isArray(m.actions) || m.actions.length > MAX_ACTIONS) return damaged(`${at}, its actions`);
      for (const [j, a] of m.actions.entries()) {
        const w = `${at}, action ${j + 1}`;
        const date = (v) => v == null || (typeof v === 'string' && validDate(v));
        const role = (v) => v == null || (typeof v === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(v));
        if (!isObj(a) || typeof a.step !== 'string' || !STEP_ID.test(a.step) || !m.today.some((x) => x.id === a.step)) return damaged(w);
        if (typeof a.title !== 'string' || a.title.trim().length < 3 || a.title.length > TITLE_MAX) return damaged(w);
        if (!Object.hasOwn(ACTION_STATES, a.status) || !(a.checkResult == null || Object.hasOwn(CHECK_RESULTS, a.checkResult))) return damaged(w);
        if (!date(a.dueDate) || !date(a.checkBy) || ![a.ownerRole, a.createdByRole, a.doneByRole, a.checkedByRole].every(role)) return damaged(w);
        if (!isTime(a.createdAt) || ![a.updatedAt, a.doneAt, a.checkedAt].every((v) => v == null || isTime(v))) return damaged(`${w}, its times`);
      }
    }
    const ids = new Set();
    for (const [j, r] of m.walks.entries()) {
      const w = `${at}, walk ${j + 1}`;
      if (!isObj(r) || typeof r.id !== 'string' || !POOLED_WALK.test(r.id) || ids.has(r.id)) return damaged(w);
      ids.add(r.id);
      if (!isTime(r.startedAt) || !(r.finishedAt == null || isTime(r.finishedAt))) return damaged(`${w}, its times`);
      if (!Array.isArray(r.steps) || r.steps.length > 200) return damaged(`${w}, its steps`);
      const secs = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (!r.steps.every((s) => isObj(s) && secs(s.waitSec) && secs(s.workSec) && (s.stepId == null || typeof s.stepId === 'string') && tapsRead(s))) return damaged(`${w}, its steps`);
      if (r.finishWaitReason != null && !waitReasonText(r.finishWaitReason)) return damaged(`${w}, its reason`);
    }
  }
  // Step names and roles are free text: the same check as a map's own text.
  let hit = null;
  const look = (v) => {
    if (hit) return;
    // A name with a title is refused here as it is when typed on the phone and in a full import (10 Dec).
    if (typeof v === 'string') { if (!isTime(v) && (personalDetailIn(v) || personNameIn(v))) hit = v; return; }
    if (typeof v === 'number') { if (personalDetailIn(String(v))) hit = v; return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v) && (personalDetailIn(k) || personNameIn(k))) { hit = k; return; } look(x); }
  };
  // An action's dates are dates by design; its title is free text and is checked.
  look(f.maps.map(({ actions, ...m }) => m));
  for (const m of f.maps) for (const a of m.actions || []) look(a.title);
  if (hit != null) return { error: 'This walk file has text that looks like personal details (a name with a title, a phone, record or ID number, an email address or a date). Walk files carry step names, roles and times only.' };
  // #459 point 1: a map keeps only the fields Ospeli writes (core/processmap.js newMap and the walk,
  // pooling and change-mark fields), so a field added to a file by hand (say, patientName) is neither
  // stored on this phone nor sent on in its next walks file. Left out, not refused: a phone on another
  // build may not write every field, and no walk or time is lost by leaving one out.
  // Security read of 29 Dec: a walk's step keeps only the fields core/walk.js recordFromWalk writes, the same way.
  const keep = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.has(k)));
  // Night list 2, item 5: a map's own steps (today and proposed) keep only the fields Ospeli writes on them.
  const maps = f.maps.map((m) => {
    const out = { ...keep(m, MAP_FILE_KEYS), walks: m.walks.map((r) => ({ ...r, steps: r.steps.map((x) => keep(x, STEP_FILE_KEYS)) })) };
    for (const v of ['today', 'proposed']) if (Array.isArray(out[v])) out[v] = out[v].map((x) => keep(x, MAP_STEP_FILE_KEYS));
    return out;
  });
  return { file: { ...f, maps } };
}
// Where a step's taps fell and when each note was made (#124 items 4 and 5, #223 item 1), and "time
// unsure": whole seconds from the walk's start, a start not after its end, one time per note counted.
const wholeSecs = (v) => Number.isInteger(v) && v >= 0;
function tapsRead(s) {
  if (![s.startSec, s.endSec].every((v) => v == null || wholeSecs(v))) return false;
  if (s.startSec != null && s.endSec != null && s.startSec > s.endSec) return false;
  if (s.notedAtSec != null && !(Array.isArray(s.notedAtSec) && s.notedAtSec.length <= MAX_WAIT_NOTES && s.notedAtSec.length === s.notedInWait && s.notedAtSec.every(wholeSecs))) return false;
  return s.unsure == null || typeof s.unsure === 'boolean';
}
export const STEP_FILE_KEYS = new Set(['stepId', 'name', 'role', 'waitSec', 'workSec', 'waitNotSeenSec', 'workNotSeenSec', 'interrupted', 'interruptedWaitSec', 'interruptions',
  'waitReason', 'stopReason', 'typed', 'nameFrom', 'roleFrom', 'again', 'afterVisit', 'moment', 'notedInWait', 'msg', 'inWait', 'handsOn', 'startSec', 'endSec', 'notedAtSec', 'unsure']);
// The fields of a map's own step: core/processmap.js newMap and ospeli_maps_step_add, core/walk.js
// mapStepsFromWalk and dropStaleSeconds, ospeli_maps_step_update (core/core-process.js MAP_STEP).
export const MAP_STEP_FILE_KEYS = new Set(['id', 'name', 'role', 'wait', 'work', 'msg', 'par', 'waitSec', 'workSec', 'interrupted', 'edited', 'plannedWait',
  'waitNotSeenSec', 'workNotSeenSec', 'interruptedWaitSec', 'interruptions', 'inWait', 'handsOn', 'notedInWait', 'waitReason', 'stopReason', 'typed',
  'nameFrom', 'roleFrom', 'again', 'afterVisit', 'moment', 'startSec', 'endSec', 'notedAtSec', 'unsure']);
export const MAP_FILE_KEYS = new Set(['title', 'start', 'from', 'today', 'proposed', 'tried', 'hidden', 'revision', 'nextStep', 'createdAt', 'createdByRole', 'updatedAt',
  'agreed', 'walk', 'walks', 'changeAfterWalk', 'changeMovedAt', 'changeCleared', 'siteId', 'example', 'pool', 'alsoPool', 'actions']);

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
export function poolWords({ added = 0, already = 0, newMaps = 0, full = 0, declined = 0, actions = 0, beforeMark = 0 }) {
  let s = `${n(added, 'new walk')}, ${already} already here.`;
  // #444: a walk dated before a change a person marked, added after the mark.
  if (beforeMark) s += beforeMark === 1 ? ' 1 walk is from before the change you marked: it counts as before the change.' : ` ${beforeMark} walks are from before the change you marked: they count as before the change.`;
  if (newMaps) s += ` ${n(newMaps, 'map')} added.`;
  if (full) s += ` ${full} not added: a map holds at most ${MAX_WALKS_PER_MAP} walks.`;
  if (declined) s += ` ${n(declined, 'walk')} not added, as you chose.`;
  if (actions) s += ` ${n(actions, 'action')} added.`;
  if (!added && !full && !actions) s += ' Nothing was changed.';
  return s;
}

const byStart = (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt);

// The question for a file map that looks like a map here (#387), in plain words.
export const joinQuestion = (walks, title) => `Add ${walks === 1 ? 'this walk' : `these ${walks} walks`} to ${title}?`;

// Add a walk file's walks to this phone. Returns { ok, words, ... }; a refused file changes nothing.
// When a map in the file is not known here but a map here has the same name and steps, nothing is
// changed and the answer is { ok: true, ask: [{ pool, mapId, title, walks, question }] }: the person
// answers, and the file is added again with join: { [pool]: true (add to that map) | false (not now) }.
export async function addWalkFile(core, text, actor, { join = {} } = {}) {
  // In practice the walks would go into practice storage only and be gone when it ends (10 Dec).
  if (core.practice) return { ok: false, words: `${WALKS_REFUSED} ${PRACTICE_REFUSED}` };
  const read = readWalkFile(text);
  if (read.error) return { ok: false, words: `${WALKS_REFUSED} ${read.error}` };
  const file = read.file;
  let added = 0; let already = 0; let newMaps = 0; let full = 0; let joined = 0; let declined = 0; let beforeMark = 0;
  let ask = []; let wanted = [];
  try {
    await core.updateMeta(MAPS_KEY, (v) => {
      const s = storeOf(v ? clone(v) : null);
      added = 0; already = 0; newMaps = 0; full = 0; joined = 0; declined = 0; beforeMark = 0; ask = []; wanted = [];
      const known = (fm, m) => { const ks = mapKeys(m, s.poolTag); return [fm.pool, ...(fm.alsoPool || [])].some((k) => ks.includes(k)); };
      // First the questions: a person answers before anything is added.
      for (const fm of file.maps) {
        if (s.maps.some((m) => m.walk && known(fm, m)) || join[fm.pool] != null) continue;
        const like = s.maps.find((m) => m.walk && sameVisit(m, fm));
        if (like) {
          const have = new Set(walkRecords(like).map((r) => recKey(r, s.poolTag)));
          const walks = fm.walks.filter((r) => !have.has(r.id)).length;
          ask.push({ pool: fm.pool, mapId: like.id, title: like.title, walks, question: joinQuestion(walks, like.title) });
        }
      }
      if (ask.length) return v;
      for (const fm of file.maps) {
        let here = s.maps.find((m) => m.walk && known(fm, m));
        let byPosition = false;
        if (!here && join[fm.pool] === false) { declined += fm.walks.length; continue; }
        if (!here && join[fm.pool] === true) {
          here = s.maps.find((m) => m.walk && sameVisit(m, fm));
          if (here) {
            byPosition = true; joined += 1;
            here.alsoPool = [...new Set([...(here.alsoPool || []), fm.pool, ...(fm.alsoPool || [])])].filter((k) => k !== mapKey(here, s.poolTag)).slice(0, MAX_ALSO);
          }
        }
        if (!here) {
          const taken = new Set(s.maps.map((m) => m.id));
          let id;
          do { id = `map-${String(s.nextId).padStart(3, '0')}`; s.nextId += 1; } while (taken.has(id));
          const mv = stepMover(fm, { today: [{ id: `${id}-s1` }] }, false);
          const { actions, ...rest } = clone(fm);
          const m = { ...rest, id, pool: fm.pool, today: moveAll(fm.today, mv), walks: moveAll(clone(fm.walks), mv).sort(byStart) };
          // Stored in date order: a mark from an older phone's file is counted in that order too (#444).
          if (Number.isInteger(fm.changeAfterWalk) && fm.changeAfterWalk > 0) m.changeAfterWalk = markInStartOrder(fm.walks, fm.changeAfterWalk);
          for (const k of ['proposed', 'tried', 'hidden']) if (fm[k] != null) m[k] = moveAll(fm[k], mv);
          s.maps.push(m);
          added += fm.walks.length; newMaps += 1;
          for (const a of fm.actions || []) wanted.push({ ...a, step: mv(a.step) });
          continue;
        }
        const mv = stepMover(fm, here, byPosition);
        // Added after the walks already stored, never in between: the change mark keeps its moment (#444).
        const records = storedWalks(here);
        const have = new Set(records.map((r) => recKey(r, s.poolTag)));
        const fresh = [];
        for (const r of fm.walks) {
          if (have.has(r.id)) { already += 1; continue; }
          if (records.length + fresh.length >= MAX_WALKS_PER_MAP) { full += 1; continue; }
          fresh.push({ ...clone(r), steps: r.steps.map((x) => ({ ...clone(x), ...(x.stepId != null ? { stepId: mv(x.stepId) } : {}) })) });
        }
        if (fresh.length || byPosition) {
          here.walks = [...records, ...fresh.sort(byStart)];
          // Walks from before the change a person marked count as before it; said so in plain words.
          beforeMark += addedBeforeMark(records, here.changeAfterWalk, fresh);
          here.revision = (here.revision || 1) + 1; here.updatedAt = core.now();
          added += fresh.length;
        }
        const steps = new Set(here.today.map((x) => x.id));
        for (const a of fm.actions || []) { const step = mv(a.step); if (steps.has(step)) wanted.push({ ...a, step }); }
      }
      return s;
    }, null);
  } catch (err) {
    // A browser's refusal may carry no message (a full phone's QuotaExceededError): still said (reliability lane 1).
    return { ok: false, words: `${WALKS_REFUSED} ${err?.message || `This phone could not save${err?.name ? ` (${err.name})` : ''}.`}` };
  }
  if (ask.length) return { ok: true, ask, words: ask.map((q) => q.question).join(' ') };
  let actions = 0;
  if (wanted.length) {
    try { actions = await addActions(core, wanted, actor); } catch { actions = 0; }
  }
  const detail = { maps: file.maps.length, newMaps, added, already, full, ...(joined ? { joined } : {}), ...(declined ? { declined } : {}), ...(actions ? { actions } : {}) };
  await core.recordAs(actor, 'walks.imported', null, detail);
  // beforeMark is said, not kept: the audit entry stays as it was.
  return { ok: true, ...detail, ...(beforeMark ? { beforeMark } : {}), words: poolWords({ ...detail, beforeMark }) };
}

// The file's actions on this phone: a new one is raised with its own id here and its state as in the
// file; one already here (same title, same step) is moved on if the file's is further on and newer.
// Each event keeps the role that did it on the other phone. Returns how many were added.
async function addActions(core, wanted, actor) {
  let count = 0;
  await core.appendChecked(async (evs) => {
    count = 0;
    const { all } = deriveActions(evs.filter((e) => ACTION_EVENT_TYPES.includes(e.type)));
    const out = [];
    let next = nextActionId(evs);
    const role = (r) => (roleOk(r) ? r : actor.role);
    const ev = (type, subject, r, at, data = null) => ({ type, subject, actorRole: role(r), at, data });
    const moveOn = (id, from, a) => {
      const later = [];
      if (a.status === 'in-progress' && from === 'open') later.push(ev('action.status', id, a.createdByRole, a.updatedAt || a.createdAt, { status: 'in-progress' }));
      if (a.status === 'done' && from !== 'done') later.push(ev('action.status', id, a.doneByRole, a.doneAt || a.updatedAt || a.createdAt, { status: 'done' }));
      if (a.status === 'done' && a.checkResult) later.push(ev('action.checked', id, a.checkedByRole, a.checkedAt || a.updatedAt || a.createdAt, { result: a.checkResult }));
      return later;
    };
    const rank = { open: 0, 'in-progress': 1, done: 2 };
    const seen = new Set();
    for (const a of wanted) {
      const src = walkSourceId(a.step);
      const key = `${words(a.title)}|${src}`;
      if (!src || seen.has(key)) continue;
      seen.add(key);
      const here = all.find((x) => words(x.title) === key.split('|')[0] && x.sources.some((y) => y.kind === 'walk' && y.id === src));
      if (here) {
        // Only forward, and never from an older copy than the one here; a checked action stays as it is.
        if (here.checkResult || here.status === 'dropped' || Date.parse(a.updatedAt || a.createdAt) < Date.parse(here.updatedAt)) continue;
        if (rank[a.status] > rank[here.status] || (a.status === 'done' && a.checkResult)) out.push(...moveOn(here.id, here.status, a));
        continue;
      }
      if (a.status === 'dropped') continue;
      const id = next;
      next = `act-${String(Number(id.slice(4)) + 1).padStart(5, '0')}`;
      const data = { title: a.title.trim(), ownerRole: roleOk(a.ownerRole) ? a.ownerRole : actor.role, sourceKind: 'walk', sourceId: src, ...(a.dueDate ? { dueDate: a.dueDate } : {}), ...(a.checkBy ? { checkBy: a.checkBy } : {}) };
      out.push(ev('action.created', id, a.createdByRole, a.createdAt, data), ...moveOn(id, 'open', a));
      count += 1;
    }
    return out;
  });
  return count;
}
