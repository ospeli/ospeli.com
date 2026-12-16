// Module registry. Each module is a thin view over the core.
// `load` returns a module object with render(el, ctx) -> optional cleanup function.
// Unbuilt modules show a short "what's coming" page so navigation is complete from day one.

export const MODULES = [
  { id: 'home', name: 'Now', summary: 'Your department now, and your pages.', shell: true, load: () => import('./home.js') },
  // Shell pages of navigation v2 (docs/design/navigation-v2.md in ospeli/ospeli): reached from the dock, not listed as modules.
  { id: 'journey', name: 'Journey', summary: 'Every page, along the patient\'s journey.', shell: true, load: () => import('./journey.js') },
  { id: 'me', name: 'Me', summary: 'Your role, appearance, AI helpers, and data on this device.', shell: true, load: () => import('./me.js') },
  // Welcome setup (core/setup.js): three questions set up this phone. Reached from a first open, from Me, or from a link.
  { id: 'welcome', name: 'Set up this phone', summary: 'Three questions: the kind of place, where you work, your job.', shell: true, load: () => import('./welcome.js') },
  { id: 'beds', name: 'Bed board', week: 1, summary: 'Live bed state by ward, with flow KPIs.', load: () => import('./beds.js') },
  { id: 'engineering', name: 'Engineering', week: 2, summary: 'Report faults and run the work-order queue.', load: () => import('./engineering.js') },
  { id: 'ae', name: 'Emergency department flow', week: 2, summary: 'Arrival to decision timeline and pressure level.', soon: 'Follow each attendance from arrival to triage, seen, decision and bed, with the department pressure level and action cards.' },
  { id: 'process', name: 'Process maps', week: 3, summary: 'See where time goes, and try a change safely.', load: () => import('./process.js') },
  { id: 'dashboard', name: 'Operations dashboard', week: 3, summary: 'Top KPIs, flow today and run charts.', soon: 'Top-row KPIs, flow today, discharges by hour and run charts with control limits.' },
  { id: 'incidents', name: 'Incidents and actions', week: 3, summary: 'Report, triage and track actions.', soon: 'Report an incident, triage it, and track actions with owners and due dates.' },
  { id: 'sops', name: 'SOP library', week: 3, summary: 'Procedures with review dates.', soon: 'Standard operating procedures with versions, owners, review dates and staff acknowledgement.' },
  { id: 'knowledge', name: 'Knowledge', week: 4, summary: 'What works, with sources.', soon: 'Search operational evidence offline. Every card shows its source, setting and who reviewed it.' },
  { id: 'playbooks', name: 'Playbooks', week: 4, summary: 'Daily flow report and bottleneck finder.', soon: 'A printable daily flow report and a bottleneck finder that shows the longest waits between steps.' },
  { id: 'feedback', name: 'Patient feedback', summary: 'Complaints, compliments and feedback cards, with replies and themes.', commands: ['ospeli_experience_'], load: () => import('./feedback/view.js') },
  { id: 'support', name: 'Cleaning and transport', summary: 'Cleans, moves and deliveries as tracked tasks, plus linen counts and meal counts by ward.', commands: ['ospeli_support_', 'ospeli_tasks_'], load: () => import('./support/view.js') },
  { id: 'stores', name: 'Stores and supplies', summary: 'Count ward stock, raise and issue requests, track orders and stock-outs.', commands: ['ospeli_stores_', 'ospeli_stock_'], load: () => import('./stores/view.js') },
  { id: 'facilities', name: 'Facilities and utilities', summary: 'Log utility checks, outages and waste collections from a phone, and see what is due.', commands: ['ospeli_facilities_'], load: () => import('./facilities/view.js') },
  { id: 'transfers', name: 'Transfers and vehicles', summary: 'Book a vehicle journey, see the queue, and time each step with one tap.', commands: ['ospeli_transfers_'], load: () => import('./transfers/view.js') },
  { id: 'clinics', name: 'Outpatient clinics', summary: 'Today\'s clinic queue with waits, the referral list, and each clinic\'s day in numbers.', commands: ['ospeli_clinics_', 'ospeli_slots_', 'ospeli_codes_'], load: () => import('./clinics/view.js') },
  { id: 'diagnostics', name: 'Diagnostics', summary: 'Follow each laboratory request from asked to collected, received and done, and see which equipment is down.', commands: ['ospeli_diagnostics_'], load: () => import('./diagnostics/view.js') },
  { id: 'pharmacy', name: 'Pharmacy operations', summary: 'The dispensing queue stage by stage, and discharge medicines asked for early by the ward, marked ready for collection.', commands: ['ospeli_pharmacy_'], load: () => import('./pharmacy/view.js') },
  { id: 'maternity', name: 'Maternity and children\'s flow', summary: 'The maternity unit\'s flow board: waiting in assessment, in a birthing room, in a postnatal bed, ready to go home, with birthing rooms and neonatal care spaces as counts.', commands: ['ospeli_maternity_', 'ospeli_codes_'], load: () => import('./maternity/view.js') },
  { id: 'critical-care', name: 'Critical care capacity', summary: 'The unit\'s beds open, staffed and occupied, referrals waiting for a bed, and patients ready to step down waiting for a ward bed.', commands: ['ospeli_critcare_'], load: () => import('./critical-care/view.js') },
  { id: 'community', name: 'Community care', summary: 'Today\'s home-visit round stop by stop (Arrived, Done or why not), the missed-visit queue with a next step a person picks, and how rounds and sessions went.', commands: ['ospeli_community_', 'ospeli_slots_', 'ospeli_codes_'], load: () => import('./community/view.js') },
  { id: 'public-health', name: 'Public health operations', summary: 'Immunisation sessions recorded from a phone (held or not, vials opened, doses given), fridge and cold box temperatures, and vaccine stock.', commands: ['ospeli_publichealth_', 'ospeli_slots_', 'ospeli_stock_'], load: () => import('./public-health/view.js') },
  { id: 'reporting', name: 'Performance reporting', summary: 'Every measure for a week or a month beside the one before, with its definition, and a one-page flow report to print, export and mark checked.', commands: ['ospeli_reporting_'], load: () => import('./reporting/view.js') },
  { id: 'month-report', name: 'Monthly report', summary: 'One A4 page for the owner each month: the longest wait and where, before and after a change, patients seen and left unseen per site, and one action sentence a person types.', load: () => import('./monthly-report.js') },
  { id: 'agents', name: 'AI helpers', summary: 'Choose whether AI helpers may read and suggest. Off until you turn it on.', load: () => import('./agents.js') },
  { id: 'data', name: 'Data and audit', summary: 'Export, import, reset and the audit trail.', load: () => import('./data.js') },
];

