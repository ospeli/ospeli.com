// SIM-1 layer 1, the clinic machine (founder decision 12 Dec 2026). Stage 1: one simulated clinic week
// on synthetic phones with no screen, each running the app's own core and commands (the same code the
// phone runs), on clocks moved by hand. Two desk phones (one per site of the made-up two-site
// polyclinic, the own set-up's default names) tap the seeded stream; the site lead's phone adds both
// weekly files, as on the Data page; then the lead's numbers are compared with what was tapped and what happened (#488).
// Same seed, same result. Synthetic data only: patient codes from the app, "P" numbers in the stream.
//
// Stage 2 (this file, opt-in per week, see planFor): one desk phone set up differently (a waiting
// limit instead of Off), the lost phone (a desk saves its backup at every clinic-day close, as the
// RUNBOOK says; the phone is lost before a clinic day and a new phone takes back the last backup
// with "Replace the example with this backup"), the late combine (one desk's weekly file added on
// the next Monday), and one weekly file added twice. The backup is a plain export: a locked export
// is the same file sealed with a passphrase (core/locked-file.js), left out here for speed.
// Not yet (planned): taps through the real screens at 390x844, a separate clinician phone,
// first-open time.
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { LEFT_REASON } from '../../web/app/core/slots.js';
import { dayStream, happenedOf, tappedOf, tapTimes, leftTimes, leaversOf, cutAt, seedFor, hhmm, median, BUSY, TAP_MODELS, CLOSE } from './stream.mjs';

export const FIRST_MONDAY = '2027-01-04'; // week 1's Monday on the simulated calendar (week 0 is the week before)
export const SITES = [{ n: 1, place: 'dept-own-1-consulting', name: 'Main site' }, { n: 2, place: 'dept-own-2-consulting', name: 'Second site' }];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const lead = { type: 'human', role: 'outpatient-manager' };
const dayOf = (week, i) => new Date(Date.parse(`${FIRST_MONDAY}T00:00:00Z`) + ((week - 1) * 7 + i) * 864e5).toISOString().slice(0, 10);
const at = (date, min) => Date.parse(`${date}T${hhmm(min)}:00.000Z`);

async function phone(start, { waitLimit, setUp = true } = {}) {
  const clock = { t: start };
  // `skew`: minutes this phone's own clock is out (#488 item 8, week 4); the taps happen on time.
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(clock.t + (clock.skew || 0) * 60e3) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  if (setUp) await writeOwnSetup(core, { ...ownDefaults(), ...(waitLimit != null ? { waitLimit } : {}) }, { offsetMinutes: 0, run: as('outpatient-manager') });
  return { core, clock, as };
}

// The plan for each week of SIM-1 (founder decision 12 Dec 2026): week 0 plain apart from the phone set
// up differently, the lost phone in week 2, the late combine and a file added twice in week 3. Week 1
// (#488) is a busy clinic where the desk taps Arrived late in the rush, so its file shows how far the
// lead's phone is from what happened.
export function planFor(week) {
  const plan = { differentSetup: { site: 2, waitLimit: 30 } };
  if (week === 1) { plan.busy = true; plan.tapModel = 'late-in-rush'; }
  if (week === 2) plan.lostPhone = { site: 2, day: 2 };
  if (week === 3) { plan.lateFile = { site: 1 }; plan.fileTwice = { site: 2 }; }
  // Week 4 (#488 item 8): a desk phone's clock an hour fast for a day, a phone that dies mid-clinic
  // (no taps after 10:00 that day), and a weekly file that never comes.
  if (week === 4) { plan.clockOut = { site: 1, day: 1, minutes: 60 }; plan.dies = { site: 1, day: 3, at: 10 * 60 }; plan.missingFile = { site: 2 }; }
  return plan;
}

