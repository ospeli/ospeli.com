// Hospital model: entity types, roles and validation (foundation section 5.1 and 5.12).
// Plain data only. Every entity is { id, type, name, parentId?, ...attributes }.

export const ENTITY_TYPES = {
  site: { parents: [] },
  building: { parents: ['site'] },
  department: { parents: ['site', 'building'] },
  ward: { parents: ['department', 'building', 'site'] },
  bed: { parents: ['ward'] },
  asset: { parents: ['site', 'building', 'department', 'ward', 'bed'] },
  store: { parents: ['site', 'building', 'department'] }, // a place that holds stock and supplies others (core/stock.js)
  role: { parents: [] },
  shift: { parents: [] },
};

// The six roles the build month must serve. Measure flows by role, never people.
// The names are the words people see (issue #82). The ids are older and stay as they are, so
// stored data, keys and tests still load: a role's name on screen always comes from this list
// by id, never from a stored role entity.
export const ROLES = [
  { id: 'ward-nurse', name: 'Ward nurse', home: 'beds' },
  { id: 'bed-manager', name: 'Patient flow coordinator', home: 'beds' },
  { id: 'estates-tech', name: 'Facilities technician', home: 'engineering' },
  { id: 'ae-nic', name: 'Emergency department charge nurse', home: 'ae' },
  { id: 'ops-manager', name: 'Operations manager', home: 'dashboard' },
  { id: 'coo', name: 'COO', home: 'dashboard' },
  // Roles added with a module (module crew). New roles go at the end: the order is kept in stored data.
  { id: 'patient-liaison', name: 'Patient relations lead', home: 'feedback', startsOnHome: true },
  { id: 'receptionist', name: 'Receptionist', home: 'feedback', startsOnHome: true },
  { id: 'quality-lead', name: 'Quality lead', home: 'feedback', startsOnHome: true },
  { id: 'porter', name: 'Transport assistant', home: 'support', startsOnHome: true },
  { id: 'cleaner', name: 'Cleaner', home: 'support', startsOnHome: true },
  { id: 'support-supervisor', name: 'Support services supervisor', home: 'support', startsOnHome: true },
  { id: 'storekeeper', name: 'Stores assistant', home: 'stores', startsOnHome: true },
  { id: 'supply-manager', name: 'Supply chain manager', home: 'stores', startsOnHome: true },
  { id: 'facilities-assistant', name: 'Facilities assistant', home: 'facilities', startsOnHome: true },
  { id: 'facilities-manager', name: 'Facilities manager', home: 'facilities', startsOnHome: true },
  { id: 'driver', name: 'Driver', home: 'transfers', startsOnHome: true },
  { id: 'transport-coordinator', name: 'Transport coordinator', home: 'transfers', startsOnHome: true },
  { id: 'fleet-supervisor', name: 'Fleet supervisor', home: 'transfers', startsOnHome: true },
  { id: 'clinic-receptionist', name: 'Clinic receptionist', home: 'clinics', startsOnHome: true },
  { id: 'clinic-nurse', name: 'Clinic nurse', home: 'clinics', startsOnHome: true },
  { id: 'booking-clerk', name: 'Appointments scheduler', home: 'clinics', startsOnHome: true },
  { id: 'outpatient-manager', name: 'Outpatient manager', home: 'clinics', startsOnHome: true },
  { id: 'lab-reception', name: 'Laboratory reception', home: 'diagnostics', startsOnHome: true },
  { id: 'unit-clerk', name: 'Ward or unit clerk', home: 'diagnostics', startsOnHome: true },
  { id: 'lab-scientist', name: 'Laboratory bench staff', home: 'diagnostics', startsOnHome: true },
  { id: 'radiographer', name: 'Imaging staff', home: 'diagnostics', startsOnHome: true },
  { id: 'diagnostics-manager', name: 'Diagnostics manager', home: 'diagnostics', startsOnHome: true },
  { id: 'pharmacy-technician', name: 'Pharmacy technician', home: 'pharmacy', startsOnHome: true },
  { id: 'pharmacist', name: 'Pharmacist', home: 'pharmacy', startsOnHome: true },
  { id: 'pharmacy-manager', name: 'Pharmacy manager', home: 'pharmacy', startsOnHome: true },
  // The shared budget line (core/budgets.js): sets budgets and puts entries right. No finance page yet, so home is Now.
  { id: 'finance-officer', name: 'Finance officer', home: 'home' },
  { id: 'midwife-in-charge', name: 'Charge midwife', home: 'maternity', startsOnHome: true },
  { id: 'neonatal-nic', name: 'Neonatal unit charge nurse', home: 'maternity', startsOnHome: true },
  { id: 'cc-nic', name: 'Critical care charge nurse', home: 'critical-care', startsOnHome: true },
  { id: 'cc-manager', name: 'Critical care manager', home: 'critical-care', startsOnHome: true },
  { id: 'community-nurse', name: 'Community nurse', home: 'community', startsOnHome: true },
  { id: 'clinic-coordinator', name: 'Clinic coordinator', home: 'community', startsOnHome: true },
  { id: 'community-manager', name: 'Community services manager', home: 'community', startsOnHome: true },
  { id: 'outreach-worker', name: 'Outreach worker', home: 'public-health', startsOnHome: true },
  { id: 'immunisation-manager', name: 'Immunisation programme manager', home: 'public-health', startsOnHome: true },
];

