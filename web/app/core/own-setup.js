// Pilot pack P23 (ospeli/ospeli#360): a clinic's own setup, beside the example's three questions
// (core/setup.js). Its own file, read only when the setup is opened, so the first screen loads none
// of the clinic module for it.
import { ROLES, POLYCLINIC_ROLES } from './model.js';
import { SERVICES, OWN_SERVICES } from '../modules/clinics/commands.js';
import { WAIT_LIMIT_PICKS, WAIT_LIMIT_MINUTES, SESSION_TYPE } from '../modules/clinics/logic.js';
import { addDays, localDate, weekdayOf } from './slots.js';
import { checkTypedText } from './kit.js';

export { SESSION_TYPE };
// The clinic queue's own default limit (P9) on the example sites. A site's own setup always writes its
// choice into the log (#394), so it never leans on this default.
export const P9_DEFAULT = WAIT_LIMIT_MINUTES;

// Four questions and nothing else: the site names, the opening hours, the clinic list and the
// long-wait limit. The defaults are the short path (accept each, then Finish); every value can be
// changed. Plain data and pure functions here; the Welcome page asks, the shell (app.js) writes it,
// through the same commands as a person on Clinic day. No AI, nothing sent: all on the phone.
export const OWN_STEPS = ['sites', 'hours', 'clinics', 'limit'];
export const OWN_SHAPE = 'polyclinic'; // what the own setup is shaped like: the pages it offers, the role homes
export const OWN_SITE_KEY = 'own-site'; // the phone's own setup (core meta), read by siteShape (example-site.js)
// The pilot release (registry.js PILOT_MODULES, model.js PILOT_ROLES): a set-up made with this true is
// marked pilot: true in its meta, and the phone then offers the pilot's pages and roles only (it goes
// with the set-up into the weekly file and the backup). False in the full build: everything as before.
// The pilot-1 tag sets it true (panel plan 15 Dec 2026). AI helpers start off either way (ospeli_agents_list).
// pilot/pilot-1 (18 Dec 2026, after the freeze): true here, on the pilot branch only; main stays false.
export const OWN_PILOT = true;
export const OWN_MAX_SITES = 4;
export const OWN_DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
// The clinics: the names the site types (#360, founder 6 Dec 2026: its own clinic names), with the
// clinic module's example list offered as quick picks (a pick list, not a standard).
export const OWN_CLINICS = Object.entries(SERVICES).map(([id, name]) => ({ id, name }));
export const OWN_MAX_CLINICS = Object.keys(OWN_SERVICES).length;
// #394 (founder decision 6 Dec 2026, row 9): a site set up as its own starts with the long-wait
// prompt Off. Off is null (never 0) and is the first pick, beside the minutes.
export const OWN_LIMIT_OFF = null;
export const OWN_LIMIT_PICKS = [OWN_LIMIT_OFF, ...WAIT_LIMIT_PICKS];
// Example settings, not a standard. Slots of 15 minutes: the length of one booking in each clinic.
export const OWN_SLOT_MINUTES = 15;
// Clinics planned from today for this many days (8 weeks), so the queue is never empty from the
// second week; the clinic manager plans further on Clinic day from the weekly pattern.
export const OWN_PLAN_DAYS = 56;
// The long-wait limit starts Off (#394, founder decision 6 Dec 2026, row 9); the site picks minutes from
// the clinic queue's own picks (P9, WAIT_LIMIT_PICKS), never a number of its own.
export const ownDefaults = () => ({ sites: ['Main site', 'Second site'], days: [1, 2, 3, 4, 5], opens: '08:00', closes: '16:00',
  clinics: ['general-medicine', 'diabetes', 'eye'].map((id) => SERVICES[id]), waitLimit: OWN_LIMIT_OFF });

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clean = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
// Each clinic's own days, times and sites (ospeli/ospeli#401), optional: `clinicTimes` maps a clinic's
// name to { days, from, to, sites }, sites by their number in the list (0 is the first). A clinic with
// no entry runs on the site's open days, in opening hours, at every site (the #360 default).
const sameName = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();
export function ownClinicTimes(d, name) {
  const m = d?.clinicTimes && typeof d.clinicTimes === 'object' ? d.clinicTimes : {};
  const k = Object.keys(m).find((x) => sameName(x, name));
  return k == null || !m[k] ? null : m[k];
}
// A clinic's times as kept: null when they are the same as the opening hours at every site.
function keptTimes(d, name) {
  const t = ownClinicTimes(d, name);
  if (!t) return null;
  const days = OWN_DAYS.map(([k]) => k).filter((k) => Array.isArray(t.days) && t.days.includes(k));
  const sites = d.sites.map((_, i) => i).filter((i) => Array.isArray(t.sites) && t.sites.includes(i));
  const all = (xs, ys) => xs.length === ys.length && xs.every((x, i) => x === ys[i]);
  if (all(days, OWN_DAYS.map(([k]) => k).filter((k) => d.days.includes(k))) && t.from === d.opens && t.to === d.closes && sites.length === d.sites.length) return null;
  return { days, from: t.from, to: t.to, sites };
}
// What is wrong with one clinic's own times, in plain words; null when nothing is.
function clinicTimesProblem(d, name) {
  const t = ownClinicTimes(d, name);
  if (!t) return null;
  const c = clean(name);
  if (!Array.isArray(t.days) || !t.days.length) return `${c}: choose at least one day.`;
  if (t.days.some((x) => !d.days.includes(x))) return `${c}: choose days the site is open.`;
  if (!HHMM.test(t.from || '') || !HHMM.test(t.to || '')) return `${c}: give the start and end times, for example 13:00 and 16:00.`;
  if (mins(t.to) <= mins(t.from)) return `${c}: the end time must be after the start time.`;
  if (mins(t.from) < mins(d.opens) || mins(t.to) > mins(d.closes)) return `${c}: keep it inside opening hours, ${d.opens} to ${d.closes}.`;
  if (mins(t.to) - mins(t.from) < OWN_SLOT_MINUTES) return `${c}: run for at least ${OWN_SLOT_MINUTES} minutes (one booking).`;
  if (!Array.isArray(t.sites) || !t.sites.some((i) => Number.isInteger(i) && i >= 0 && i < d.sites.length)) return `${c}: choose at least one site.`;
  return null;
}
// Site and clinic names go on every queue card, report and CSV, so they get the same typed-text check
// as any other free text (kit.checkTypedText, #407): a titled name, a phone, record or ID number, an
// email address or a date is refused in its own words; a name that may be a person's is refused too
// (there is no "it is not a name" here: name the service or the place). `label` is the box's own
// label ("Site 2", "Clinic 1"). null when the name passes.
export const OWN_NAME_ADVICE = 'Name the service or the place (its street or area will do); never who. Ospeli holds no personal details.';
// #478 (critic 12 Dec): an ordinary place name ("Central Polyclinic", "Blue Kite Clinic") can read as a
// person's to that check, and a list of words cannot tell the two apart. So where the check is only
// unsure (no title, no number, no date), the person may answer once that the name is a place, not a
// person (`places` in the answers: the names so answered). The answer is kept with the set-up
// (meta 'own-site' and the 'setup.finished' entry), so it is in the trail. The hard refusals stay.
const placeKey = (name) => clean(name).toLowerCase();
const saidPlace = (d, name) => Array.isArray(d?.places) && d.places.some((x) => placeKey(x) === placeKey(name));
function nameCheck(label, name, place) {
  try { checkTypedText({ [label]: clean(name), ...(place ? { notAName: true } : {}) }, [label], { advice: OWN_NAME_ADVICE }); return null; } catch (err) {
    return err.detail?.confirm === 'notAName' ? { unsure: true, words: `${label} may hold a person's name ("${err.detail.looksLike}"). ${OWN_NAME_ADVICE}` } : { words: err.message };
  }
}
const namesCheck = (d, what, names) => names.map((x, i) => { const c = nameCheck(`${what} ${i + 1}`, x, saidPlace(d, x)); return c && { ...c, name: clean(x) }; }).find(Boolean) || null;
const namesProblem = (d, what, names) => namesCheck(d, what, names)?.words || null;
// The name on this step that the person may answer is a place (#478): the first name the check is unsure
// of, when that is what holds the step back. null otherwise.
export function ownUnsureName(d, step) {
  const c = step === 'sites' ? namesCheck(d, 'Site', d?.sites || []) : step === 'clinics' ? namesCheck(d, 'Clinic', d?.clinics || []) : null;
  // The files' checks (core.js findIdentifierValues `places`) let the same answered names through, so
  // the weekly file and the backup made from this set-up are read too.
  return c?.unsure && ownProblem(d, step) === c.words ? c.name : null;
}
// The answers with `name` kept as a place, not a person (#478): a person's own tap on the step.
export const ownSayPlace = (d, name) => ({ ...d, places: [...(Array.isArray(d.places) ? d.places : []).filter((x) => placeKey(x) !== placeKey(name)), clean(name)] });
// What is wrong with the answers up to this step, in plain words; null when nothing is.
export function ownProblem(d, upTo = 'limit') {
  const n = OWN_STEPS.indexOf(upTo);
  if (n >= 0) {
    if (!Array.isArray(d?.sites) || !d.sites.length) return 'Add at least one site.';
    if (d.sites.some((x) => !clean(x))) return 'Give every site a name, or remove it.';
    if (d.sites.length > OWN_MAX_SITES) return `At most ${OWN_MAX_SITES} sites.`;
    if (new Set(d.sites.map((x) => clean(x).toLowerCase())).size !== d.sites.length) return 'Two sites have the same name. Give each its own.';
    const named = namesProblem(d, 'Site', d.sites);
    if (named) return named;
  }
  if (n >= 1) {
    if (!Array.isArray(d.days) || !d.days.some((x) => OWN_DAYS.some(([k]) => k === x))) return 'Choose at least one day you are open.';
    if (!HHMM.test(d.opens || '') || !HHMM.test(d.closes || '')) return 'Give the opening and closing times, for example 08:00 and 16:00.';
    if (mins(d.closes) <= mins(d.opens)) return 'Closing time must be after opening time.';
    if (mins(d.closes) - mins(d.opens) < 30) return 'Open for at least 30 minutes.';
  }
  if (n >= 2) {
    if (!Array.isArray(d.clinics) || !d.clinics.length) return 'Choose at least one clinic.';
    if (d.clinics.some((x) => !clean(x))) return 'Give every clinic a name, or remove it.';
    if (d.clinics.length > OWN_MAX_CLINICS) return `At most ${OWN_MAX_CLINICS} clinics.`;
    if (new Set(d.clinics.map((x) => clean(x).toLowerCase())).size !== d.clinics.length) return 'Two clinics have the same name. Give each its own.';
    const named = namesProblem(d, 'Clinic', d.clinics);
    if (named) return named;
    for (const c of d.clinics) { const p = clinicTimesProblem(d, c); if (p) return p; }
  }
  if (n >= 3 && d.waitLimit !== OWN_LIMIT_OFF && !(Number.isInteger(d.waitLimit) && d.waitLimit >= 5 && d.waitLimit <= 240)) return 'Choose when to check in with someone waiting.';
  return null;
}
// The answers as they are kept: names tidied, lists in order, nothing else.
// A clinic's own days, times and sites are kept only where they differ from the opening hours.
export function ownAnswers(d) {
  const a = { sites: d.sites.map(clean), days: OWN_DAYS.map(([k]) => k).filter((k) => d.days.includes(k)), opens: d.opens, closes: d.closes,
    clinics: d.clinics.map(clean), waitLimit: d.waitLimit };
  const times = a.clinics.map((c) => [c, keptTimes({ ...d, ...a }, c)]).filter(([, t]) => t);
  if (times.length) a.clinicTimes = Object.fromEntries(times);
  // #478: only the names still in the set-up that the check is unsure of, in the order typed.
  const places = [...new Set([...a.sites, ...a.clinics])].filter((x) => saidPlace(d, x) && nameCheck('name', x, false)?.unsure);
  if (places.length) a.places = places;
  return a;
}
// When one clinic runs, in words: "Same as opening hours, at every site" or "Tue, 13:00 to 16:00, Second site".
export function ownClinicWhen(d, name) {
  const t = keptTimes({ ...d, sites: d.sites.map(clean) }, name);
  if (!t) return 'Same as opening hours, at every site';
  const days = OWN_DAYS.filter(([k]) => t.days.includes(k)).map(([, w]) => w).join(', ');
  const sites = t.sites.length === d.sites.length ? 'every site' : t.sites.map((i) => clean(d.sites[i])).join(', ');
  return `${days}, ${t.from} to ${t.to}, ${sites}`;
}
// Each clinic's id: an example clinic's own id when the name is the example's (so its figures sit
// beside the example's), otherwise the site's own clinic 1, 2, ... in the order typed. Its name is
// always the one typed.
export function ownServices(clinics) {
  const byName = new Map(OWN_CLINICS.map((c) => [c.name.toLowerCase(), c.id]));
  const own = Object.keys(OWN_SERVICES);
  return clinics.map(clean).map((name, i) => ({ id: byName.get(name.toLowerCase()) || own[i], name }));
}
// The name in the top bar: the sites' own names ("Main site and Second site").
export function ownName(sites) {
  const s = sites.map(clean);
  return s.length < 2 ? s[0] || '' : `${s.slice(0, -1).join(', ')} and ${s.at(-1)}`;
}
// "Mon, Tue, Wed, Thu, Fri, 08:00 to 16:00"
export const ownHoursWords = (d) => `${OWN_DAYS.filter(([k]) => d.days.includes(k)).map(([, w]) => w).join(', ')}, ${d.opens} to ${d.closes}`;