// Pages with nothing to show on an example site of another kind: the Example Polyclinic is
// outpatients only (no wards, beds, vehicles or standby generator, no laboratory, maternity or critical care unit, no home-visit rounds). The page says so
// instead of an empty board, and every other page works as it does for the hospital.
export const NOT_AT_EXAMPLE = {
  polyclinic: {
    beds: 'It has no wards or beds.',
    ae: 'It has no emergency department.',
    transfers: 'It has no vehicles of its own.',
    facilities: 'It has no standby generator or utilities building to check.',
    diagnostics: 'It has no laboratory. Its ultrasound room is set up; ultrasound bookings are not built yet.',
    maternity: 'It has no maternity unit or birthing rooms. Its antenatal clinics are on Outpatient clinics.',
    'critical-care': 'It has no critical care unit or beds.',
    community: 'It runs no home-visit rounds or outreach days. Its clinic sessions are on Outpatient clinics.',
    'public-health': 'It has no immunisation clinic or vaccine fridge set up in this example. Its clinic sessions are on Outpatient clinics.',
    // ospeli/ospeli#412: the reporting module (frozen) reads hospital sites and measures only.
    reporting: 'It has none of the hospital measures this page reads (beds, wards, emergency). Its clinic waits and patients seen are on Outpatient clinics and the Monthly report.',
  },
};

