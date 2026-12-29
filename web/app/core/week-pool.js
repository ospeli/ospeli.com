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
import { clinicFileFrom, addClinicFile, readClinicFile, setupProblem, limitSetupWords, clinicScope, dayWords, CLINIC_FILE_FORMAT, TAP_TYPES } from './clinic-pool.js';
import { PRACTICE_REFUSED, storageRefusal } from './core.js';
import { canonical, sha256 } from './audit.js';
import { roleById } from './model.js';

export const WEEK_FILE_FORMAT = 'ospeli-week';
export const WEEK_FILE_VERSION = 1;
export const WEEK_REFUSED = 'Not added. Nothing was changed.';
const MAX_FILE_CHARS = 25_000_000;
const SETUP_TYPES = new Set(['slot.template-set', 'session.planned']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const MAPS_KEY = 'process-maps';
const PHONE_TAG = /^[0-9a-f]{8}$/;
const tapsIn = (clinic) => (clinic?.events || []).filter((e) => TAP_TYPES.has(e.type) && !SETUP_TYPES.has(e.type)).length;

// This phone's weekly file: its walks and its clinic taps. Each part records its own save in the audit trail.
export async function weekFileFrom(core, actor) {
  const w = await walkFileFrom(core, actor);
  const c = await clinicFileFrom(core, actor);
  // #442: the phone's walk pool tag (a random label made once per phone; names no person and no
  // device), so the combining phone can list each phone's file once. Older readers ignore it.
  const phone = (await core.getMeta(MAPS_KEY, null))?.poolTag;
  const file = { format: WEEK_FILE_FORMAT, version: WEEK_FILE_VERSION, exportedAt: core.now(), ...(PHONE_TAG.test(phone || '') ? { phone } : {}), walks: w.file, clinic: c.file };
  return { file, maps: w.maps, walks: w.walks, taps: c.taps, sites: await ownTapSites(core) };
}

// #493 (SIM-1 layer 2 week 3): one desk covering two sites saved two files of one name
// (ospeli-week-<date>-clinic-receptionist.json), so on one USB stick the Second site's file overwrote
// the Main site's. On a phone with its own set-up, the sites this phone's own clinic taps are from
// (taps added from other phones' files do not count), in set-up order; [] when none, or no own set-up.
async function ownTapSites(core) {
  const own = await Promise.resolve(core.getMeta('own-site', null)).catch(() => null);
  if (!own?.sites?.length) return [];
  const [events, entities] = await Promise.all([core.events(), core.listEntities()]);
  const mine = events.filter((e) => !(typeof e.data?.pool === 'string'));
  return clinicScope({ events: mine, entities })?.withTaps || [];
}

// A weekly file's name: the day, the site when this phone's own taps are from one site only (#493), and
// the phone's role (#481 item 9): ospeli-week-2027-01-18-second-site-clinic-receptionist.json. Letters,
// digits and hyphens only, so every phone, chat app and USB stick keeps it as it is.
const slug = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
// #500 item 1: the day in the name is the site's day (offsetMinutes, the site clock), not UTC's.
export function weekFileName({ exportedAt, role, sites = [], offsetMinutes = 0 }) {
  const site = Array.isArray(sites) && sites.length === 1 ? slug(sites[0]) : '';
  const t = Date.parse(exportedAt);
  const day = Number.isFinite(t) ? new Date(t + (Number(offsetMinutes) || 0) * 60e3).toISOString().slice(0, 10) : String(exportedAt).slice(0, 10);
  return `ospeli-week-${day}-${site ? `${site}-` : ''}${String(role || 'phone').replace(/[^a-z0-9-]/g, '')}.json`;
}

// { file: { walks, clinic } } (each part a checked file, or null when it holds nothing), or { error }.
const NOT_WEEK_FILE = 'This is not an Ospeli weekly file.';
// An Ospeli file that stops part way (a chat app or a USB stick that did not copy it whole) is said as
// cut short, so the person asks for it again rather than for another file (reliability lane, 28 Dec).
const CUT_SHORT = 'This file was cut short, so it cannot be read. Save it again on the phone it came from, and send it again.';
const OSPELI_START = /^\s*\{\s*"format"\s*:\s*"ospeli-(week|walks|clinic-taps)"/; // the three files the weekly control takes
export function readWeekFile(text) {
  if (typeof text !== 'string' || !text.length || text.length > MAX_FILE_CHARS) return { error: NOT_WEEK_FILE };
  let f;
  try { f = JSON.parse(text); } catch { return { error: OSPELI_START.test(text) ? CUT_SHORT : NOT_WEEK_FILE }; }
  if (!isObj(f)) return { error: NOT_WEEK_FILE };
  const about = { savedAt: savedAtOf(f.exportedAt), phone: PHONE_TAG.test(f.phone || '') ? f.phone : null };
  if (f.format === WALK_FILE_FORMAT) { const r = readWalkFile(text); return r.error ? r : { ...about, file: { walks: r.file.maps.length ? r.file : null, clinic: null } }; }
  if (f.format === CLINIC_FILE_FORMAT) { const r = readClinicFile(text); return r.error ? r : { ...about, setup: r.file.setup, ...limitOf(r.file), file: { walks: null, clinic: tapsIn(r.file) ? r.file : null } }; }
  if (f.format === 'ospeli-export') return { error: 'This is a full data export, not a weekly file. Use Import above for it.' };
  if (f.format !== WEEK_FILE_FORMAT) return { error: NOT_WEEK_FILE };
  if (Number.isInteger(f.version) && f.version > WEEK_FILE_VERSION) return { error: 'This weekly file is from a newer Ospeli. Update this phone, then try again.' };
  if (f.version !== WEEK_FILE_VERSION) return { error: 'This weekly file\'s version cannot be read.' };
  const out = { walks: null, clinic: null };
  let setup = null; let limit = {};
  if (f.walks != null) {
    const r = readWalkFile(JSON.stringify(f.walks));
    if (r.error) return r;
    if (r.file.maps.length) out.walks = r.file;
  }
  if (f.clinic != null) {
    const r = readClinicFile(JSON.stringify(f.clinic));
    if (r.error) return r;
    setup = r.file.setup;
    limit = limitOf(r.file);
    if (tapsIn(r.file)) out.clinic = r.file;
  }
  // #466: the sending phone's set-up travels even when the file has no tap (#462's set-up-only file),
  // so the combine can check it against this phone's set-up instead of saying nothing about it.
  return { ...about, ...(setup ? { setup } : {}), ...limit, file: out };
}
// The sending phone's long-wait setting (minutes, or null for Off), when its file carries one (#479).
const limitOf = (clinic) => (Object.hasOwn(clinic, 'waitLimit') ? { waitLimit: clinic.waitLimit } : {});
const savedAtOf = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

// A part's own "Nothing was changed." can sit mid-sentence (a clinic file whose limit differs says the
// limit line after it), so it is taken out wherever it is and the combine says it once, at the end
// (SIM-1 week 3 finding, 12 Dec).
const NOTHING = / ?Nothing was changed\./g;
const quiet = (s) => String(s || '').replace(NOTHING, '').trim();

// Add another phone's weekly file (or walks file, or clinic taps file) to this phone. Returns
// { ok, words, walks, clinic } (walks, clinic: each part's own answer, or null when the file has none),
// or { ok: true, ask, words } when a person must first answer about a visit walked on two phones; the
// file is then added again with join, as core/walk-pool.js addWalkFile takes it.
export async function addWeekFile(core, text, actor, opts = {}) {
  // A phone whose storage refuses part way (full, or blocked) may hold part of the file already. Said in
  // words, never thrown, so the Data page says it; the same file again adds only what is missing, each
  // walk and tap once (reliability lane, 28 Dec).
  // The browser's own words are never shown (night list 2 item 3): a full phone is said as full.
  try { return await addParts(core, text, actor, opts); } catch (err) {
    const r = storageRefusal(err);
    return { ok: false, words: r.full
      ? 'Not finished: this phone is full, so it could not save all of it. Free up space, then add the same file again: nothing in it is added twice.'
      : `Not finished: this phone could not save all of it (${r.name}). Add the same file again: nothing in it is added twice.` };
  }
}
async function addParts(core, text, actor, { join = {} } = {}) {
  if (core.practice) return { ok: false, words: `${WEEK_REFUSED} ${PRACTICE_REFUSED}` };
  const read = readWeekFile(text);
  if (read.error) return { ok: false, words: `${WEEK_REFUSED} ${read.error}` };
  const { walks, clinic } = read.file;
  if (!walks && !clinic) {
    // #466: a set-up-only file (or a taps file with no tap) is checked against this phone's set-up, so
    // the week 0 test combine shows a phone set up differently before the first real tap, not after it.
    if (read.setup) {
      const problem = setupProblem(read.setup, await core.listEntities());
      if (problem) return { ok: false, walks: null, clinic: null, words: `${WEEK_REFUSED} ${problem}` };
      const limit = await limitSetupWords(core, read.waitLimit);
      if (limit) return { ok: true, walks: null, clinic: null, setupMatches: false, words: `No walks and no clinic taps in this file. Its sites, hours and clinics match this phone's, but its long-wait check-in does not: ${limit}. Set that phone up again from the site lead's file, with the long-wait step on Off, then add its file again (only the Outpatient manager can change the setting on a phone). Nothing was changed.` };
      return { ok: true, walks: null, clinic: null, setupMatches: true, words: 'No walks and no clinic taps in this file. Its set-up matches this phone\'s set-up. Nothing was changed.' };
    }
    return { ok: true, walks: null, clinic: null, words: 'No walks and no clinic taps in this file. Nothing was changed.' };
  }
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
  await noteFile(core, text, read, { walks, clinic });
  const changed = (w && (w.added || w.actions)) || (c && c.events);
  const words = [w ? `Walks: ${quiet(w.words)}` : null, c ? `Clinic taps: ${quiet(c.words)}` : null].filter(Boolean).join(' ');
  return { ok: true, walks: w, clinic: c, added: (w?.added || 0) + (c?.added || 0), words: changed ? words : `${words} Nothing was changed.` };
}

// ---- Which phones' files are in (#442) ----
// After the Friday combine the site lead needs to see, in one place, that every phone that tapped this
// week is in. Each file added is noted once per phone (by the file's phone tag; an older file without
// one, by the file itself), with the sites its visit taps are from, the roles that tapped (never a
// name) and when it was saved. The newest file from a phone replaces its row. Kept on this phone only.
export const WEEK_FILES_KEY = 'week-files-added';
const MAX_ROWS = 60;
const VISIT_TAPS = new Set(['appointment.arrived', 'appointment.called', 'appointment.finished', 'appointment.no-show', 'appointment.cancelled',
  'appointment.seen-no-times', 'clinics.checked-in-with']);
const DAY_MS = 864e5;

async function noteFile(core, text, read, { walks, clinic }) {
  const entities = await core.listEntities();
  const events = clinic?.events || [];
  // The sites its visit taps are from (read with this phone's places: the set-ups match, or the file
  // was refused before this). One site only: its name when the file has visit taps.
  const visits = events.some((e) => VISIT_TAPS.has(e.type));
  const sites = clinicScope({ events, entities })?.withTaps
    ?? (visits ? entities.filter((e) => e.type === 'site').map((e) => e.name).slice(0, 1) : []);
  const roles = [...new Set(events.filter((e) => VISIT_TAPS.has(e.type) && e.actorRole && e.actorRole !== 'system').map((e) => e.actorRole))]
    .map((r) => roleById(r)?.name).filter(Boolean).sort();
  const nWalks = (walks?.maps || []).reduce((k, m) => k + (Array.isArray(m.walks) ? m.walks.length : 0), 0);
  const key = read.phone || `file-${(await sha256(text)).slice(0, 16)}`;
  const row = { key, savedAt: read.savedAt, addedAt: core.now(), sites, roles, walks: nWalks, taps: events.filter((e) => VISIT_TAPS.has(e.type)).length };
  await core.updateMeta(WEEK_FILES_KEY, (v) => {
    const list = Array.isArray(v) ? v.filter((r) => r && typeof r.key === 'string') : [];
    const i = list.findIndex((r) => r.key === key);
    if (i >= 0) {
      // The same file again, or an older file from that phone, keeps the newer row.
      if (Date.parse(list[i].savedAt || 0) > Date.parse(row.savedAt || 0)) return list;
      list.splice(i, 1);
    }
    list.push(row);
    return list.slice(-MAX_ROWS);
  }, []);
}

const localDay = (ms, off) => new Date(ms + off * 60e3).toISOString().slice(0, 10);

// The files added this week (from Monday, at the site), newest saved first, each with
// { site, who, saved, savedDay, stale }: stale when its newest file was saved before the last clinic
// day this phone knows of (a day with a clinic planned or a visit tapped, up to today), so that
// phone's later taps are not in. lastClinicDay: 'YYYY-MM-DD' or null.
export function weekFilesModel({ rows = [], events = [], entities = [], now = Date.now() } = {}) {
  const off = (entities || []).find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const today = localDay(nowMs, off);
  const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
  const monday = localDay(Date.parse(`${today}T12:00:00Z`) - dow * DAY_MS, 0);
  // #494 (SIM-1 layer 2 week 3): today is a clinic day here only once a clinic planned today has ended
  // (its start plus its minutes, at the site). A Friday file added on Monday morning, with Monday's
  // clinic still running, covers the whole last week: it is not "before the last clinic day".
  const nowMin = (() => { const hm = new Date(nowMs + off * 60e3).toISOString().slice(11, 16); return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)); })();
  const endsBy = (d) => { const m = /^(\d{2}):(\d{2})$/.exec(String(d?.start || '')); return m && Number.isFinite(d?.minutes) ? Number(m[1]) * 60 + Number(m[2]) + d.minutes : null; };
  let lastClinicDay = null;
  for (const e of events || []) {
    let day = null;
    if (e.type === 'session.planned' && typeof e.data?.date === 'string') {
      day = e.data.date.slice(0, 10);
      if (day === today) { const end = endsBy(e.data); if (end == null || nowMin < end) day = null; }
    } else if (VISIT_TAPS.has(e.type)) {
      day = localDay(Date.parse(e.at), off);
      if (day === today) day = null; // a tap today counts once today's clinic has ended (above)
    }
    if (day && day <= today && (!lastClinicDay || day > lastClinicDay)) lastClinicDay = day;
  }
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const added = Date.parse(r?.addedAt);
    if (!Number.isFinite(added) || localDay(added, off) < monday) continue;
    const savedMs = Date.parse(r.savedAt);
    const savedDay = Number.isFinite(savedMs) ? localDay(savedMs, off) : null;
    const time = Number.isFinite(savedMs) ? new Date(savedMs + off * 60e3).toISOString().slice(11, 16) : null;
    const site = r.sites?.length ? r.sites.join(' and ') : 'No clinic taps';
    const who = r.roles?.length ? r.roles.join(', ') : (r.walks ? `${r.walks} walk${r.walks === 1 ? '' : 's'}` : 'Nothing tapped');
    out.push({ key: r.key, site, who, savedDay, saved: savedDay ? `${dayWords(savedDay)}, ${time}` : 'time not known',
      stale: !!(lastClinicDay && (!savedDay || savedDay < lastClinicDay)) });
  }
  out.sort((a, b) => String(b.savedDay || '').localeCompare(String(a.savedDay || '')) || a.site.localeCompare(b.site));
  return { rows: out, lastClinicDay, lastClinicWords: lastClinicDay ? dayWords(lastClinicDay) : null, dayWords };
}

export async function weekFilesFor(core) {
  const [rows, events, entities] = await Promise.all([core.getMeta(WEEK_FILES_KEY, []), core.events(), core.listEntities()]);
  const now = typeof core.clock === 'function' ? +core.clock() : Date.now();
  return weekFilesModel({ rows, events, entities, now });
}