// One site's morning on its desk phone. Returns problems met (a tap the app refused), which the
// results file lists: each is a place a real desk would have got stuck.
async function tapDay(p, date, site, stream, arrivedAt, stopAt = Infinity, leftAt = new Map()) {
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
    if (x.arrive != null) taps.push({ t: arrivedAt.get(x.n) ?? x.arrive, k: 0, x, what: 'arrived' });
    if (x.outcome === 'seen') { taps.push({ t: x.called, k: 1, x, what: 'called' }); taps.push({ t: x.finished, k: 2, x, what: 'finished' }); }
    if (x.outcome === 'left') taps.push({ t: leftAt.get(x.n) ?? x.left, k: 3, x, what: 'left' });
    if (x.outcome === 'no-show') taps.push({ t: CLOSE, k: 4, x, what: 'no-show' });
  }
  taps.sort((a, b) => a.t - b.t || a.k - b.k || a.x.n - b.x.n);
  for (const { t, x, what } of taps) {
    if (t >= stopAt) break;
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

// One simulated week: Mon to Fri, both sites, then the lead adds both desks' weekly files on Friday
// at 16:30. Returns { week, seed, days: [{ date, site, happened, tapped }], happened, tapped, app, gap,
// combine, stuck, events, tapModel, busy }. `gap` is the lead's phone minus what happened (#488).
// `plan`: the events for this week (planFor); none by default, a plain week as in stage 1.
export async function runWeek({ seed = 1, week = 1, plan = {} } = {}) {
  const mon = dayOf(week, 0);
  const desks = [];
  const diff = plan.differentSetup;
  for (const site of SITES) desks.push({ site, p: await phone(at(mon, 6 * 60), { waitLimit: diff && diff.site === site.n ? diff.waitLimit : undefined }) });
  const L = await phone(at(mon, 6 * 60));
  const days = []; const stuck = []; const all = []; const allTapped = []; const events = []; const allTaps = new Map(); const leavers = { left: 0, foundAtClose: 0, onListMin: [] };
  if (plan.busy) events.push(`A busy clinic: visits mostly ${BUSY.seeMinutes[0]} to ${BUSY.seeMinutes[1]} min against a 15-min slot, a few up to ${3 * BUSY.seeMinutes[1]} min, and a booked patient is called at their slot before earlier walk-ins (assumptions, not a measure).`);
  if (plan.tapModel) events.push(`Tap model: ${TAP_MODELS[plan.tapModel]}`);
  if (diff) events.push(`${SITES[diff.site - 1].name}'s desk phone was set up differently: a waiting limit of ${diff.waitLimit} min (the others Off).`);
  for (let i = 0; i < 5; i += 1) {
    const date = dayOf(week, i);
    for (const d of desks) {
      const { site } = d;
      const lost = plan.lostPhone && plan.lostPhone.site === site.n && plan.lostPhone.day === i;
      if (lost) {
        // The phone is lost before today's clinic. A new phone (it opens empty here) takes back the
        // backup saved at the last clinic-day close.
        const np = await phone(at(date, 5 * 60 + 30), { setUp: false });
        if (!d.backup) { stuck.push(`${DAYS[i]} ${site.name}: the phone was lost and there was no backup`); events.push(`${DAYS[i]}: ${site.name}'s desk phone was lost; no backup to restore.`); }
        else {
          const errs = await np.core.validateImport(d.backup, { replaceExample: true });
          if (errs.length) stuck.push(`${DAYS[i]} ${site.name}: the backup was refused on the new phone: ${errs.join('; ')}`);
          else await np.core.importData(d.backup, 'outpatient-manager', { replaceExample: true });
          events.push(`${DAYS[i]}: ${site.name}'s desk phone was lost before clinic; a new phone took back the backup saved ${d.backupAt}${errs.length ? ' (**refused**)' : ''}.`);
        }
        d.p = np;
      }
      const daySeed = seedFor(seed, week, i, site.n);
      const stream = dayStream(daySeed, plan.busy ? BUSY : {});
      const arrivedAt = tapTimes(stream, plan.tapModel || null, daySeed ^ 0x5bd1e995);
      // Week-wide numbers need one key per patient: day and site in front of the stream's number.
      const dies = plan.dies && plan.dies.site === site.n && plan.dies.day === i;
      const leftAt = leftTimes(stream, plan.tapModel || null);
      const lv = leaversOf(stream, leftAt); leavers.left += lv.left; leavers.foundAtClose += lv.foundAtClose; leavers.onListMin.push(...lv.onListMin);
      const tappedStream = cutAt(stream, arrivedAt, dies ? plan.dies.at : Infinity, leftAt);
      for (const x of stream) { all.push({ ...x, n: `${i}-${site.n}-${x.n}` }); if (arrivedAt.has(x.n)) allTaps.set(`${i}-${site.n}-${x.n}`, arrivedAt.get(x.n)); }
      for (const x of tappedStream) allTapped.push({ ...x, n: `${i}-${site.n}-${x.n}` });
      const out = plan.clockOut && plan.clockOut.site === site.n && plan.clockOut.day === i;
      if (out) { d.p.clock.skew = plan.clockOut.minutes; events.push(`${DAYS[i]}: ${site.name}'s desk phone clock was ${plan.clockOut.minutes} min fast all day; the taps were made on time.`); }
      if (dies) events.push(`${DAYS[i]}: ${site.name}'s desk phone died at ${hhmm(plan.dies.at)}; nothing after that was tapped on it that day.`);
      const r = await tapDay(d.p, date, site, stream, arrivedAt, dies ? plan.dies.at : Infinity, leftAt);
      if (out) d.p.clock.skew = 0;
      stuck.push(...r.stuck.map((s) => `${DAYS[i]} ${site.name}: ${s}`));
      days.push({ date, day: DAYS[i], site: site.name, happened: happenedOf(stream), tapped: tappedOf(tappedStream, arrivedAt) });
      if (plan.lostPhone && plan.lostPhone.site === site.n) {
        // The clinic-day close: the desk saves its backup (RUNBOOK: a locked export at every close).
        d.p.clock.t = at(date, 16 * 60 + 30);
        d.backup = JSON.parse(JSON.stringify(await d.p.core.exportData()));
        d.backupAt = `${DAYS[i]} 16:30`;
      }
    }
  }
  const fri = dayOf(week, 4);
  const nextMon = dayOf(week, 7);
  const combine = [];
  const add = async (site, file, when, note = '') => {
    L.clock.t = when;
    const r = await addWeekFile(L.core, file, lead);
    combine.push({ site: site.name + note, ok: r.ok, words: r.words });
  };
  const late = [];
  for (const { site, p } of desks) {
    p.clock.t = at(fri, 16 * 60 + 30);
    const file = JSON.stringify((await weekFileFrom(p.core, lead)).file);
    if (plan.lateFile && plan.lateFile.site === site.n) { late.push({ site, file }); continue; }
    if (plan.missingFile && plan.missingFile.site === site.n) { events.push(`${site.name}'s weekly file never came: the lead's phone has only the other site.`); combine.push({ site: `${site.name} (never came)`, ok: false, words: 'Not added.' }); continue; }
    await add(site, file, at(fri, 16 * 60 + 35));
    if (plan.fileTwice && plan.fileTwice.site === site.n) { await add(site, file, at(fri, 16 * 60 + 40), ' (the same file again)'); events.push(`Friday: ${site.name}'s weekly file was added twice.`); }
  }
  for (const { site, file } of late) { await add(site, file, at(nextMon, 9 * 60), ' (late, next Monday 09:00)'); events.push(`${site.name}'s weekly file came late: added on the next Monday at 09:00.`); }
  const m = clinicMeasures(await L.core.events(), { from: `${mon}T00:00:00.000Z`, to: `${dayOf(week, 5)}T00:00:00.000Z`, entities: await L.core.listEntities(), offsetMinutes: 0, now: at(fri, 17 * 60) }).both;
  const happened = happenedOf(all);
  const tapped = tappedOf(allTapped, allTaps);
  const app = { seen: m.seen, missed: m.missed, left: m.leftUnseen, openAtClose: m.neverClosed, medianWaitMin: m.waitToBeSeenMedianSec == null ? null : m.waitToBeSeenMedianSec / 60 };
  const gap = {};
  for (const k of ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin']) gap[k] = app[k] == null || happened[k] == null ? null : app[k] - happened[k];
  return { week, seed, days, happened, tapped, app, gap, combine, stuck, events, tapModel: plan.tapModel || null, busy: !!plan.busy, leavers: { left: leavers.left, foundAtClose: leavers.foundAtClose, onListMedianMin: median(leavers.onListMin) } };
}

// The results file for one week, in plain words.
export function weekWords(r) {
  const signed = (g) => (g == null ? 'none' : g === 0 ? '0' : `${g > 0 ? '+' : ''}${g}`);
  const row = (name, k) => `| ${name} | ${r.happened[k] ?? 'none'} | ${r.tapped[k] ?? 'none'} | ${r.app[k] ?? 'none'} | ${r.tapped[k] === r.app[k] ? 'yes' : '**no**'} | ${signed(r.gap[k])} |`;
  const gapWait = r.gap.medianWaitMin;
  const lines = [
    `# SIM-1 week ${r.week} (seed ${r.seed})`,
    '',
    'Made-up two-site polyclinic (the app\'s own set-up defaults), general medicine mornings, Mon to Fri. Synthetic phones running the app\'s own code; the lead adds both desks\' weekly files on Friday at 16:30. The clinic machine taps commands, not screens.',
    '',
    `${r.busy ? 'A busy clinic' : 'A quiet clinic'}; ${r.tapModel ? `tap model: ${r.tapModel}` : 'every tap on the minute it happened'}. A simulated week tests the app\'s arithmetic and the desk\'s taps; it is not a measure of any real clinic.`,
    '',
    '| Measure (the week, both sites) | What happened | What was tapped | The lead\'s phone says | Phone = taps | Phone minus what happened |',
    '|---|---|---|---|---|---|',
    row('Patients seen', 'seen'),
    row('Never came (missed)', 'missed'),
    row('Left before being called', 'left'),
    row('Rows still open at close', 'openAtClose'),
    row('Middle wait to be seen (min)', 'medianWaitMin'),
    '',
    // #491 item 6: the week's middle wait is across both sites; the days can range far from it.
    ...(() => { const ws = r.days.map((d) => d.happened.medianWaitMin).filter((x) => x != null); return ws.length ? [`The middle wait is for the week across both sites. By day and site (what happened) it ranged from ${Math.min(...ws)} to ${Math.max(...ws)} min.`, ''] : []; })(),
    `Patients: ${r.happened.patients}, of whom ${r.happened.walkIns} walked in. ${r.happened.seen - r.tapped.seen === 1 ? '1 patient who was seen was' : `${r.happened.seen - r.tapped.seen} patients who were seen were`} never tapped through by the desk (the row stayed open).`,
    ...(r.leavers && r.tapModel === 'leavers-at-call-in' && r.leavers.left ? [`Of ${r.leavers.left} patients who left before being called, ${r.leavers.foundAtClose} were found gone only at the 12:30 close; a leaver stayed on the desk's list as waiting for a middle ${r.leavers.onListMedianMin} min after going. The count of leavers is unchanged; while a leaver is on the list, the screen's waiting count and longest wait include someone who has gone.`] : []),
    `The lead's phone puts the middle wait ${gapWait == null ? 'nowhere (no waits)' : gapWait === 0 ? 'where it happened' : `${Math.abs(gapWait)} min ${gapWait < 0 ? 'shorter' : 'longer'} than what happened`}.`,
    '',
    ...(r.events && r.events.length ? ['## What happened this week', ...r.events.map((e) => `- ${e}`), ''] : []),
    '## Weekly combine',
    ...r.combine.map((c) => `- ${c.site}: ${c.ok ? 'added' : '**refused**'}. ${String(c.words || '').replace(/\s+/g, ' ').trim()}`),
    '',
    '## Where a desk got stuck',
    ...(r.stuck.length ? r.stuck.map((s) => `- ${s}`) : ['- Nowhere: every tap was taken.']),
    '',
    '## Each day',
    '| Day | Site | Patients | Walk-ins | Seen (happened / tapped) | Missed | Left | Open at close | Middle wait, min (happened / tapped) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...r.days.map((d) => `| ${d.day} ${d.date} | ${d.site} | ${d.happened.patients} | ${d.happened.walkIns} | ${d.happened.seen} / ${d.tapped.seen} | ${d.happened.missed} | ${d.happened.left} | ${d.tapped.openAtClose} | ${d.happened.medianWaitMin ?? 'none'} / ${d.tapped.medianWaitMin ?? 'none'} |`),
    '',
  ];
  return lines.join('\n');
}

// Many seeds through the app (#488 fix item 4, the smaller set): one line per seed and week, so a
// difference between the lead's phone and the taps shows wherever it happens. `results`: runWeek's
// returns. Week 4 is expected to differ (a weekly file never comes); every other week should not.
export const MEASURES = ['seen', 'missed', 'left', 'openAtClose', 'medianWaitMin'];
export function seedsSummary(results) {
  const words = { seen: 'seen', missed: 'missed', left: 'left', openAtClose: 'open at close', medianWaitMin: 'middle wait' };
  const lines = [
    `# SIM-1 layer 1 through the app: ${new Set(results.map((r) => r.seed)).size} seeds`,
    '',
    'Made-up two-site polyclinic, synthetic phones running the app\'s own code. One line per seed and week. "Phone = taps" lists any measure where the lead\'s phone differs from what the desks tapped. A simulated week is not a measure of any real clinic; no figure here is to be quoted (#489).',
    '',
    '| Seed | Week | Clinic and taps | Phone = taps | Middle wait, min (happened / phone) | Phone minus what happened, seen | Desk stuck |',
    '|---|---|---|---|---|---|---|',
  ];
  let differ = 0;
  for (const r of results) {
    const off = MEASURES.filter((k) => r.tapped[k] !== r.app[k]);
    if (off.length) differ += 1;
    lines.push(`| ${r.seed} | ${r.week} | ${r.busy ? 'busy' : 'quiet'}, ${r.tapModel || 'taps on time'} | ${off.length ? `**no**: ${off.map((k) => words[k]).join(', ')}` : 'yes'} | ${r.happened.medianWaitMin ?? 'none'} / ${r.app.medianWaitMin ?? 'none'} | ${r.gap.seen ?? 'none'} | ${r.stuck.length} |`);
  }
  lines.push('', `${results.length - differ} of ${results.length} weeks: the lead's phone shows exactly what was tapped.`, '');
  return lines.join('\n');
}