// The pilot release (panel plan 15 Dec 2026 step 1; pilot-1, docs/decisions/2026-12-15-panel-first-real-test.md):
// a clinic's own set-up marked as the pilot (meta 'own-site' pilot: true, core/own-setup.js OWN_PILOT)
// offers these pages only. Every other module stays in MODULES with its code (never deleted): it is not
// listed on Journey or Now, and its address answers NOT_IN_PILOT instead of breaking. The shell pages,
// the AI helpers' off switch and Data and audit (backup) stay. Example sites and the full build: as before.
export const PILOT_MODULES = ['home', 'journey', 'me', 'welcome', 'clinics', 'process', 'feedback', 'month-report', 'agents', 'data'];
export const NOT_IN_PILOT = 'Not in this version. This pilot has Clinics, walks and their results, actions, feedback, the shift handover and the monthly report.';
// The pages not used on this phone, by module id, with the words that say why: the example's own
// (NOT_AT_EXAMPLE), and in the pilot every module outside PILOT_MODULES (planned ones too).
export function notHereAt(shape, pilot = false) {
  const own = (shape && NOT_AT_EXAMPLE[shape]) || {};
  if (!pilot) return own;
  return { ...own, ...Object.fromEntries(MODULES.filter((m) => !PILOT_MODULES.includes(m.id)).map((m) => [m.id, NOT_IN_PILOT])) };
}

// Which modules each role uses most, in order. Shown first on the Today page.
export const ROLE_MODULES = {
  'ward-nurse': ['beds', 'stores', 'support', 'transfers', 'engineering', 'incidents', 'sops', 'diagnostics', 'pharmacy'],
  'bed-manager': ['beds', 'ae', 'dashboard', 'playbooks', 'pharmacy'],
  'estates-tech': ['engineering', 'facilities', 'sops', 'incidents'],
  'ae-nic': ['ae', 'beds', 'transfers', 'incidents', 'sops', 'diagnostics'],
  'ops-manager': ['dashboard', 'process', 'incidents', 'playbooks', 'reporting'],
  coo: ['dashboard', 'playbooks', 'incidents', 'knowledge', 'reporting'],
  'patient-liaison': ['feedback'],
  'receptionist': ['feedback'],
  'quality-lead': ['feedback'],
  'porter': ['support'],
  'cleaner': ['support'],
  'support-supervisor': ['support'],
  'storekeeper': ['stores'],
  'supply-manager': ['stores'],
  'facilities-assistant': ['facilities'],
  'facilities-manager': ['facilities'],
  'driver': ['transfers'],
  'transport-coordinator': ['transfers'],
  'fleet-supervisor': ['transfers'],
  'clinic-receptionist': ['clinics'],
  'clinic-nurse': ['clinics'],
  'booking-clerk': ['clinics'],
  'outpatient-manager': ['clinics', 'month-report'],
  'lab-reception': ['diagnostics'],
  'unit-clerk': ['diagnostics'],
  'lab-scientist': ['diagnostics'],
  'radiographer': ['diagnostics'],
  'diagnostics-manager': ['diagnostics'],
  'pharmacy-technician': ['pharmacy'],
  'pharmacist': ['pharmacy'],
  'pharmacy-manager': ['pharmacy'],
  'midwife-in-charge': ['maternity'],
  'neonatal-nic': ['maternity'],
  'cc-nic': ['critical-care'],
  'cc-manager': ['critical-care'],
  'community-nurse': ['community'],
  'clinic-coordinator': ['community'],
  'community-manager': ['community'],
  'outreach-worker': ['public-health'],
  'immunisation-manager': ['public-health'],
};

export const moduleById = (id) => MODULES.find((m) => m.id === id) || null;

// A role's shortcuts on Today (issue #53): only pages that are built, the role's own first, topped
// up to three from the built operational modules. As a planned module ships (gets a `load`), it
// takes its place in the role's order by itself.
const SHORTCUT_FILL = ['beds', 'engineering', 'process'];
export function shortcutsFor(role) {
  const built = (ids) => ids.map(moduleById).filter((m) => m && m.load);
  const mine = built(ROLE_MODULES[role] || []);
  for (const m of built(SHORTCUT_FILL)) if (mine.length < 3 && !mine.includes(m)) mine.push(m);
  return mine;
}

// Parse "#/beds" or "#/beds/ward-1" into { id, rest }. A query after "?" (for example
// "#/month-report?month=2026-11") is the page's own to read; it is not part of the route.
export function parseRoute(hash) {
  const parts = String(hash || '').replace(/^#\/?/, '').replace(/\?.*$/, '').split('/').filter(Boolean);
  const id = parts[0] && moduleById(parts[0]) ? parts[0] : 'home';
  return { id, rest: parts[0] && moduleById(parts[0]) ? parts.slice(1) : [] };
}
