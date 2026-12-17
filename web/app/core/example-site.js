// The example sites' places (Example General Hospital and Example Polyclinic), and the setup steps
// that need no events (first open on a cheap phone, swarm 4 Dec). Entirely fictional. The events are
// made by generator.js, which loads every module's own history; this file loads none, so the app's
// first screen does not wait for it.
import { ROLES, POLYCLINIC_ROLES } from './model.js';

export const HOSPITAL_NAME = 'Example General Hospital';
export const POLYCLINIC_NAME = 'Example Polyclinic';
// Example Polyclinic's stored roles (#375): a clinic's own roles (model.js POLYCLINIC_ROLES, what a
// clinic's own set-up offers) plus the roles of its on-site pharmacy (Pharmacy (Central)).
export const EXAMPLE_POLYCLINIC_ROLES = [...POLYCLINIC_ROLES, 'pharmacy-technician', 'pharmacist', 'pharmacy-manager'];
// The example sites a device can load. The hospital is the default.
export const EXAMPLES = { hospital: { name: HOSPITAL_NAME }, polyclinic: { name: POLYCLINIC_NAME } };
export const DEFAULT_SEED = 20261106;
export const UTC_OFFSET_MINUTES = -240; // fictional local time, fixed offset, no daylight saving

const pad = (n, w = 2) => String(n).padStart(w, '0');
const HOUR = 3600e3;

const SITES = [
  { id: 'site-main', name: 'Main site' },
  { id: 'site-north', name: 'North clinic' },
  { id: 'site-east', name: 'East diagnostics campus' },
];
const BUILDINGS = [
  { id: 'bld-main-a', name: 'Building A (inpatients)', parentId: 'site-main' },
  { id: 'bld-main-b', name: 'Building B (emergency and operating rooms)', parentId: 'site-main' },
  { id: 'bld-main-plant', name: 'Utilities building', parentId: 'site-main' },
  { id: 'bld-north-1', name: 'Clinic building', parentId: 'site-north' },
  { id: 'bld-east-1', name: 'Imaging and laboratory', parentId: 'site-east' },
];
const DEPARTMENTS = [
  { id: 'dept-medicine', name: 'Medicine', parentId: 'bld-main-a' },
  { id: 'dept-surgery', name: 'Surgery', parentId: 'bld-main-a' },
  { id: 'dept-women-children', name: 'Women and children', parentId: 'bld-main-a' },
  { id: 'dept-emergency', name: 'Emergency department', parentId: 'bld-main-b' },
  { id: 'dept-theatres', name: 'Theatres', parentId: 'bld-main-b' },
  { id: 'dept-estates', name: 'Facilities', parentId: 'bld-main-plant' },
  { id: 'dept-outpatients', name: 'Outpatients', parentId: 'bld-north-1' },
  { id: 'dept-primary-care', name: 'Primary care', parentId: 'bld-north-1' },
  { id: 'dept-imaging', name: 'Imaging', parentId: 'bld-east-1' },
  { id: 'dept-laboratory', name: 'Laboratory', parentId: 'bld-east-1' },
];
// Six wards, 20 beds each = 120 beds. losMedianDays and emergencyShare are generic patterns.
export const WARDS = [
  { id: 'ward-a1', name: 'Ward A1 (acute medicine)', parentId: 'dept-medicine', specialty: 'Acute medicine', losMedianDays: 3.2, emergencyShare: 0.95 },
  { id: 'ward-a2', name: 'Ward A2 (general medicine)', parentId: 'dept-medicine', specialty: 'General medicine', losMedianDays: 5.5, emergencyShare: 0.9 },
  { id: 'ward-a3', name: 'Ward A3 (older adults)', parentId: 'dept-medicine', specialty: 'Older adults', losMedianDays: 8, emergencyShare: 0.92 },
  { id: 'ward-b1', name: 'Ward B1 (general surgery)', parentId: 'dept-surgery', specialty: 'General surgery', losMedianDays: 3, emergencyShare: 0.55 },
  { id: 'ward-b2', name: 'Ward B2 (orthopaedics)', parentId: 'dept-surgery', specialty: 'Orthopaedics', losMedianDays: 4.5, emergencyShare: 0.5 },
  { id: 'ward-c1', name: 'Ward C1 (maternity)', parentId: 'dept-women-children', specialty: 'Maternity', losMedianDays: 1.8, emergencyShare: 0.7 },
];
export const BEDS_PER_WARD = 20;

