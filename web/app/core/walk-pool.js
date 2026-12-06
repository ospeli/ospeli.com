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
import { walkRecords, MAX_WALKS_PER_MAP } from './walk.js';
import { personalDetailIn } from './processmap.js';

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
const mapKey = (m, tag) => m.pool || pooled(m.id, tag);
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
  let tag = null; let maps = [];
  await core.updateMeta(MAPS_KEY, (v) => { const s = storeOf(v); tag = s.poolTag; maps = clone(s.maps); return s; }, null);
  const out = maps.filter((m) => m.walk).map((m) => {
    const { id, ...rest } = m;
    return { ...rest, pool: mapKey(m, tag), walk: { ...m.walk, id: pooled(m.walk.id, tag) }, walks: walkRecords(m).map((r) => ({ ...r, id: pooled(r.id, tag) })) };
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
    if (!Array.isArray(m.today) || !m.today.every((s) => isObj(s) && typeof s.id === 'string')) return damaged(`${at}, its steps`);
    if (m.proposed != null && !Array.isArray(m.proposed)) return damaged(`${at}, its steps`);
    if (!isObj(m.walk) || typeof m.walk.id !== 'string' || !POOLED_WALK.test(m.walk.id)) return damaged(`${at}, its first walk`);
    if (!Array.isArray(m.walks) || !m.walks.length || m.walks.length > MAX_WALKS_PER_MAP) return damaged(`${at}, its walks`);
    const ids = new Set();
    for (const [j, r] of m.walks.entries()) {
      const w = `${at}, walk ${j + 1}`;
      if (!isObj(r) || typeof r.id !== 'string' || !POOLED_WALK.test(r.id) || ids.has(r.id)) return damaged(w);
      ids.add(r.id);
      if (!isTime(r.startedAt) || !(r.finishedAt == null || isTime(r.finishedAt))) return damaged(`${w}, its times`);
      if (!Array.isArray(r.steps) || r.steps.length > 200) return damaged(`${w}, its steps`);
      const secs = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (!r.steps.every((s) => isObj(s) && secs(s.waitSec) && secs(s.workSec) && (s.stepId == null || typeof s.stepId === 'string'))) return damaged(`${w}, its steps`);
    }
  }
  // Step names and roles are free text: the same check as a map's own text.
  let hit = null;
  const look = (v) => {
    if (hit) return;
    if (typeof v === 'string') { if (!isTime(v) && personalDetailIn(v)) hit = v; return; }
    if (typeof v === 'number') { if (personalDetailIn(String(v))) hit = v; return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v) && personalDetailIn(k)) { hit = k; return; } look(x); }
  };
  look(f.maps);
  if (hit != null) return { error: 'This walk file has text that looks like personal details (a phone, record or ID number, an email address or a date). Walk files carry step names, roles and times only.' };
  return { file: f };
}

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
export function poolWords({ added = 0, already = 0, newMaps = 0, full = 0 }) {
  let s = `${n(added, 'new walk')}, ${already} already here.`;
  if (newMaps) s += ` ${n(newMaps, 'map')} added.`;
  if (full) s += ` ${full} not added: a map holds at most ${MAX_WALKS_PER_MAP} walks.`;
  if (!added && !full) s += ' Nothing was changed.';
  return s;
}

const byStart = (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt);

// Add a walk file's walks to this phone. Returns { ok, words, ... }; a refused file changes nothing.
export async function addWalkFile(core, text, actor) {
  const read = readWalkFile(text);
  if (read.error) return { ok: false, words: `${WALKS_REFUSED} ${read.error}` };
  const file = read.file;
  let added = 0; let already = 0; let newMaps = 0; let full = 0;
  try {
    await core.updateMeta(MAPS_KEY, (v) => {
      const s = storeOf(v ? clone(v) : null);
      added = 0; already = 0; newMaps = 0; full = 0;
      for (const fm of file.maps) {
        const here = s.maps.find((m) => m.walk && mapKey(m, s.poolTag) === fm.pool);
        if (!here) {
          const taken = new Set(s.maps.map((m) => m.id));
          let id;
          do { id = `map-${String(s.nextId).padStart(3, '0')}`; s.nextId += 1; } while (taken.has(id));
          s.maps.push({ ...clone(fm), id, pool: fm.pool, walks: clone(fm.walks).sort(byStart) });
          added += fm.walks.length; newMaps += 1;
          continue;
        }
        const records = walkRecords(here);
        const have = new Set(records.map((r) => pooled(r.id, s.poolTag)));
        const fresh = [];
        for (const r of fm.walks) {
          if (have.has(r.id)) { already += 1; continue; }
          if (records.length + fresh.length >= MAX_WALKS_PER_MAP) { full += 1; continue; }
          fresh.push(clone(r));
        }
        if (fresh.length) {
          here.walks = [...records, ...fresh.sort(byStart)];
          here.revision = (here.revision || 1) + 1; here.updatedAt = core.now();
          added += fresh.length;
        }
      }
      return s;
    }, null);
  } catch (err) {
    return { ok: false, words: `${WALKS_REFUSED} ${err?.message || ''}`.trim() };
  }
  const detail = { maps: file.maps.length, newMaps, added, already, full };
  await core.recordAs(actor, 'walks.imported', null, detail);
  return { ok: true, ...detail, words: poolWords(detail) };
}
