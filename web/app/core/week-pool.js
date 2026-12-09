// One weekly file per phone (ospeli/ospeli#426, founder decision 7 Dec): in January each person uses
// their own phone, and the walks and clinic taps are combined once a week from each phone's file. A
// weekly file is the phone's walks file (core/walk-pool.js) and its clinic taps file
// (core/clinic-pool.js) in one, so one tap on the Data page adds both. Nothing new is counted here:
// each part is added by its own code, which only ever adds and adds each walk and each tap once (by
// pooled id), so the same file twice adds nothing. A visit walked on two phones is asked about first
// (#387), and nothing at all, clinic taps included, is added until a person answers.
//
// The same control takes a plain walks file or clinic taps file. A file with a damaged part, or with
// clinic taps from a phone set up differently, is refused whole: nothing is changed.
import { walkFileFrom, addWalkFile, readWalkFile, WALK_FILE_FORMAT } from './walk-pool.js';
import { clinicFileFrom, addClinicFile, readClinicFile, setupProblem, CLINIC_FILE_FORMAT, TAP_TYPES } from './clinic-pool.js';
import { PRACTICE_REFUSED } from './core.js';

export const WEEK_FILE_FORMAT = 'ospeli-week';
export const WEEK_FILE_VERSION = 1;
export const WEEK_REFUSED = 'Not added. Nothing was changed.';
const MAX_FILE_CHARS = 25_000_000;
const SETUP_TYPES = new Set(['slot.template-set', 'session.planned']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const tapsIn = (clinic) => (clinic?.events || []).filter((e) => TAP_TYPES.has(e.type) && !SETUP_TYPES.has(e.type)).length;

// This phone's weekly file: its walks and its clinic taps. Each part records its own save in the audit trail.
export async function weekFileFrom(core, actor) {
  const w = await walkFileFrom(core, actor);
  const c = await clinicFileFrom(core, actor);
  const file = { format: WEEK_FILE_FORMAT, version: WEEK_FILE_VERSION, exportedAt: core.now(), walks: w.file, clinic: c.file };
  return { file, maps: w.maps, walks: w.walks, taps: c.taps };
}

// { file: { walks, clinic } } (each part a checked file, or null when it holds nothing), or { error }.
const NOT_WEEK_FILE = 'This is not an Ospeli weekly file.';
export function readWeekFile(text) {
  if (typeof text !== 'string' || !text.length || text.length > MAX_FILE_CHARS) return { error: NOT_WEEK_FILE };
  let f;
  try { f = JSON.parse(text); } catch { return { error: NOT_WEEK_FILE }; }
  if (!isObj(f)) return { error: NOT_WEEK_FILE };
  if (f.format === WALK_FILE_FORMAT) { const r = readWalkFile(text); return r.error ? r : { file: { walks: r.file.maps.length ? r.file : null, clinic: null } }; }
  if (f.format === CLINIC_FILE_FORMAT) { const r = readClinicFile(text); return r.error ? r : { file: { walks: null, clinic: tapsIn(r.file) ? r.file : null } }; }
  if (f.format === 'ospeli-export') return { error: 'This is a full data export, not a weekly file. Use Import above for it.' };
  if (f.format !== WEEK_FILE_FORMAT) return { error: NOT_WEEK_FILE };
  if (Number.isInteger(f.version) && f.version > WEEK_FILE_VERSION) return { error: 'This weekly file is from a newer Ospeli. Update this phone, then try again.' };
  if (f.version !== WEEK_FILE_VERSION) return { error: 'This weekly file\'s version cannot be read.' };
  const out = { walks: null, clinic: null };
  if (f.walks != null) {
    const r = readWalkFile(JSON.stringify(f.walks));
    if (r.error) return r;
    if (r.file.maps.length) out.walks = r.file;
  }
  if (f.clinic != null) {
    const r = readClinicFile(JSON.stringify(f.clinic));
    if (r.error) return r;
    if (tapsIn(r.file)) out.clinic = r.file;
  }
  return { file: out };
}

const NOTHING = / ?Nothing was changed\.$/;
const quiet = (s) => String(s || '').replace(NOTHING, '');

// Add another phone's weekly file (or walks file, or clinic taps file) to this phone. Returns
// { ok, words, walks, clinic } (walks, clinic: each part's own answer, or null when the file has none),
// or { ok: true, ask, words } when a person must first answer about a visit walked on two phones; the
// file is then added again with join, as core/walk-pool.js addWalkFile takes it.
export async function addWeekFile(core, text, actor, { join = {} } = {}) {
  if (core.practice) return { ok: false, words: `${WEEK_REFUSED} ${PRACTICE_REFUSED}` };
  const read = readWeekFile(text);
  if (read.error) return { ok: false, words: `${WEEK_REFUSED} ${read.error}` };
  const { walks, clinic } = read.file;
  if (!walks && !clinic) return { ok: true, walks: null, clinic: null, words: 'No walks and no clinic taps in this file. Nothing was changed.' };
  if (clinic) {
    const problem = setupProblem(clinic.setup, await core.listEntities());
    if (problem) return { ok: false, words: `${WEEK_REFUSED} ${problem}` };
  }
  let w = null; let c = null;
  if (walks) {
    w = await addWalkFile(core, JSON.stringify(walks), actor, { join });
    if (!w.ok) return { ok: false, words: `${WEEK_REFUSED} ${w.words}` };
    if (w.ask?.length) return { ok: true, ask: w.ask, words: w.words };
  }
  if (clinic) {
    c = await addClinicFile(core, JSON.stringify(clinic), actor);
    if (!c.ok) return { ok: false, walks: w, clinic: c, words: `${w ? `Walks: ${quiet(w.words)} ` : ''}${c.words}` };
  }
  const changed = (w && (w.added || w.actions)) || (c && c.events);
  const words = [w ? `Walks: ${quiet(w.words)}` : null, c ? `Clinic taps: ${quiet(c.words)}` : null].filter(Boolean).join(' ');
  return { ok: true, walks: w, clinic: c, added: (w?.added || 0) + (c?.added || 0), words: changed ? words : `${words} Nothing was changed.` };
}
