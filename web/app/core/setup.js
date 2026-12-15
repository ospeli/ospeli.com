// Welcome setup, slice 1 (docs/MODULE-PLAN.md, "Adoption first" item 2, in ospeli/ospeli): the rules
// that set up one phone for one person in three answers. Kind of place, where they work, their job.
// Rule-based and plain data: no AI, nothing typed, nothing sent. Every list here is an example
// setting, not a standard, and both places are fictional example sites.
//
// A phone's place, department and job are settings of that phone. Only a person changes them, on
// the Welcome page or under Me. The command built on these rules (ospeli_setup_suggest) only reads.
import { roleById } from './model.js';
// From example-site.js, not generator.js: the first screen loads no module's history (#303).
import { EXAMPLES } from './example-site.js';
import { DEPARTMENTS, departmentById, ROLE_GROUPS } from '../modules/departments.js';
import { MODULES, moduleById, NOT_AT_EXAMPLE, ROLE_MODULES } from '../modules/registry.js';

export const SETUP_BASIS = 'This is an example setup, not a standard. It follows fixed rules, not AI.';

// `departments`: what is offered at this kind of place, in order. `name`: the place's own words for
// a department where the app's list is written for a hospital. `roles`: the jobs offered, the usual
// one first; none given: the department's own list (ROLE_GROUPS).
// A clinic (Example Polyclinic): only what has pages there today. Its ultrasound room, pharmacy
// stock and physiotherapy are set up as places but have no clinic pages yet, so they are named in
// `later` and not offered (Domain lead, 5 Dec 2026).
export const PLACES = [
  { id: 'polyclinic', name: 'Clinic', hint: `${EXAMPLES.polyclinic.name}, 2 sites`,
    departments: [
      { id: 'outpatients', name: 'Front desk and clinics', roles: ['clinic-receptionist', 'booking-clerk', 'clinic-nurse', 'outpatient-manager'] },
      { id: 'whole-hospital', name: 'Whole clinic, both sites', hint: 'For the owner or a manager', roles: ['ops-manager', 'quality-lead', 'patient-liaison'],
        // The clinic's own words for a job where the app's job title is a hospital's (Domain lead, 5 Dec 2026).
        // The job itself, and what it may do, is the app's: the hint names it.
        roleNames: { 'ops-manager': ['Clinic manager or owner', 'Operations manager in Ospeli'] } },
    ],
    later: 'Ultrasound, pharmacy stock and physiotherapy have no clinic pages yet.' },
  { id: 'hospital', name: 'Hospital', hint: EXAMPLES.hospital.name,
    departments: DEPARTMENTS.map((d) => ({ id: d.id })), later: null },
];
export const placeById = (id) => PLACES.find((p) => p.id === id) || null;

const builtHere = (place, id) => { const m = moduleById(id); return !!(m && m.load && !m.shell && !NOT_AT_EXAMPLE[place]?.[id]); };

// The departments of a place: [{ id, name, hint }].
export function departmentsAt(placeId) {
  const p = placeById(placeId);
  if (!p) return [];
  return p.departments.map((x) => { const d = departmentById(x.id); return { id: d.id, name: x.name || d.name, hint: x.hint || (x.name ? '' : d.hint) }; });
}
// The jobs of a department at a place, the usual one first: [{ id, name }].
export function rolesAt(placeId, departmentId) {
  const x = placeById(placeId)?.departments.find((d) => d.id === departmentId);
  const d = departmentById(departmentId);
  if (!x || !d) return [];
  const ids = x.roles || ROLE_GROUPS[d.id] || [d.role];
  const usual = ids.includes(d.role) ? d.role : ids[0];
  return [usual, ...ids.filter((id) => id !== usual)].map((id) => ({ id, name: x.roleNames?.[id]?.[0] || roleById(id).name, ...(x.roleNames?.[id] ? { hint: x.roleNames[id][1] } : {}) }));
}
// The page a job starts on: its own page where that page is built and has something to show at this
// place; if not, the first of its pages that does; if none, Now.
export function firstPageFor(placeId, roleId) {
  const r = roleById(roleId);
  const id = [r?.home, ...(ROLE_MODULES[roleId] || [])].find((x) => x && builtHere(placeId, x));
  const m = moduleById(id || 'home');
  return { id: m.id, name: m.name };
}
// Up to three more pages shown first on Now for the department, built and with something to show here.
export function alsoPagesFor(placeId, departmentId, firstId) {
  const d = departmentById(departmentId);
  return (d?.pinned || []).filter((id) => id !== firstId && builtHere(placeId, id)).slice(0, 3).map((id) => ({ id, name: moduleById(id).name }));
}
// The address that opens the Welcome page with these answers filled in. It holds the three answers
// and nothing else: no data, no name, no account.
export const setupPath = ({ place, department, role }) => `#/welcome/${place}/${department}/${role}`;

// What the Welcome page shows for the answers given so far. Each answer is checked against the one
// before it; an answer that does not fit is dropped with the ones after it, and `dropped` says so
// (an old or mistyped link then starts at the first question, never at a blank page).
export function suggestSetup({ place = null, department = null, role = null } = {}) {
  const p = placeById(place);
  const depts = p ? departmentsAt(p.id) : [];
  const d = p ? depts.find((x) => x.id === department) || null : null;
  const roles = d ? rolesAt(p.id, d.id) : [];
  const r = d ? roles.find((x) => x.id === role) || null : null;
  const dropped = (place != null && !p) || (department != null && !d) || (role != null && !r);
  const out = {
    step: !p ? 'place' : !d ? 'department' : !r ? 'role' : 'ready',
    places: PLACES.map((x) => ({ id: x.id, name: x.name, hint: x.hint })),
    place: p ? { id: p.id, name: p.name, site: EXAMPLES[p.id].name } : null,
    departments: depts, later: p?.later || null,
    department: d ? { id: d.id, name: d.name } : null,
    roles,
    role: r,
    dropped,
    basis: SETUP_BASIS,
  };
  if (out.step === 'ready') {
    const first = firstPageFor(p.id, r.id);
    out.ready = { firstPage: first, alsoPages: alsoPagesFor(p.id, d.id, first.id), link: setupPath({ place: p.id, department: d.id, role: r.id }) };
  }
  return out;
}
// How many entries a person made on this phone (ospeli/ospeli#320): every event in the log that did
// not come with a loaded example site. A person's everyday entries (a job started, a bed step, stock
// issued) are events and leave no row of their own in the trail; each load of example data leaves one
// row, `events.loaded`, with its count. A log with no such row counts whole, so the Welcome page asks
// before replacing it and never loses it. `audit` is the trail since the last reset (a reset empties both).
export function entriesMade({ eventCount = 0, audit = [] } = {}) {
  const loaded = audit.reduce((n, a) => n + (a.action === 'events.loaded' ? Number(a.detail?.count) || 0 : 0), 0);
  return Math.max(0, eventCount - loaded);
}
// Every page id the rules can name, for the tests.
export const pagesNamed = () => MODULES.map((m) => m.id);
