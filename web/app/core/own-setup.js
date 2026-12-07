// Pilot pack P23 (ospeli/ospeli#360): a clinic's own setup, beside the example's three questions
// (core/setup.js). Its own file, read only when the setup is opened, so the first screen loads none
// of the clinic module for it.
import { ROLES } from './model.js';
import { SERVICES } from '../modules/clinics/commands.js';
import { WAIT_LIMIT_PICKS, WAIT_LIMIT_MINUTES, SESSION_TYPE } from '../modules/clinics/logic.js';
import { addDays, localDate, weekdayOf } from './slots.js';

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
export const OWN_MAX_SITES = 4;
export const OWN_DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
// The clinics a site can run: the clinic module's own list (a pick list, not a standard).
export const OWN_CLINICS = Object.entries(SERVICES).map(([id, name]) => ({ id, name }));
// #394 (founder decision 6 Dec 2026, row 9): a site set up as its own starts with the long-wait
// prompt Off. Off is null (never 0) and is the first pick, beside the minutes.
export const OWN_LIMIT_OFF = null;
export const OWN_LIMIT_PICKS = [OWN_LIMIT_OFF, ...WAIT_LIMIT_PICKS];
// Example settings, not a standard. Slots of 15 minutes: the length of one booking in each clinic.
export const OWN_SLOT_MINUTES = 15;
export const OWN_PLAN_DAYS = 7; // clinics planned from today for this many days
export const ownDefaults = () => ({ sites: ['Main site', 'Second site'], days: [1, 2, 3, 4, 5], opens: '08:00', closes: '16:00',
  clinics: ['general-medicine', 'diabetes', 'eye'], waitLimit: OWN_LIMIT_OFF });

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clean = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
// What is wrong with the answers up to this step, in plain words; null when nothing is.
export function ownProblem(d, upTo = 'limit') {
  const n = OWN_STEPS.indexOf(upTo);
  if (n >= 0) {
    if (!Array.isArray(d?.sites) || !d.sites.length) return 'Add at least one site.';
    if (d.sites.some((x) => !clean(x))) return 'Give every site a name, or remove it.';
    if (d.sites.length > OWN_MAX_SITES) return `At most ${OWN_MAX_SITES} sites.`;
    if (new Set(d.sites.map((x) => clean(x).toLowerCase())).size !== d.sites.length) return 'Two sites have the same name. Give each its own.';
  }
  if (n >= 1) {
    if (!Array.isArray(d.days) || !d.days.some((x) => OWN_DAYS.some(([k]) => k === x))) return 'Choose at least one day you are open.';
    if (!HHMM.test(d.opens || '') || !HHMM.test(d.closes || '')) return 'Give the opening and closing times, for example 08:00 and 16:00.';
    if (mins(d.closes) <= mins(d.opens)) return 'Closing time must be after opening time.';
    if (mins(d.closes) - mins(d.opens) < 30) return 'Open for at least 30 minutes.';
  }
  if (n >= 2 && (!Array.isArray(d.clinics) || !d.clinics.some((x) => SERVICES[x]))) return 'Choose at least one clinic.';
  if (n >= 3 && d.waitLimit !== OWN_LIMIT_OFF && !(Number.isInteger(d.waitLimit) && d.waitLimit >= 5 && d.waitLimit <= 240)) return 'Choose when to check in with someone waiting.';
  return null;
}
// The answers as they are kept: names tidied, lists in order, nothing else.
export function ownAnswers(d) {
  return { sites: d.sites.map(clean), days: OWN_DAYS.map(([k]) => k).filter((k) => d.days.includes(k)), opens: d.opens, closes: d.closes,
    clinics: OWN_CLINICS.map((c) => c.id).filter((id) => d.clinics.includes(id)), waitLimit: d.waitLimit };
}
// The name in the top bar: the sites' own names ("Main site and Second site").
export function ownName(sites) {
  const s = sites.map(clean);
  return s.length < 2 ? s[0] || '' : `${s.slice(0, -1).join(', ')} and ${s.at(-1)}`;
}
// "Mon, Tue, Wed, Thu, Fri, 08:00 to 16:00"
export const ownHoursWords = (d) => `${OWN_DAYS.filter(([k]) => d.days.includes(k)).map(([, w]) => w).join(', ')}, ${d.opens} to ${d.closes}`;

// The places: each site with a front desk, a waiting area and consulting rooms that run the chosen
// clinics (the same shape as the example polyclinic, so the clinic pages work as there).
export function ownEntities(d, { offsetMinutes = 0 } = {}) {
  const a = ownAnswers(d);
  const hospital = ownName(a.sites);
  const out = [];
  a.sites.forEach((name, i) => {
    const k = `own-${i + 1}`;
    out.push({ id: `site-${k}`, type: 'site', name, hospital, utcOffsetMinutes: offsetMinutes, openDays: a.days, opens: a.opens, closes: a.closes });
  });
  a.sites.forEach((name, i) => {
    const k = `own-${i + 1}`;
    out.push({ id: `bld-${k}`, type: 'building', name: `${name} building`, parentId: `site-${k}` });
    out.push({ id: `dept-${k}-front-desk`, type: 'department', name: `Front desk (${name})`, parentId: `bld-${k}`, kind: 'front-desk' });
    out.push({ id: `dept-${k}-waiting`, type: 'department', name: `Waiting area (${name})`, parentId: `bld-${k}`, kind: 'waiting-area' });
    out.push({ id: `dept-${k}-consulting`, type: 'department', name: `Consulting rooms (${name})`, parentId: `bld-${k}`, kind: 'consulting-rooms', clinicServices: a.clinics });
  });
  for (const r of ROLES) out.push({ id: `role-${r.id}`, type: 'role', name: r.name, roleId: r.id });
  return out;
}
// The weekly clinic pattern: each chosen clinic at each site on each open day, in opening hours.
export function ownTemplates(d) {
  const a = ownAnswers(d);
  const minutes = mins(a.closes) - mins(a.opens);
  return a.sites.flatMap((_, i) => a.clinics.flatMap((service) => a.days.map((weekday) => ({
    placeId: `dept-own-${i + 1}-consulting`, service, weekday, start: a.opens, minutes, slotMinutes: OWN_SLOT_MINUTES }))));
}
// The dates from today (the site's date) on which each template runs, for OWN_PLAN_DAYS days.
export const ownToday = (nowIso, offsetMinutes) => localDate(nowIso, offsetMinutes);
export function ownPlanDates(nowIso, offsetMinutes, weekday) {
  const today = ownToday(nowIso, offsetMinutes);
  return Array.from({ length: OWN_PLAN_DAYS }, (_, n) => addDays(today, n)).filter((x) => weekdayOf(x) === weekday);
}

// Write a clinic's own setup on a core that was just reset: its places, the setup itself (meta
// 'own-site'), and through the commands (`run(name, input)`, as the clinic manager, a person): the
// weekly clinic pattern in opening hours, this week's clinics from it, and the long-wait limit of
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
  await core.setMeta(OWN_SITE_KEY, { shape: OWN_SHAPE, name: ownName(a.sites), ...a, at: core.now() });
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