export const roleById = (id) => ROLES.find((r) => r.id === id) || null;

// The roles of a polyclinic (outpatients only): the jobs its pages are built for (the clinic queue,
// bookings, feedback, stores, faults, walks, the monthly report). A clinic's own setup stores these
// and nothing else (core/own-setup.js, ospeli/ospeli#405 item 4, #375). Example settings, not a
// standard; job titles only, never a person. No ward, maternity or critical care roles.
export const POLYCLINIC_ROLES = ['clinic-receptionist', 'booking-clerk', 'clinic-nurse', 'outpatient-manager', 'ops-manager',
  'patient-liaison', 'storekeeper', 'estates-tech', 'cleaner'];
// The pilot release's roles (panel plan 15 Dec 2026; registry.js PILOT_MODULES): the polyclinic's roles
// whose pages are in the pilot. Stores, facilities and cleaning are not, so their roles are not offered.
// Pharmacy roles are not offered here; Example Polyclinic adds its pharmacy's (example-site.js, #375).
export const PILOT_ROLES = POLYCLINIC_ROLES.filter((id) => !['storekeeper', 'estates-tech', 'cleaner'].includes(id));
// The roles a picker offers on this phone: the site's own role list (its stored role entities), in
// the order of ROLES, plus the role chosen now so it is never lost. No role list stored (an older
// phone): every role, as before. A stored role the app no longer knows is left out. `only`: the roles
// this release offers (PILOT_ROLES in the pilot), or null for every stored one.
export function siteRoles(roleEntities, current = null, only = null) {
  const ids = new Set((roleEntities || []).filter((e) => e?.type === 'role' && (!only || only.includes(e.roleId))).map((e) => e.roleId));
  if (!ids.size) return only ? ROLES.filter((r) => only.includes(r.id) || r.id === current) : ROLES;
  if (current) ids.add(current);
  return ROLES.filter((r) => ids.has(r.id));
}

// Words that changed in issue #82. Data made before the change is still on devices and in old
// exports, with the old words inside stored names (an asset, a department, a fault). History is
// never rewritten, so the old word is swapped for the current one at the moment it is read out.
// The patterns are regular expressions so that no string here holds an old word.
const WORD_CHANGES = [
  [/\bEstates and facilities\b/g, 'Facilities'],
  [/\bCall bell\b/g, 'Nurse call'],
  [/\bcall bell\b/g, 'nurse call'],
  [/\bBed manager\b/g, 'Patient flow coordinator'],
  [/\bEstates tech(?:nician)?\b/g, 'Facilities technician'],
  [/\bOps manager\b/g, 'Operations manager'],
  [/\bA&E\b/g, 'Emergency department'],
  [/\bEstates\b(?!-)/g, 'Facilities'],
  // Issue #91: building and site names stored before the example site was renamed.
  [/\bBlock ([AB])\b/g, 'Building $1'],
  [/\bemergency and theatres\b/g, 'emergency and operating rooms'],
  [/\bEnergy centre\b/g, 'Utilities building'],
  [/\bNorth health centre\b/g, 'North clinic'],
  // Issue #104: an elevator asset and its fault, and the emergency department's role name.
  [/\bBed lift\b/g, 'Bed elevator'],
  [/\bLift out of service\b/g, 'Elevator out of service'],
  [/\bEmergency department nurse in charge\b/g, 'Emergency department charge nurse'],
  // Issue #56: the operating room department's name; its id 'dept-theatres' stays.
  [/\bTheatres\b(?!-)/g, 'Operating rooms'],
];
export const currentWords = (text) => (typeof text === 'string' ? WORD_CHANGES.reduce((s, [old, now]) => s.replace(old, now), text) : text);

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const EVENT_TYPE_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

export function validateEntity(e) {
  const errs = [];
  if (!e || typeof e !== 'object') return ['entity must be an object'];
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) errs.push('id must be lower-case letters, digits and hyphens');
  if (!ENTITY_TYPES[e.type]) errs.push(`unknown entity type ${e.type}`);
  if (typeof e.name !== 'string' || !e.name.trim()) errs.push('name is required');
  if (e.parentId != null && typeof e.parentId !== 'string') errs.push('parentId must be a string');
  return errs;
}

export function validateEvent(ev) {
  const errs = [];
  if (!ev || typeof ev !== 'object') return ['event must be an object'];
  if (typeof ev.type !== 'string' || !EVENT_TYPE_RE.test(ev.type)) errs.push('type must look like "bed.vacated"');
  if (typeof ev.subject !== 'string' || !ev.subject) errs.push('subject (entity id) is required');
  if (!roleById(ev.actorRole) && ev.actorRole !== 'system') errs.push(`unknown actor role ${ev.actorRole}`);
  if (ev.at != null && Number.isNaN(Date.parse(ev.at))) errs.push('at must be an ISO time stamp');
  return errs;
}