const WARD_ASSETS = [
  ['infusion-pump', 'Infusion pump', 4], ['suction', 'Suction unit', 2], ['o2-flowmeter', 'Oxygen flowmeter', 4],
  ['call-bell', 'Nurse call panel', 1], ['ac', 'Ventilation or cooling unit', 2], ['sink', 'Clinical hand-wash sink', 2],
  ['door-closer', 'Fire door closer', 2], ['light', 'Light fitting bank', 2],
];
const PLANT_ASSETS = [
  ['asset-generator-1', 'Standby generator 1', 'bld-main-plant', 'generator'],
  ['asset-generator-2', 'Standby generator 2', 'bld-main-plant', 'generator'],
  ['asset-chiller-1', 'Chiller 1', 'bld-main-plant', 'chiller'],
  ['asset-lift-a', 'Bed elevator, Building A', 'bld-main-a', 'lift'],
  ['asset-lift-b', 'Bed elevator, Building B', 'bld-main-b', 'lift'],
  ['asset-boiler-1', 'Steam boiler 1', 'bld-main-plant', 'boiler'],
  ['asset-xray-1', 'General X-ray room 1', 'dept-imaging', 'imaging'],
  ['asset-analyser-1', 'Chemistry analyser 1', 'dept-laboratory', 'lab'],
];
// Vehicles for journeys between sites (the transfers module). A call sign only: never a registration plate.
// Kept out of the synthetic fault history below, so that history is the same as before they were added.
const VEHICLES = [
  ['asset-vehicle-1', 'Vehicle 1', 'site-main'], ['asset-vehicle-2', 'Vehicle 2', 'site-main'], ['asset-vehicle-3', 'Vehicle 3', 'site-north'],
];
export const FAULTS = {
  'infusion-pump': ['IV pump alarm', 'biomed'], suction: ['Suction unit not pulling', 'biomed'], 'o2-flowmeter': ['Oxygen flowmeter check', 'biomed'],
  'call-bell': ['Nurse call not working', 'estates'], ac: ['AC filter blocked', 'estates'], sink: ['Blocked sink', 'estates'],
  'door-closer': ['Door closer broken', 'estates'], light: ['Light fitting out', 'estates'], bed: ['Bed brake faulty', 'estates'],
  generator: ['Generator test fault', 'estates'], chiller: ['Chiller high temperature', 'estates'], lift: ['Elevator out of service', 'estates'],
  boiler: ['Boiler pressure low', 'estates'], imaging: ['X-ray detector error', 'biomed'], lab: ['Analyser calibration error', 'biomed'],
  ultrasound: ['Ultrasound probe error', 'biomed'],
};

