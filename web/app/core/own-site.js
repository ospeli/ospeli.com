// Pilot pack P23 (ospeli/ospeli#360): "Set up your own clinic". Four answers set up a site's own
// clinics on this phone: the site names, the opening hours, the clinic list and the long-wait limit
// (the front-desk prompt of P9, #339). Nothing else is asked; the rest are example settings a person
// changes later. Pure rules: the shell (app.js) stores what these build. No AI, nothing sent.
//
// The places hold names only (a site, a clinic): never a person's name, never a patient.
// Each clinic runs at every site, every day, within the opening hours, as 15-minute slots.
// Sessions are planned for the next PLAN_DAYS days; a manager changes or adds them later.
import { ROLES } from './model.js';
import { localDate, addDays, weekdayOf } from './slots.js';
import { WAIT_LIMIT_MINUTES, WAIT_LIMIT_PICKS } from '../modules/clinics/logic.js';

export const OWN = 'own'; // the generator note's `example` for a site's own setup
export const MAX_SITES = 4;
export const MAX_CLINICS = 8;
export const MAX_NAME = 40;
export const PLAN_DAYS = 56;
export const SLOT_MINUTES = 15;
export const OWN_DEFAULTS = Object.freeze({ sites: ['', ''], open: '08:00', close: '16:00', clinics: ['', ''], waitLimitMinutes: WAIT_LIMIT_MINUTES });
export { WAIT_LIMIT_PICKS };
// The times offered for opening and closing: every half hour from 05:00 to 23:00.
export const HOURS = Array.from({ length: 37 }, (_, i) => `${String(5 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);

const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
const names = (list, max) => {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) { const n = clean(x); if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n); }
  return out.slice(0, max);
};
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

// What is wrong with one step's answers, in words for the screen; null when it is fine.
export function stepProblem(stepId, a) {
  if (stepId === 'sites' && !names(a.sites, MAX_SITES).length) return 'Type the name of at least one site.';
  if (stepId === 'hours') {
    if (!HOURS.includes(a.open) || !HOURS.includes(a.close)) return 'Pick an opening and a closing time.';
    if (mins(a.close) <= mins(a.open)) return 'Closing time must be after opening time.';
  }
  if (stepId === 'clinics' && !names(a.clinics, MAX_CLINICS).length) return 'Type the name of at least one clinic.';
  if (stepId === 'limit' && !WAIT_LIMIT_PICKS.includes(a.waitLimitMinutes)) return 'Pick a long-wait limit.';
  return null;
}
export const OWN_STEPS = ['sites', 'hours', 'clinics', 'limit'];

// The answers, cleaned (empty boxes left out, repeats once); throws when a step is not answered.
export function checkOwnSetup(a = {}) {
  for (const s of OWN_STEPS) { const p = stepProblem(s, a); if (p) throw new Error(p); }
  return { sites: names(a.sites, MAX_SITES), open: a.open, close: a.close, clinics: names(a.clinics, MAX_CLINICS), waitLimitMinutes: a.waitLimitMinutes };
}

const serviceId = (i) => `own-${i + 1}`;
const siteId = (i) => `site-own-${i + 1}`;
const roomsId = (i) => `dept-own-${i + 1}-clinics`;

// The places: each site with its front desk, waiting area and the clinics it runs. The clinics'
// own names are kept on each site's clinic place (serviceNames), where the clinics module reads them.
export function buildOwnModel(a, offsetMinutes) {
  const serviceNames = Object.fromEntries(a.clinics.map((n, i) => [serviceId(i), n]));
  const entities = [];
  a.sites.forEach((name, i) => entities.push({ id: siteId(i), type: 'site', name, hospital: a.sites[0], utcOffsetMinutes: offsetMinutes, openHours: { open: a.open, close: a.close } }));
  a.sites.forEach((name, i) => {
    const k = `own-${i + 1}`;
    entities.push({ id: `bld-${k}`, type: 'building', name: `${name} building`, parentId: siteId(i) });
    entities.push({ id: `dept-${k}-front-desk`, type: 'department', name: `Front desk (${name})`, parentId: `bld-${k}`, kind: 'front-desk' });
    entities.push({ id: `dept-${k}-waiting`, type: 'department', name: `Waiting area (${name})`, parentId: `bld-${k}`, kind: 'waiting-area' });
    entities.push({ id: roomsId(i), type: 'department', name, parentId: `bld-${k}`, kind: 'consulting-rooms', clinicServices: Object.keys(serviceNames), serviceNames });
  });
  for (const r of ROLES) entities.push({ id: `role-${r.id}`, type: 'role', name: r.name, roleId: r.id });
  entities.push({ id: 'shift-day', type: 'shift', name: 'Day shift', start: a.open, end: a.close });
  return entities;
}

// The clinics' weekly templates and their sessions from today for PLAN_DAYS days, and the limit.
export function ownClinicEvents(a, { now, offsetMinutes }) {
  const at = new Date(now).toISOString();
  const today = localDate(at, offsetMinutes);
  const minutes = mins(a.close) - mins(a.open);
  const pad = (n) => String(n).padStart(5, '0');
  const base = { sessionType: 'clinic', start: a.open, minutes, slotMinutes: SLOT_MINUTES, slotTypes: ['new', 'follow-up'], released: true };
  const events = [];
  const templates = new Map();
  let nTpl = 0;
  a.sites.forEach((_, si) => a.clinics.forEach((__, ci) => {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const id = `tpl-${pad(++nTpl)}`;
      templates.set(`${si}:${ci}:${weekday}`, id);
      events.push({ type: 'slot.template-set', subject: id, actorRole: 'system', at, data: { templateId: id, ...base, service: serviceId(ci), placeId: roomsId(si), weekday, from: today } });
    }
  }));
  let nSes = 0;
  for (let d = 0; d < PLAN_DAYS; d++) {
    const date = addDays(today, d);
    a.sites.forEach((_, si) => a.clinics.forEach((__, ci) => {
      events.push({ type: 'session.planned', subject: `ses-${pad(++nSes)}`, actorRole: 'system', at,
        data: { ...base, service: serviceId(ci), placeId: roomsId(si), date, runByRole: 'clinic-nurse', templateId: templates.get(`${si}:${ci}:${weekdayOf(date)}`) } });
    }));
  }
  events.push({ type: 'clinics.wait-limit-set', subject: 'clinics-guide', actorRole: 'system', at, data: { minutes: a.waitLimitMinutes } });
  return events;
}
