// A new phone takes its clinic set-up from another phone's weekly file (ospeli/ospeli#439), so no
// one types the site and clinic names twice. The weekly file already carries the set-up as places
// (clinic-pool.js placeSetup) and the weekly clinic pattern as template taps; this reads the own
// set-up's answers back out of them. The answers are checked by building the places again
// (own-setup.js ownEntities) and comparing them with the file's: when they are not the same, nothing
// is offered, because that phone's weekly file would then be refused at the combine.
// Only site, clinic and opening-hour names, days and times are read: never a tap, a patient code or a role.
import { readClinicFile, placeSetup, isFileLimit } from './clinic-pool.js';
import { canonical } from './audit.js';
import { ownEntities, ownAnswers, ownProblem, ownName, OWN_LIMIT_OFF, OWN_SITE_KEY } from './own-setup.js';
import { WEEK_FILE_FORMAT } from './week-pool.js';

export const SETUP_FILE_REFUSED = 'Set-up not taken. Nothing was changed.';
const NOT_FILE = 'This is not an Ospeli weekly file.';
const NOT_OWN = 'This file is from a phone that has no set-up of its own (the example data). Take the file from a phone that ran "Set up your own clinic".';
const UNREAD = 'The set-up in this file could not be read. Set this phone up by hand with the same words as the other phone.';
const SITE_ID = /^site-own-(\d+)$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// The clinic list in the order typed: each site's consulting rooms list its clinics in that order, so
// the lists are merged keeping every site's order (a clinic only at a later site goes after the one
// before it there).
function clinicOrder(depts) {
  const out = [];
  for (const d of depts) {
    let after = -1;
    for (const id of d.clinicServices || []) {
      const at = out.indexOf(id);
      if (at >= 0) { after = at; continue; }
      out.splice(after + 1, 0, id); after += 1;
    }
  }
  return out;
}

// { answers, offsetMinutes, waitLimit } read from a weekly file's (or a clinic taps file's) set-up, or { error }.
// waitLimit (#479): the other phone's long-wait limit (minutes, or null for Off; null from an older file
// that carries none), offered as this phone's pick on the last step, where the person may still change it.
// It is kept apart from the answers, which are the places only.
export function setupFromFile(text) {
  let f;
  try { f = JSON.parse(text); } catch { return { error: NOT_FILE }; }
  if (!isObj(f)) return { error: NOT_FILE };
  const part = f.format === WEEK_FILE_FORMAT ? f.clinic : f;
  if (!isObj(part)) return { error: NOT_OWN };
  const read = readClinicFile(JSON.stringify(part));
  if (read.error) return read;
  const places = placeSetup(read.file.setup);
  const sites = places.filter((e) => e.type === 'site');
  if (!sites.length || sites.some((s) => !SITE_ID.test(s.id))) return { error: NOT_OWN };
  sites.sort((a, b) => Number(SITE_ID.exec(a.id)[1]) - Number(SITE_ID.exec(b.id)[1]));
  const first = sites[0];
  const depts = sites.map((_, i) => places.find((e) => e.id === `dept-own-${i + 1}-consulting`) || {});
  const ids = clinicOrder(depts);
  const nameOf = (id) => depts.map((d) => d.serviceNames?.[id]).find((x) => typeof x === 'string');
  const offsetMinutes = Number.isInteger(first.utcOffsetMinutes) ? first.utcOffsetMinutes : 0;
  const d = { sites: sites.map((s) => s.name), days: [...(first.openDays || [])], opens: first.opens, closes: first.closes,
    clinics: ids.map(nameOf), waitLimit: OWN_LIMIT_OFF };
  if (d.clinics.some((x) => !x)) return { error: UNREAD };
  // Each clinic's own days, times and sites (#401): its sites from the consulting rooms that hold it,
  // its days and times from the weekly pattern in the file (the newest change of each).
  const templates = read.file.events.filter((e) => e.type === 'slot.template-set' && isObj(e.data));
  const clinicTimes = {};
  ids.forEach((id, k) => {
    const at = depts.map((dep, i) => ((dep.clinicServices || []).includes(id) ? i : -1)).filter((i) => i >= 0);
    const mine = templates.filter((e) => e.data.service === id && /^dept-own-\d+-consulting$/.test(e.data.placeId || ''));
    const days = [...new Set(mine.map((e) => e.data.weekday))].filter(Number.isInteger).sort();
    const t = mine.find((e) => typeof e.data.start === 'string' && Number.isInteger(e.data.minutes));
    const from = t ? t.data.start : d.opens;
    const to = t ? hhmm(mins(t.data.start) + t.data.minutes) : d.closes;
    clinicTimes[d.clinics[k]] = { days: days.length ? days : [...d.days], from, to, sites: at };
  });
  // #478: the names a person on the phone that made the file answered "a place, not a person" come with
  // it (`places`, checked by readClinicFile); no other name is taken as answered.
  const answers = ownAnswers({ ...d, clinicTimes, ...(Array.isArray(read.file.places) ? { places: read.file.places } : {}) });
  if (ownProblem(answers)) return { error: UNREAD };
  const again = placeSetup(ownEntities(answers, { offsetMinutes }));
  if (canonical(again) !== canonical(places)) return { error: UNREAD };
  const waitLimit = isFileLimit(read.file.waitLimit) ? read.file.waitLimit : OWN_LIMIT_OFF;
  return { answers, offsetMinutes, waitLimit };
}

// #439 done_when 2: a slip in a site's name ("Lake side" for "Lakeside") is corrected on that phone
// without running set-up again, so its taps stay and its next weekly file is accepted. Only the
// names change: the places keep their ids, so every tap, visit and walk stays where it was, and the
// reports read the new name. A person's own tap; never an agent's, never on a linked phone or in
// practice. { ok, sites } or { error } in plain words.
export const RENAME_REFUSED = 'Names not changed.';
export async function renameOwnSites(core, sites, actorRole) {
  const meta = await core.getMeta(OWN_SITE_KEY, null);
  if (!meta || !Array.isArray(meta.sites)) return { error: `${RENAME_REFUSED} This phone has no set-up of its own.` };
  if (!Array.isArray(sites) || sites.length !== meta.sites.length) return { error: `${RENAME_REFUSED} Keep the same number of sites; to add or remove one, run set-up again.` };
  const d = { ...meta, sites };
  const problem = ownProblem(d, 'sites');
  if (problem) return { error: `${RENAME_REFUSED} ${problem}` };
  const a = ownAnswers(d);
  if (a.sites.every((x, i) => x === meta.sites[i])) return { error: `${RENAME_REFUSED} The names are the same as before.` };
  const here = await core.listEntities();
  const site = here.find((e) => e.id === 'site-own-1');
  if (!site) return { error: `${RENAME_REFUSED} This phone's places are not its own set-up's.` };
  const offsetMinutes = Number.isInteger(site.utcOffsetMinutes) ? site.utcOffsetMinutes : 0;
  const ids = new Set(here.map((e) => e.id));
  const places = ownEntities(a, { offsetMinutes }).filter((e) => e.type !== 'role');
  if (places.some((e) => !ids.has(e.id))) return { error: `${RENAME_REFUSED} This phone's places are not its own set-up's.` };
  await core.putEntities(places, actorRole, 'site names corrected');
  await core.setMeta(OWN_SITE_KEY, { ...meta, sites: a.sites, name: ownName(a.sites) });
  await core.record(actorRole, 'setup.sites-renamed', null, { from: meta.sites, to: a.sites });
  return { ok: true, sites: a.sites };
}