// Example Polyclinic (MODULE-PLAN "First pilots"): two sites, outpatients only. Each site has a front
// desk, one waiting area and consulting rooms that several specialties share (clinicServices: the
// clinics seed plans their sessions there); the Central site has the ultrasound room with its own
// machine and the pharmacy that holds the stock; Riverside has the physiotherapy room. holdsStock:
// the places the pharmacy supplies. No wards, beds, vehicles or standby generator.
// weekendClinics (#324): the polyclinic opens every day; a general medicine clinic runs on Saturday
// and Sunday mornings at the Central site.
const POLY_SITES = [
  ['central', 'Central site', 4, ['general-medicine', 'diabetes', 'eye'], ['general-medicine']],
  ['riverside', 'Riverside site', 3, ['general-medicine', 'antenatal'], []],
];
export function buildPolyclinicModel() {
  const entities = [];
  for (const [k, name] of POLY_SITES) entities.push({ id: `site-${k}`, type: 'site', name, hospital: POLYCLINIC_NAME, utcOffsetMinutes: UTC_OFFSET_MINUTES });
  for (const [k, name, rooms, clinicServices, weekendClinics] of POLY_SITES) {
    const place = name.replace(' site', '');
    entities.push({ id: `bld-${k}`, type: 'building', name: `${place} clinic building`, parentId: `site-${k}` });
    entities.push({ id: `dept-${k}-front-desk`, type: 'department', name: `Front desk (${place})`, parentId: `bld-${k}`, kind: 'front-desk' });
    entities.push({ id: `dept-${k}-waiting`, type: 'department', name: `Waiting area (${place})`, parentId: `bld-${k}`, kind: 'waiting-area' });
    entities.push({ id: `dept-${k}-consulting`, type: 'department', name: `Consulting rooms (${place})`, parentId: `bld-${k}`, kind: 'consulting-rooms', rooms, clinicServices, ...(weekendClinics.length ? { weekendClinics } : {}), holdsStock: true });
  }
  entities.push({ id: 'dept-central-ultrasound', type: 'department', name: 'Ultrasound (Central)', parentId: 'bld-central', kind: 'ultrasound', rooms: 1, holdsStock: true });
  entities.push({ id: 'dept-riverside-physio', type: 'department', name: 'Physiotherapy (Riverside)', parentId: 'bld-riverside', kind: 'physiotherapy', rooms: 1, holdsStock: true });
  entities.push({ id: 'asset-ultrasound-1', type: 'asset', name: 'Ultrasound machine 1', parentId: 'dept-central-ultrasound', kind: 'ultrasound' });
  for (const [k] of POLY_SITES) {
    for (const [kind, label, n] of [['ac', 'Ventilation or cooling unit', 2], ['sink', 'Clinical hand-wash sink', 2], ['light', 'Light fitting bank', 2], ['door-closer', 'Fire door closer', 1]]) {
      for (let i = 1; i <= n; i++) entities.push({ id: `asset-${k}-${kind}-${i}`, type: 'asset', name: `${label} ${i}`, parentId: `dept-${k}-consulting`, kind });
    }
  }
  entities.push({ id: 'store-pharmacy', type: 'store', name: 'Pharmacy (Central)', parentId: 'bld-central', kind: 'pharmacy' });
  // The polyclinic's own roles and its on-site pharmacy's (#375): its role pickers, action owners and
  // follow-up lists show these, and no ward, maternity, neonatal or critical care role.
  for (const r of ROLES.filter((x) => EXAMPLE_POLYCLINIC_ROLES.includes(x.id))) entities.push({ id: `role-${r.id}`, type: 'role', name: r.name, roleId: r.id });
  entities.push({ id: 'shift-day', type: 'shift', name: 'Day shift', start: '07:00', end: '19:00' });
  return entities;
}