// The places: each site with a front desk, a waiting area and consulting rooms that run the chosen
// clinics held there (the same shape as the example polyclinic, so the clinic pages work as there).
export function ownEntities(d, { offsetMinutes = 0 } = {}) {
  const a = ownAnswers(d);
  const services = ownServices(a.clinics);
  const hospital = ownName(a.sites);
  const out = [];
  a.sites.forEach((name, i) => {
    const k = `own-${i + 1}`;
    out.push({ id: `site-${k}`, type: 'site', name, hospital, utcOffsetMinutes: offsetMinutes, openDays: a.days, opens: a.opens, closes: a.closes });
  });
  a.sites.forEach((name, i) => {
    const k = `own-${i + 1}`;
    const here = services.filter((c) => { const t = a.clinicTimes?.[c.name]; return !t || t.sites.includes(i); });
    out.push({ id: `bld-${k}`, type: 'building', name: `${name} building`, parentId: `site-${k}` });
    out.push({ id: `dept-${k}-front-desk`, type: 'department', name: `Front desk (${name})`, parentId: `bld-${k}`, kind: 'front-desk' });
    out.push({ id: `dept-${k}-waiting`, type: 'department', name: `Waiting area (${name})`, parentId: `bld-${k}`, kind: 'waiting-area' });
    out.push({ id: `dept-${k}-consulting`, type: 'department', name: `Consulting rooms (${name})`, parentId: `bld-${k}`, kind: 'consulting-rooms',
      clinicServices: here.map((c) => c.id), serviceNames: Object.fromEntries(here.map((c) => [c.id, c.name])) });
  });
  // The polyclinic's roles only (#405 item 4): the role pickers on this phone list these (siteRoles).
  for (const r of ROLES.filter((x) => POLYCLINIC_ROLES.includes(x.id))) out.push({ id: `role-${r.id}`, type: 'role', name: r.name, roleId: r.id });
  return out;
}
// The weekly clinic pattern: each chosen clinic at each site on each open day, in opening hours,
// unless the clinic has its own days, times and sites (#401): then only there and then.
export function ownTemplates(d) {
  const a = ownAnswers(d);
  return a.sites.flatMap((_, i) => ownServices(a.clinics).flatMap((c) => {
    const t = a.clinicTimes?.[c.name];
    if (t && !t.sites.includes(i)) return [];
    const [days, start, end] = t ? [t.days, t.from, t.to] : [a.days, a.opens, a.closes];
    return days.map((weekday) => ({ placeId: `dept-own-${i + 1}-consulting`, service: c.id, weekday, start, minutes: mins(end) - mins(start), slotMinutes: OWN_SLOT_MINUTES }));
  }));
}
// The dates from today (the site's date) on which each template runs, for OWN_PLAN_DAYS days.
export const ownToday = (nowIso, offsetMinutes) => localDate(nowIso, offsetMinutes);
export function ownPlanDates(nowIso, offsetMinutes, weekday) {
  const today = ownToday(nowIso, offsetMinutes);
  return Array.from({ length: OWN_PLAN_DAYS }, (_, n) => addDays(today, n)).filter((x) => weekdayOf(x) === weekday);
}

