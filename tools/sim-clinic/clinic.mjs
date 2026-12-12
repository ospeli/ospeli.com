// SIM-1 layer 1, the clinic machine (founder decision 12 Dec 2026). Stage 1: one simulated clinic week
// on synthetic phones with no screen, each running the app's own core and commands (the same code the
// phone runs), on clocks moved by hand. Two desk phones (one per site of the made-up two-site
// polyclinic, the own set-up's default names) tap the seeded stream; the site lead's phone adds both
// weekly files, as on the Data page; then the lead's numbers are compared with the stream's truth.
// Same seed, same result. Synthetic data only: patient codes from the app, "P" numbers in the stream.
//
// Not in stage 1 (planned): taps through the real screens at 390x844, a separate clinician phone,
// the lost phone in week 2, the phone set up differently, the late combine, first-open time.
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { LEFT_REASON } from '../../web/app/core/slots.js';
import { dayStream, truthOf, seedFor, hhmm } from './stream.mjs';

export const FIRST_MONDAY = '2027-01-04'; // week 1's Monday on the simulated calendar (week 0 is the week before)
export const SITES = [{ n: 1, place: 'dept-own-1-consulting', name: 'Main site' }, { n: 2, place: 'dept-own-2-consulting', name: 'Second site' }];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const lead = { type: 'human', role: 'outpatient-manager' };
const dayOf = (week, i) => new Date(Date.parse(`${FIRST_MONDAY}T00:00:00Z`) + ((week - 1) * 7 + i) * 864e5).toISOString().slice(0, 10);
const at = (date, min) => Date.parse(`${date}T${hhmm(min)}:00.000Z`);

async function phone(start) {
  const clock = { t: start };
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { offsetMinutes: 0, run: as('outpatient-manager') });
  return { core, clock, as };
}

// One site's morning on its desk phone. Returns problems met (a tap the app refused), which the
// results file lists: each is a place a real desk would have got stuck.
async function tapDay(p, date, site, stream) {
  const stuck = [];
  const try_ = async (what, f) => { try { return await f(); } catch (e) { stuck.push(`${what}: ${e.message}`); return null; } };
  p.clock.t = at(date, 6 * 60);
  const sessionId = (await p.as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === site.place)?.sessionId;
  if (!sessionId) { stuck.push(`no general medicine clinic at ${site.name} on ${date}`); return { stuck }; }
  const ids = new Map();
  // The bookings, one a minute from 06:00 (a desk books one patient at a time).
  for (const x of stream.filter((s) => s.kind === 'booked')) {
    p.clock.t += 60e3;
    const { code } = await p.as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in', again: true }); // another patient, said so (the app asks within 2 min)
    const r = await try_(`book P${x.n} at ${x.slot}`, () => p.as('booking-clerk')('ospeli_slots_book', { sessionId, slotTime: x.slot, code, slotType: 'new', bookedFrom: 'referral' }));
    if (r) ids.set(x.n, r.appointmentId);
  }
  // Every tap of the morning, in time order (a tie: the patient's number).
  const taps = [];
  for (const x of stream) {
    if (x.arrive != null) taps.push({ t: x.arrive, k: 0, x, what: 'arrived' });
    if (x.outcome === 'seen') { taps.push({ t: x.called, k: 1, x, what: 'called' }); taps.push({ t: x.finished, k: 2, x, what: 'finished' }); }
    if (x.outcome === 'left') taps.push({ t: x.left, k: 3, x, what: 'left' });
    if (x.outcome === 'no-show') taps.push({ t: 12 * 60 + 30, k: 4, x, what: 'no-show' });
  }
  taps.sort((a, b) => a.t - b.t || a.k - b.k || a.x.n - b.x.n);
  for (const { t, x, what } of taps) {
    p.clock.t = at(date, t);
    const id = ids.get(x.n);
    const label = `P${x.n} ${what} at ${hhmm(t)}`;
    if (what === 'arrived' && x.kind === 'walk-in') {
      const r = await try_(label, () => p.as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId }));
      if (r) ids.set(x.n, r.appointmentId ?? r.appointment?.id ?? r.id);
    } else if (!id) stuck.push(`${label}: not on this phone`);
    else if (what === 'left') await try_(label, () => p.as('clinic-receptionist')('ospeli_slots_cancel', { appointmentId: id, by: 'patient', reason: LEFT_REASON, expectedState: 'arrived' }));
    else if (what === 'no-show') await try_(label, () => p.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: id, step: what, reason: 'Did not arrive' }));
    else await try_(label, () => p.as(what === 'arrived' ? 'clinic-receptionist' : 'clinic-nurse')('ospeli_slots_step', { appointmentId: id, step: what }));
  }
  return { stuck };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// One simulated week: Mon to Fri, both sites, then the lead adds both desks' weekly files on Friday