export function buildModel() {
  const entities = [];
  for (const s of SITES) entities.push({ ...s, type: 'site', ...(s.id === 'site-main' ? { hospital: HOSPITAL_NAME, utcOffsetMinutes: UTC_OFFSET_MINUTES } : {}) });
  for (const b of BUILDINGS) entities.push({ ...b, type: 'building' });
  for (const d of DEPARTMENTS) entities.push({ ...d, type: 'department' });
  for (const w of WARDS) {
    entities.push({ ...w, type: 'ward', beds: BEDS_PER_WARD });
    for (let i = 1; i <= BEDS_PER_WARD; i++) {
      entities.push({ id: `${w.id}-bed-${pad(i)}`, type: 'bed', name: `Bed ${pad(i)}`, parentId: w.id, sideRoom: i > 16 });
    }
    for (const [kind, label, n] of WARD_ASSETS) {
      for (let i = 1; i <= n; i++) {
        entities.push({ id: `asset-${w.id.slice(5)}-${kind}-${i}`, type: 'asset', name: `${label} ${i}`, parentId: w.id, kind });
      }
    }
  }
  for (const [id, name, parentId, kind] of PLANT_ASSETS) entities.push({ id, type: 'asset', name, parentId, kind });
  for (const [id, name, parentId] of VEHICLES) entities.push({ id, type: 'asset', name, parentId, kind: 'vehicle' });
  // One store: the place that holds stock and supplies the wards (the shared stock item, core/stock.js).
  entities.push({ id: 'store-main', type: 'store', name: 'Main store', parentId: 'bld-main-plant' });
  for (const r of [['ward-nurse', 'Ward nurse'], ['bed-manager', 'Patient flow coordinator'], ['estates-tech', 'Facilities technician'], ['ae-nic', 'Emergency department charge nurse'], ['ops-manager', 'Operations manager'], ['coo', 'COO']]) {
    entities.push({ id: `role-${r[0]}`, type: 'role', name: r[1], roleId: r[0] });
  }
  // Roles a module added (core/model.js) follow the first six, in the order they were added.
  for (const r of ROLES) {
    if (!entities.some((e) => e.id === `role-${r.id}`)) entities.push({ id: `role-${r.id}`, type: 'role', name: r.name, roleId: r.id });
  }
  entities.push({ id: 'shift-day', type: 'shift', name: 'Day shift', start: '07:00', end: '19:00' });
  entities.push({ id: 'shift-night', type: 'shift', name: 'Night shift', start: '19:00', end: '07:00' });
  return entities;
}

// The same hospital in two parts, for a first visit (first open on a cheap phone, swarm 4 Dec):
// the places first, so Now can be drawn at once, then the events after it is drawn. Together they
// store exactly what loadSyntheticHospital stores, with the same two trail entries. "setup" stays
// 'started' until the last event is stored, so a first visit closed part-way is set up again on
// the next open (issue #1). The data is marked synthetic from the start: all of it is.
// example: which example site (Example Polyclinic is a new phone's, #324); the hospital by default.
export async function startSyntheticHospital(core, { seed = DEFAULT_SEED, example = 'hospital' } = {}) {
  await core.setMeta('setup', 'started');
  await core.putEntities(example === 'polyclinic' ? buildPolyclinicModel() : buildModel(), 'system', `${EXAMPLES[example].name}, seed ${seed}`);
  try { performance.mark('ospeli:entities-stored'); } catch { /* no marks here */ }
  await core.setMeta('synthetic', true);
}
// True when a synthetic setup on this device was interrupted (reload, tab closed, app killed)
// and must be run again. Also catches devices left with beds but no events by older builds.
export async function setupUnfinished(core) {
  const setup = await core.getMeta('setup');
  if (setup === 'started') return true;
  if (setup === 'done') return false;
  const sites = await core.listEntities('site');
  return sites.length > 0 && !(await core.getMeta('generator')) && (await core.eventCount()) === 0;
}

// What the site on this phone is shaped like, for the pages it offers and the role homes: the
// example loaded ('hospital' or 'polyclinic'), or for a clinic's own setup (pilot pack P23, #360,
// meta 'own-site') the shape it was set up as. null when nothing says.
export async function siteShape(core) {
  const get = (id) => Promise.resolve(core?.getMeta?.(id, null)).catch(() => null);
  const gen = await get('generator');
  if (gen?.example) return gen.example;
  return (await get('own-site'))?.shape || null;
}

// True when this phone's site is a clinic's own set-up marked as the pilot release (meta 'own-site'
// pilot: true; registry.js PILOT_MODULES). An example site loaded on top is never the pilot.
export async function sitePilot(core) {
  const get = (id) => Promise.resolve(core?.getMeta?.(id, null)).catch(() => null);
  if ((await get('generator'))?.example) return false;
  return (await get('own-site'))?.pilot === true;
}

// The default "end" for a new device: the start of the current hour, so the data looks current.
export const currentHour = (now = Date.now()) => new Date(now - (now % HOUR)).toISOString();