// Write a clinic's own setup on a core that was just reset: its places, the setup itself (meta
// 'own-site'), and through the commands (`run(name, input)`, as the clinic manager, a person): the
// weekly clinic pattern in opening hours, the next 8 weeks' clinics from it, and the long-wait limit of
// the clinic queue (P9): always written into the shared log (#394), Off or minutes, so every phone
// reading the same log agrees (the phone's own-site default is only a fallback).
export async function writeOwnSetup(core, answers, { offsetMinutes = 0, run }) {
  const problem = ownProblem(answers);
  if (problem) throw new Error(problem);
  const a = ownAnswers(answers);
  await core.putEntities(ownEntities(a, { offsetMinutes }), 'outpatient-manager', 'own setup');
  await core.setMeta('setup', 'done');
  // The limit entry goes in while this phone's default differs from it, so the command (which refuses
  // a choice that is already in force) takes it: Off before the own-site marker (the default is then
  // the example's 30), minutes after it (the default is then Off).
  if (a.waitLimit === OWN_LIMIT_OFF) await run('ospeli_clinics_wait_limit_set', { off: true });
  await core.setMeta(OWN_SITE_KEY, { shape: OWN_SHAPE, name: ownName(a.sites), ...a, ...(OWN_PILOT ? { pilot: true } : {}), at: core.now() });
  const from = ownToday(core.now(), offsetMinutes);
  let sessions = 0;
  for (const t of ownTemplates(a)) {
    const { templateId } = await run('ospeli_slots_template_set', { sessionType: SESSION_TYPE, service: t.service, placeId: t.placeId, weekday: t.weekday,
      start: t.start, minutes: t.minutes, slotMinutes: t.slotMinutes, slotTypes: ['new', 'follow-up'], released: true, from });
    for (const date of ownPlanDates(core.now(), offsetMinutes, t.weekday)) {
      await run('ospeli_slots_session_plan', { sessionType: SESSION_TYPE, placeId: t.placeId, date, runByRole: 'clinic-nurse', templateId });
      sessions += 1;
    }
  }
  if (a.waitLimit !== OWN_LIMIT_OFF) await run('ospeli_clinics_wait_limit_set', { minutes: a.waitLimit });
  return { answers: a, sessions };
}