// at 16:30. Returns { week, seed, days: [{ date, site, truth }], truth, app, combine, stuck }.
export async function runWeek({ seed = 1, week = 1 } = {}) {
  const mon = dayOf(week, 0);
  const desks = [];
  for (const site of SITES) desks.push({ site, p: await phone(at(mon, 6 * 60)) });
  const L = await phone(at(mon, 6 * 60));
  const days = []; const stuck = []; const all = [];
  for (let i = 0; i < 5; i += 1) {
    const date = dayOf(week, i);
    for (const { site, p } of desks) {
      const stream = dayStream(seedFor(seed, week, i, site.n));
      all.push(...stream);
      const r = await tapDay(p, date, site, stream);
      stuck.push(...r.stuck.map((s) => `${DAYS[i]} ${site.name}: ${s}`));
      days.push({ date, day: DAYS[i], site: site.name, truth: truthOf(stream) });
    }
  }
  const fri = dayOf(week, 4);
  const combine = [];
  for (const { site, p } of desks) {
    p.clock.t = at(fri, 16 * 60 + 30);
    const file = JSON.stringify((await weekFileFrom(p.core, lead)).file);
    L.clock.t = at(fri, 16 * 60 + 35);
    const r = await addWeekFile(L.core, file, lead);
    combine.push({ site: site.name, ok: r.ok, words: r.words });
  }
  const m = clinicMeasures(await L.core.events(), { from: `${mon}T00:00:00.000Z`, to: `${dayOf(week, 5)}T00:00:00.000Z`, entities: await L.core.listEntities(), offsetMinutes: 0, now: at(fri, 17 * 60) }).both;
  const truth = { ...truthOf(all), medianWaitMin: median(all.filter((x) => x.outcome === 'seen').map((x) => x.called - x.arrive)) };
  const app = { seen: m.seen, missed: m.missed, left: m.leftUnseen, openAtClose: m.neverClosed, medianWaitMin: m.waitToBeSeenMedianSec == null ? null : m.waitToBeSeenMedianSec / 60 };
  return { week, seed, days, truth, app, combine, stuck };
}

// The results file for one week, in plain words.
export function weekWords(r) {
  const row = (name, t, a) => `| ${name} | ${t ?? 'none'} | ${a ?? 'none'} | ${t === a ? 'yes' : '**no**'} |`;
  const lines = [
    `# SIM-1 week ${r.week} (seed ${r.seed})`,
    '',
    'Made-up two-site polyclinic (the app\'s own set-up defaults), general medicine mornings, Mon to Fri. Synthetic phones running the app\'s own code; the lead adds both desks\' weekly files on Friday at 16:30. Stage 1 of the clinic machine: no screen taps yet.',
    '',
    '| Measure (the week, both sites) | Truth | The lead\'s phone says | Same |',
    '|---|---|---|---|',
    row('Patients seen (tapped through)', r.truth.seen, r.app.seen),
    row('Never came (missed)', r.truth.missed, r.app.missed),
    row('Left before being called', r.truth.left, r.app.left),
    row('Rows still open at close', r.truth.openAtClose, r.app.openAtClose),
    row('Middle wait from the Arrived tap (min)', r.truth.medianWaitMin, r.app.medianWaitMin),
    '',
    `Patients: ${r.truth.patients}, of whom ${r.truth.walkIns} walked in.`,
    '',
    '## Weekly combine',
    ...r.combine.map((c) => `- ${c.site}: ${c.ok ? 'added' : '**refused**'}. ${String(c.words || '').replace(/\s+/g, ' ').trim()}`),
    '',
    '## Where a desk got stuck',
    ...(r.stuck.length ? r.stuck.map((s) => `- ${s}`) : ['- Nowhere: every tap was taken.']),
    '',
    '## Each day',
    '| Day | Site | Patients | Walk-ins | Seen | Missed | Left | Open at close | Middle wait (min) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...r.days.map((d) => `| ${d.day} ${d.date} | ${d.site} | ${d.truth.patients} | ${d.truth.walkIns} | ${d.truth.seen} | ${d.truth.missed} | ${d.truth.left} | ${d.truth.openAtClose} | ${d.truth.medianWaitMin ?? 'none'} |`),
    '',
  ];
  return lines.join('\n');
}
